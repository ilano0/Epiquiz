import {
  choiceOptionCount,
  correctIndices,
  distribution,
  isAnswerCorrect,
  PODIUM_SIZE,
  scoreAnswer,
  toPublicQuestion,
  type Choice,
  type RankedPlayer,
} from "../../game/engine.js";
import type { AnswerResult, GameStateName, LiveGame, ScoredPlayer } from "../../repositories/gameState.js";
import type { FinalAnswer } from "../../repositories/games.js";
import type { GameContext } from "./context.js";
import { parseAnswer, toGame, toHost, toPlayer } from "./emissions.js";
import { GameError } from "./errors.js";
import type { CloseReason, Emission, StoredAnswer } from "./types.js";

export function createRounds({ games, liveGames, requireLiveGame, requireQuestion, standings, answerResult }: GameContext) {
  async function openQuestion(game: LiveGame, index: number, from: GameStateName): Promise<Emission[]> {
    const snapshot = await requireQuestion(game, index);
    const now = Date.now();
    const question = toPublicQuestion(snapshot, index, game.totalQuestions, now, now);
    const moved = await liveGames.transition(
      game.pin,
      from,
      from === "LOBBY" ? null : game.questionIndex,
      {
        state: "QUESTION",
        questionIndex: index,
        questionId: snapshot.id,
        questionType: snapshot.type,
        optionCount: choiceOptionCount(snapshot),
        startsAt: question.startsAt,
        endsAt: question.endsAt,
        durationMs: question.durationMs,
        remainingMs: 0,
      },
      { index, dueAt: question.endsAt },
    );
    if (!moved) {
      throw new GameError("INVALID_STATE");
    }
    await liveGames.setScreen(game.pin, { event: "question:start", payload: question });
    const { total } = await liveGames.answerProgress(game.pin, index);
    return [
      toGame("question:start", question),
      toHost("answer:count", { questionId: snapshot.id, answered: 0, total }),
    ];
  }

  async function closeQuestion(pin: string, index: number, reason: CloseReason): Promise<Emission[]> {
    const game = await requireLiveGame(pin);
    if (game.state !== "QUESTION" || game.questionIndex !== index) {
      return [];
    }
    if (reason === "timeout" && Date.now() < game.endsAt) {
      return [];
    }
    if (!(await liveGames.transition(pin, "QUESTION", index, { state: "REVEAL" }, { index, dueAt: null }))) {
      return [];
    }
    const snapshot = await requireQuestion(game, index);
    const tournament = game.mode === "tournament";
    const [answers, allPlayers, previousStreaks, alreadyEliminated] = await Promise.all([
      liveGames.getAnswers(pin, index),
      liveGames.listPlayers(pin),
      liveGames.getStreaks(pin),
      tournament ? liveGames.getEliminated(pin) : Promise.resolve(new Map<string, number>()),
    ]);
    const players = allPlayers.filter(({ playerId }) => !alreadyEliminated.has(playerId));

    const choices: Choice[] = [];
    const results: AnswerResult[] = players.map(({ playerId }) => {
      const stored = parseAnswer(answers[playerId]);
      const correct = stored.choice !== null && isAnswerCorrect(snapshot, stored.choice);
      const streak = correct ? (previousStreaks.get(playerId) ?? 0) + 1 : 0;
      const points = scoreAnswer(snapshot, correct, stored.responseMs ?? 0, previousStreaks.get(playerId) ?? 0);
      if (stored.choice !== null) choices.push(stored.choice);
      return { playerId, record: JSON.stringify({ ...stored, correct, points, streak }), correct, points };
    });
    await liveGames.saveResults(pin, index, results);

    let eliminatedNow: string[] = [];
    if (tournament) {
      const failed = results.filter((result) => !result.correct).map((result) => result.playerId);
      if (failed.length < results.length) {
        eliminatedNow = failed;
        await liveGames.eliminate(pin, failed, index);
      }
    }
    const current = await standings(game);

    const reveal = {
      questionId: snapshot.id,
      correct: correctIndices(snapshot),
      ...(snapshot.type === "text" ? { accepted: snapshot.options.map((option) => option.text) } : {}),
      distribution: distribution(snapshot, choices),
      answered: choices.length,
      total: players.length,
      ...(tournament
        ? {
            tournament: {
              eliminated: eliminatedNow.map(
                (playerId) => allPlayers.find((player) => player.playerId === playerId)?.nickname ?? "",
              ),
              survivors: current.survivors ?? 0,
              ended: index >= game.totalQuestions - 1 || (current.survivors ?? 0) <= 1,
            },
          }
        : {}),
    };
    await liveGames.setScreen(pin, {
      event: "question:reveal",
      payload: reveal,
      question: toPublicQuestion(snapshot, index, game.totalQuestions, game.startsAt, Date.now()),
    });

    return [
      toGame("question:end", { questionId: snapshot.id, reason }),
      toGame("question:reveal", reveal),
      ...results.map((result) =>
        toPlayer(
          result.playerId,
          "answer:result",
          answerResult(snapshot.id, result.playerId, JSON.parse(result.record) as StoredAnswer, current),
        ),
      ),
    ];
  }

  async function persistFinished(game: LiveGame, scored: ScoredPlayer[], ranked: RankedPlayer[]): Promise<void> {
    const rankOf = new Map(ranked.map((entry) => [entry.playerId, entry.rank]));
    const present = new Set(scored.map((player) => player.playerId));
    const lastScored = game.state === "QUESTION" || game.state === "PAUSED" ? game.questionIndex - 1 : game.questionIndex;
    const answers: FinalAnswer[] = [];
    for (let index = 0; index <= lastScored; index++) {
      const records = await liveGames.getAnswers(game.pin, index);
      for (const [playerId, raw] of Object.entries(records)) {
        const stored = parseAnswer(raw);
        if (!present.has(playerId) || stored.choice === null || stored.correct === undefined) continue;
        answers.push({
          playerId,
          position: index,
          choice: stored.choice,
          isCorrect: stored.correct,
          responseMs: Math.round(stored.responseMs ?? 0),
          points: stored.points ?? 0,
          streak: stored.streak ?? 0,
        });
      }
    }
    await games.finish(
      game.gameId,
      scored.map((player) => ({
        id: player.playerId,
        teamId: player.teamId,
        nickname: player.nickname,
        joinedAt: player.joinedAt,
        score: player.score,
        rank: rankOf.get(player.playerId) ?? ranked.length,
      })),
      answers,
    );
  }

  async function finish(game: LiveGame, from: GameStateName): Promise<Emission[]> {
    const moved = await liveGames.transition(
      game.pin,
      from,
      game.questionIndex,
      { state: "FINISHED" },
      { index: game.questionIndex, dueAt: null },
    );
    if (!moved) {
      throw new GameError("INVALID_STATE");
    }
    const scored = await liveGames.scoredPlayers(game.pin);
    const current = await standings(game, scored);
    const payload = {
      ranking: current.ranked,
      podium: current.ranked.filter((entry) => entry.rank <= PODIUM_SIZE),
      ...(current.teams ? { teams: current.teams } : {}),
    };
    await liveGames.setScreen(game.pin, { event: "game:finished", payload });
    try {
      await persistFinished(game, scored, current.ranked);
    } catch (err) {
      console.error("Persistance de la partie impossible", err);
    }
    return [toGame("game:finished", payload)];
  }

  return { openQuestion, closeQuestion, finish };
}

export type Rounds = ReturnType<typeof createRounds>;
