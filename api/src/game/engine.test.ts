import { describe, expect, it } from "vitest";
import type { Question } from "../repositories/quizzes.js";
import type { QuestionSnapshot } from "./engine.js";
import {
  distribution,
  isAnswerCorrect,
  isChoiceValid,
  normalizeTextAnswer,
  rankPlayers,
  rankTeams,
  rankTournament,
  scoreAnswer,
  SCORE_MIN_SPEED_FACTOR,
  STREAK_BONUS,
  STREAK_BONUS_CAP,
  toPublicQuestion,
} from "./engine.js";

function option(text: string, isCorrect: boolean, position = 0): Question["options"][number] {
  return { id: `${text}-${position}`, position, text, mediaKey: null, isCorrect };
}

function question(overrides: Partial<QuestionSnapshot> = {}): QuestionSnapshot {
  return {
    id: "q1",
    position: 0,
    type: "single",
    text: "Capitale de la France ?",
    mediaKey: null,
    durationS: 20,
    points: 1000,
    settings: {},
    options: [option("Paris", true, 0), option("Lyon", false, 1), option("Nice", false, 2)],
    ...overrides,
  };
}

describe("normalizeTextAnswer", () => {
  it("ignore la casse, les accents et les espaces multiples", () => {
    expect(normalizeTextAnswer("  ÉlÉPhant   Gris ")).toBe("elephant gris");
  });
});

describe("isChoiceValid", () => {
  it("accepte un seul index pour un choix unique", () => {
    expect(isChoiceValid("single", 3, [1])).toBe(true);
    expect(isChoiceValid("single", 3, [0, 1])).toBe(false);
  });

  it("accepte plusieurs index distincts pour un choix multiple", () => {
    expect(isChoiceValid("multiple", 4, [0, 2])).toBe(true);
    expect(isChoiceValid("multiple", 4, [2, 2])).toBe(false);
  });

  it("refuse les index hors bornes ou non entiers et les listes vides", () => {
    expect(isChoiceValid("multiple", 3, [3])).toBe(false);
    expect(isChoiceValid("multiple", 3, [-1])).toBe(false);
    expect(isChoiceValid("multiple", 3, [0.5])).toBe(false);
    expect(isChoiceValid("single", 3, [])).toBe(false);
  });

  it("n'accepte qu'un texte non vide et borné pour une réponse libre", () => {
    expect(isChoiceValid("text", 0, "Paris")).toBe(true);
    expect(isChoiceValid("text", 0, "   ")).toBe(false);
    expect(isChoiceValid("text", 0, "a".repeat(201))).toBe(false);
    expect(isChoiceValid("text", 0, [0])).toBe(false);
  });
});

describe("isAnswerCorrect", () => {
  it("valide un choix unique", () => {
    expect(isAnswerCorrect(question(), [0])).toBe(true);
    expect(isAnswerCorrect(question(), [1])).toBe(false);
  });

  it("exige l'ensemble exact des bonnes réponses en choix multiple", () => {
    const multiple = question({
      type: "multiple",
      options: [option("A", true, 0), option("B", true, 1), option("C", false, 2)],
    });
    expect(isAnswerCorrect(multiple, [1, 0])).toBe(true);
    expect(isAnswerCorrect(multiple, [0])).toBe(false);
    expect(isAnswerCorrect(multiple, [0, 1, 2])).toBe(false);
  });

  it("compare une réponse libre sans tenir compte de la casse ni des accents", () => {
    const text = question({
      type: "text",
      options: [option("Éléphant", true)],
    });
    expect(isAnswerCorrect(text, "elephant")).toBe(true);
    expect(isAnswerCorrect(text, "girafe")).toBe(false);
  });
});

describe("scoreAnswer", () => {
  it("ne donne aucun point pour une mauvaise réponse", () => {
    expect(scoreAnswer(question(), false, 0, 3)).toBe(0);
  });

  it("donne le maximum de points pour une réponse instantanée", () => {
    expect(scoreAnswer(question(), true, 0, 0)).toBe(1000);
  });

  it("donne la moitié des points au dernier moment", () => {
    expect(scoreAnswer(question(), true, 20_000, 0)).toBe(Math.round(1000 * SCORE_MIN_SPEED_FACTOR));
  });

  it("ajoute un bonus de série plafonné", () => {
    expect(scoreAnswer(question(), true, 0, 2)).toBe(1000 + 2 * STREAK_BONUS);
    expect(scoreAnswer(question(), true, 0, 50)).toBe(1000 + STREAK_BONUS_CAP * STREAK_BONUS);
  });

  it("borne un temps de réponse hors limites", () => {
    expect(scoreAnswer(question(), true, 999_999, 0)).toBe(500);
    expect(scoreAnswer(question(), true, -5, 0)).toBe(1000);
  });
});

describe("distribution", () => {
  it("compte les choix par option", () => {
    expect(distribution(question(), [[0], [0], [2]])).toEqual({ "0": 2, "1": 0, "2": 1 });
  });

  it("sépare correct et incorrect pour une réponse libre", () => {
    const text = question({ type: "text", options: [option("Paris", true)] });
    expect(distribution(text, ["paris", "Rome"])).toEqual({ correct: 1, incorrect: 1 });
  });
});

describe("toPublicQuestion", () => {
  it("ne divulgue pas les bonnes réponses", () => {
    const publicQuestion = toPublicQuestion(question(), 0, 3, 1000, 1000);
    expect(JSON.stringify(publicQuestion)).not.toContain("isCorrect");
    expect(publicQuestion.endsAt).toBe(21_000);
    expect(publicQuestion.options).toHaveLength(3);
  });
});

describe("rankPlayers", () => {
  const joined = (playerId: string, score: number, joinedAt: number) => ({
    playerId,
    nickname: playerId,
    score,
    joinedAt,
  });

  it("classe par score puis par ordre d'arrivée, avec des rangs ex aequo", () => {
    const ranked = rankPlayers([joined("b", 100, 2), joined("a", 100, 1), joined("c", 300, 3), joined("d", 0, 4)]);
    expect(ranked.map((player) => [player.playerId, player.rank])).toEqual([
      ["c", 1],
      ["a", 2],
      ["b", 2],
      ["d", 4],
    ]);
  });
});

describe("rankTeams", () => {
  const teams = [
    { id: "t1", name: "Rouge", position: 0 },
    { id: "t2", name: "Bleue", position: 1 },
    { id: "t3", name: "Verte", position: 2 },
  ];

  it("classe par score moyen arrondi et ignore les équipes vides", () => {
    const ranked = rankTeams(teams, [
      { teamId: "t1", score: 100 },
      { teamId: "t1", score: 201 },
      { teamId: "t2", score: 400 },
    ]);
    expect(ranked.map((team) => [team.teamId, team.rank, team.score, team.members])).toEqual([
      ["t2", 1, 400, 1],
      ["t1", 2, 151, 2],
    ]);
  });

  it("départage les égalités par la position de l'équipe", () => {
    const ranked = rankTeams(teams, [
      { teamId: "t2", score: 100 },
      { teamId: "t1", score: 100 },
    ]);
    expect(ranked.map((team) => [team.teamId, team.rank])).toEqual([
      ["t1", 1],
      ["t2", 1],
    ]);
  });
});

describe("rankTournament", () => {
  const player = (playerId: string, score: number, eliminatedAt: number | null, lastResponseMs: number | null) => ({
    playerId,
    nickname: playerId,
    score,
    joinedAt: 0,
    eliminatedAt,
    lastResponseMs,
  });

  it("place les survivants avant les éliminés, du plus tardif au plus précoce", () => {
    const ranked = rankTournament(
      [player("out1", 900, 1, null), player("alive", 10, null, null), player("out3", 5, 3, null)],
      false,
    );
    expect(ranked.map((entry) => entry.playerId)).toEqual(["alive", "out3", "out1"]);
    expect(ranked.map((entry) => entry.eliminated)).toEqual([false, true, true]);
  });

  it("départage les survivants par le score avant la dernière question", () => {
    const ranked = rankTournament([player("slow", 900, null, 9000), player("fast", 100, null, 1000)], false);
    expect(ranked[0]?.playerId).toBe("slow");
  });

  it("départage les survivants par la réponse la plus rapide à la dernière question", () => {
    const ranked = rankTournament(
      [player("slow", 900, null, 9000), player("fast", 100, null, 1000), player("none", 5000, null, null)],
      true,
    );
    expect(ranked.map((entry) => entry.playerId)).toEqual(["fast", "slow", "none"]);
  });

  it("attribue des rangs uniques", () => {
    const ranked = rankTournament([player("a", 1, null, 10), player("b", 1, null, 10)], true);
    expect(ranked.map((entry) => entry.rank)).toEqual([1, 2]);
  });
});
