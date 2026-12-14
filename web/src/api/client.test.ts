import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, errorMessage, GENERIC_ERROR, NETWORK_ERROR, request } from "./client";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("errorMessage", () => {
  it("traduit les codes connus de l'API", () => {
    expect(errorMessage(new ApiError(401, "invalid_credentials"))).toBe("E-mail ou mot de passe incorrect.");
    expect(errorMessage(new ApiError(409, "email_already_used"))).toBe("Un compte existe déjà avec cet e-mail.");
    expect(errorMessage(new ApiError(409, "quiz_empty"))).toBe("Ajoute au moins une question avant de lancer une partie.");
  });

  it("préfère un message propre à l'écran quand il est fourni", () => {
    expect(errorMessage(new ApiError(404, "not_found"), { not_found: "Rapport introuvable." })).toBe(
      "Rapport introuvable.",
    );
  });

  it("signale une panne réseau", () => {
    expect(errorMessage(new ApiError(0, "network_error"))).toBe(NETWORK_ERROR);
  });

  it("retombe sur le message générique pour un code ou une erreur inconnus", () => {
    expect(errorMessage(new ApiError(500, "internal_error"))).toBe(GENERIC_ERROR);
    expect(errorMessage(new Error("boom"))).toBe(GENERIC_ERROR);
    expect(errorMessage(undefined)).toBe(GENERIC_ERROR);
  });
});

describe("request", () => {
  it("renvoie le JSON d'une réponse réussie", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 })));
    await expect(request("/x")).resolves.toEqual({ ok: 1 });
  });

  it("transforme une réponse d'erreur en ApiError avec le code du serveur", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: "invalid_credentials" }), { status: 401 })),
    );
    await expect(request("/auth/login")).rejects.toMatchObject({ status: 401, code: "invalid_credentials" });
  });

  it("utilise un code inconnu quand le corps n'est pas du JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 502 })));
    await expect(request("/x")).rejects.toMatchObject({ status: 502, code: "unknown_error" });
  });

  it("transforme une panne réseau en ApiError network_error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(request("/x")).rejects.toMatchObject({ status: 0, code: "network_error" });
  });

  it("envoie le corps en JSON", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    await request("/x", { method: "POST", body: { a: 1 } });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/x",
      expect.objectContaining({ method: "POST", body: '{"a":1}' }),
    );
  });
});
