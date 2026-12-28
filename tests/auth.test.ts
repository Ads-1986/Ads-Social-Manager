import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/core/access";
import { createAuth, type Auth } from "../src/core/auth";
import { user } from "../src/core/db/schema";
import type { Env } from "../src/core/env";
import { acceptInvite, createInvite, updateUser } from "../src/core/users";
import { mcpHandler } from "../src/mcp/handler";
import { createMcpServer } from "../src/mcp/server";
import { KEY, setupWorld, type World } from "./helpers";

const APP = "http://localhost:3000";
let w: World;
let auth: Auth;
let env: Env;
beforeAll(async () => {
  w = await setupWorld();
  env = {
    databaseUrl: w.databaseUrl, appUrl: APP, authSecret: "s".repeat(40), credentialsKey: KEY, production: false,
    storage: { driver: "local", dir: "/nonusato" }, maxUploadBytes: 1e6, telegramBotToken: null, trustedProxies: [], ipHeader: null,
  };
  auth = createAuth({ env, db: w.db });
});
afterAll(async () => { await w.destroy(); });

const call = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  auth.handler(new Request(`${APP}/api/auth${path}`, {
    method: "POST", headers: { "content-type": "application/json", origin: APP, ...headers }, body: JSON.stringify(body),
  }));
const signIn = (email: string, password: string, ip = "203.0.113.10") =>
  call("/sign-in/email", { email, password }, { "x-forwarded-for": ip });

async function registered(email: string) {
  const invite = await createInvite(w.adminCtx, { email, name: "Persona", role: "member" });
  await acceptInvite(w.db, invite.token, "password-corretta-1");
  const [row] = await w.db.select().from(user).where(eq(user.email, email));
  return row!;
}

describe("accesso", () => {
  it("la registrazione aperta è chiusa", async () => {
    const response = await call("/sign-up/email", { email: "intruso@example.test", password: "password-lunga-1", name: "x" });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(await w.db.select().from(user).where(eq(user.email, "intruso@example.test"))).toHaveLength(0);
  });

  it("chi è invitato accede, non può darsi il ruolo di admin, e disattivato non entra più", async () => {
    const person = await registered("membro@example.test");
    const ok = await signIn("membro@example.test", "password-corretta-1", "203.0.113.20");
    expect(ok.status).toBe(200);
    const cookie = ok.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await call("/update-user", { name: "Nuovo", role: "admin", disabled: false }, { cookie });
    const [after] = await w.db.select().from(user).where(eq(user.id, person.id));
    expect(after!.role).toBe("member");
    await updateUser(w.adminCtx, person.id, { role: "member", disabled: true, brandRoles: [] });
    expect((await signIn("membro@example.test", "password-corretta-1", "203.0.113.21")).status).toBe(403);
  });

  it("limita i tentativi di accesso", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) statuses.push((await signIn("nessuno@example.test", "sbagliata-123", "198.51.100.7")).status);
    expect(statuses.slice(0, 8)).not.toContain(429);
    expect(statuses.slice(8)).toEqual([429, 429]);
  });
});

describe("MCP", () => {
  async function connect(ctx: Ctx) {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createMcpServer({ ctx, storage: w.storage, appUrl: APP }).connect(serverSide);
    const client = new Client({ name: "prova", version: "1" });
    await client.connect(clientSide);
    return client;
  }
  const text = (r: unknown) => (r as { content: { text: string }[] }).content[0]!.text;

  it("senza token risponde 401 con l'indirizzo dei metadati", async () => {
    const handler = mcpHandler(auth, { env, db: w.db, handle: w.handle, storage: w.storage });
    for (const headers of [{}, { authorization: "Bearer inventato" }] as Record<string, string>[]) {
      const response = await handler(new Request(`${APP}/api/mcp`, { method: "POST", headers, body: "{}" }));
      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toContain("oauth-protected-resource/api/mcp");
    }
  });

  it("nessuno strumento approva, pubblica o cambia ruoli, e i permessi restano quelli dell'utente", async () => {
    const mine = await w.makeBrand();
    const other = await w.makeBrand();
    const account = await w.account(other.id);
    const post = await w.post(other.id, [account.id]);
    const client = await connect(await w.member(mine.id, "approver", "mcp"));
    const names = (await client.listTools()).tools.map((t) => t.name);
    expect(names).toHaveLength(12);
    expect(names.join()).not.toMatch(/approve|publish|role|user|retry/);
    expect(JSON.parse(text(await client.callTool({ name: "list_brands", arguments: {} })))).toHaveLength(1);
    for (const [name, args] of [
      ["get_post", { post_id: post.id }], ["list_posts", { brand: other.id }], ["cancel_post", { post_id: post.id }],
      ["update_post", { post_id: post.id, title: "x" }], ["submit_for_review", { post_id: post.id }],
      ["list_media", { brand: other.slug }], ["create_media_upload", { brand: other.id, filename: "a.png" }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, name).toBe(true);
      expect(text(result)).toMatch(/non trovato/);
    }
  });
});
