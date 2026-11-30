import type { RedisClient } from "./redis.js";

export const GAME_TTL_S = 24 * 60 * 60;

export const GAME_STATES = ["LOBBY", "QUESTION", "REVEAL", "LEADERBOARD", "PAUSED", "FINISHED"] as const;
export type GameStateName = (typeof GAME_STATES)[number];

export interface LiveGame {
  pin: string;
  gameId: string;
  hostId: string;
  quizId: string;
  title: string;
  mode: string;
  state: GameStateName;
  questionIndex: number;
  totalQuestions: number;
  createdAt: number;
  questionId: string | null;
  questionType: string | null;
  optionCount: number;
  startsAt: number;
  endsAt: number;
}

export interface LivePlayer {
  playerId: string;
  nickname: string;
  joinedAt: number;
}

export type AddPlayerResult = "OK" | "GAME_NOT_FOUND" | "GAME_STARTED" | "NICKNAME_TAKEN";

export type RecordAnswerResult =
  | { status: "OK"; answered: number; total: number }
  | { status: "QUESTION_CLOSED" | "NOT_A_PLAYER" | "ALREADY_ANSWERED" };

export interface AnswerResult {
  playerId: string;
  record: string;
  correct: boolean;
  points: number;
}

export interface ScoredPlayer extends LivePlayer {
  score: number;
}

export interface Screen {
  event: string;
  payload: unknown;
  question?: unknown;
}

const keys = {
  game: (pin: string) => `game:${pin}`,
  players: (pin: string) => `game:${pin}:players`,
  nicknames: (pin: string) => `game:${pin}:nicknames`,
  scores: (pin: string) => `game:${pin}:scores`,
  streaks: (pin: string) => `game:${pin}:streaks`,
  answers: (pin: string, index: number) => `game:${pin}:q:${index}:answers`,
  screen: (pin: string) => `game:${pin}:screen`,
  pin: (pin: string) => `pin:${pin}`,
};

const ADD_PLAYER_SCRIPT = `
local state = redis.call('HGET', KEYS[1], 'state')
if not state then return 'GAME_NOT_FOUND' end
if state ~= 'LOBBY' then return 'GAME_STARTED' end
if redis.call('SADD', KEYS[3], ARGV[2]) == 0 then return 'NICKNAME_TAKEN' end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[3])
for i = 1, #KEYS do redis.call('EXPIRE', KEYS[i], ARGV[4]) end
return 'OK'
`;

const REMOVE_PLAYER_SCRIPT = `
local raw = redis.call('HGET', KEYS[1], ARGV[1])
if not raw then return 0 end
redis.call('HDEL', KEYS[1], ARGV[1])
redis.call('SREM', KEYS[2], ARGV[2])
redis.call('ZREM', KEYS[3], ARGV[1])
redis.call('HDEL', KEYS[4], ARGV[1])
redis.call('HDEL', KEYS[5], ARGV[1])
return 1
`;

const TRANSITION_SCRIPT = `
if redis.call('HGET', KEYS[1], 'state') ~= ARGV[1] then return 0 end
if ARGV[2] ~= '' and redis.call('HGET', KEYS[1], 'questionIndex') ~= ARGV[2] then return 0 end
for i = 4, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end
redis.call('EXPIRE', KEYS[1], ARGV[3])
return 1
`;

const RECORD_ANSWER_SCRIPT = `
if redis.call('HGET', KEYS[1], 'state') ~= 'QUESTION' then return {-1} end
if redis.call('HGET', KEYS[1], 'questionId') ~= ARGV[1] then return {-1} end
if redis.call('HEXISTS', KEYS[3], ARGV[2]) == 0 then return {-2} end
if redis.call('HSETNX', KEYS[2], ARGV[2], ARGV[3]) == 0 then return {-3} end
redis.call('EXPIRE', KEYS[2], ARGV[4])
return {redis.call('HLEN', KEYS[2]), redis.call('HLEN', KEYS[3])}
`;

function parseGame(pin: string, hash: Record<string, string>): LiveGame | null {
  if (!hash.state || !hash.gameId) {
    return null;
  }
  return {
    pin,
    gameId: hash.gameId,
    hostId: hash.hostId ?? "",
    quizId: hash.quizId ?? "",
    title: hash.title ?? "",
    mode: hash.mode ?? "classic",
    state: hash.state as GameStateName,
    questionIndex: Number(hash.questionIndex ?? -1),
    totalQuestions: Number(hash.totalQuestions ?? 0),
    createdAt: Number(hash.createdAt ?? 0),
    questionId: hash.questionId || null,
    questionType: hash.questionType || null,
    optionCount: Number(hash.optionCount ?? 0),
    startsAt: Number(hash.startsAt ?? 0),
    endsAt: Number(hash.endsAt ?? 0),
  };
}

function parsePlayer(playerId: string, raw: string): LivePlayer {
  const data = JSON.parse(raw) as { nickname: string; joinedAt: number };
  return { playerId, nickname: data.nickname, joinedAt: data.joinedAt };
}

export function createGameStateRepository(redis: RedisClient) {
  return {
    async reservePin(pin: string, gameId: string): Promise<boolean> {
      const result = await redis.set(keys.pin(pin), gameId, {
        condition: "NX",
        expiration: { type: "EX", value: GAME_TTL_S },
      });
      return result === "OK";
    },

    async releasePin(pin: string): Promise<void> {
      await redis.del(keys.pin(pin));
    },

    async createGame(game: LiveGame): Promise<void> {
      await redis
        .multi()
        .hSet(keys.game(game.pin), {
          gameId: game.gameId,
          hostId: game.hostId,
          quizId: game.quizId,
          title: game.title,
          mode: game.mode,
          state: game.state,
          questionIndex: String(game.questionIndex),
          totalQuestions: String(game.totalQuestions),
          createdAt: String(game.createdAt),
        })
        .expire(keys.game(game.pin), GAME_TTL_S)
        .exec();
    },

    async getGame(pin: string): Promise<LiveGame | null> {
      return parseGame(pin, await redis.hGetAll(keys.game(pin)));
    },

    async addPlayer(pin: string, player: LivePlayer, nicknameKey: string): Promise<AddPlayerResult> {
      const result = await redis.eval(ADD_PLAYER_SCRIPT, {
        keys: [keys.game(pin), keys.players(pin), keys.nicknames(pin), keys.pin(pin)],
        arguments: [
          player.playerId,
          nicknameKey,
          JSON.stringify({ nickname: player.nickname, joinedAt: player.joinedAt }),
          String(GAME_TTL_S),
        ],
      });
      return result as AddPlayerResult;
    },

    async getPlayer(pin: string, playerId: string): Promise<LivePlayer | null> {
      const raw = await redis.hGet(keys.players(pin), playerId);
      if (!raw) {
        return null;
      }
      const data = JSON.parse(raw) as { nickname: string; joinedAt: number };
      return { playerId, nickname: data.nickname, joinedAt: data.joinedAt };
    },

    async removePlayer(pin: string, playerId: string, nicknameKey: string, questionIndex: number): Promise<boolean> {
      const removed = await redis.eval(REMOVE_PLAYER_SCRIPT, {
        keys: [
          keys.players(pin),
          keys.nicknames(pin),
          keys.scores(pin),
          keys.streaks(pin),
          keys.answers(pin, Math.max(questionIndex, 0)),
        ],
        arguments: [playerId, nicknameKey],
      });
      return removed === 1;
    },

    async listPlayers(pin: string): Promise<LivePlayer[]> {
      const hash = await redis.hGetAll(keys.players(pin));
      return Object.entries(hash)
        .map(([playerId, raw]) => parsePlayer(playerId, raw))
        .sort((a, b) => a.joinedAt - b.joinedAt);
    },

    async transition(
      pin: string,
      from: GameStateName,
      expectedIndex: number | null,
      fields: Record<string, string | number>,
    ): Promise<boolean> {
      const result = await redis.eval(TRANSITION_SCRIPT, {
        keys: [keys.game(pin)],
        arguments: [
          from,
          expectedIndex === null ? "" : String(expectedIndex),
          String(GAME_TTL_S),
          ...Object.entries(fields).flatMap(([field, value]) => [field, String(value)]),
        ],
      });
      return result === 1;
    },

    async initScores(pin: string, playerIds: string[]): Promise<void> {
      if (playerIds.length === 0) return;
      await redis
        .multi()
        .zAdd(
          keys.scores(pin),
          playerIds.map((playerId) => ({ score: 0, value: playerId })),
          { condition: "NX" },
        )
        .expire(keys.scores(pin), GAME_TTL_S)
        .exec();
    },

    async recordAnswer(
      pin: string,
      index: number,
      questionId: string,
      playerId: string,
      record: string,
    ): Promise<RecordAnswerResult> {
      const result = (await redis.eval(RECORD_ANSWER_SCRIPT, {
        keys: [keys.game(pin), keys.answers(pin, index), keys.players(pin)],
        arguments: [questionId, playerId, record, String(GAME_TTL_S)],
      })) as number[];
      const [first, second] = result;
      if (first === -1) return { status: "QUESTION_CLOSED" };
      if (first === -2) return { status: "NOT_A_PLAYER" };
      if (first === -3) return { status: "ALREADY_ANSWERED" };
      return { status: "OK", answered: first ?? 0, total: second ?? 0 };
    },

    async answerProgress(pin: string, index: number): Promise<{ answered: number; total: number }> {
      const [answered, total] = await Promise.all([
        redis.hLen(keys.answers(pin, index)),
        redis.hLen(keys.players(pin)),
      ]);
      return { answered, total };
    },

    async getAnswers(pin: string, index: number): Promise<Record<string, string>> {
      return redis.hGetAll(keys.answers(pin, index));
    },

    async saveResults(pin: string, index: number, results: AnswerResult[]): Promise<Map<string, number>> {
      const streaks = new Map<string, number>();
      if (results.length === 0) return streaks;
      const multi = redis.multi();
      for (const result of results) {
        multi.hSet(keys.answers(pin, index), result.playerId, result.record);
        multi.zIncrBy(keys.scores(pin), result.points, result.playerId);
        if (result.correct) {
          multi.hIncrBy(keys.streaks(pin), result.playerId, 1);
        } else {
          multi.hSet(keys.streaks(pin), result.playerId, "0");
        }
      }
      multi.expire(keys.answers(pin, index), GAME_TTL_S);
      multi.expire(keys.scores(pin), GAME_TTL_S);
      multi.expire(keys.streaks(pin), GAME_TTL_S);
      const replies = await multi.exec();
      results.forEach((result, position) => {
        const reply = replies[position * 3 + 2];
        streaks.set(result.playerId, result.correct ? Number(reply) : 0);
      });
      return streaks;
    },

    async scoredPlayers(pin: string): Promise<ScoredPlayer[]> {
      const [players, scores] = await Promise.all([
        redis.hGetAll(keys.players(pin)),
        redis.zRangeWithScores(keys.scores(pin), 0, -1),
      ]);
      const byId = new Map(scores.map((entry) => [entry.value, entry.score]));
      return Object.entries(players).map(([playerId, raw]) => ({
        ...parsePlayer(playerId, raw),
        score: byId.get(playerId) ?? 0,
      }));
    },

    async setScreen(pin: string, screen: Screen): Promise<void> {
      await redis.set(keys.screen(pin), JSON.stringify(screen), {
        expiration: { type: "EX", value: GAME_TTL_S },
      });
    },

    async getScreen(pin: string): Promise<Screen | null> {
      const raw = await redis.get(keys.screen(pin));
      return raw ? (JSON.parse(raw) as Screen) : null;
    },
  };
}

export type GameStateRepository = ReturnType<typeof createGameStateRepository>;
