import { Router, type ErrorRequestHandler } from "express";
import { z } from "zod";
import { MAX_TEAMS, MIN_TEAMS } from "../game/engine.js";
import type { RedisClient } from "../repositories/redis.js";
import type { AuthService } from "../services/auth.js";
import { EmptyQuizError, GameError, type GameService } from "../services/games.js";
import type { ReportService } from "../services/reports.js";
import { NotFoundError } from "../services/quizzes.js";
import { requireAuth } from "./middleware/auth.js";
import { hitRateLimit, isRateLimited } from "./middleware/rateLimit.js";

export const PIN_RATE_LIMIT = { name: "pin", limit: 10, windowS: 60 };

const createGameSchema = z.object({
  quizId: z.uuid(),
  mode: z.enum(["classic", "team", "tournament"]).default("classic"),
  teamCount: z.number().int().min(MIN_TEAMS).max(MAX_TEAMS).default(MIN_TEAMS),
});
const idSchema = z.uuid();
const pinSchema = z.string().regex(/^[0-9]{6}$/);

interface GamesRouterDeps {
  auth: AuthService;
  games: GameService;
  reports: ReportService;
  redis: RedisClient;
}

export function createGamesRouter({ auth, games, reports, redis }: GamesRouterDeps): Router {
  const router = Router();

  router.post("/", requireAuth(auth), async (req, res) => {
    const parsed = createGameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "invalid_input", fields: z.flattenError(parsed.error).fieldErrors });
      return;
    }
    const { quizId, mode, teamCount } = parsed.data;
    const game = await games.create(req.userId!, quizId, { mode, teamCount });
    res.status(201).json({ game });
  });

  router.get("/history", requireAuth(auth), async (req, res) => {
    res.json({ games: await reports.history(req.userId!) });
  });

  router.get("/:id/report", requireAuth(auth), async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      throw new NotFoundError();
    }
    res.json({ report: await reports.gameReport(req.userId!, id.data) });
  });

  router.get("/:id/players/:playerId/report", requireAuth(auth), async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    const playerId = idSchema.safeParse(req.params.playerId);
    if (!id.success || !playerId.success) {
      throw new NotFoundError();
    }
    res.json({ report: await reports.playerReport(req.userId!, id.data, playerId.data) });
  });

  router.get("/:id/export.csv", requireAuth(auth), async (req, res) => {
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      throw new NotFoundError();
    }
    const csv = await reports.exportCsv(req.userId!, id.data);
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="epiquiz-${id.data}.csv"`);
    res.send(csv);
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
