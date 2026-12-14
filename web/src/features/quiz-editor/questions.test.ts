import { describe, expect, it } from "vitest";
import { blankOptions, normalizeOptions, toInput, validateDraft, type QuestionDraft } from "./questions";

function draft(overrides: Partial<QuestionDraft> = {}): QuestionDraft {
  return {
    type: "single",
    text: "Capitale de la France ?",
    durationS: 20,
    points: 1000,
    options: [
      { text: "Paris", isCorrect: true },
      { text: "Lyon", isCorrect: false },
    ],
    ...overrides,
  };
}

describe("validateDraft", () => {
  it("accepte une question valide", () => {
    expect(validateDraft(draft())).toBeNull();
  });

  it("explique ce qui manque dans l'énoncé", () => {
    expect(validateDraft(draft({ text: "   " }))).toBe("Écris l'énoncé de la question.");
    expect(validateDraft(draft({ text: "a".repeat(501) }))).toBe("L'énoncé ne peut pas dépasser 500 caractères.");
  });

  it("borne la durée et les points", () => {
    expect(validateDraft(draft({ durationS: 4 }))).toBe("La durée doit être comprise entre 5 et 300 secondes.");
    expect(validateDraft(draft({ points: -1 }))).toBe("Les points doivent être compris entre 0 et 10 000.");
  });

  it("exige des réponses remplies", () => {
    const options = [
      { text: "Paris", isCorrect: true },
      { text: " ", isCorrect: false },
    ];
    expect(validateDraft(draft({ options }))).toBe("Remplis toutes les réponses ou supprime celles qui sont vides.");
  });

  it("exige une bonne réponse selon le type", () => {
    const none = [
      { text: "A", isCorrect: false },
      { text: "B", isCorrect: false },
    ];
    expect(validateDraft(draft({ options: none }))).toBe("Choisis une bonne réponse.");
    expect(validateDraft(draft({ type: "multiple", options: none }))).toBe("Coche au moins une bonne réponse.");
  });
});

describe("normalizeOptions", () => {
  it("garde une seule bonne réponse en choix unique", () => {
    const options = normalizeOptions("single", [
      { text: "A", isCorrect: true },
      { text: "B", isCorrect: true },
    ]);
    expect(options.map((option) => option.isCorrect)).toEqual([true, false]);
  });

  it("complète jusqu'au minimum et tronque au maximum", () => {
    expect(normalizeOptions("single", [{ text: "A", isCorrect: true }])).toHaveLength(2);
    const many = Array.from({ length: 9 }, (_unused, index) => ({ text: String(index), isCorrect: index === 0 }));
    expect(normalizeOptions("multiple", many)).toHaveLength(6);
  });

  it("marque toutes les réponses d'une question libre comme acceptées", () => {
    expect(normalizeOptions("text", [{ text: "A", isCorrect: false }]).every((option) => option.isCorrect)).toBe(true);
  });

  it("impose Vrai / Faux pour une question vrai ou faux", () => {
    expect(normalizeOptions("true_false", [{ text: "x", isCorrect: true }])).toEqual(blankOptions("true_false"));
  });
});

describe("toInput", () => {
  it("retire les espaces autour des textes", () => {
    const input = toInput(draft({ text: "  Question  ", options: [{ text: " A ", isCorrect: true }] }));
    expect(input.text).toBe("Question");
    expect(input.options[0]?.text).toBe("A");
  });
});
