import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { auditLog, postTargets, publishJobs } from "../src/core/db/schema";
import { listAwaiting, listProblems, markPublished, retryTarget, skipTarget } from "../src/core/manual";
import { cancelPost, getPost, updatePost } from "../src/core/posts";
import { PublishError, type Publisher } from "../src/core/publishers";
import { claimJob, processJob, type Alert } from "../src/core/queue";
import { updateBrand } from "../src/core/brands";
import { countingPublisher, setupWorld, type World } from "./helpers";

let w: World;
beforeAll(async () => { w = await setupWorld(); });
afterAll(async () => { await w.destroy(); });
afterEach(async () => { await w.db.delete(publishJobs); });

const later = (ms: number) => () => new Date(Date.now() + ms);
const DUE = 3_600_000 + 5_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const get = (id: string) => getPost(w.adminCtx, id);

async function one(options: Parameters<World["account"]>[1] = {}) {
  const brand = await w.makeBrand();
  const account = await w.account(brand.id, options);
  const post = await w.approved(brand.id, [account.id]);
  return { brand, account, post };
}

describe("invio", () => {
  it("prima dell'ora non parte nulla, poi pubblica una volta", async () => {
    const { post } = await one();
    const { publisher, calls } = countingPublisher();
    expect(await w.worker({ publisher }).run()).toBe(0);
    await w.worker({ publisher, now: later(DUE) }).run();
    await w.worker({ publisher, now: later(DUE) }).run();
    expect(calls).toHaveLength(1);
    const done = await get(post.id);
    expect(done.status).toBe("published");
    expect(done.targets[0]).toMatchObject({ status: "published", url: "https://example.test/p" });
  });

  it("il target è in `sending` con commit prima della chiamata esterna", async () => {
    const { post } = await one();
    let seen = "";
    const { publisher } = countingPublisher(async () => {
      seen = (await w.db.select().from(postTargets).where(eq(postTargets.postId, post.id)))[0]!.status;
    });
    await w.worker({ publisher, now: later(DUE) }).run();
    expect(seen).toBe("sending");
  });

  it("due worker insieme non inviano mai due volte", async () => {
    const brand = await w.makeBrand();
    const accounts = await Promise.all([1, 2, 3, 4].map(() => w.account(brand.id)));
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      ids.push((await w.approved(brand.id, accounts.map((a) => a.id), { scheduledAt: w.soon(3_600_000 + i) })).id);
    }
    const { publisher, calls } = countingPublisher(() => sleep(5));
    const workers = [1, 2, 3].map(() => w.worker({ publisher, now: later(DUE) }));
    const counts = await Promise.all(workers.map((x) => x.run()));
    expect(calls).toHaveLength(40);
    expect(new Set(calls).size).toBe(40);
    expect(counts.filter((c) => c > 0).length).toBeGreaterThan(1);
    for (const id of ids) expect((await get(id)).status).toBe("published");
  });

  it("caduta in `sending` senza verifica: needs_check, nessun nuovo invio", async () => {
    const { post } = await one();
    const { publisher, calls } = countingPublisher(() => new Promise(() => {}));
    const first = w.worker({ publisher, now: later(DUE) });
    const job = (await claimJob(first.deps))!;
    void processJob(first.deps, job); // il processo "muore" durante l'invio
    while (calls.length === 0) await sleep(10);
    const second = w.worker({ publisher, now: later(DUE) });
    expect(await second.run()).toBe(0); // lease ancora valido
    await w.worker({ publisher, now: later(DUE + 600_000) }).run();
    expect(calls).toHaveLength(1);
    const after = await get(post.id);
    expect(after.status).toBe("failed");
    expect(after.targets[0]!.status).toBe("needs_check");
    await expect(updatePost(w.adminCtx, post.id, { body: "x" })).rejects.toThrow(/verificali/);
    expect(await listProblems(w.adminCtx)).not.toHaveLength(0);
  });

  it("con checkStatus l'invio interrotto risulta pubblicato senza rispedirlo", async () => {
    const { post } = await one();
    const { publisher, calls } = countingPublisher(() => new Promise(() => {}));
    const checking: Publisher = { ...publisher, checkStatus: async () => ({ state: "published", url: "https://example.test/c" }) };
    const first = w.worker({ publisher: checking, now: later(DUE) });
    void processJob(first.deps, (await claimJob(first.deps))!);
    while (calls.length === 0) await sleep(10);
    await w.worker({ publisher: checking, now: later(DUE + 600_000) }).run();
    expect(calls).toHaveLength(1);
    expect((await get(post.id)).targets[0]).toMatchObject({ status: "published", url: "https://example.test/c" });
  });

  it("il lease si rinnova durante un invio lungo", async () => {
    await one();
    let clock = Date.now() + DUE;
    let release!: () => void;
    const { publisher, calls } = countingPublisher(() => new Promise<void>((r) => { release = r; }));
    const slow = w.worker({ publisher, now: () => new Date(clock), extra: { leaseMs: 300 } });
    const running = processJob(slow.deps, (await claimJob(slow.deps))!);
    while (calls.length === 0) await sleep(10);
    clock += 10_000;
    await sleep(350);
    expect(await claimJob(w.worker({ publisher, now: () => new Date(clock) }).deps)).toBeNull();
    release();
    await running;
  });

  it("errore temporaneo: al massimo 4 nuovi tentativi con attesa crescente", async () => {
    const { post } = await one({ simulate: "transient" });
    const waits: number[] = [];
    let at = Date.now() + DUE;
    for (let i = 0; i < 6; i++) {
      await w.worker({ now: () => new Date(at) }).run();
      const [job] = await w.db.select().from(publishJobs);
      if (!job) break;
      waits.push(job.runAt.getTime() - at);
      at = job.runAt.getTime();
    }
    expect(waits).toEqual([60_000, 180_000, 540_000, 1_200_000]);
    expect((await get(post.id)).targets[0]!.status).toBe("failed");
    const retries = await w.db.select().from(auditLog).where(eq(auditLog.action, "publish.retry"));
    expect(retries).toHaveLength(4);
  });

  it("esito ambiguo: needs_check senza ritentare; errore permanente: failed con riprova", async () => {
    const ambiguous = await one({ simulate: "timeout" });
    const permanent = await one({ simulate: "permanent" });
    await w.worker({ now: later(DUE) }).run();
    expect(await w.db.select().from(publishJobs)).toHaveLength(0);
    expect((await get(ambiguous.post.id)).targets[0]!.status).toBe("needs_check");
    const failed = await get(permanent.post.id);
    expect(failed.targets[0]!.status).toBe("failed");

    await retryTarget(w.adminCtx, failed.targets[0]!.id);
    const { publisher, calls } = countingPublisher();
    await w.worker({ publisher }).run();
    expect(calls).toHaveLength(1);
    expect((await get(permanent.post.id)).status).toBe("published");

    const editor = await w.member(ambiguous.brand.id, "editor");
    const doubtful = (await get(ambiguous.post.id)).targets[0]!.id;
    await expect(retryTarget(editor, doubtful)).rejects.toMatchObject({ code: "forbidden" });
    await expect(markPublished(editor, doubtful)).rejects.toMatchObject({ code: "forbidden" });
    await markPublished(w.adminCtx, doubtful, "https://example.test/ok");
    expect((await get(ambiguous.post.id)).status).toBe("published");
  });

  it("un target fallito non blocca gli altri", async () => {
    const brand = await w.makeBrand();
    const good = await w.account(brand.id);
    const bad = await w.account(brand.id, { simulate: "permanent" });
    const post = await w.approved(brand.id, [bad.id, good.id]);
    await w.worker({ now: later(DUE) }).run();
    expect((await get(post.id)).status).toBe("partially_published");
  });

  it("scaduto da oltre 60 minuti: needs_check, niente invio in ritardo", async () => {
    const { post } = await one();
    const { publisher, calls } = countingPublisher();
    await w.worker({ publisher, now: later(3_600_000 + 61 * 60_000) }).run();
    expect(calls).toHaveLength(0);
    expect((await get(post.id)).targets[0]!.status).toBe("needs_check");
    const ok = await one();
    await w.worker({ publisher, now: later(3_600_000 + 59 * 60_000) }).run();
    expect((await get(ok.post.id)).status).toBe("published");
  });

  it("errori imprevisti dell'adattatore sono ambigui", async () => {
    const { post } = await one();
    const { publisher } = countingPublisher(() => { throw new Error("boom"); });
    await w.worker({ publisher, now: later(DUE) }).run();
    expect((await get(post.id)).targets[0]!.status).toBe("needs_check");
  });

  it("brand archiviato dopo l'approvazione: non parte", async () => {
    const { brand, post } = await one();
    await updateBrand(w.adminCtx, brand.id, { archived: true });
    const { publisher, calls } = countingPublisher();
    await w.worker({ publisher, now: later(DUE) }).run();
    expect(calls).toHaveLength(0);
    expect((await get(post.id)).status).toBe("in_review");
  });

  it("429 con attesa indicata viene rispettata", async () => {
    await one();
    const { publisher } = countingPublisher(() => { throw new PublishError("transient", "429", 900); });
    const at = Date.now() + DUE;
    await w.worker({ publisher, now: () => new Date(at) }).run();
    const [job] = await w.db.select().from(publishJobs);
    expect(job!.runAt.getTime() - at).toBe(900_000);
  });
});

describe("pubblicazione assistita", () => {
  it("passa ad awaiting_manual senza chiamate esterne, anche in forte ritardo", async () => {
    const { post } = await one({ provider: "assisted" });
    const { publisher, calls } = countingPublisher();
    await w.worker({ publisher, now: later(3 * 86_400_000) }).run();
    expect(calls).toHaveLength(0);
    const after = await get(post.id);
    expect(after.status).toBe("publishing");
    expect(after.targets[0]!.status).toBe("awaiting_manual");
    expect((await listAwaiting(w.adminCtx)).map((i) => i.post.id)).toContain(post.id);
    await expect(updatePost(w.adminCtx, post.id, { body: "x" })).rejects.toThrow(/pubblicazione/);
    await expect(cancelPost(w.adminCtx, post.id)).rejects.toThrow(/pubblicazione/);
  });

  it("target misti: pubblicato solo quando anche il manuale è segnato; chi e quando nel registro", async () => {
    const brand = await w.makeBrand();
    const auto = await w.account(brand.id);
    const manual = await w.account(brand.id, { provider: "assisted", platform: "tiktok" });
    const post = await w.approved(brand.id, [auto.id, manual.id]);
    await w.worker({ now: later(DUE) }).run();
    const mid = await get(post.id);
    expect(mid.status).toBe("publishing");
    const target = mid.targets.find((t) => t.provider === "assisted")!;
    const editor = await w.member(brand.id, "editor");
    await expect(markPublished({ db: w.db, actor: { ...editor.actor, source: "mcp" } }, target.id)).rejects.toMatchObject({ code: "forbidden" });
    await expect(markPublished(editor, target.id, "javascript:alert(1)")).rejects.toThrow(/indirizzo/);
    await markPublished(editor, target.id, "https://www.tiktok.com/@x/video/1");
    await expect(markPublished(editor, target.id)).rejects.toMatchObject({ code: "conflict" });
    expect((await get(post.id)).status).toBe("published");
    const log = await w.db.select().from(auditLog).where(eq(auditLog.entityId, target.id));
    expect(log.find((l) => l.action === "target.mark_published")).toMatchObject({ userId: editor.actor.userId, origin: "ui" });
  });

  it("salta con motivo: parziale se altro è uscito, annullato se si salta tutto", async () => {
    const brand = await w.makeBrand();
    const auto = await w.account(brand.id);
    const manual = await w.account(brand.id, { provider: "assisted" });
    const mixed = await w.approved(brand.id, [auto.id, manual.id]);
    const only = await w.approved(brand.id, [manual.id], { scheduledAt: w.soon(3_601_000) });
    await w.worker({ now: later(DUE) }).run();
    for (const item of await listAwaiting(w.adminCtx, { brandId: brand.id })) {
      await expect(skipTarget(w.adminCtx, item.target.id, " ")).rejects.toThrow(/motivo/);
      await skipTarget(w.adminCtx, item.target.id, "Evento rinviato");
    }
    expect((await get(mixed.id)).status).toBe("partially_published");
    expect((await get(only.id)).status).toBe("cancelled");
  });

  it("ordina per scadenza, filtra e avvisa su Telegram se il brand ha una chat", async () => {
    const brand = await w.makeBrand();
    await updateBrand(w.adminCtx, brand.id, { alertChatId: "-100123" });
    const manual = await w.account(brand.id, { provider: "assisted", platform: "linkedin" });
    await w.approved(brand.id, [manual.id], { title: "secondo", scheduledAt: w.soon(3_602_000) });
    await w.approved(brand.id, [manual.id], { title: "primo", scheduledAt: w.soon(3_600_500) });
    const alerts: Alert[] = [];
    await w.worker({ now: later(DUE), extra: { alert: async (a) => { alerts.push(a); throw new Error("rete"); } } }).run();
    expect(alerts.map((a) => a.chatId)).toEqual(["-100123", "-100123"]);
    expect(alerts[0]!.text).toContain("primo");
    expect((await listAwaiting(w.adminCtx, { brandId: brand.id })).map((i) => i.post.title)).toEqual(["primo", "secondo"]);
    expect(await listAwaiting(w.adminCtx, { brandId: brand.id, platform: "facebook" })).toHaveLength(0);
  });
});
