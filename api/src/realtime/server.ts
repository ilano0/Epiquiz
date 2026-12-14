import { createAdapter } from "@socket.io/redis-adapter";
import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import { z } from "zod";
import { PIN_RATE_LIMIT } from "../http/games.js";
import { SESSION_COOKIE } from "../http/middleware/auth.js";
import { hitRateLimit, isRateLimited } from "../http/middleware/rateLimit.js";
import type { RedisClient } from "../repositories/redis.js";
import type { AuthService } from "../services/auth.js";
import { GameError, type Emission, type GameErrorCode, type GameService } from "../services/games.js";

export const MAX_EVENT_BYTES = 4096;
export const TIMER_POLL_MS = 200;
export const HOST_GRACE_MS = 15_000;

type ErrorCode = GameErrorCode | "INTERNAL_ERROR";

const MESSAGES: Record<ErrorCode, string> = {
  GAME_NOT_FOUND: "Aucune partie ne correspond à ce code.",
  GAME_STARTED: "La partie a déjà commencé.",
  NICKNAME_TAKEN: "Ce pseudo est déjà pris dans cette partie.",
  NICKNAME_FORBIDDEN: "Ce pseudo n'est pas autorisé.",
  INVALID_TOKEN: "Jeton invalide.",
  RATE_LIMITED: "Trop de tentatives. Réessaie dans un instant.",
  FORBIDDEN: "Action non autorisée.",
  INVALID_STATE: "Action impossible dans l'état actuel de la partie.",
  VALIDATION_ERROR: "Données invalides.",
  NO_PLAYERS: "Il faut au moins un joueur pour démarrer.",
  QUESTION_CLOSED: "La question est terminée.",
  ALREADY_ANSWERED: "Tu as déjà répondu à cette question.",
  INVALID_CHOICE: "Réponse invalide.",
  ELIMINATED: "Tu as été éliminé, tu ne peux plus répondre.",
  INTERNAL_ERROR: "Une erreur est survenue.",
};

interface SocketData {
  role: "host" | "player";
  userId?: string;
  pin?: string;
  playerId?: string;
}

type GameSocket = Socket<Record<string, never>, Record<string, never>, Record<string, never>, SocketData>;
type AckResponse = { ok: true; [key: string]: unknown } | { ok: false; error: { code: ErrorCode; message: string } };

const joinSchema = z.object({
  pin: z.string().regex(/^[0-9]{6}$/),
  nickname: z.string().max(100),
});
const rejoinSchema = z.object({
  pin: z.string().regex(/^[0-9]{6}$/),
  playerToken: z.string().min(1).max(1024),
});
const openSchema = z.object({ gameId: z.uuid() });
const kickSchema = z.object({ playerId: z.uuid() });
const emptySchema = z.object({}).strict();
const answerSchema = z.object({
  questionId: z.string().max(64),
  choice: z.unknown(),
});

const rooms = {
  game: (pin: string) => `game:${pin}`,
  host: (pin: string) => `game:${pin}:host`,
  player: (pin: string, playerId: string) => `game:${pin}:player:${playerId}`,
};

function fail(code: ErrorCode): AckResponse {
  return { ok: false, error: { code, message: MESSAGES[code] } };
}

function readCookie(header: string | undefined, name: string): string | null {
  for (const part of header?.split(";") ?? []) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

function clientIp(socket: GameSocket): string {
  const header = socket.handshake.headers["x-forwarded-for"];
  const forwarded = Array.isArray(header) ? header.join(",") : header;
  const last = forwarded
    ?.split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .at(-1);
  return (last ?? socket.handshake.address).replace(/^::ffff:/, "");
}

function on<S extends z.ZodType>(
  socket: GameSocket,
  event: string,
  schema: S,
  handler: (data: z.output<S>) => Promise<Record<string, unknown>>,
): void {
  socket.on(event as never, (async (payload: unknown, ack: unknown) => {
    const reply = typeof ack === "function" ? (ack as (response: AckResponse) => void) : () => undefined;
    const parsed = schema.safeParse(payload ?? {});
    if (!parsed.success) {
      reply(fail("VALIDATION_ERROR"));
      return;
    }
    try {
      reply({ ok: true, ...(await handler(parsed.data)) });
    } catch (err) {
      if (err instanceof GameError) {
        reply(fail(err.code));
        return;
      }
      console.error(err);
      reply(fail("INTERNAL_ERROR"));
    }
  }) as never);
}

interface RealtimeDeps {
  httpServer: HttpServer;
  redis: RedisClient;
  auth: AuthService;
  games: GameService;
  joinLimit: number;
}

export async function createRealtimeServer({ httpServer, redis, auth, games, joinLimit }: RealtimeDeps) {
  const joinRateLimit = { name: "join", limit: joinLimit, windowS: 60 };
  const pubClient = redis.duplicate();
  const subClient = redis.duplicate();
  for (const client of [pubClient, subClient]) {
    client.on("error", (err: unknown) => {
      console.error("Erreur Redis (adaptateur Socket.IO)", err);
    });
  }
  await Promise.all([pubClient.connect(), subClient.connect()]);

  const io = new Server(httpServer, { serveClient: false, maxHttpBufferSize: MAX_EVENT_BYTES });
  io.adapter(createAdapter(pubClient, subClient));

  const nsp = io.of("/game");
  const graceTimers = new Set<NodeJS.Timeout>();
  let polling = false;

  const poller = setInterval(() => {
    if (polling) return;
    polling = true;
    games
      .processDueTimers()
      .then((processed) => {
        for (const { pin, emissions } of processed) {
          dispatch(pin, emissions);
        }
      })
      .catch((err: unknown) => console.error("Chronomètre des questions", err))
      .finally(() => {
        polling = false;
      });
  }, TIMER_POLL_MS);

  function watchHost(pin: string): void {
    const timer = setTimeout(() => {
      graceTimers.delete(timer);
      nsp
        .in(rooms.host(pin))
        .fetchSockets()
        .then(async (hosts) => {
          if (hosts.length === 0) {
            dispatch(pin, await games.pause(pin, "host-disconnected"));
          }
        })
        .catch((err: unknown) => {
          if (!(err instanceof GameError)) console.error("Pause automatique impossible", err);
        });
    }, HOST_GRACE_MS);
    graceTimers.add(timer);
  }

  async function broadcastLobby(pin: string): Promise<void> {
    nsp.to(rooms.game(pin)).emit("lobby:update", await games.lobby(pin));
  }

  function dispatch(pin: string, emissions: Emission[]): void {
    for (const { to, event, payload } of emissions) {
      const room =
        to.kind === "game" ? rooms.game(pin) : to.kind === "host" ? rooms.host(pin) : rooms.player(pin, to.playerId);
      nsp.to(room).emit(event, payload);
    }
  }

  function hostPin(socket: GameSocket): string {
    if (socket.data.role !== "host") {
      throw new GameError("FORBIDDEN");
    }
    if (!socket.data.pin) {
      throw new GameError("INVALID_STATE");
    }
    return socket.data.pin;
  }

  nsp.use(async (rawSocket, next) => {
    const socket = rawSocket as GameSocket;
    const role: unknown = (socket.handshake.auth as { role?: unknown }).role;
    if (role === "player") {
      socket.data = { role: "player" };
      next();
      return;
    }
    if (role === "host") {
      try {
        const token = readCookie(socket.handshake.headers.cookie, SESSION_COOKIE);
        const userId = token ? await auth.verifyToken(token) : null;
        if (!userId) {
          next(new Error("UNAUTHENTICATED"));
          return;
        }
        socket.data = { role: "host", userId };
        next();
      } catch (err) {
        next(err instanceof Error ? err : new Error("INTERNAL_ERROR"));
      }
      return;
    }
    next(new Error("FORBIDDEN"));
  });

  nsp.on("connection", (rawSocket) => {
    const socket = rawSocket as GameSocket;

    on(socket, "player:join", joinSchema, async ({ pin, nickname }) => {
      if (socket.data.role !== "player") {
        throw new GameError("FORBIDDEN");
      }
      if (socket.data.playerId) {
        throw new GameError("INVALID_STATE");
      }
      const ip = clientIp(socket);
      if (await isRateLimited(redis, PIN_RATE_LIMIT, ip)) {
        throw new GameError("RATE_LIMITED");
      }
      if (!(await hitRateLimit(redis, joinRateLimit, ip)).allowed) {
        throw new GameError("RATE_LIMITED");
      }
      let joined;
      try {
        joined = await games.join(pin, nickname);
      } catch (err) {
        if (err instanceof GameError && err.code === "GAME_NOT_FOUND") {
          await hitRateLimit(redis, PIN_RATE_LIMIT, ip);
        }
        throw err;
      }
      socket.data.pin = pin;
      socket.data.playerId = joined.playerId;
      await socket.join([rooms.game(pin), rooms.player(pin, joined.playerId)]);
      await broadcastLobby(pin);
      return { ...joined };
    });

    socket.on("disconnect", () => {
      if (socket.data.role === "host" && socket.data.pin) {
        watchHost(socket.data.pin);
      }
    });

    on(socket, "player:rejoin", rejoinSchema, async ({ pin, playerToken }) => {
      if (socket.data.role !== "player") {
        throw new GameError("FORBIDDEN");
      }
      const rejoined = await games.rejoin(pin, playerToken);
      if (socket.data.playerId && socket.data.playerId !== rejoined.playerId) {
        throw new GameError("INVALID_STATE");
      }
      socket.data.pin = pin;
      socket.data.playerId = rejoined.playerId;
      await socket.join([rooms.game(pin), rooms.player(pin, rejoined.playerId)]);
      return { ...rejoined };
    });

    on(socket, "host:open", openSchema, async ({ gameId }) => {
      if (socket.data.role !== "host" || !socket.data.userId) {
        throw new GameError("FORBIDDEN");
      }
      const opened = await games.openAsHost(socket.data.userId, gameId);
      const previous = socket.data.pin;
      if (previous && previous !== opened.game.pin) {
        await socket.leave(rooms.game(previous));
        await socket.leave(rooms.host(previous));
      }
      socket.data.pin = opened.game.pin;
      await socket.join([rooms.game(opened.game.pin), rooms.host(opened.game.pin)]);
      return { ...opened };
    });

    on(socket, "host:kick", kickSchema, async ({ playerId }) => {
      const pin = hostPin(socket);
      const { kicked, emissions } = await games.kick(pin, playerId);
      if (kicked) {
        nsp.to(rooms.game(pin)).emit("player:kicked", { playerId });
        nsp.in(rooms.player(pin, playerId)).disconnectSockets(true);
        await broadcastLobby(pin);
        dispatch(pin, emissions);
      }
      return { kicked };
    });

    on(socket, "host:start", emptySchema, async () => {
      const pin = hostPin(socket);
      dispatch(pin, await games.start(pin));
      return {};
    });

    on(socket, "host:skip", emptySchema, async () => {
      const pin = hostPin(socket);
      dispatch(pin, await games.skip(pin));
      return {};
    });

    on(socket, "host:pause", emptySchema, async () => {
      const pin = hostPin(socket);
      dispatch(pin, await games.pause(pin, "host"));
      return {};
    });

    on(socket, "host:resume", emptySchema, async () => {
      const pin = hostPin(socket);
      dispatch(pin, await games.resume(pin));
      return {};
    });

    on(socket, "host:end", emptySchema, async () => {
      const pin = hostPin(socket);
      dispatch(pin, await games.end(pin));
      return {};
    });

    on(socket, "host:next", emptySchema, async () => {
      const pin = hostPin(socket);
      dispatch(pin, await games.next(pin));
      return {};
    });

    on(socket, "answer:submit", answerSchema, async ({ questionId, choice }) => {
      if (socket.data.role !== "player") {
        throw new GameError("FORBIDDEN");
      }
      const { pin, playerId } = socket.data;
      if (!pin || !playerId) {
        throw new GameError("INVALID_STATE");
      }
      dispatch(pin, await games.submitAnswer(pin, playerId, questionId, choice));
      return { received: true };
    });
  });

  return {
    async close(): Promise<void> {
      clearInterval(poller);
      for (const timer of graceTimers) clearTimeout(timer);
      await io.close();
      await Promise.allSettled([pubClient.quit(), subClient.quit()]);
    },
  };
}
