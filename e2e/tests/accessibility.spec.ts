import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { createGame, createQuiz, joinGame, registerHost, rightWrong } from "./helpers";

async function expectAccessible(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const summary = results.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact,
    nodes: violation.nodes.map((node) => node.target.join(" ")),
  }));
  expect(summary, `violations d'accessibilité sur ${label}`).toEqual([]);
}

test.describe("accessibilité (axe, WCAG 2.1 AA)", () => {
  test("pages publiques", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Connexion" })).toBeVisible();
    await expectAccessible(page, "la connexion");

    await page.goto("/register");
    await expect(page.getByRole("heading", { name: "Créer un compte" })).toBeVisible();
    await expectAccessible(page, "l'inscription");

    await page.goto("/join");
    await expect(page.getByRole("heading", { name: "Rejoindre une partie" })).toBeVisible();
    await expectAccessible(page, "la saisie du code");

    await page.getByLabel("Code de la partie").fill("000000");
    await page.getByRole("button", { name: "Valider" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expectAccessible(page, "la saisie du code avec une erreur");
  });

  test("espace animateur", async ({ page }) => {
    await registerHost(page.request);
    const quizId = await createQuiz(page.request, "Accessibilité", [rightWrong("Question A11y")]);

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Mes quiz" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Accessibilité" })).toBeVisible();
    await expectAccessible(page, "le tableau de bord");

    await page.goto(`/quizzes/${quizId}`);
    await expect(page.getByText("Question A11y")).toBeVisible();
    await expectAccessible(page, "l'éditeur de quiz");

    await page.getByRole("button", { name: "+ Ajouter une question" }).click();
    await expectAccessible(page, "le formulaire de question");

    await page.goto("/history");
    await expect(page.getByRole("heading", { name: /Historique/ })).toBeVisible();
    await expectAccessible(page, "l'historique");
  });

  test("écrans de partie (animateur et joueur)", async ({ page, browser }) => {
    await registerHost(page.request);
    const quizId = await createQuiz(page.request, "Partie A11y", [rightWrong("Q1"), rightWrong("Q2")]);
    const game = await createGame(page.request, quizId, "tournament");

    await page.goto(`/host/${game.id}`);
    const player = await joinGame(browser, game.pin, "Alice");
    const second = await joinGame(browser, game.pin, "Bob");
    await expect(page.locator(".player-count")).toHaveText("2");
    await expectAccessible(page, "le salon de l'animateur");
    await expectAccessible(player.page, "l'attente du joueur");

    await page.getByRole("button", { name: "Démarrer la partie" }).click();
    await expect(player.page.getByRole("button", { name: /Bonne/ })).toBeVisible();
    await expectAccessible(page, "la question côté animateur");
    await expectAccessible(player.page, "la question côté joueur");

    await player.page.getByRole("button", { name: /Bonne/ }).click();
    await second.page.getByRole("button", { name: /Mauvaise/ }).click();
    await expect(second.page.getByRole("heading", { name: "Éliminé !" })).toBeVisible();
    await expectAccessible(page, "la révélation côté animateur");
    await expectAccessible(player.page, "la révélation côté joueur");
    await expectAccessible(second.page, "l'écran d'élimination");

    await page.getByRole("button", { name: "Résultats finaux" }).click();
    await expect(page.getByRole("heading", { name: "Classement final" })).toBeVisible();
    await expectAccessible(page, "le classement final");
    await expectAccessible(player.page, "la fin de partie du joueur");

    await player.context.close();
    await second.context.close();
  });

  test("le lien d'évitement mène au contenu principal au clavier", async ({ page }) => {
    await page.goto("/login");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Aller au contenu" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport();
    await page.keyboard.press("Enter");
    await expect(page.locator("main#contenu")).toBeFocused();
  });

  test("chaque écran a un titre de page distinct", async ({ page }) => {
    await page.goto("/login");
    await expect(page).toHaveTitle("Connexion · Epiquiz");
    await page.goto("/register");
    await expect(page).toHaveTitle("Créer un compte · Epiquiz");
    await page.goto("/join");
    await expect(page).toHaveTitle("Rejoindre une partie · Epiquiz");
  });

  test("la navigation au clavier atteint les champs et boutons de la connexion", async ({ page }) => {
    await page.goto("/login");
    await page.keyboard.press("Tab");
    const visited: string[] = [];
    for (let step = 0; step < 8; step++) {
      visited.push(await page.evaluate(() => document.activeElement?.textContent?.trim() || document.activeElement?.tagName || ""));
      await page.keyboard.press("Tab");
    }
    expect(visited.join("|")).toContain("Se connecter");
  });
});
