import { io, type Socket } from "socket.io-client";
import type { Team } from "./events";

const ACK_TIMEOUT_MS = 8000;

export interface LobbyPlayer {
  playerId: string;
  nickname: string;
  teamId: string | null;
}

export interface Lobby {
  count: number;
  players: LobbyPlayer[];
  teams: Team[];
}

export class RealtimeError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

type AckResponse = { ok: true } | { ok: false; error: { code: string; message: string } };

export function connectGame(role: "host" | "player", options: { reconnection?: boolean } = {}): Socket {
  return io("/game", {
    transports: ["websocket"],
    auth: { role },
    reconnection: options.reconnection ?? true,
  });
}

export function waitForConnection(socket: Socket): Promise<void> {
  if (socket.connected) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", (err) => reject(new RealtimeError("CONNECTION_FAILED", err.message)));
  });
}

export async function emitWithAck<T>(socket: Socket, event: string, payload: unknown): Promise<T> {
  let response: AckResponse;
  try {
    response = (await socket.timeout(ACK_TIMEOUT_MS).emitWithAck(event, payload)) as AckResponse;
  } catch {
    throw new RealtimeError("TIMEOUT", "Le serveur ne répond pas. Réessaie.");
  }
  if (!response.ok) {
    throw new RealtimeError(response.error.code, response.error.message);
  }
  return response as T;
}
