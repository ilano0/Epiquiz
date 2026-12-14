import { expect, test } from "@playwright/test";
import { createGame, createQuiz, joinGame, registerHost, rightWrong } from "./helpers";

test.describe("parcours complet d'une partie", () => {
  test("mode tournoi : élimination, spectateur, victoire du dernier en lice", async ({ browser, page }) => {
    await registerHost(page.request);
    const quizId = await createQuiz(page.request, "Tournoi E2E", [rightWrong("Q1"), rightWrong("Q2"), rightWrong("Q3")]);
    const game = await createGame(page.request, quizId, "tournament");

    await page.goto(`/host/${game.id}`);
    await expect(page.getByLabel("Code de la partie")).toContainText(game.pin.slice(0, 3));
    await expect(page.getByText("tournoi : une erreur et tu es éliminé")).toBeVisible();

    const alice = await joinGame(browser, game.pin, "Alice");
    const bob = await joinGame(browser, game.pin, "Bob");
    const carol = await joinGame(browser, game.pin, "Carol");
    await expect(page.locator(".player-count")).toHaveText("3");

    await page.getByRole("button", { name: "Démarrer la partie" }).click();
    await expect(page.getByRole("heading", { name: "Q1" })).toBeVisible();

    await alice.page.getByRole("button", { name: /Bonne/ }).click();
    await carol.page.getByRole("button", { name: /Bonne/ }).click();
    await bob.page.getByRole("button", { name: /Mauvaise/ }).click();

    await expect(bob.page.getByRole("heading", { name: "Éliminé !" })).toBeVisible();
    await expect(alice.page.getByText("Tu es toujours en lice, 2 survivants.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "1 éliminé" })).toBeVisible();
    await expect(page.getByText("Bob", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Classement" }).click();
    await expect(page.getByRole("heading", { name: "2 survivants" })).toBeVisible();
    await page.getByRole("button", { name: "Question suivante" }).click();

    await expect(bob.page.getByRole("heading", { name: "Tu es éliminé" })).toBeVisible();
    await expect(bob.page.getByRole("button", { name: /Bonne/ })).toHaveCount(0);

    await alice.page.getByRole("button", { name: /Bonne/ }).click();
    await carol.page.getByRole("button", { name: /Mauvaise/ }).click();
    await expect(carol.page.getByRole("heading", { name: "Éliminé !" })).toBeVisible();

    await page.getByRole("button", { name: "Résultats finaux" }).click();
    await expect(page.getByRole("heading", { name: "Classement final" })).toBeVisible();
    await expect(alice.page.getByRole("heading", { name: "Tu as gagné !" })).toBeVisible();
    await expect(page.locator(".ranking-row").first()).toContainText("Alice");

    await alice.context.close();
    await bob.context.close();
    await carol.context.close();
  });

  test("mode classique : question à réponse libre, classement et rapport", async ({ browser, page }) => {
    await registerHost(page.request);
    const quizId = await createQuiz(page.request, "Classique E2E", [
      {
        type: "text",
        text: "Capitale de la France ?",
        options: [{ text: "Paris", isCorrect: true }],
      },
      rightWrong("Deuxième question"),
    ]);
    const game = await createGame(page.request, quizId, "classic");

    await page.goto(`/host/${game.id}`);
    const lea = await joinGame(browser, game.pin, "Léa");
    await page.getByRole("button", { name: "Démarrer la partie" }).click();

    await lea.page.getByLabel("Ta réponse").fill("  paris ");
    await lea.page.getByRole("button", { name: "Envoyer" }).click();
    await expect(lea.page.getByRole("heading", { name: "Bonne réponse !" })).toBeVisible();
    await expect(page.getByText("Réponse attendue")).toBeVisible();

    await page.getByRole("button", { name: "Classement" }).click();
    await page.getByRole("button", { name: "Question suivante" }).click();
    await lea.page.getByRole("button", { name: /Mauvaise/ }).click();
    await expect(lea.page.getByRole("heading", { name: "Raté !" })).toBeVisible();

    await page.getByRole("button", { name: "Résultats finaux" }).click();
    await expect(page.getByRole("heading", { name: "Classement final" })).toBeVisible();
    await expect(lea.page.getByRole("heading", { name: "Partie terminée" })).toBeVisible();

    await page.getByRole("link", { name: "Voir le rapport" }).click();
    await expect(page.getByRole("heading", { name: /Classique E2E/ })).toBeVisible();
    await expect(page.getByRole("cell", { name: "Léa" }).or(page.getByRole("rowheader", { name: "Léa" }))).toBeVisible();

    const csv = await page.request.get(`/api/games/${game.id}/export.csv`);
    expect(csv.status()).toBe(200);
    expect(await csv.text()).toContain("Léa");

    await lea.context.close();
  });

  test("un joueur déconnecté retrouve sa place en rechargeant la page", async ({ browser, page }) => {
    await registerHost(page.request);
    const quizId = await createQuiz(page.request, "Reprise E2E", [rightWrong("Q1")]);
    const game = await createGame(page.request, quizId);

    await page.goto(`/host/${game.id}`);
    const zoe = await joinGame(browser, game.pin, "Zoé");
    await page.getByRole("button", { name: "Démarrer la partie" }).click();
    await expect(zoe.page.getByRole("button", { name: /Bonne/ })).toBeVisible();

    await zoe.page.reload();
    await expect(zoe.page.getByRole("button", { name: /Bonne/ })).toBeVisible();
    await zoe.page.getByRole("button", { name: /Bonne/ }).click();
    await expect(zoe.page.getByRole("heading", { name: "Bonne réponse !" })).toBeVisible();

    await zoe.context.close();
  });
});
