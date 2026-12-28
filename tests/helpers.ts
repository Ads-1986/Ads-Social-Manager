import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import type { Actor, Ctx, Source } from "../src/core/access";
import { createAccount, type AccountInput } from "../src/core/accounts";
import { createBrand } from "../src/core/brands";
import { createDb } from "../src/core/db";
import { brandMembers, user } from "../src/core/db/schema";
import { uploadMedia } from "../src/core/media";
import { approvePost, createPost, submitForReview, type PostInput } from "../src/core/posts";
import { simulatedPublisher } from "../src/core/publishers/simulated";
import type { Publisher, PublishRequest, Publishers } from "../src/core/publishers";
import { runDueJobs, type QueueDeps } from "../src/core/queue";
import { LocalStorage } from "../src/core/storage";
import { adminUrl, TEMPLATE, withDatabase } from "./global-setup";

export const KEY = randomBytes(32);

export async function setupWorld() {
  const name = `asm_t_${randomUUID().slice(0, 12).replace(/-/g, "")}`;
  const admin = new pg.Client({ connectionString: adminUrl() });
  await admin.connect();
  // Il template è usato da un file di test alla volta.
  for (let attempt = 0; ; attempt++) {
    try {
      await admin.query(`create database ${name} template ${TEMPLATE}`);
      break;
    } catch (error) {
      if (attempt > 50) throw error;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const handle = createDb(withDatabase(name));
  const db = handle.db;
  const dir = await mkdtemp(join(tmpdir(), "asm-test-"));
  const storage = new LocalStorage(dir, "http://localhost:3000", "segreto-di-prova");

  async function makeUser(role: Actor["role"] = "member", source: Source = "ui"): Promise<Actor> {
    const id = randomUUID();
    const now = new Date();
    await db.insert(user).values({ id, name: "Persona", email: `${id}@example.test`, emailVerified: true, role,
      createdAt: now, updatedAt: now });
    return { userId: id, role, source };
  }
  const root = await makeUser("admin");
  const adminCtx: Ctx = { db, actor: root };

  async function makeBrand(label = "Brand") {
    return createBrand(adminCtx, { name: `${label} ${randomUUID().slice(0, 8)}` });
  }
  async function member(brandId: string, role: "editor" | "approver", source: Source = "ui"): Promise<Ctx> {
    const actor = await makeUser("member", source);
    await db.insert(brandMembers).values({ userId: actor.userId, brandId, role });
    return { db, actor };
  }
  const account = (brandId: string, input: Partial<AccountInput> = {}) =>
    createAccount(adminCtx, KEY, brandId, { platform: "facebook", name: `Pagina ${randomUUID().slice(0, 6)}`, provider: "simulated", ...input });
  const image = (brandId: string, filename = "foto.png", extra = 0) =>
    uploadMedia(adminCtx, storage, brandId, filename, pngBytes(extra));

  const soon = (ms = 3_600_000) => new Date(Date.now() + ms);
  const post = (brandId: string, accountIds: string[], input: Partial<PostInput> = {}, ctx = adminCtx) =>
    createPost(ctx, brandId, {
      title: "Novità", body: "Testo del post", format: "post", scheduledAt: soon(),
      targets: accountIds.map((accountId) => ({ accountId })), ...input,
    });
  async function approved(brandId: string, accountIds: string[], input: Partial<PostInput> = {}) {
    const created = await post(brandId, accountIds, input);
    await submitForReview(adminCtx, created.id);
    await approvePost(adminCtx, created.id, created.version);
    return created;
  }

  /** Worker di prova con orologio spostabile. */
  function worker(options: { publisher?: Publisher; now?: () => Date; id?: string; extra?: Partial<QueueDeps> } = {}) {
    const publisher = options.publisher ?? simulatedPublisher;
    const publishers: Publishers = { simulated: publisher, telegram: publisher };
    const deps: QueueDeps = {
      db, storage, publishers, credentialsKey: KEY, workerId: options.id ?? randomUUID(), now: options.now, ...options.extra,
    };
    return { deps, run: () => runDueJobs(deps) };
  }

  return {
    db, handle, storage, root, adminCtx, makeUser, makeBrand, member, account, image, post, approved, worker, soon,
    databaseUrl: withDatabase(name),
    async destroy() {
      await handle.close();
      await admin.query(`drop database if exists ${name} with (force)`);
      await admin.end();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export type World = Awaited<ReturnType<typeof setupWorld>>;

/** PNG valido 1x1; `extra` cambia il contenuto per avere hash diversi. */
export function pngBytes(extra = 0): Uint8Array {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpXJQAAAABJRU5ErkJggg==", "base64");
  return extra ? Buffer.concat([png, Buffer.from([extra])]) : png;
}

export function countingPublisher(behaviour: (request: PublishRequest, key: string) => unknown = () => {}) {
  const calls: string[] = [];
  const publisher: Publisher = {
    capabilities: { formats: ["post", "carousel", "video", "reel", "story"] },
    async publish(request, key) {
      calls.push(key);
      await behaviour(request, key);
      return { externalId: `x-${key}`, url: "https://example.test/p" };
    },
  };
  return { publisher, calls };
}
