import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
  connect,
  createGame,
  joinAs,
  registerHost,
  uniqueNickname,
  type Client,
  type QuestionSeed,
  type Received,
} from "./helpers.ts";

interface PublicQuestion {
  questionId: string;
  index: number;
  type: string;
  options: { index: number; text: string }[];
}

interface AnswerResult {
  questionId: string;
  correct: boolean;
  points: number;
  total: number;
  rank: number;
  streak: number;
}

const SECRET_TEXT_ANSWER = "Zanzibar";
const LEAK_KEYS = /"(isCorrect|is_correct|correct|accepted)"\s*:/;

function assertNoLeak(events: Received[], label: string): void {
  for (const { event, payload } of events) {
    const serialized = JSON.stringify(payload ?? null);
    assert.doesNotMatch(serialized, LEAK_KEYS, `${label} : ${event} expose un indicateur de justesse`);
    assert.ok(!serialized.includes(SECRET_TEXT_ANSWER), `${label} : ${event} expose la réponse attendue`);
  }
}

const QUIZ: QuestionSeed[] = [
  {
    type: "single",
    text: "Capitale de l'Italie ?",
    points: 1000,
    options: [
      { text: "Milan", isCorrect: false },
      { text: "Naples", isCorrect: false },
      { text: "Rome", isCorrect: true },
      { text: "Turin", isCorrect: false },
    ],
  },
  {
    type: "multiple",
    text: "Nombres pairs ?",
    points: 500,
    options: [
      { text: "2", isCorrect: true },
      { text: "3", isCorrect: false },
      { text: "4", isCorrect: true },
    ],
  },
  {
    type: "text",
    text: "Île de l'océan Indien, au large de la Tanzanie ?",
    points: 800,
    options: [{ text: SECRET_TEXT_ANSWER, isCorrect: true }],
  },
];

describe("protocole temps réel d'une partie", () => {
  let cookie: string;
  const clients: Client[] = [];

  before(async () => {
    cookie = await registerHost();
  });

  after(() => {
    for (const client of clients) client.close();
  });

  async function openHost(gameId: string): Promise<Client> {
    const host = await connect("host", cookie);
    clients.push(host);
    const opened = await host.ack("host:open", { gameId });
    assert.equal(opened.ok, true);
    return host;
  }

  async function player(pin: string, prefix: string) {
    const client = await joinAs(pin, uniqueNickname(prefix));
    clients.push(client);
    return client;
  }

  it("joue une partie complète sans jamais exposer la bonne réponse avant la révélation", async () => {
    const game = await createGame(cookie, QUIZ);
    const host = await openHost(game.id);
    const alice = await player(game.pin, "Alice");
    const bob = await player(game.pin, "Bob");

    assert.equal((await host.ack("host:start")).ok, true);

    const q1 = await alice.waitFor<PublicQuestion>("question:start", (q) => q.index === 0);
    await bob.waitFor<PublicQuestion>("question:start", (q) => q.index === 0);
    assert.deepEqual(
      q1.options.map((option) => option.text),
      ["Milan", "Naples", "Rome", "Turin"],
    );

    const invalid = await bob.ack("answer:submit", { questionId: q1.questionId, choice: [9] });
    assert.equal(invalid.error?.code, "INVALID_CHOICE");
    const several = await bob.ack("answer:submit", { questionId: q1.questionId, choice: [0, 1] });
    assert.equal(several.error?.code, "INVALID_CHOICE");

    assert.deepEqual(await alice.ack("answer:submit", { questionId: q1.questionId, choice: [2] }), {
      ok: true,
      received: true,
    });
    const again = await alice.ack("answer:submit", { questionId: q1.questionId, choice: [1] });
    assert.equal(again.error?.code, "ALREADY_ANSWERED");
    await host.waitFor<{ answered: number; total: number }>("answer:count", (c) => c.answered === 1 && c.total === 2);

    assertNoLeak(alice.events, "Alice avant la révélation 1");
    assertNoLeak(bob.events, "Bob avant la révélation 1");

    await bob.ack("answer:submit", { questionId: q1.questionId, choice: [0] });
    const end1 = await host.waitFor<{ reason: string }>("question:end");
    assert.equal(end1.reason, "all-answered");
    const reveal1 = await bob.waitFor<{ correct: number[]; distribution: Record<string, number> }>("question:reveal");
    assert.deepEqual(reveal1.correct, [2]);
    assert.deepEqual(reveal1.distribution, { "0": 1, "1": 0, "2": 1, "3": 0 });

    const aliceResult1 = await alice.waitFor<AnswerResult>("answer:result");
    assert.deepEqual(
      { correct: aliceResult1.correct, points: aliceResult1.points, total: aliceResult1.total, rank: aliceResult1.rank },
      { correct: true, points: 1000, total: 1000, rank: 1 },
    );
    const bobResult1 = await bob.waitFor<AnswerResult>("answer:result");
    assert.deepEqual(
      { correct: bobResult1.correct, points: bobResult1.points, total: bobResult1.total, rank: bobResult1.rank },
      { correct: false, points: 0, total: 0, rank: 2 },
    );
    assert.equal(alice.events.filter((received) => received.event === "answer:result").length, 1);

    assert.equal((await host.ack("host:next")).ok, true);
    const top = await bob.waitFor<{ top: { nickname: string; score: number; rank: number }[] }>("leaderboard:top");
    assert.deepEqual(
      top.top.map((entry) => [entry.rank, entry.score]),
      [
        [1, 1000],
        [2, 0],
      ],
    );

    const mark2 = bob.events.length;
    assert.equal((await host.ack("host:next")).ok, true);
    const q2 = await bob.waitFor<PublicQuestion>("question:start", (q) => q.index === 1, mark2);
    assertNoLeak(bob.events.slice(mark2), "Bob avant la révélation 2");
    await alice.ack("answer:submit", { questionId: q2.questionId, choice: [2, 0] });
    await bob.ack("answer:submit", { questionId: q2.questionId, choice: [0] });
    const reveal2 = await alice.waitFor<{ correct: number[]; distribution: Record<string, number> }>(
      "question:reveal",
      (r) => (r as unknown as { questionId: string }).questionId === q2.questionId,
    );
    assert.deepEqual(reveal2.correct, [0, 2]);
    assert.deepEqual(reveal2.distribution, { "0": 2, "1": 0, "2": 1 });
    const aliceResult2 = await alice.waitFor<AnswerResult>("answer:result", (r) => r.questionId === q2.questionId);
    assert.equal(aliceResult2.total, 1500);
    assert.equal(aliceResult2.streak, 2);

    await host.ack("host:next");
    const marks = { alice: alice.events.length, bob: bob.events.length, host: host.events.length };
    await host.ack("host:next");
    const q3 = await bob.waitFor<PublicQuestion>("question:start", (q) => q.index === 2, marks.bob);
    await host.waitFor("answer:count", () => true, marks.host);
    assert.equal(q3.type, "text");
    assert.deepEqual(q3.options, []);
    assertNoLeak(alice.events.slice(marks.alice), "Alice avant la révélation 3");
    assertNoLeak(bob.events.slice(marks.bob), "Bob avant la révélation 3");
    assertNoLeak(host.events.slice(marks.host), "Animateur avant la révélation 3");

    await alice.ack("answer:submit", { questionId: q3.questionId, choice: "  zanzibar " });
    await bob.ack("answer:submit", { questionId: q3.questionId, choice: "Madagascar" });
    const reveal3 = await bob.waitFor<{ accepted: string[]; distribution: Record<string, number> }>(
      "question:reveal",
      (r) => (r as unknown as { questionId: string }).questionId === q3.questionId,
    );
    assert.deepEqual(reveal3.accepted, [SECRET_TEXT_ANSWER]);
    assert.deepEqual(reveal3.distribution, { correct: 1, incorrect: 1 });

    assert.equal((await host.ack("host:next")).ok, true);
    const finished = await bob.waitFor<{
      ranking: { playerId: string; rank: number; score: number }[];
      podium: { playerId: string }[];
    }>("game:finished");
    assert.deepEqual(
      finished.ranking.map((entry) => [entry.playerId, entry.rank, entry.score]),
      [
        [alice.playerId, 1, 2300],
        [bob.playerId, 2, 0],
      ],
    );
    assert.equal(finished.podium.length, 2);

    const afterEnd = await host.ack("host:next");
    assert.equal(afterEnd.error?.code, "INVALID_STATE");
  });

  it("refuse les commandes d'un mauvais rôle ou dans un mauvais état", async () => {
    const game = await createGame(cookie, QUIZ.slice(0, 1));
    const host = await openHost(game.id);

    assert.equal((await host.ack("host:start")).error?.code, "NO_PLAYERS");
    assert.equal((await host.ack("host:next")).error?.code, "INVALID_STATE");
    assert.equal((await host.ack("host:skip")).error?.code, "INVALID_STATE");

    const carol = await player(game.pin, "Carol");
    assert.equal((await carol.ack("host:start")).error?.code, "FORBIDDEN");
    assert.equal((await carol.ack("host:next")).error?.code, "FORBIDDEN");
    const early = await carol.ack("answer:submit", { questionId: "00000000-0000-0000-0000-000000000000", choice: [0] });
    assert.equal(early.error?.code, "QUESTION_CLOSED");
    assert.equal((await host.ack("answer:submit", { questionId: "x", choice: [0] })).error?.code, "FORBIDDEN");

    assert.equal((await host.ack("host:start")).ok, true);
    assert.equal((await host.ack("host:start")).error?.code, "INVALID_STATE");
    const late = await connect("player");
    clients.push(late);
    const lateJoin = await late.ack("player:join", { pin: game.pin, nickname: uniqueNickname("Late") });
    assert.equal(lateJoin.error?.code, "GAME_STARTED");
  });

  it("termine la question sur host:skip puis refuse les réponses tardives", async () => {
    const game = await createGame(cookie, QUIZ.slice(0, 2));
    const host = await openHost(game.id);
    const dave = await player(game.pin, "Dave");
    const erin = await player(game.pin, "Erin");
    await host.ack("host:start");
    const q1 = await dave.waitFor<PublicQuestion>("question:start");

    await dave.ack("answer:submit", { questionId: q1.questionId, choice: [2] });
    assert.equal((await host.ack("host:skip")).ok, true);
    const end = await erin.waitFor<{ reason: string }>("question:end");
    assert.equal(end.reason, "skipped");
    const erinResult = await erin.waitFor<AnswerResult>("answer:result");
    assert.deepEqual([erinResult.correct, erinResult.points, erinResult.rank], [false, 0, 2]);

    const lateAnswer = await erin.ack("answer:submit", { questionId: q1.questionId, choice: [2] });
    assert.equal(lateAnswer.error?.code, "QUESTION_CLOSED");
  });

  it("clôt la question quand l'exclusion d'un joueur laisse tous les autres avoir répondu", async () => {
    const game = await createGame(cookie, QUIZ.slice(0, 2));
    const host = await openHost(game.id);
    const frank = await player(game.pin, "Frank");
    const gina = await player(game.pin, "Gina");
    await host.ack("host:start");
    const q1 = await frank.waitFor<PublicQuestion>("question:start");

    await frank.ack("answer:submit", { questionId: q1.questionId, choice: [2] });
    assert.deepEqual(await host.ack("host:kick", { playerId: gina.playerId }), { ok: true, kicked: true });
    const end = await frank.waitFor<{ reason: string }>("question:end");
    assert.equal(end.reason, "all-answered");
    const result = await frank.waitFor<AnswerResult>("answer:result");
    assert.deepEqual([result.correct, result.rank], [true, 1]);
  });

  it("restaure l'écran courant quand l'animateur rouvre la partie", async () => {
    const game = await createGame(cookie, QUIZ.slice(0, 2));
    const host = await openHost(game.id);
    const hank = await player(game.pin, "Hank");
    await host.ack("host:start");
    const q1 = await hank.waitFor<PublicQuestion>("question:start");
    await hank.ack("answer:submit", { questionId: q1.questionId, choice: [1] });
    await hank.waitFor("question:reveal");

    const reopened = await connect("host", cookie);
    clients.push(reopened);
    const opened = await reopened.ack<{
      game: { state: string };
      screen: { event: string; question?: { questionId: string } };
    }>("host:open", { gameId: game.id });
    assert.equal(opened.game.state, "REVEAL");
    assert.equal(opened.screen.event, "question:reveal");
    assert.equal(opened.screen.question?.questionId, q1.questionId);
  });
});
