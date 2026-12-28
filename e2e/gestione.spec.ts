/** Inviti, permessi del redattore, richiesta di modifiche, caricamento media e modulo Telegram. */
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

const ADMIN = "gestione@example.test";
const EDITOR = "redattrice@example.test";
const PASSWORD = "password-di-prova-e2e";
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpXJQAAAABJRU5ErkJggg==", "base64");

async function acceptAndLogin(page: Page, invite: string, email: string) {
  await page.goto(invite);
  await page.getByLabel("Nuova password").fill(PASSWORD);
  await page.getByLabel("Ripeti la password").fill(PASSWORD);
  await page.getByRole("button", { name: "Imposta la password" }).click();
  await page.getByRole("link", { name: /Accedi con/ }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accedi" }).click();
  await expect(page.getByRole("heading", { name: "Panoramica" })).toBeVisible();
}

test("redattrice invitata: solo il suo brand, nessuna approvazione", async ({ page, browser }) => {
  const output = execFileSync("node", ["dist/admin.mjs", "create-admin", ADMIN, "Gea Stione"], { encoding: "utf8" });
  await acceptAndLogin(page, output.match(/https?:\S+\/invito\/\S+/)![0], ADMIN);

  await page.goto("/brand");
  const newBrand = page.getByRole("region", { name: "Nuovo brand" });
  for (const name of ["Brand Visibile", "Brand Nascosto"]) {
    await newBrand.getByLabel("Nome").fill(name);
    await newBrand.getByRole("button", { name: "Crea brand" }).click();
    await expect(page.locator("summary").filter({ hasText: name })).toBeVisible();
  }

  // Account Telegram: il token si salva ma non torna mai nella pagina.
  const token = "123456:TokenInventatoPerLaProva";
  await page.goto("/account");
  const details = page.getByRole("region", { name: "Brand Visibile" }).locator("details").filter({ hasText: "Nuovo account" });
  await details.locator("summary").click();
  await details.getByLabel("Piattaforma").selectOption("telegram");
  await details.getByLabel("Pubblicazione").selectOption("telegram");
  await details.getByLabel("Nome", { exact: true }).fill("Canale di prova");
  await details.getByLabel(/Canale o chat/).fill("@canaleprova");
  await details.getByLabel(/Token del bot/).fill(token);
  await details.getByRole("button", { name: "Aggiungi account" }).click();
  await expect(page.locator("summary").filter({ hasText: "Canale di prova" })).toBeVisible();
  await page.reload();
  expect(await page.content()).not.toContain(token);

  await page.goto("/utenti");
  const invite = page.getByRole("region", { name: "Invita" });
  await invite.getByLabel("Nome", { exact: true }).fill("Rea Dattrice");
  await invite.getByLabel("Email").fill(EDITOR);
  await invite.getByLabel("Brand Visibile").selectOption("editor");
  await invite.getByRole("button", { name: "Crea invito" }).click();
  const link = await invite.getByLabel("Collegamento di invito").inputValue();

  const context = await browser.newContext({ locale: "it-IT", timezoneId: "Europe/Rome" });
  const editor = await context.newPage();
  await acceptAndLogin(editor, link, EDITOR);
  await expect(editor.getByText("Brand Visibile").first()).toBeVisible();
  await expect(editor.getByText("Brand Nascosto")).toHaveCount(0);
  expect((await editor.goto("/utenti"))!.status()).toBe(404);

  // Caricamento dalla libreria: un file valido entra, uno mascherato viene rifiutato.
  await editor.goto("/media");
  await editor.getByLabel("Carica file").setInputFiles([
    { name: "16-12-2026-01.png", mimeType: "image/png", buffer: PNG },
    { name: "finto.png", mimeType: "image/png", buffer: Buffer.from("<html>non un'immagine</html>") },
  ]);
  await expect(editor.getByText("16-12-2026-01.png").first()).toBeVisible();
  await expect(editor.getByText(/finto\.png: Formato non ammesso/)).toBeVisible();

  await editor.goto("/post/nuovo");
  await editor.getByLabel("Titolo").fill("Da correggere");
  await editor.getByLabel(/Data e ora/).fill("2027-04-10T10:00");
  await editor.getByRole("checkbox", { name: /Canale di prova/ }).check();
  await editor.getByLabel(/Testo comune/).fill("Prima stesura");
  await editor.getByRole("button", { name: "Salva e manda in revisione" }).click();
  await editor.waitForURL(/\/post\/(?!nuovo)/);
  await expect(editor.getByRole("button", { name: "Approva" })).toHaveCount(0);
  const url = editor.url();

  await page.goto("/approvazioni");
  const review = page.getByRole("region", { name: "Brand Visibile" });
  await review.locator("summary").filter({ hasText: "Richiedi modifiche" }).click();
  await review.getByLabel("Nota").fill("Accorcia il testo");
  await review.getByRole("button", { name: "Invia richiesta" }).click();
  await expect(review).toHaveCount(0);

  await editor.goto(url);
  await expect(editor.getByText("Accorcia il testo")).toBeVisible();
  await editor.getByLabel(/Testo comune/).fill("Breve");
  await editor.getByRole("button", { name: "Salva e manda in revisione" }).click();
  await expect(editor.getByText("Da approvare").first()).toBeVisible();

  // Un utente disattivato perde subito l'accesso.
  await page.goto("/utenti");
  const user = page.locator("details").filter({ hasText: EDITOR });
  await user.locator("summary").click();
  await user.getByLabel("Disattivato").check();
  await user.getByRole("button", { name: "Salva ruoli" }).click();
  await expect(page.locator("summary").filter({ hasText: EDITOR }).getByText("Disattivato")).toBeVisible();
  await editor.goto("/calendario");
  await expect(editor).toHaveURL(/\/accedi/);
  await context.close();
});
