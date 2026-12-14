import { Router } from "express";

export function createConfigRouter({ publicUrl }: { publicUrl: string }): Router {
  const router = Router();
  const body = { publicUrl: publicUrl.replace(/\/+$/, "") };

  router.get("/config", (_req, res) => {
    res.json(body);
  });

  return router;
}
