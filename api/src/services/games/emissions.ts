import type { Team } from "../../game/engine.js";
import type { LivePlayer } from "../../repositories/gameState.js";
import type { Emission, LobbySnapshot, StoredAnswer } from "./types.js";

export function toGame(event: string, payload: unknown): Emission {
  return { to: { kind: "game" }, event, payload };
}

export function toHost(event: string, payload: unknown): Emission {
  return { to: { kind: "host" }, event, payload };
}

export function toPlayer(playerId: string, event: string, payload: unknown): Emission {
  return { to: { kind: "player", playerId }, event, payload };
}

export function toLobby(players: LivePlayer[], teams: Team[]): LobbySnapshot {
  return {
    count: players.length,
    players: players.map(({ playerId, nickname, teamId }) => ({ playerId, nickname, teamId })),
    teams,
  };
}

export function parseAnswer(raw: string | null | undefined): StoredAnswer {
  return raw ? (JSON.parse(raw) as StoredAnswer) : { choice: null };
}
