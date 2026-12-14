import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Question } from "../repositories/quizzes.js";
import { createGameStateRepository } from "../repositories/gameState.js";
import { connectRedis, type RedisClient } from "../repositories/redis.js";
import { createGameService, GameError, type Emission, type GameMode } from "./games.js";

const REDIS_URL = process.env.REDIS_URL;

function question(id: string, correct: number): Question {
  return {
    id,
    type: "single",
    text: id,
    mediaKey: null,
    durationS: 20,
    points: 1000,
    options: [0, 1].map((index) => ({ text: `Option ${index}`, mediaKey: null, isCorrect: index === correct })),
  } as unknown as Question;
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 25));

function events(emissions: Emission[], name: string): any[] {
  return emissions.filter((emission) => emission.event === name).map((emission) => emission.payload);
}

function toPlayer(emissions: Emission[], playerId: string, name: string): any {
  return emissions.find(
    (emission) => emission.event === name && emission.to.kind === "player" && emission.to.playerId === playerId,
  )?.payload;
}

describe.skipIf(!REDIS_URL)("service de partie (Redis)", () => {
  let redis: RedisClient;
  const pins: string[] = [];
  const finished: { nickname: string; rank: number }[][] = [];

  beforeAll(async () => {
    redis = await connectRedis(REDIS_URL!);
  });

  afterAll(async () => {
    for (const pin of pins) {
      const keys = await redis.keys(`game:${pin}*`);
      await redis.del([...keys, `pin:${pin}`]);
    }
    await redis.del("game:timers");
    await redis.quit();
  });

  function setup(questionCount = 3) {
    const questions = Array.from({ length: questionCount }, (_unused, index) => question(`q${index}`, 0));
    const service = createGameService({
      games: {
        create: async () => ({}),
        getQuestion: async (_gameId: string, position: number) => questions[position] ?? null,
        markRunning: async () => undefined,
        finish: async (_gameId: string, players: { nickname: string; rank: number }[]) => {
          finished.push(players);
        },
      } as never,
      liveGames: createGameStateRepository(redis),
      quizzes: { get: async () => ({ title: "Quiz", questions }) } as never,
      jwtSecret: "s".repeat(32),
    });
    return { service, questions };
  }

  async function start(mode: GameMode, nicknames: string[], questionCount = 3, teamCount = 2) {
    const { service } = setup(questionCount);
    const game = await service.create("host", "quiz", { mode, teamCount });
    pins.push(game.pin);
    const ids: string[] = [];
    for (const nickname of nicknames) {
      ids.push((await service.join(game.pin, nickname)).playerId);
    }
    return { service, game, ids };
  }

  it("refuse un pseudo déjà pris et une partie déjà commencée", async () => {
    const { service, game } = await start("classic", ["Alice"]);
    await expect(service.join(game.pin, "alice")).rejects.toMatchObject({ code: "NICKNAME_TAKEN" });
    await service.start(game.pin);
    await expect(service.join(game.pin, "Bob")).rejects.toMatchObject({ code: "GAME_STARTED" });
  });

  it("refuse de démarrer sans joueur", async () => {
    const { service } = setup();
    const game = await service.create("host", "quiz");
    pins.push(game.pin);
    await expect(service.start(game.pin)).rejects.toMatchObject({ code: "NO_PLAYERS" });
  });

  it("répartit les joueurs équitablement entre les équipes", async () => {
    const { service, game } = await start("team", ["A1", "B1", "C1", "D1", "E1"], 3, 2);
    const lobby = await service.lobby(game.pin);
    const sizes = game.teams.map((team) => lobby.players.filter((player) => player.teamId === team.id).length);
    expect(sizes.sort()).toEqual([2, 3]);
  });

  it("clôt la question quand tout le monde a répondu et classe les joueurs", async () => {
    const { service, game, ids } = await start("classic", ["Alice", "Bob"]);
    const [alice, bob] = ids as [string, string];
    await service.start(game.pin);
    await service.submitAnswer(game.pin, alice, "q0", [0]);
    await expect(service.submitAnswer(game.pin, alice, "q0", [0])).rejects.toMatchObject({ code: "ALREADY_ANSWERED" });
    await expect(service.submitAnswer(game.pin, bob, "q0", [7])).rejects.toMatchObject({ code: "INVALID_CHOICE" });
    const emissions = await service.submitAnswer(game.pin, bob, "q0", [1]);
    expect(events(emissions, "question:reveal")).toHaveLength(1);
    expect(toPlayer(emissions, alice, "answer:result")).toMatchObject({ correct: true, rank: 1, eliminated: false });
    expect(toPlayer(emissions, bob, "answer:result")).toMatchObject({ correct: false, points: 0, rank: 2 });
  });

  it("refuse une réponse à une autre question ou après la fin", async () => {
    const { service, game, ids } = await start("classic", ["Alice"]);
    await service.start(game.pin);
    await expect(service.submitAnswer(game.pin, ids[0]!, "autre", [0])).rejects.toMatchObject({
      code: "QUESTION_CLOSED",
    });
    await service.skip(game.pin);
    await expect(service.submitAnswer(game.pin, ids[0]!, "q0", [0])).rejects.toBeInstanceOf(GameError);
  });

  it("clôt la question quand le dernier joueur manquant est exclu", async () => {
    const { service, game, ids } = await start("classic", ["Alice", "Bob"]);
    await service.start(game.pin);
    await service.submitAnswer(game.pin, ids[0]!, "q0", [0]);
    const { kicked, emissions } = await service.kick(game.pin, ids[1]!);
    expect(kicked).toBe(true);
    expect(events(emissions, "question:reveal")).toHaveLength(1);
  });

  it("fige le chronomètre en pause et le relance à la reprise", async () => {
    const { service, game, ids } = await start("classic", ["Alice"]);
    await service.start(game.pin);
    const paused = await service.pause(game.pin, "host");
    expect(events(paused, "game:paused")[0].remainingMs).toBeGreaterThan(0);
    await expect(service.submitAnswer(game.pin, ids[0]!, "q0", [0])).rejects.toMatchObject({ code: "QUESTION_CLOSED" });
    const resumed = await service.resume(game.pin);
    expect(events(resumed, "game:resumed")).toHaveLength(1);
    await service.submitAnswer(game.pin, ids[0]!, "q0", [0]);
  });

  it("reconstruit l'état d'un joueur à la reconnexion", async () => {
    const { service, game } = await start("classic", ["Alice"]);
    const joined = await service.join(game.pin, "Zoé");
    await service.start(game.pin);
    const { state } = await service.rejoin(game.pin, joined.playerToken);
    expect(state).toMatchObject({ nickname: "Zoé", state: "QUESTION", answered: false });
    await expect(service.rejoin(game.pin, "jeton-invalide")).rejects.toMatchObject({ code: "INVALID_TOKEN" });
  });

  describe("mode tournoi", () => {
    it("élimine une mauvaise réponse et interdit ensuite de répondre", async () => {
      const { service, game, ids } = await start("tournament", ["Alice", "Bob", "Carol"]);
      const [alice, bob, carol] = ids as [string, string, string];
      await service.start(game.pin);
      await service.submitAnswer(game.pin, alice, "q0", [0]);
      await service.submitAnswer(game.pin, carol, "q0", [0]);
      const emissions = await service.submitAnswer(game.pin, bob, "q0", [1]);
      expect(events(emissions, "question:reveal")[0].tournament).toEqual({
        eliminated: ["Bob"],
        survivors: 2,
        ended: false,
      });
      expect(toPlayer(emissions, bob, "answer:result")).toMatchObject({ eliminated: true, survivors: 2 });

      await service.next(game.pin);
      await service.next(game.pin);
      await expect(service.submitAnswer(game.pin, bob, "q1", [0])).rejects.toMatchObject({ code: "ELIMINATED" });
      await service.submitAnswer(game.pin, alice, "q1", [0]);
      const closing = await service.submitAnswer(game.pin, carol, "q1", [0]);
      expect(events(closing, "question:reveal")).toHaveLength(1);
      expect(toPlayer(closing, bob, "answer:result")).toBeUndefined();
    });

    it("élimine un joueur qui n'a pas répondu", async () => {
      const { service, game, ids } = await start("tournament", ["Alice", "Bob"]);
      await service.start(game.pin);
      await service.submitAnswer(game.pin, ids[0]!, "q0", [0]);
      const emissions = await service.skip(game.pin);
      expect(events(emissions, "question:reveal")[0].tournament.eliminated).toEqual(["Bob"]);
    });

    it("n'élimine personne quand tous les joueurs en lice se trompent", async () => {
      const { service, game, ids } = await start("tournament", ["Alice", "Bob"]);
      await service.start(game.pin);
      await service.submitAnswer(game.pin, ids[0]!, "q0", [1]);
      const emissions = await service.submitAnswer(game.pin, ids[1]!, "q0", [1]);
      expect(events(emissions, "question:reveal")[0].tournament).toMatchObject({ eliminated: [], survivors: 2 });
    });

    it("termine la partie dès qu'il reste un seul joueur en lice", async () => {
      const { service, game, ids } = await start("tournament", ["Alice", "Bob"], 5);
      await service.start(game.pin);
      await service.submitAnswer(game.pin, ids[0]!, "q0", [0]);
      const reveal = await service.submitAnswer(game.pin, ids[1]!, "q0", [1]);
      expect(events(reveal, "question:reveal")[0].tournament.ended).toBe(true);
      const result = await service.next(game.pin);
      const [finalState] = events(result, "game:finished");
      expect(finalState.ranking.map((entry: { nickname: string }) => entry.nickname)).toEqual(["Alice", "Bob"]);
      expect(finalState.ranking[1].eliminated).toBe(true);
    });

    it("départage les survivants de la dernière question par la rapidité", async () => {
      const { service, game, ids } = await start("tournament", ["Alice", "Bob", "Carol"], 2);
      const [alice, bob, carol] = ids as [string, string, string];
      await service.start(game.pin);
      await service.submitAnswer(game.pin, alice, "q0", [0]);
      await service.submitAnswer(game.pin, bob, "q0", [0]);
      await service.submitAnswer(game.pin, carol, "q0", [0]);
      await service.next(game.pin);
      await service.next(game.pin);
      await service.submitAnswer(game.pin, carol, "q1", [0]);
      await pause();
      await service.submitAnswer(game.pin, alice, "q1", [0]);
      await pause();
      const reveal = await service.submitAnswer(game.pin, bob, "q1", [0]);
      expect(events(reveal, "question:reveal")[0].tournament.ended).toBe(true);
      const result = await service.next(game.pin);
      const [finalState] = events(result, "game:finished");
      expect(finalState.ranking.map((entry: { nickname: string }) => entry.nickname)).toEqual([
        "Carol",
        "Alice",
        "Bob",
      ]);
      expect(finalState.podium).toHaveLength(3);
      expect(finished.at(-1)?.find((player) => player.nickname === "Carol")?.rank).toBe(1);
    });
  });
});
