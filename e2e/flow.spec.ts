import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { expect, test, type Page } from "@playwright/test";
import { UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

const EMAIL = "admin@example.test";
const PASSWORD = "password-di-prova-e2e";

async function login(page: Page) {
  await page.getByLabel("Email").fill(EMAIL);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Accedi" }).click();
}

/** Collega un client MCP ufficiale passando da scoperta, registrazione, PKCE, accesso e consenso. */
async function connectMcp(page: Page, appUrl: string): Promise<Client> {
  let code = "";
  const callback = createServer((req, res) => {
    code = new URL(req.url!, "http://localhost").searchParams.get("code") ?? code; // il browser chiede anche la favicon
    res.end("Collegato.");
  });
  await new Promise<void>((r) => callback.listen(0, "127.0.0.1", r));
  const redirectUrl = `http://127.0.0.1:${(callback.address() as { port: number }).port}/callback`;

  let client_: OAuthClientInformationMixed | undefined;
  let tokens: OAuthTokens | undefined;
  let verifier = "";
  let authorizeUrl: URL | undefined;
  const provider: OAuthClientProvider = {
    redirectUrl,
    clientMetadata: {
      client_name: "Client di prova", redirect_uris: [redirectUrl], token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
    },
    clientInformation: () => client_,
    saveClientInformation: (info) => { client_ = info; },
    tokens: () => tokens,
    saveTokens: (value) => { tokens = value; },
    saveCodeVerifier: (value) => { verifier = value; },
    codeVerifier: () => verifier,
    redirectToAuthorization: (url) => { authorizeUrl = url; },
  };
  const url = new URL(`${appUrl}/api/mcp`);
  const first = new StreamableHTTPClientTransport(url, { authProvider: provider });
  await expect(new Client({ name: "prova", version: "1" }).connect(first)).rejects.toThrow(UnauthorizedError);
  expect(authorizeUrl!.searchParams.get("code_challenge_method")).toBe("S256");

  await page.context().clearCookies();
  await page.goto(authorizeUrl!.toString());
  await login(page);
  await expect(page.getByRole("heading", { name: "Collegare un'applicazione?" })).toBeVisible();
  await expect(page.getByText("Client di prova")).toBeVisible();
  await page.getByRole("button", { name: "Autorizza" }).click();
  await expect(page.getByText("Collegato.")).toBeVisible();
  await first.finishAuth(code);
  // Senza token di rinnovo il connettore chiederebbe di accedere ogni ora.
  const renewed = await fetch(`${appUrl}/api/auth/oauth2/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens!.refresh_token!,
      client_id: client_!.client_id, resource: `${appUrl}/api/mcp` }),
  });
  expect(renewed.status).toBe(200);
  tokens = await renewed.json();
  callback.close();

  const client = new Client({ name: "prova", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
  return client;
}

async function call<T>(client: Client, name: string, args: Record<string, unknown>): Promise<T> {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { text: string }[])[0]!.text;
  expect(result.isError ?? false, text).toBe(false);
  return JSON.parse(text) as T;
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpXJQAAAABJRU5ErkJggg==", "base64");

test("piano importato via MCP, approvato nella UI, pubblicato", async ({ page, baseURL }) => {
  const output = execFileSync("node", ["dist/admin.mjs", "create-admin", EMAIL, "Ada Prova"], { encoding: "utf8" });
  await page.goto(output.match(/https?:\S+\/invito\/\S+/)![0]);
  await page.getByLabel("Nuova password").fill(PASSWORD);
  await page.getByLabel("Ripeti la password").fill(PASSWORD);
  await page.getByRole("button", { name: "Imposta la password" }).click();
  await page.getByRole("link", { name: /Accedi con/ }).click();
  await login(page);
  await expect(page.getByRole("heading", { name: "Panoramica" })).toBeVisible();

  // Brand e account dall'interfaccia.
  await page.goto("/brand");
  const newBrand = page.getByRole("region", { name: "Nuovo brand" });
  await newBrand.getByLabel("Nome").fill("Emporio Prova");
  await newBrand.getByRole("button", { name: "Crea brand" }).click();
  await expect(newBrand.getByText("Brand creato.")).toBeVisible();
  await page.goto("/account");
  for (const [platform, name, mode] of [["facebook", "Pagina Emporio", "simulated"], ["instagram", "Emporio Insta", "assisted"],
    ["linkedin", "Emporio Prova · pagina aziendale con un nome molto lungo", "simulated"]] as const) {
    const details = page.locator("details").filter({ hasText: "Nuovo account per Emporio Prova" });
    if (!(await details.getAttribute("open") !== null)) await details.locator("summary").click();
    await details.getByLabel("Piattaforma").selectOption(platform);
    await details.getByLabel("Nome", { exact: true }).fill(name);
    await details.getByLabel("Pubblicazione").selectOption(mode);
    await details.getByRole("button", { name: "Aggiungi account" }).click();
    await expect(page.getByText(name).first()).toBeVisible();
  }

  const client = await connectMcp(page, baseURL!);
  const tools = (await client.listTools()).tools.map((t) => t.name).sort();
  expect(tools).toEqual(["cancel_post", "create_media_upload", "get_plan_status", "get_platform_rules", "get_post",
    "import_plan", "list_accounts", "list_brands", "list_media", "list_posts", "submit_for_review", "update_post"]);

  const upload = await call<{ upload_url: string }>(client, "create_media_upload", { brand: "emporio-prova", filename: "vetrina.png" });
  expect((await fetch(upload.upload_url, { method: "PUT", body: PNG })).status).toBe(201);
  expect((await fetch(upload.upload_url, { method: "PUT", body: PNG })).status).toBe(404);

  const media = await call<{ url: string }[]>(client, "list_media", { brand: "emporio-prova" });
  expect((await fetch(media[0]!.url)).status).toBe(200);
  expect((await fetch(media[0]!.url.replace(/sig=[^&]+/, "sig=x"))).status).toBe(404);

  const when = new Date(Date.now() + 30_000).toISOString();
  const imported = await call<{ committed: boolean; rows: { post_id: string }[] }>(client, "import_plan", {
    brand: "emporio-prova", submit_for_review: true,
    plan: { external_ref: "prova", title: "Piano di prova", period_start: "2027-01-01", period_end: "2027-01-31" },
    posts: [{ external_ref: "1", title: "Vetrina nuova", text: "Passate a trovarci", format: "post", scheduled_at: when,
      targets: [{ account: "Pagina Emporio" }, { account: "Emporio Insta" }], media: ["vetrina.png"] }],
  });
  expect(imported.committed).toBe(true);
  const postId = imported.rows[0]!.post_id;

  await page.goto("/approvazioni");
  await page.getByRole("checkbox", { name: "Seleziona Vetrina nuova" }).check();
  await page.getByRole("button", { name: "Approva selezionati" }).click();
  await expect(page.getByText("Nessun post da approvare.")).toBeVisible();

  // Il simulatore pubblica; l'account assistito compare in "Da pubblicare".
  await expect.poll(async () => (await call<{ targets: { status: string }[] }>(client, "get_post", { post_id: postId }))
    .targets.map((t) => t.status).sort().join(), { timeout: 70_000, intervals: [2000] }).toBe("awaiting_manual,published");

  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/da-pubblicare");
  await expect(page.getByRole("article", { name: "Emporio Prova: Vetrina nuova" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Scarica 1" }).click();
  expect((await download).suggestedFilename()).toBe("01-vetrina.png");
  await page.getByLabel("Indirizzo del post").fill("https://www.instagram.com/p/prova/");
  await page.getByRole("button", { name: "Segna come pubblicato" }).click();
  await expect(page.getByText("Niente da pubblicare adesso.")).toBeVisible();

  await page.goto(`/post/${postId}`);
  await expect(page.getByRole("banner").or(page.locator("header")).getByText("Pubblicato", { exact: true }).first()).toBeVisible();
  expect((await call<{ status: string }>(client, "get_post", { post_id: postId })).status).toBe("published");
  await client.close();
});

test("composer, calendario e accesso da tastiera", async ({ page }) => {
  await page.goto("/accedi");
  await login(page);
  await page.waitForURL("/");

  await page.goto("/post/nuovo");
  await page.getByLabel("Titolo").fill("Bozza dal composer");
  await page.getByLabel(/Data e ora/).fill("2027-03-10T10:00");
  await page.getByRole("checkbox", { name: /Pagina Emporio/ }).check();
  await page.getByLabel(/Testo comune/).fill("Ciao");
  await expect(page.getByText("Nessun errore bloccante")).toBeVisible();
  await page.getByLabel("Formato").selectOption("carousel");
  await expect(page.getByText("Errore: Un carosello richiede almeno 2 media.")).toBeVisible();
  await page.getByLabel("Formato").selectOption("post");
  await page.getByRole("button", { name: "Salva e manda in revisione" }).click();
  await page.waitForURL(/\/post\/(?!nuovo)/);
  await page.getByRole("button", { name: "Approva" }).click();
  await expect(page.getByText(/Versione 1 approvata/)).toBeVisible();

  await page.goto("/calendario?data=2027-03-01");
  const card = page.getByRole("link", { name: /10:00 Emporio Prova: Bozza dal composer/ }).first();
  page.on("dialog", (dialog) => dialog.accept());
  await card.dragTo(page.locator('[data-day="2027-03-12"]'));
  await expect(page.getByText(/spostato al 12 marzo/)).toBeVisible();
  await expect(page.locator('[data-day="2027-03-12"]').getByText("Da approvare")).toBeVisible();

  await page.locator('[data-day="2027-03-12"]').getByRole("link", { name: /Bozza dal composer/ }).focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(page.locator('[data-day="2027-03-13"]').getByText("Bozza dal composer")).toBeVisible();

  // Nessuna pagina scorre in orizzontale a 375 px.
  await page.setViewportSize({ width: 375, height: 800 });
  for (const path of ["/", "/calendario?data=2027-03-01", "/approvazioni", "/da-pubblicare", "/media", "/account", "/brand", "/utenti", "/post/nuovo"]) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(375);
  }
});
