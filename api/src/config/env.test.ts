import { describe, expect, it } from "vitest";
import { loadConfig } from "./env.js";

const valid = {
  DATABASE_URL: "postgresql://u:p@db/epiquiz",
  REDIS_URL: "redis://redis:6379",
  JWT_SECRET: "x".repeat(32),
  S3_ENDPOINT: "http://storage:8333",
  S3_ACCESS_KEY: "key",
  S3_SECRET_KEY: "secret",
  S3_BUCKET: "bucket",
  PUBLIC_URL: "http://localhost:8080",
};

describe("loadConfig", () => {
  it("applique les valeurs par défaut", () => {
    const config = loadConfig(valid);
    expect(config.PORT).toBe(3000);
    expect(config.JOIN_RATE_LIMIT).toBe(60);
  });

  it("convertit les nombres fournis en chaînes", () => {
    expect(loadConfig({ ...valid, PORT: "4000", JOIN_RATE_LIMIT: "5" })).toMatchObject({
      PORT: 4000,
      JOIN_RATE_LIMIT: 5,
    });
  });

  it("refuse un secret JWT trop court et nomme la variable fautive", () => {
    expect(() => loadConfig({ ...valid, JWT_SECRET: "court" })).toThrow(/JWT_SECRET/);
  });

  it("refuse une configuration incomplète", () => {
    const { DATABASE_URL: _omitted, ...incomplete } = valid;
    expect(() => loadConfig(incomplete)).toThrow(/DATABASE_URL/);
  });
});
