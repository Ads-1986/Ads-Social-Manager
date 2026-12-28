import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { importPlan, type ImportPlanInput } from "../src/core/import";
import { createUploadTicket, consumeUploadTicket, listMedia, uploadMedia } from "../src/core/media";
import { approvePost, getPost, listPosts, submitForReview, updatePost } from "../src/core/posts";
import { listPlans } from "../src/core/plans";
import { pngBytes, setupWorld, type World } from "./helpers";

let w: World;
beforeAll(async () => { w = await setupWorld(); });
afterAll(async () => { await w.destroy(); });

async function scenario() {
  const brand = await w.makeBrand();
  await w.account(brand.id, { name: "Pagina", platform: "facebook" });
  await w.account(brand.id, { name: "Pagina", platform: "instagram", provider: "assisted" });
  await w.image(brand.id, "copertina.png");
  const plan: ImportPlanInput = {
    brand: brand.slug,
    plan: { external_ref: "2027-03", title: "Marzo", period_start: "2027-03-01", period_end: "2027-03-31" },
    posts: [
      { external_ref: "a", title: "Uno", text: "ciao", format: "post", scheduled_at: "2027-03-10T10:00",
        targets: [{ account: "Pagina", platform: "facebook" }, { account: "Pagina", platform: "instagram", text: "ig" }], media: ["copertina.png"] },
      { external_ref: "b", title: "Due", text: "ciao", format: "post", scheduled_at: "2027-03-11T10:00",
        targets: [{ account: "Pagina", platform: "facebook" }] },
    ],
  };
  return { brand, plan };
}
const all = (brandId: string) => listPosts(w.adminCtx, { brandId });

describe("importazione del piano", () => {
  it("prova a vuoto: esito riga per riga e nulla salvato", async () => {
    const { brand, plan } = await scenario();
    const result = await importPlan(w.adminCtx, { ...plan, dry_run: true });
    expect(result).toMatchObject({ committed: false, counts: { created: 2, error: 0 } });
    expect(await all(brand.id)).toHaveLength(0);
    expect(await listPlans(w.adminCtx, brand.id)).toHaveLength(0);
  });

  it("ripetuta non duplica e non tocca le versioni", async () => {
    const { brand, plan } = await scenario();
    expect((await importPlan(w.adminCtx, plan)).counts.created).toBe(2);
    const again = await importPlan(w.adminCtx, plan);
    expect(again).toMatchObject({ committed: true, counts: { created: 0, unchanged: 2 } });
    const posts = await all(brand.id);
    expect(posts.map((p) => [p.externalRef, p.version])).toEqual([["a", 1], ["b", 1]]);
    expect(posts[0]!.scheduledAt!.toISOString()).toBe("2027-03-10T09:00:00.000Z");
    expect(await listPlans(w.adminCtx, brand.id)).toHaveLength(1);
  });

  it("aggiorna le bozze, rimette in revisione gli approvati, salta i pubblicati", async () => {
    const { brand, plan } = await scenario();
    await importPlan(w.adminCtx, { ...plan, submit_for_review: true });
    const [a, b] = await all(brand.id);
    await approvePost(w.adminCtx, a!.id, 1);
    await approvePost(w.adminCtx, b!.id, 1);
    await w.worker({ now: () => new Date("2027-03-11T09:00:05Z") }).run(); // b parte, a è in ritardo
    await updatePost(w.adminCtx, a!.id, { title: "Uno" });
    const changed = structuredClone(plan);
    changed.posts[0]!.text = "nuovo";
    changed.posts[1]!.text = "nuovo";
    const result = await importPlan(w.adminCtx, changed);
    expect(result.rows.map((r) => r.action)).toEqual(["skipped", "skipped"]);

    const fresh = await scenario();
    await importPlan(w.adminCtx, { ...fresh.plan, submit_for_review: true });
    const [c] = await all(fresh.brand.id);
    await approvePost(w.adminCtx, c!.id, 1);
    const edit = structuredClone(fresh.plan);
    edit.posts[0]!.text = "nuovo";
    expect((await importPlan(w.adminCtx, edit)).rows.map((r) => r.action)).toEqual(["updated", "unchanged"]);
    expect(await getPost(w.adminCtx, c!.id)).toMatchObject({ status: "in_review", version: 2, approvedVersion: null });
  });

  it("tutto o niente, con un errore per ogni riga sbagliata", async () => {
    const { brand, plan } = await scenario();
    plan.posts.push(
      { external_ref: "c", title: "Ora saltata", format: "post", scheduled_at: "2027-03-28T02:30" },
      { external_ref: "d", title: "Account", format: "post", targets: [{ account: "Pagina" }] },
      { external_ref: "e", title: "Media", format: "post", media: ["manca.png"] },
      { external_ref: "a", title: "Doppione", format: "post" },
    );
    const result = await importPlan(w.adminCtx, plan);
    expect(result).toMatchObject({ committed: false, counts: { error: 4, created: 2 } });
    expect(result.rows.map((r) => r.errors.join())).toEqual([
      "", "", expect.stringMatching(/non esiste/), expect.stringMatching(/ambiguo/),
      expect.stringMatching(/non trovato/), expect.stringMatching(/ripetuto/),
    ]);
    expect(await all(brand.id)).toHaveLength(0);
  });

  it("un nome file ambiguo è un errore, l'id no", async () => {
    const { brand, plan } = await scenario();
    await w.image(brand.id, "copertina.png", 7);
    const result = await importPlan(w.adminCtx, plan);
    expect(result.rows[0]!.errors[0]).toMatch(/corrisponde a 2 media/);
    plan.posts[0]!.media = [(await listMedia(w.adminCtx, brand.id))[0]!.id];
    expect((await importPlan(w.adminCtx, plan)).committed).toBe(true);
  });

  it("rifiuta oltre 200 post", async () => {
    const { plan } = await scenario();
    plan.posts = Array.from({ length: 201 }, (_, i) => ({ external_ref: `${i}`, title: "x", format: "post" as const }));
    await expect(importPlan(w.adminCtx, plan)).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("media", () => {
  it("tipo rilevato dal contenuto, non dal nome", async () => {
    const brand = await w.makeBrand();
    const row = await uploadMedia(w.adminCtx, w.storage, brand.id, "video.mp4", pngBytes());
    expect(row).toMatchObject({ mime: "image/png", width: 1, height: 1 });
    await expect(uploadMedia(w.adminCtx, w.storage, brand.id, "foto.png", Buffer.from("<svg/>"))).rejects.toThrow(/Formato non ammesso/);
    await expect(uploadMedia(w.adminCtx, w.storage, brand.id, "g.png", pngBytes(), 10)).rejects.toThrow(/limite/);
  });

  it("URL di caricamento monouso e URL firmati a scadenza", async () => {
    const brand = await w.makeBrand();
    const { token } = await createUploadTicket(w.adminCtx, brand.id, "../../etc/foto.png");
    const row = await consumeUploadTicket(w.db, w.storage, token, pngBytes());
    expect(row.originalName).toBe("foto.png");
    await expect(consumeUploadTicket(w.db, w.storage, token, pngBytes())).rejects.toMatchObject({ code: "not_found" });
    const expired = await createUploadTicket(w.adminCtx, brand.id, "x.png", -1);
    await expect(consumeUploadTicket(w.db, w.storage, expired.token, pngBytes())).rejects.toMatchObject({ code: "not_found" });

    const url = new URL(await w.storage.signedUrl(row.storageKey, 60));
    const local = w.storage;
    const q = url.searchParams;
    expect(local.verify(row.storageKey, q.get("exp")!, q.get("sig")!, "")).toBe(true);
    expect(local.verify(`${row.storageKey}x`, q.get("exp")!, q.get("sig")!, "")).toBe(false);
    expect(local.verify(row.storageKey, "1", q.get("sig")!, "")).toBe(false);
    expect(() => local.path("../fuori")).toThrow();
  });

  it("un media usato non si elimina", async () => {
    const brand = await w.makeBrand();
    const account = await w.account(brand.id);
    const media = await w.image(brand.id);
    const post = await w.post(brand.id, [account.id], { mediaIds: [media.id] });
    await submitForReview(w.adminCtx, post.id);
    const { deleteMedia } = await import("../src/core/media");
    await expect(deleteMedia(w.adminCtx, w.storage, media.id)).rejects.toMatchObject({ code: "conflict" });
  });
});

describe("video", () => {
  it("riconosce un MP4 vero e ne legge durata e dimensioni con ffprobe", async (context) => {
    const { execFileSync } = await import("node:child_process");
    const { mkdtempSync, readFileSync, rmSync } = await import("node:fs");
    const dir = mkdtempSync(`${(await import("node:os")).tmpdir()}/asm-video-`);
    try {
      execFileSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x568:rate=25", "-t", "2", "-pix_fmt", "yuv420p", `${dir}/c.mp4`]);
    } catch {
      context.skip();
    }
    const brand = await w.makeBrand();
    const row = await uploadMedia(w.adminCtx, w.storage, brand.id, "clip.mp4", readFileSync(`${dir}/c.mp4`));
    rmSync(dir, { recursive: true, force: true });
    expect(row).toMatchObject({ mime: "video/mp4", width: 320, height: 568 });
    expect(row.durationSec).toBeCloseTo(2, 0);
  });
});
