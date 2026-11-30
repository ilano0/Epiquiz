import { randomInt, randomUUID } from "node:crypto";
import { SignJWT } from "jose";
import {
  correctIndices,
  distribution,
  isAnswerCorrect,
  isChoiceValid,
  PODIUM_SIZE,
  rankPlayers,
  scoreAnswer,
  choiceOptionCount,
  toPublicQuestion,
  TOP_SIZE,
  type Choice,
  type QuestionSnapshot,
  type RankedPlayer,
} from "../game/engine.js";
import { isNicknameForbidden, isNicknameValid, nicknameKey, normalizeNickname } from "../game/nickname.js";
import {
  GAME_TTL_S,
  type AnswerResult,
  type GameStateName,
  type GameStateRepository,
  type LiveGame,
  type LivePlayer,
  type Screen,
} from "../repositories/gameState.js";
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
  "NO_PLAYERS",
  "QUESTION_CLOSED",
  "ALREADY_ANSWERED",
  "INVALID_CHOICE",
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

export type EmissionTarget = { kind: "game" } | { kind: "host" } | { kind: "player"; playerId: string };

export interface Emission {
  to: EmissionTarget;
  event: string;
  payload: unknown;
}

export interface HostView {
  game: CreatedGame;
  lobby: LobbySnapshot;
  screen: Screen | null;
  progress: { questionId: string; answered: number; total: number } | null;
}

interface StoredAnswer {
  choice: Choice | null;
  answeredAt?: number;
  responseMs?: number;
}

const PIN_ATTEMPTS = 20;

function toGame(event: string, payload: unknown): Emission {
  return { to: { kind: "game" }, event, payload };
}

function toHost(event: string, payload: unknown): Emission {
  return { to: { kind: "host" }, event, payload };
}

function toPlayer(playerId: string, event: string, payload: unknown): Emission {
  return { to: { kind: "player", playerId }, event, payload };
}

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

  async function requireQuestion(game: LiveGame, index: number): Promise<QuestionSnapshot> {
    const snapshot = await games.getQuestion(game.gameId, index);
    if (!snapshot) {
      throw new GameError("INVALID_STATE");
    }
    return snapshot;
  }

  async function ranking(pin: string): Promise<RankedPlayer[]> {
    return rankPlayers(await liveGames.scoredPlayers(pin));
  }

  async function openQuestion(game: LiveGame, index: number, from: GameStateName): Promise<Emission[]> {
    const snapshot = await requireQuestion(game, index);
    const now = Date.now();
    const question = toPublicQuestion(snapshot, index, game.totalQuestions, now, now);
    const moved = await liveGames.transition(game.pin, from, from === "LOBBY" ? null : game.questionIndex, {
      state: "QUESTION",
      questionIndex: index,
      questionId: snapshot.id,
      questionType: snapshot.type,
      optionCount: choiceOptionCount(snapshot),
      startsAt: question.startsAt,
      endsAt: question.endsAt,
    });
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

  async function closeQuestion(pin: string, index: number, reason: "all-answered" | "skipped"): Promise<Emission[]> {
    const game = await requireLiveGame(pin);
    if (game.state !== "QUESTION" || game.questionIndex !== index) {
      return [];
    }
    if (!(await liveGames.transition(pin, "QUESTION", index, { state: "REVEAL" }))) {
      return [];
    }
    const snapshot = await requireQuestion(game, index);
    const [answers, players] = await Promise.all([liveGames.getAnswers(pin, index), liveGames.listPlayers(pin)]);

    const choices: Choice[] = [];
    const results: AnswerResult[] = players.map(({ playerId }) => {
      const raw = answers[playerId];
      const stored: StoredAnswer = raw ? (JSON.parse(raw) as StoredAnswer) : { choice: null };
      const correct = stored.choice !== null && isAnswerCorrect(snapshot, stored.choice);
      const points = scoreAnswer(snapshot, correct);
      if (stored.choice !== null) choices.push(stored.choice);
      return { playerId, record: JSON.stringify({ ...stored, correct, points }), correct, points };
    });
    const streaks = await liveGames.saveResults(pin, index, results);
    const ranked = await ranking(pin);
    const byPlayer = new Map(ranked.map((entry) => [entry.playerId, entry]));

    const reveal = {
      questionId: snapshot.id,
      correct: correctIndices(snapshot),
      ...(snapshot.type === "text" ? { accepted: snapshot.options.map((option) => option.text) } : {}),
      distribution: distribution(snapshot, choices),
      answered: choices.length,
      total: players.length,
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
        toPlayer(result.playerId, "answer:result", {
          questionId: snapshot.id,
          correct: result.correct,
          points: result.points,
          streak: streaks.get(result.playerId) ?? 0,
          total: byPlayer.get(result.playerId)?.score ?? 0,
          rank: byPlayer.get(result.playerId)?.rank ?? null,
          totalPlayers: ranked.length,
        }),
      ),
    ];
  }

  async function finish(game: LiveGame, from: GameStateName): Promise<Emission[]> {
    if (!(await liveGames.transition(game.pin, from, game.questionIndex, { state: "FINISHED" }))) {
      throw new GameError("INVALID_STATE");
    }
    const ranked = await ranking(game.pin);
    const payload = { ranking: ranked, podium: ranked.filter((entry) => entry.rank <= PODIUM_SIZE) };
    await Promise.all([
      liveGames.setScreen(game.pin, { event: "game:finished", payload }),
      games.markFinished(game.gameId),
    ]);
    return [toGame("game:finished", payload)];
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
          questionId: null,
          questionType: null,
          optionCount: 0,
          startsAt: 0,
          endsAt: 0,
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

    async openAsHost(hostId: string, gameId: string): Promise<HostView> {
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
        screen: live.state === "LOBBY" ? null : await liveGames.getScreen(live.pin),
        progress:
          live.state === "QUESTION" && live.questionId
            ? { questionId: live.questionId, ...(await liveGames.answerProgress(live.pin, live.questionIndex)) }
            : null,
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

    async kick(pin: string, playerId: string): Promise<{ kicked: boolean; emissions: Emission[] }> {
      const game = await requireLiveGame(pin);
      if (game.state === "FINISHED") {
        throw new GameError("INVALID_STATE");
      }
      const player = await liveGames.getPlayer(pin, playerId);
      if (!player) {
        return { kicked: false, emissions: [] };
      }
      const kicked = await liveGames.removePlayer(pin, playerId, nicknameKey(player.nickname), game.questionIndex);
      if (!kicked || game.state !== "QUESTION" || !game.questionId) {
        return { kicked, emissions: [] };
      }
      const progress = await liveGames.answerProgress(pin, game.questionIndex);
      const emissions = [toHost("answer:count", { questionId: game.questionId, ...progress })];
      if (progress.total > 0 && progress.answered >= progress.total) {
        emissions.push(...(await closeQuestion(pin, game.questionIndex, "all-answered")));
      }
      return { kicked, emissions };
    },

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

    async submitAnswer(pin: string, playerId: string, questionId: string, choice: unknown): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state !== "QUESTION" || game.questionId !== questionId || !game.questionType) {
        throw new GameError("QUESTION_CLOSED");
      }
      if (!isChoiceValid(game.questionType as QuestionSnapshot["type"], game.optionCount, choice)) {
        throw new GameError("INVALID_CHOICE");
      }
      const now = Date.now();
      const stored: StoredAnswer = {
        choice: typeof choice === "string" ? choice.trim() : choice,
        answeredAt: now,
        responseMs: Math.max(0, now - game.startsAt),
      };
      const result = await liveGames.recordAnswer(pin, game.questionIndex, questionId, playerId, JSON.stringify(stored));
      if (result.status !== "OK") {
        throw new GameError(result.status === "NOT_A_PLAYER" ? "FORBIDDEN" : result.status);
      }

      const emissions = [toHost("answer:count", { questionId, answered: result.answered, total: result.total })];
      if (result.answered >= result.total) {
        emissions.push(...(await closeQuestion(pin, game.questionIndex, "all-answered")));
      }
      return emissions;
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

    async next(pin: string): Promise<Emission[]> {
      const game = await requireLiveGame(pin);
      if (game.state === "REVEAL") {
        if (game.questionIndex >= game.totalQuestions - 1) {
          return finish(game, "REVEAL");
        }
        if (!(await liveGames.transition(pin, "REVEAL", game.questionIndex, { state: "LEADERBOARD" }))) {
          throw new GameError("INVALID_STATE");
        }
        const payload = { top: (await ranking(pin)).slice(0, TOP_SIZE) };
        await liveGames.setScreen(pin, { event: "leaderboard:top", payload });
        return [toGame("leaderboard:top", payload)];
      }
      if (game.state === "LEADERBOARD") {
        return openQuestion(game, game.questionIndex + 1, "LEADERBOARD");
      }
      throw new GameError("INVALID_STATE");
    },

    async lobby(pin: string): Promise<LobbySnapshot> {
      return toLobby(await liveGames.listPlayers(pin));
    },
  };
}

export type GameService = ReturnType<typeof createGameService>;
