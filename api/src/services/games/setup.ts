import { randomInt, randomUUID } from "node:crypto";
import { MAX_TEAMS, MIN_TEAMS, TEAM_NAMES, type Team } from "../../game/engine.js";
import type { LiveGame } from "../../repositories/gameState.js";
import { PinConflictError } from "../../repositories/games.js";
import { NotFoundError } from "../quizzes.js";
import type { GameContext } from "./context.js";
import { toLobby } from "./emissions.js";
import { EmptyQuizError, GameError } from "./errors.js";
import type { CreatedGame, CreateGameOptions, GameMode, HostView } from "./types.js";

const PIN_ATTEMPTS = 20;

function generatePin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function createSetupActions({ games, liveGames, quizzes, requireLiveGame }: GameContext) {
  return {
    async create(hostId: string, quizId: string, options: CreateGameOptions = {}): Promise<CreatedGame> {
      const mode: GameMode = options.mode ?? "classic";
      const teamCount = Math.min(Math.max(options.teamCount ?? MIN_TEAMS, MIN_TEAMS), MAX_TEAMS);
      const quiz = await quizzes.get(quizId, hostId);
      if (!quiz) {
        throw new NotFoundError();
      }
      if (quiz.questions.length === 0) {
        throw new EmptyQuizError();
      }
      const teams: Team[] =
        mode === "team"
          ? TEAM_NAMES.slice(0, teamCount).map((name, position) => ({
              id: randomUUID(),
              name: `Équipe ${name}`,
              position,
            }))
          : [];

      for (let attempt = 0; attempt < PIN_ATTEMPTS; attempt++) {
        const pin = generatePin();
        const gameId = randomUUID();
        if (!(await liveGames.reservePin(pin, gameId))) {
          continue;
        }
        try {
          await games.create({ id: gameId, quizId, hostId, pin, mode, teams, questions: quiz.questions });
        } catch (err) {
          await liveGames.releasePin(pin);
          if (err instanceof PinConflictError) {
            continue;
          }
          throw err;
        }
        const live: LiveGame = {
          pin,
          gameId,
          hostId,
          quizId,
          title: quiz.title,
          mode,
          state: "LOBBY",
          questionIndex: -1,
          totalQuestions: quiz.questions.length,
          createdAt: Date.now(),
          questionId: null,
          questionType: null,
          optionCount: 0,
          startsAt: 0,
          endsAt: 0,
          durationMs: 0,
          remainingMs: 0,
        };
        await liveGames.createGame(live, teams);
        return {
          id: gameId,
          pin,
          quizId,
          title: quiz.title,
          totalQuestions: live.totalQuestions,
          state: live.state,
          mode,
          teams,
        };
      }
      throw new Error("Impossible d'attribuer un PIN libre");
    },
    async checkPin(pin: string): Promise<{ pin: string; state: LiveGame["state"] }> {
      const game = await requireLiveGame(pin);
      if (game.state !== "LOBBY") {
        throw new GameError("GAME_STARTED");
      }
      return { pin, state: game.state };
    },
    async openAsHost(hostId: string, gameId: string): Promise<HostView> {
      const record = await games.findActive(gameId, hostId);
      if (!record) {
        throw new GameError("GAME_NOT_FOUND");
      }
      const live = await liveGames.getGame(record.pin);
      if (!live || live.gameId !== record.id) {
        throw new GameError("GAME_NOT_FOUND");
      }
      const teams = live.mode === "team" ? await liveGames.getTeams(live.pin) : [];
      return {
        game: {
          id: live.gameId,
          pin: live.pin,
          quizId: live.quizId,
          title: live.title,
          totalQuestions: live.totalQuestions,
          state: live.state,
          mode: live.mode as GameMode,
          teams,
        },
        lobby: toLobby(await liveGames.listPlayers(live.pin), teams),
        screen: live.state === "LOBBY" ? null : await liveGames.getScreen(live.pin),
        progress:
          (live.state === "QUESTION" || live.state === "PAUSED") && live.questionId
            ? { questionId: live.questionId, ...(await liveGames.answerProgress(live.pin, live.questionIndex)) }
            : null,
        serverTime: Date.now(),
      };
    },
  };
}
