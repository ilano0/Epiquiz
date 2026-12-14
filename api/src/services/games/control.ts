import { toPublicQuestion, TOP_SIZE } from "../../game/engine.js";
import type { GameContext } from "./context.js";
import { toGame } from "./emissions.js";
import { GameError } from "./errors.js";
import type { Rounds } from "./rounds.js";
import type { Emission, PauseReason, TimerEmissions } from "./types.js";

const TIMER_BATCH = 20;

export function createControlActions(
  { games, liveGames, requireLiveGame, requireQuestion, standings }: GameContext,
  { openQuestion, closeQuestion, finish }: Rounds,
) {
  return {
    async start(pin: string): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state !== "LOBBY") {
        throw new GameError("INVALID_STATE");
      }
      const players = await liveGames.listPlayers(pin);
      if (players.length === 0) {
        throw new GameError("NO_PLAYERS");
      }
      await liveGames.initScores(
        pin,
        players.map((player) => player.playerId),
      );
      const emissions = await openQuestion(game, 0, "LOBBY");
      await games.markRunning(game.gameId);
      return [toGame("game:started", { totalQuestions: game.totalQuestions }), ...emissions];
    },
    async skip(pin: string): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state !== "QUESTION") {
        throw new GameError("INVALID_STATE");
      }
      const emissions = await closeQuestion(pin, game.questionIndex, "skipped");
      if (emissions.length === 0) {
        throw new GameError("INVALID_STATE");
      }
      return emissions;
    },
    async pause(pin: string, reason: PauseReason): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state !== "QUESTION") {
        throw new GameError("INVALID_STATE");
      }
      const now = Date.now();
      const remainingMs = Math.max(0, game.endsAt - now);
      const moved = await liveGames.transition(
        pin,
        "QUESTION",
        game.questionIndex,
        { state: "PAUSED", remainingMs },
        { index: game.questionIndex, dueAt: null },
      );
      if (!moved) {
        throw new GameError("INVALID_STATE");
      }
      const snapshot = await requireQuestion(game, game.questionIndex);
      const payload = { reason, remainingMs };
      await liveGames.setScreen(pin, {
        event: "game:paused",
        payload,
        question: toPublicQuestion(snapshot, game.questionIndex, game.totalQuestions, game.startsAt, now),
      });
      return [toGame("game:paused", payload)];
    },
    async resume(pin: string): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state !== "PAUSED") {
        throw new GameError("INVALID_STATE");
      }
      const now = Date.now();
      const startsAt = now - (game.durationMs - game.remainingMs);
      const endsAt = now + game.remainingMs;
      const moved = await liveGames.transition(
        pin,
        "PAUSED",
        game.questionIndex,
        { state: "QUESTION", startsAt, endsAt, remainingMs: 0 },
        { index: game.questionIndex, dueAt: endsAt },
      );
      if (!moved) {
        throw new GameError("INVALID_STATE");
      }
      const snapshot = await requireQuestion(game, game.questionIndex);
      await liveGames.setScreen(pin, {
        event: "question:start",
        payload: toPublicQuestion(snapshot, game.questionIndex, game.totalQuestions, startsAt, now),
      });
      return [toGame("game:resumed", { endsAt, serverTime: now })];
    },
    async end(pin: string): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state === "FINISHED") {
        throw new GameError("INVALID_STATE");
      }
      return finish(game, game.state);
    },
    async next(pin: string): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state === "REVEAL") {
        if (game.questionIndex >= game.totalQuestions - 1) {
          return finish(game, "REVEAL");
        }
        if (game.mode === "tournament") {
          const standing = await standings(game);
          if ((standing.survivors ?? 0) <= 1) {
            return finish(game, "REVEAL");
          }
        }
        if (!(await liveGames.transition(pin, "REVEAL", game.questionIndex, { state: "LEADERBOARD" }))) {
          throw new GameError("INVALID_STATE");
        }
        const current = await standings(game);
        const payload = {
          top: current.ranked.slice(0, TOP_SIZE),
          ...(current.teams ? { teams: current.teams } : {}),
          ...(current.survivors !== null ? { survivors: current.survivors } : {}),
        };
        await liveGames.setScreen(pin, { event: "leaderboard:top", payload });
        return [toGame("leaderboard:top", payload)];
      }
      if (game.state === "LEADERBOARD") {
        return openQuestion(game, game.questionIndex + 1, "LEADERBOARD");
      }
      throw new GameError("INVALID_STATE");
    },
    async processDueTimers(): Promise<TimerEmissions[]> {
      const due = await liveGames.popDueTimers(Date.now(), TIMER_BATCH);
      const processed: TimerEmissions[] = [];
      for (const { pin, index } of due) {
        try {
          const emissions = await closeQuestion(pin, index, "timeout");
          if (emissions.length > 0) {
            processed.push({ pin, emissions });
          }
        } catch (err) {
          if (!(err instanceof GameError)) {
            console.error("Clôture de question impossible", err);
          }
        }
      }
      return processed;
    },
  };
}
