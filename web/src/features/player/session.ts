export interface StoredSession {
  pin: string;
  playerId: string;
  playerToken: string;
  nickname: string;
  savedAt: number;
}

export const PLAYER_SESSION_KEY = "epiquiz:player";

const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function readSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(PLAYER_SESSION_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as StoredSession;
    if (typeof stored.savedAt !== "number" || Date.now() - stored.savedAt > SESSION_MAX_AGE_MS) {
      localStorage.removeItem(PLAYER_SESSION_KEY);
      return null;
    }
    return stored;
  } catch {
    return null;
  }
}

export function saveSession(session: Omit<StoredSession, "savedAt">): StoredSession {
  const stored = { ...session, savedAt: Date.now() };
  try {
    localStorage.setItem(PLAYER_SESSION_KEY, JSON.stringify(stored));
  } catch {
    return stored;
  }
  return stored;
}

export function clearSession(): void {
  try {
    localStorage.removeItem(PLAYER_SESSION_KEY);
  } catch {
    return;
  }
}

export function resumableSession(requestedPin: string): StoredSession | null {
  const stored = readSession();
  if (stored && requestedPin !== "" && requestedPin !== stored.pin) {
    clearSession();
    return null;
  }
  return stored;
}
