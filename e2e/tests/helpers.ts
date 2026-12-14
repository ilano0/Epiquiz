import { devices, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";

export const PASSWORD = "motdepasse-e2e";

export interface QuestionSeed {
  type?: "single" | "multiple" | "true_false" | "text";
  text: string;
  options: { text: string; isCorrect: boolean }[];
  durationS?: number;
}

export function uniqueEmail(prefix = "hote"): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@e2e.test`;
}

export async function registerHost(request: APIRequestContext, displayName = "Animateur E2E"): Promise<string> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const email = uniqueEmail();
    const response = await request.post("/api/auth/register", { data: { email, password: PASSWORD, displayName } });
    if (response.status() === 429) {
      const wait = Number(response.headers()["retry-after"] ?? 60);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      continue;
    }
    expect(response.status(), "inscription de l'animateur").toBe(201);
    return email;
  }
  throw new Error("Inscription impossible : limite de débit atteinte");
}

export async function createQuiz(request: APIRequestContext, title: string, questions: QuestionSeed[]): Promise<string> {
  const created = await request.post("/api/quizzes", { data: { title, description: "Quiz de test" } });
  expect(created.status()).toBe(201);
  const quizId = ((await created.json()) as { quiz: { id: string } }).quiz.id;
  for (const question of questions) {
    const added = await request.post(`/api/quizzes/${quizId}/questions`, {
      data: { type: "single", durationS: 30, points: 1000, ...question },
    });
    expect(added.status(), "ajout d'une question").toBe(201);
  }
  return quizId;
}

export async function createGame(
  request: APIRequestContext,
  quizId: string,
  mode: "classic" | "team" | "tournament" = "classic",
): Promise<{ id: string; pin: string }> {
  const response = await request.post("/api/games", { data: { quizId, mode } });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { game: { id: string; pin: string } }).game;
}

export function rightWrong(text: string): QuestionSeed {
  return {
    text,
    options: [
      { text: "Bonne", isCorrect: true },
      { text: "Mauvaise", isCorrect: false },
    ],
  };
}

export interface Player {
  context: BrowserContext;
  page: Page;
}

export async function joinGame(browser: Browser, pin: string, nickname: string): Promise<Player> {
  const context = await browser.newContext({ ...devices["Pixel 7"], locale: "fr-FR" });
  const page = await context.newPage();
  await page.goto("/join");
  await page.getByLabel("Code de la partie").fill(pin);
  await page.getByRole("button", { name: "Valider" }).click();
  await page.getByRole("textbox", { name: "Pseudo" }).fill(nickname);
  await page.getByRole("button", { name: "C'est parti !" }).click();
  await expect(page.getByText("Tu es dans la partie !")).toBeVisible();
  return { context, page };
}
