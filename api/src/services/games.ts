import { randomInt, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import { isNicknameForbidden, isNicknameValid, nicknameKey, normalizeNickname } from "../game/nickname.js";
import { GAME_TTL_S, type GameStateRepository, type LiveGame, type LivePlayer } from "../repositories/gameState.js";
import { PinConflictError, type GameRepository } from "../repositories/games.js";
import type { QuizRepository } from "../repositories/quizzes.js";
import { NotFoundError } from "./quizzes.js";

export const GAME_ERROR_CODES = [
  "GAME_NOT_FOUND",
  "GAME_STARTED",
  "NICKNAME_TAKEN",
  "NICKNAME_FORBIDDEN",
  "INVALID_TOKEN",
  "RATE_LIMITED",
  "FORBIDDEN",
  "INVALID_STATE",
  "VALIDATION_ERROR",
] as const;
export type GameErrorCode = (typeof GAME_ERROR_CODES)[number];

export class GameError extends Error {
  readonly code: GameErrorCode;

  constructor(code: GameErrorCode) {
    super(code);
    this.code = code;
  }
}

export class EmptyQuizError extends Error {
  constructor() {
    super("quiz_empty");
  }
}

export interface CreatedGame {
  id: string;
  pin: string;
  quizId: string;
  title: string;
  totalQuestions: number;
  state: LiveGame["state"];
}

export interface LobbySnapshot {
  count: number;
  players: { playerId: string; nickname: string }[];
}

export interface JoinedPlayer {
  playerId: string;
  playerToken: string;
  nickname: string;
}

const PIN_ATTEMPTS = 20;

function generatePin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function toLobby(players: LivePlayer[]): LobbySnapshot {
  return {
    count: players.length,
    players: players.map(({ playerId, nickname }) => ({ playerId, nickname })),
  };
}

interface GameServiceDeps {
  games: GameRepository;
  liveGames: GameStateRepository;
  quizzes: QuizRepository;
  jwtSecret: string;
}

export function createGameService({ games, liveGames, quizzes, jwtSecret }: GameServiceDeps) {
  const key = new TextEncoder().encode(jwtSecret);

  async function requireLiveGame(pin: string): Promise<LiveGame> {
    const game = await liveGames.getGame(pin);
    if (!game) {
      throw new GameError("GAME_NOT_FOUND");
    }
    return game;
  }

  return {
    async create(hostId: string, quizId: string): Promise<CreatedGame> {
      const quiz = await quizzes.get(quizId, hostId);
      if (!quiz) {
        throw new NotFoundError();
      }
      if (quiz.questions.length === 0) {
        throw new EmptyQuizError();
      }

      for (let attempt = 0; attempt < PIN_ATTEMPTS; attempt++) {
        const pin = generatePin();
        const gameId = randomUUID();
        if (!(await liveGames.reservePin(pin, gameId))) {
          continue;
        }
        try {
          await games.create({ id: gameId, quizId, hostId, pin, questions: quiz.questions });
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
          mode: "classic",
          state: "LOBBY",
          questionIndex: -1,
          totalQuestions: quiz.questions.length,
          createdAt: Date.now(),
        };
        await liveGames.createGame(live);
        return { id: gameId, pin, quizId, title: quiz.title, totalQuestions: live.totalQuestions, state: live.state };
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

    async openAsHost(hostId: string, gameId: string): Promise<{ game: CreatedGame; lobby: LobbySnapshot }> {
      const record = await games.findActive(gameId, hostId);
      if (!record) {
        throw new GameError("GAME_NOT_FOUND");
      }
      const live = await liveGames.getGame(record.pin);
      if (!live || live.gameId !== record.id) {
        throw new GameError("GAME_NOT_FOUND");
      }
      return {
        game: {
          id: live.gameId,
          pin: live.pin,
          quizId: live.quizId,
          title: live.title,
          totalQuestions: live.totalQuestions,
          state: live.state,
        },
        lobby: toLobby(await liveGames.listPlayers(live.pin)),
      };
    },

    async join(pin: string, rawNickname: string): Promise<JoinedPlayer> {
      const nickname = normalizeNickname(rawNickname);
      if (!isNicknameValid(nickname)) {
        throw new GameError("VALIDATION_ERROR");
      }
      if (isNicknameForbidden(nickname)) {
        throw new GameError("NICKNAME_FORBIDDEN");
      }
      const player: LivePlayer = { playerId: randomUUID(), nickname, joinedAt: Date.now() };
      const result = await liveGames.addPlayer(pin, player, nicknameKey(nickname));
      if (result !== "OK") {
        throw new GameError(result);
      }
      const playerToken = await new SignJWT({ pin })
        .setProtectedHeader({ alg: "HS256" })
        .setSubject(player.playerId)
        .setAudience("epiquiz:player")
        .setIssuedAt()
        .setExpirationTime(`${GAME_TTL_S}s`)
        .sign(key);
      return { playerId: player.playerId, playerToken, nickname };
    },

    async kick(pin: string, playerId: string): Promise<boolean> {
      const game = await requireLiveGame(pin);
      if (game.state === "FINISHED") {
        throw new GameError("INVALID_STATE");
      }
      const player = await liveGames.getPlayer(pin, playerId);
      if (!player) {
        return false;
      }
      return liveGames.removePlayer(pin, playerId, nicknameKey(player.nickname));
    },

    async lobby(pin: string): Promise<LobbySnapshot> {
      return toLobby(await liveGames.listPlayers(pin));
    },
  };
}

export type GameService = ReturnType<typeof createGameService>;
