import { describe, expect, it } from "vitest";
import { titleFor } from "./DocumentTitle";

describe("titleFor", () => {
  it("donne un titre propre à chaque écran", () => {
    expect(titleFor("/login")).toBe("Connexion · Epiquiz");
    expect(titleFor("/")).toBe("Mes quiz · Epiquiz");
    expect(titleFor("/host/abc")).toBe("Partie en cours · Epiquiz");
    expect(titleFor("/quizzes/abc")).toBe("Édition du quiz · Epiquiz");
  });

  it("distingue le rapport de partie du rapport d'un joueur", () => {
    expect(titleFor("/history/g1")).toBe("Rapport de la partie · Epiquiz");
    expect(titleFor("/history/g1/players/p1")).toBe("Rapport du joueur · Epiquiz");
  });

  it("retombe sur le nom du site pour une route inconnue", () => {
    expect(titleFor("/inconnu/profond")).toBe("Epiquiz");
  });
});
