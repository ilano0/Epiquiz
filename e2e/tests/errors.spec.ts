import { expect, test } from "@playwright/test";
import { PASSWORD, registerHost, uniqueEmail } from "./helpers";

test.describe("messages d'erreur", () => {
  test("connexion avec de mauvais identifiants", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(uniqueEmail("inconnu"));
    await page.getByLabel("Mot de passe").fill(PASSWORD);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page.getByRole("alert")).toHaveText("E-mail ou mot de passe incorrect.");
  });

  test("inscription avec un e-mail déjà utilisé", async ({ page, browser }) => {
    const email = await registerHost(page.request);
    const context = await browser.newContext();
    const other = await context.newPage();
    await other.goto("/register");
    await other.getByLabel("Nom affiché").fill("Doublon");
    await other.getByLabel("E-mail").fill(email);
    await other.getByLabel(/Mot de passe/).fill(PASSWORD);
    await other.getByRole("button", { name: "Créer mon compte" }).click();
    await expect(other.getByRole("alert")).toHaveText("Un compte existe déjà avec cet e-mail.");
    await context.close();
  });

  test("serveur injoignable pendant la connexion", async ({ page }) => {
    await page.route("**/api/auth/login", (route) => route.abort("connectionrefused"));
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(uniqueEmail());
    await page.getByLabel("Mot de passe").fill(PASSWORD);
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page.getByRole("alert")).toHaveText("Connexion au serveur impossible. Vérifie ta connexion et réessaie.");
  });

  test("code de partie inexistant et pseudo refusé", async ({ page }) => {
    await page.goto("/join");
    await page.getByLabel("Code de la partie").fill("12345");
    await page.getByRole("button", { name: "Valider" }).click();
    await expect(page.getByRole("alert")).toHaveText("Le code de la partie contient 6 chiffres.");

    await page.getByLabel("Code de la partie").fill("000000");
    await page.getByRole("button", { name: "Valider" }).click();
    await expect(page.getByRole("alert")).toHaveText("Aucune partie ne correspond à ce code.");
  });

  test("question invalide dans l'éditeur", async ({ page }) => {
    await registerHost(page.request);
    await page.goto("/");
    await page.getByLabel("Titre du nouveau quiz").fill("Éditeur E2E");
    await page.getByRole("button", { name: "Créer un quiz" }).click();
    await page.getByRole("button", { name: "+ Ajouter une question" }).click();
    await page.getByRole("button", { name: "Ajouter la question" }).click();
    await expect(page.getByRole("alert")).toHaveText("Écris l'énoncé de la question.");
  });

  test("la zone animateur redirige vers la connexion quand on n'est pas connecté", async ({ page }) => {
    await page.goto("/history");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("l'API répond par un code d'erreur lisible", async ({ request }) => {
    const unauthenticated = await request.get("/api/quizzes");
    expect(unauthenticated.status()).toBe(401);
    expect(await unauthenticated.json()).toEqual({ error: "unauthenticated" });

    const invalid = await request.post("/api/auth/register", { data: { email: "pas-un-mail", password: "court" } });
    expect(invalid.status()).toBe(400);
    expect(((await invalid.json()) as { error: string }).error).toBe("invalid_input");

    const unknownRoute = await request.get("/api/n-existe-pas");
    expect(unknownRoute.status()).toBe(404);
  });
});
