import { createServer } from "node:http";
import { createApp, createServices } from "./app.js";
import { loadConfig } from "./config/env.js";
import { migrate } from "./db/migrate.js";
import { createPool } from "./db/pool.js";
import { createMediaRepository } from "./repositories/media.js";
import { connectRedis } from "./repositories/redis.js";
import { createRealtimeServer } from "./realtime/server.js";

const config = loadConfig();
const pool = createPool(config.DATABASE_URL);
const redis = await connectRedis(config.REDIS_URL);

const mediaRepository = createMediaRepository(config);
await mediaRepository.ensureBucket();

const applied = await migrate(pool);
if (applied.length > 0) {
  console.log(`Migrations appliquées : ${applied.join(", ")}`);
}

const services = createServices({ config, pool, redis });
const server = createServer(createApp({ config, pool, redis, mediaRepository }, services));
const realtime = await createRealtimeServer({ httpServer: server, redis, joinLimit: config.JOIN_RATE_LIMIT, ...services });

server.listen(config.PORT, () => {
  console.log(`API à l'écoute sur le port ${config.PORT}`);
});

function shutdown(): void {
  void realtime
    .close()
    .finally(() => Promise.allSettled([pool.end(), redis.quit()]))
    .finally(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
