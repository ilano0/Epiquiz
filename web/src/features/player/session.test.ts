import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearSession, readSession, resumableSession, saveSession, PLAYER_SESSION_KEY } from "./session";

function stubStorage(): Map<string, string> {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  return store;
}

const session = { pin: "123456", playerId: "p1", playerToken: "tok", nickname: "Léa" };

describe("session du joueur", () => {
  let store: Map<string, string>;

  beforeEach(() => {
    vi.useRealTimers();
    store = stubStorage();
  });

  it("restaure une session enregistrée", () => {
    saveSession(session);
    expect(readSession()).toMatchObject(session);
  });

  it("ignore et supprime une session trop ancienne", () => {
    store.set(PLAYER_SESSION_KEY, JSON.stringify({ ...session, savedAt: Date.now() - 13 * 60 * 60 * 1000 }));
    expect(readSession()).toBeNull();
    expect(store.has(PLAYER_SESSION_KEY)).toBe(false);
  });

  it("ignore un contenu corrompu", () => {
    store.set(PLAYER_SESSION_KEY, "{pas du json");
    expect(readSession()).toBeNull();
  });

  it("abandonne la session si le code demandé est celui d'une autre partie", () => {
    saveSession(session);
    expect(resumableSession("654321")).toBeNull();
    expect(readSession()).toBeNull();
  });

  it("conserve la session pour le même code ou sans code demandé", () => {
    saveSession(session);
    expect(resumableSession("123456")).not.toBeNull();
    expect(resumableSession("")).not.toBeNull();
  });

  it("efface la session", () => {
    saveSession(session);
    clearSession();
    expect(readSession()).toBeNull();
  });
});
