import { describe, expect, it } from "vitest";
import { isNicknameForbidden, isNicknameValid, nicknameKey, normalizeNickname } from "./nickname.js";

describe("normalizeNickname", () => {
  it("retire les espaces superflus", () => {
    expect(normalizeNickname("  Jean   Paul ")).toBe("Jean Paul");
  });
});

describe("isNicknameValid", () => {
  it("accepte des pseudos courants, accents compris", () => {
    expect(isNicknameValid("Léa")).toBe(true);
    expect(isNicknameValid("Player_42")).toBe(true);
  });

  it("refuse les pseudos trop courts, trop longs ou avec des caractères interdits", () => {
    expect(isNicknameValid("a")).toBe(false);
    expect(isNicknameValid("a".repeat(21))).toBe(false);
    expect(isNicknameValid("<script>")).toBe(false);
    expect(isNicknameValid("_start")).toBe(false);
  });
});

describe("isNicknameForbidden", () => {
  it("laisse passer un pseudo anodin", () => {
    expect(isNicknameForbidden("Lea")).toBe(false);
    expect(isNicknameForbidden("Constance")).toBe(false);
  });

  it("détecte un mot interdit même déguisé", () => {
    expect(isNicknameForbidden("connard")).toBe(true);
    expect(isNicknameForbidden("C0nn4rd")).toBe(true);
    expect(isNicknameForbidden("coooon")).toBe(true);
  });
});

describe("nicknameKey", () => {
  it("rend les pseudos comparables sans tenir compte de la casse", () => {
    expect(nicknameKey("LÉA")).toBe(nicknameKey("léa"));
  });
});
