import { Router, type ErrorRequestHandler } from "express";
import { z } from "zod";
import type { RedisClient } from "../repositories/redis.js";
import type { AuthService } from "../services/auth.js";
import { EmptyQuizError, GameError, type GameService } from "../services/games.js";
import { NotFoundError } from "../services/quizzes.js";
import { requireAuth } from "./middleware/auth.js";
import { hitRateLimit, isRateLimited } from "./middleware/rateLimit.js";

export const PIN_RATE_LIMIT = { name: "pin", limit: 10, windowS: 60 };

const createGameSchema = z.object({ quizId: z.uuid() });
const pinSchema = z.string().regex(/^[0-9]{6}$/);

interface GamesRouterDeps {
  auth: AuthService;
  games: GameService;
  redis: RedisClient;
}

export function createGamesRouter({ auth, games, redis }: GamesRouterDeps): Router {
  const router = Router();

  router.post("/", requireAuth(auth), async (req, res) => {
    const parsed = createGameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "invalid_input", fields: z.flattenError(parsed.error).fieldErrors });
      return;
    }
    const game = await games.create(req.userId!, parsed.data.quizId);
    res.status(201).json({ game });
  });

  router.get("/pin/:pin", async (req, res) => {
    const ip = req.ip ?? "unknown";
    if (await isRateLimited(redis, PIN_RATE_LIMIT, ip)) {
      res.status(429).json({ error: "too_many_requests" });
      return;
    }
    const pin = pinSchema.safeParse(req.params.pin);
    try {
      if (!pin.success) {
        throw new GameError("GAME_NOT_FOUND");
      }
      res.json({ game: await games.checkPin(pin.data) });
    } catch (err) {
      if (err instanceof GameError && err.code === "GAME_NOT_FOUND") {
        await hitRateLimit(redis, PIN_RATE_LIMIT, ip);
      }
      throw err;
    }
  });

  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (err instanceof NotFoundError) {
      res.status(404).json({ error: "not_found" });
    } else if (err instanceof EmptyQuizError) {
      res.status(409).json({ error: "quiz_empty" });
    } else if (err instanceof GameError && err.code === "GAME_NOT_FOUND") {
      res.status(404).json({ error: "game_not_found" });
    } else if (err instanceof GameError && err.code === "GAME_STARTED") {
      res.status(409).json({ error: "game_started" });
    } else {
      next(err);
    }
  };
  router.use(onError);

  return router;
}
