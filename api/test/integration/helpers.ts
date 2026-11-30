import { io, type Socket } from "socket.io-client";

export const BASE_URL = process.env.EPIQUIZ_URL ?? "http://localhost:8080";
const WAIT_MS = 5000;

export interface QuestionSeed {
  type: "single" | "multiple" | "true_false" | "text";
  text: string;
  points?: number;
  options: { text: string; isCorrect: boolean }[];
}

export interface Received {
  event: string;
  payload: unknown;
}

export interface Client {
  socket: Socket;
  events: Received[];
  waitFor<T>(event: string, predicate?: (payload: T) => boolean, from?: number): Promise<T>;
  ack<T = Record<string, unknown>>(event: string, payload?: unknown): Promise<T & { ok: boolean; error?: { code: string } }>;
  close(): void;
}

async function api<T>(path: string, init: { method?: string; body?: unknown; cookie?: string } = {}): Promise<{ status: number; body: T; headers: Headers }> {
  const res = await fetch(`${BASE_URL}/api${path}`, {
    method: init.method ?? "GET",
    headers: {
      ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(init.cookie ? { Cookie: init.cookie } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T, headers: res.headers };
}

export async function registerHost(): Promise<string> {
  const res = await api("/auth/register", {
    method: "POST",
    body: { email: `it-${Date.now()}-${Math.random().toString(36).slice(2)}@test.local`, password: "password123", displayName: "Test" },
  });
  const cookie = res.headers.get("set-cookie")?.split(";")[0];
  if (res.status !== 201 || !cookie) {
    throw new Error(`Inscription impossible (${res.status})`);
  }
  return cookie;
}

export async function createGame(cookie: string, questions: QuestionSeed[]): Promise<{ id: string; pin: string }> {
  const quiz = await api<{ quiz: { id: string } }>("/quizzes", { method: "POST", cookie, body: { title: "Test" } });
  for (const question of questions) {
    const res = await api(`/quizzes/${quiz.body.quiz.id}/questions`, { method: "POST", cookie, body: question });
    if (res.status !== 201) throw new Error(`Question refusée (${res.status})`);
  }
  const game = await api<{ game: { id: string; pin: string } }>("/games", {
    method: "POST",
    cookie,
    body: { quizId: quiz.body.quiz.id },
  });
  if (game.status !== 201) throw new Error(`Création de partie impossible (${game.status})`);
  return game.body.game;
}

export async function connect(role: "host" | "player", cookie?: string): Promise<Client> {
  const socket = io(`${BASE_URL}/game`, {
    transports: ["websocket"],
    auth: { role },
    reconnection: false,
    forceNew: true,
    extraHeaders: cookie ? { Cookie: cookie } : undefined,
  });
  const events: Received[] = [];
  const waiters = new Set<() => void>();
  socket.onAny((event: string, payload: unknown) => {
    events.push({ event, payload });
    for (const check of waiters) check();
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", () => resolve());
    socket.once("connect_error", reject);
  });

  return {
    socket,
    events,
    waitFor<T>(event: string, predicate: (payload: T) => boolean = () => true, from = 0): Promise<T> {
      return new Promise((resolve, reject) => {
        let seen = from;
        const check = () => {
          for (; seen < events.length; seen++) {
            const received = events[seen]!;
            if (received.event === event && predicate(received.payload as T)) {
              waiters.delete(check);
              clearTimeout(timer);
              resolve(received.payload as T);
              return;
            }
          }
        };
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`Événement ${event} non reçu`));
        }, WAIT_MS);
        waiters.add(check);
        check();
      });
    },
    async ack(event, payload = {}) {
      return socket.timeout(WAIT_MS).emitWithAck(event, payload);
    },
    close() {
      socket.disconnect();
    },
  };
}

export async function joinAs(pin: string, nickname: string): Promise<Client & { playerId: string }> {
  const client = await connect("player");
  const joined = await client.ack<{ playerId: string }>("player:join", { pin, nickname });
  if (!joined.ok) throw new Error(`Jonction refusée : ${joined.error?.code}`);
  return Object.assign(client, { playerId: joined.playerId });
}

export function uniqueNickname(prefix: string): string {
  return `${prefix}${Math.random().toString(36).slice(2, 8)}`;
}
