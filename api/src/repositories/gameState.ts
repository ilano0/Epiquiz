import type { Team } from "../game/engine.js";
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
  durationMs: number;
  remainingMs: number;
}

export interface LivePlayer {
  playerId: string;
  nickname: string;
  joinedAt: number;
  teamId: string | null;
}

export interface TimerEntry {
  pin: string;
  index: number;
}

export interface TimerChange {
  index: number;
  dueAt: number | null;
}

export type AddPlayerResult = "OK" | "GAME_NOT_FOUND" | "GAME_STARTED" | "NICKNAME_TAKEN";

export type RecordAnswerResult =
  | { status: "OK"; answered: number; total: number }
  | { status: "QUESTION_CLOSED" | "NOT_A_PLAYER" | "ALREADY_ANSWERED" | "ELIMINATED" };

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
  teams: (pin: string) => `game:${pin}:teams`,
  playerTeams: (pin: string) => `game:${pin}:playerTeams`,
  eliminated: (pin: string) => `game:${pin}:eliminated`,
  answers: (pin: string, index: number) => `game:${pin}:q:${index}:answers`,
  screen: (pin: string) => `game:${pin}:screen`,
  pin: (pin: string) => `pin:${pin}`,
  timers: "game:timers",
};

const timerMember = (pin: string, index: number) => `${pin}:${index}`;

const ADD_PLAYER_SCRIPT = `
local state = redis.call('HGET', KEYS[1], 'state')
if not state then return 'GAME_NOT_FOUND' end
if state ~= 'LOBBY' then return 'GAME_STARTED' end
if redis.call('SADD', KEYS[3], ARGV[2]) == 0 then return 'NICKNAME_TAKEN' end
redis.call('HSET', KEYS[2], ARGV[1], ARGV[3])
if redis.call('EXISTS', KEYS[5]) == 1 then
  local counts = {}
  for _, teamId in ipairs(redis.call('HVALS', KEYS[6])) do counts[teamId] = (counts[teamId] or 0) + 1 end
  local chosen, chosenCount, chosenPosition
  local teams = redis.call('HGETALL', KEYS[5])
  for i = 1, #teams, 2 do
    local position = tonumber(string.match(teams[i + 1], '^(%d+)|'))
    local count = counts[teams[i]] or 0
    if not chosen or count < chosenCount or (count == chosenCount and position < chosenPosition) then
      chosen, chosenCount, chosenPosition = teams[i], count, position
    end
  end
  redis.call('HSET', KEYS[6], ARGV[1], chosen)
end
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
redis.call('HDEL', KEYS[6], ARGV[1])
redis.call('HDEL', KEYS[7], ARGV[1])
return 1
`;

const TRANSITION_SCRIPT = `
if redis.call('HGET', KEYS[1], 'state') ~= ARGV[1] then return 0 end
if ARGV[2] ~= '' and redis.call('HGET', KEYS[1], 'questionIndex') ~= ARGV[2] then return 0 end
for i = 6, #ARGV, 2 do redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1]) end
redis.call('EXPIRE', KEYS[1], ARGV[3])
if ARGV[4] ~= '' then
  if ARGV[5] == '' then
    redis.call('ZREM', KEYS[2], ARGV[4])
  else
    redis.call('ZADD', KEYS[2], ARGV[5], ARGV[4])
  end
end
return 1
`;

const POP_DUE_TIMERS_SCRIPT = `
local due = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, ARGV[2])
for _, member in ipairs(due) do redis.call('ZREM', KEYS[1], member) end
return due
`;

const RECORD_ANSWER_SCRIPT = `
if redis.call('HGET', KEYS[1], 'state') ~= 'QUESTION' then return {-1} end
if redis.call('HGET', KEYS[1], 'questionId') ~= ARGV[1] then return {-1} end
local endsAt = tonumber(redis.call('HGET', KEYS[1], 'endsAt'))
if endsAt and tonumber(ARGV[5]) > endsAt then return {-1} end
if redis.call('HEXISTS', KEYS[3], ARGV[2]) == 0 then return {-2} end
if redis.call('HEXISTS', KEYS[4], ARGV[2]) == 1 then return {-4} end
if redis.call('HSETNX', KEYS[2], ARGV[2], ARGV[3]) == 0 then return {-3} end
redis.call('EXPIRE', KEYS[2], ARGV[4])
return {redis.call('HLEN', KEYS[2]), redis.call('HLEN', KEYS[3]) - redis.call('HLEN', KEYS[4])}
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
    durationMs: Number(hash.durationMs ?? 0),
    remainingMs: Number(hash.remainingMs ?? 0),
  };
}

function parsePlayer(playerId: string, raw: string, teamId: string | null): LivePlayer {
  const data = JSON.parse(raw) as { nickname: string; joinedAt: number };
  return { playerId, nickname: data.nickname, joinedAt: data.joinedAt, teamId };
}

function parseTeam(teamId: string, raw: string): Team {
  const separator = raw.indexOf("|");
  return { id: teamId, position: Number(raw.slice(0, separator)), name: raw.slice(separator + 1) };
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

    async createGame(game: LiveGame, teams: Team[] = []): Promise<void> {
      const multi = redis.multi();
      if (teams.length > 0) {
        multi
          .hSet(
            keys.teams(game.pin),
            Object.fromEntries(teams.map((team) => [team.id, `${team.position}|${team.name}`])),
          )
          .expire(keys.teams(game.pin), GAME_TTL_S);
      }
      await multi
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
        keys: [
          keys.game(pin),
          keys.players(pin),
          keys.nicknames(pin),
          keys.pin(pin),
          keys.teams(pin),
          keys.playerTeams(pin),
        ],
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
      const [raw, teamId] = await Promise.all([
        redis.hGet(keys.players(pin), playerId),
        redis.hGet(keys.playerTeams(pin), playerId),
      ]);
      return raw ? parsePlayer(playerId, raw, teamId ?? null) : null;
    },

    async getTeams(pin: string): Promise<Team[]> {
      const hash = await redis.hGetAll(keys.teams(pin));
      return Object.entries(hash)
        .map(([teamId, raw]) => parseTeam(teamId, raw))
        .sort((a, b) => a.position - b.position);
    },

    async removePlayer(pin: string, playerId: string, nicknameKey: string, questionIndex: number): Promise<boolean> {
      const removed = await redis.eval(REMOVE_PLAYER_SCRIPT, {
        keys: [
          keys.players(pin),
          keys.nicknames(pin),
          keys.scores(pin),
          keys.streaks(pin),
          keys.answers(pin, Math.max(questionIndex, 0)),
          keys.playerTeams(pin),
          keys.eliminated(pin),
        ],
        arguments: [playerId, nicknameKey],
      });
      return removed === 1;
    },

    async listPlayers(pin: string): Promise<LivePlayer[]> {
      const [hash, teamIds] = await Promise.all([
        redis.hGetAll(keys.players(pin)),
        redis.hGetAll(keys.playerTeams(pin)),
      ]);
      return Object.entries(hash)
        .map(([playerId, raw]) => parsePlayer(playerId, raw, teamIds[playerId] ?? null))
        .sort((a, b) => a.joinedAt - b.joinedAt);
    },

    async transition(
      pin: string,
      from: GameStateName,
      expectedIndex: number | null,
      fields: Record<string, string | number>,
      timer?: TimerChange,
    ): Promise<boolean> {
      const result = await redis.eval(TRANSITION_SCRIPT, {
        keys: [keys.game(pin), keys.timers],
        arguments: [
          from,
          expectedIndex === null ? "" : String(expectedIndex),
          String(GAME_TTL_S),
          timer ? timerMember(pin, timer.index) : "",
          timer?.dueAt == null ? "" : String(timer.dueAt),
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
      now: number,
    ): Promise<RecordAnswerResult> {
      const result = (await redis.eval(RECORD_ANSWER_SCRIPT, {
        keys: [keys.game(pin), keys.answers(pin, index), keys.players(pin), keys.eliminated(pin)],
        arguments: [questionId, playerId, record, String(GAME_TTL_S), String(now)],
      })) as number[];
      const [first, second] = result;
      if (first === -1) return { status: "QUESTION_CLOSED" };
      if (first === -2) return { status: "NOT_A_PLAYER" };
      if (first === -3) return { status: "ALREADY_ANSWERED" };
      if (first === -4) return { status: "ELIMINATED" };
      return { status: "OK", answered: first ?? 0, total: second ?? 0 };
    },

    async answerProgress(pin: string, index: number): Promise<{ answered: number; total: number }> {
      const [answered, players, eliminated] = await Promise.all([
        redis.hLen(keys.answers(pin, index)),
        redis.hLen(keys.players(pin)),
        redis.hLen(keys.eliminated(pin)),
      ]);
      return { answered, total: players - eliminated };
    },

    async getAnswers(pin: string, index: number): Promise<Record<string, string>> {
      return redis.hGetAll(keys.answers(pin, index));
    },

    async getAnswer(pin: string, index: number, playerId: string): Promise<string | null> {
      return (await redis.hGet(keys.answers(pin, index), playerId)) ?? null;
    },

    async eliminate(pin: string, playerIds: string[], index: number): Promise<void> {
      if (playerIds.length === 0) return;
      await redis
        .multi()
        .hSet(keys.eliminated(pin), Object.fromEntries(playerIds.map((playerId) => [playerId, String(index)])))
        .expire(keys.eliminated(pin), GAME_TTL_S)
        .exec();
    },

    async getEliminated(pin: string): Promise<Map<string, number>> {
      const hash = await redis.hGetAll(keys.eliminated(pin));
      return new Map(Object.entries(hash).map(([playerId, index]) => [playerId, Number(index)]));
    },

    async getStreaks(pin: string): Promise<Map<string, number>> {
      const hash = await redis.hGetAll(keys.streaks(pin));
      return new Map(Object.entries(hash).map(([playerId, value]) => [playerId, Number(value)]));
    },

    async popDueTimers(now: number, limit: number): Promise<TimerEntry[]> {
      const due = (await redis.eval(POP_DUE_TIMERS_SCRIPT, {
        keys: [keys.timers],
        arguments: [String(now), String(limit)],
      })) as string[];
      return due.map((member) => {
        const separator = member.indexOf(":");
        return { pin: member.slice(0, separator), index: Number(member.slice(separator + 1)) };
      });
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
      const [players, scores, teamIds] = await Promise.all([
        redis.hGetAll(keys.players(pin)),
        redis.zRangeWithScores(keys.scores(pin), 0, -1),
        redis.hGetAll(keys.playerTeams(pin)),
      ]);
      const byId = new Map(scores.map((entry) => [entry.value, entry.score]));
      return Object.entries(players).map(([playerId, raw]) => ({
        ...parsePlayer(playerId, raw, teamIds[playerId] ?? null),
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
