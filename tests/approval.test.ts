import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { postTargets, publishJobs } from "../src/core/db/schema";
import { approvePost, approvePosts, cancelPost, getPost, requestChanges, submitForReview, updatePost } from "../src/core/posts";
import { setupWorld, type World } from "./helpers";

let w: World;
beforeAll(async () => { w = await setupWorld(); });
afterAll(async () => { await w.destroy(); });

const jobsOf = async (postId: string) => (await w.db.select({ id: publishJobs.id }).from(publishJobs)
  .innerJoin(postTargets, eq(postTargets.id, publishJobs.targetId)).where(eq(postTargets.postId, postId))).length;

async function scenario() {
  const brand = await w.makeBrand();
  const one = await w.account(brand.id);
  const two = await w.account(brand.id, { platform: "instagram" });
  const media = await w.image(brand.id);
  const post = await w.approved(brand.id, [one.id], { mediaIds: [media.id] });
  return { brand, one, two, media, post };
}

describe("regola 2", () => {
  const changes = {
    testo: async (s: Awaited<ReturnType<typeof scenario>>) => ({ body: "diverso" }),
    titolo: async () => ({ title: "diverso" }),
    media: async (s: Awaited<ReturnType<typeof scenario>>) => ({ mediaIds: [(await w.image(s.brand.id, "due.png", 2)).id] }),
    data: async () => ({ scheduledAt: w.soon(9_000_000) }),
    target: async (s: Awaited<ReturnType<typeof scenario>>) => ({ targets: [{ accountId: s.one.id }, { accountId: s.two.id }] }),
    "testo specifico": async (s: Awaited<ReturnType<typeof scenario>>) => ({ targets: [{ accountId: s.one.id, body: "solo qui" }] }),
  };
  for (const [name, change] of Object.entries(changes)) {
    it(`modificare ${name} riporta in revisione e cancella i job`, async () => {
      const s = await scenario();
      expect(await jobsOf(s.post.id)).toBe(1);
      const updated = await updatePost(w.adminCtx, s.post.id, await change(s));
      expect(updated).toMatchObject({ status: "in_review", version: 2, approvedVersion: null });
      expect(await jobsOf(s.post.id)).toBe(0);
    });
  }

  it("salvare senza modifiche non toglie l'approvazione", async () => {
    const s = await scenario();
    const same = await updatePost(w.adminCtx, s.post.id, { title: s.post.title, mediaIds: [s.media.id], targets: [{ accountId: s.one.id }] });
    expect(same).toMatchObject({ status: "approved", version: 1 });
    expect(await jobsOf(s.post.id)).toBe(1);
  });

  it("l'approvazione vale per la versione vista", async () => {
    const s = await scenario();
    await updatePost(w.adminCtx, s.post.id, { body: "nuovo" });
    await expect(approvePost(w.adminCtx, s.post.id, 1)).rejects.toMatchObject({ code: "conflict" });
    await approvePost(w.adminCtx, s.post.id, 2);
    expect(await jobsOf(s.post.id)).toBe(1);
  });

  it("richiesta di modifiche e annullamento tolgono i job", async () => {
    const s = await scenario();
    await requestChanges(w.adminCtx, s.post.id, "Cambia la foto");
    expect(await getPost(w.adminCtx, s.post.id)).toMatchObject({ status: "changes_requested", reviewNote: "Cambia la foto" });
    expect(await jobsOf(s.post.id)).toBe(0);
    const s2 = await scenario();
    await cancelPost(w.adminCtx, s2.post.id);
    expect(await jobsOf(s2.post.id)).toBe(0);
  });
});

describe("approvazione", () => {
  it("errori e data passata bloccano, gli avvisi no", async () => {
    const brand = await w.makeBrand();
    const threads = await w.account(brand.id, { platform: "threads" });
    const warned = await w.post(brand.id, [threads.id], { body: "a".repeat(600) });
    await submitForReview(w.adminCtx, warned.id);
    await approvePost(w.adminCtx, warned.id, 1);

    const past = await w.post(brand.id, [threads.id], { scheduledAt: new Date(Date.now() - 1000) });
    await submitForReview(w.adminCtx, past.id);
    await expect(approvePost(w.adminCtx, past.id, 1)).rejects.toThrow(/passata/);
    const broken = await w.post(brand.id, [threads.id], { format: "carousel" });
    await submitForReview(w.adminCtx, broken.id);
    await expect(approvePost(w.adminCtx, broken.id, 1)).rejects.toThrow(/carosello/);
    expect(await jobsOf(broken.id)).toBe(0);
  });

  it("approvazioni concorrenti: una sola passa e nasce un solo job per target", async () => {
    const brand = await w.makeBrand();
    const account = await w.account(brand.id);
    const post = await w.post(brand.id, [account.id]);
    await submitForReview(w.adminCtx, post.id);
    const results = await Promise.all(Array.from({ length: 6 }, () => approvePosts(w.adminCtx, [{ postId: post.id, version: 1 }])));
    expect(results.filter((r) => r[0]!.ok)).toHaveLength(1);
    expect(await jobsOf(post.id)).toBe(1);
  });

  it("modifica e approvazione insieme non lasciano job su contenuto non approvato", async () => {
    const brand = await w.makeBrand();
    const account = await w.account(brand.id);
    for (let i = 0; i < 8; i++) {
      const post = await w.post(brand.id, [account.id], { scheduledAt: w.soon(3_600_000 + i * 3_600_000) });
      await submitForReview(w.adminCtx, post.id);
      await Promise.allSettled([approvePost(w.adminCtx, post.id, 1), updatePost(w.adminCtx, post.id, { body: `cambiato ${i}` })]);
      const after = await getPost(w.adminCtx, post.id);
      expect(after.body).toBe(`cambiato ${i}`);
      expect(after.status).toBe("in_review");
      expect(await jobsOf(post.id)).toBe(0);
    }
  });
});
