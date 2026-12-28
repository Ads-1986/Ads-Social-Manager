import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actorFor, visibleBrands, type Ctx } from "../src/core/access";
import { createAccount, listAccounts, updateAccount } from "../src/core/accounts";
import { createBrand, updateBrand } from "../src/core/brands";
import { auditLog, postTargets, publishJobs, socialAccounts, user } from "../src/core/db/schema";
import { importPlan, updatePostByRefs } from "../src/core/import";
import { markPublished, retryTarget, skipTarget, listAwaiting, countAwaiting } from "../src/core/manual";
import { createUploadTicket, deleteMedia, getMedia, listMedia, uploadMedia } from "../src/core/media";
import { overview, planStatus } from "../src/core/overview";
import { listPlans } from "../src/core/plans";
import {
  approvePost, cancelPost, createPost, getPost, getPostIssues, listPosts, previewIssues, requestChanges, submitForReview, updatePost,
} from "../src/core/posts";
import { acceptInvite, createInvite, listUsers, updateUser } from "../src/core/users";
import { KEY, pngBytes, setupWorld, type World } from "./helpers";

let w: World;
beforeAll(async () => { w = await setupWorld(); });
afterAll(async () => { await w.destroy(); });

describe("isolamento tra brand", () => {
  it("un membro di A non legge né tocca nulla di B", async () => {
    const a = await w.makeBrand("A");
    const b = await w.makeBrand("B");
    const account = await w.account(b.id, { provider: "assisted" });
    const media = await w.image(b.id);
    const post = await w.approved(b.id, [account.id]);
    await w.worker({ now: () => w.soon(7_200_000) }).run();
    const targetId = (await getPost(w.adminCtx, post.id)).targets[0]!.id;
    const intruder = await w.member(a.id, "approver");

    const attempts: [string, () => Promise<unknown>][] = [
      ["getPost", () => getPost(intruder, post.id)],
      ["getPostIssues", () => getPostIssues(intruder, post.id)],
      ["listPosts", () => listPosts(intruder, { brandId: b.id })],
      ["createPost", () => createPost(intruder, b.id, { title: "x", format: "post", scheduledAt: null })],
      ["previewIssues", () => previewIssues(intruder, b.id, { title: "x", format: "post", scheduledAt: null })],
      ["updatePost", () => updatePost(intruder, post.id, { title: "rubato" })],
      ["updatePostByRefs", () => updatePostByRefs(intruder, { post_id: post.id, title: "rubato" })],
      ["submitForReview", () => submitForReview(intruder, post.id)],
      ["requestChanges", () => requestChanges(intruder, post.id, "no")],
      ["approvePost", () => approvePost(intruder, post.id, 1)],
      ["cancelPost", () => cancelPost(intruder, post.id)],
      ["listMedia", () => listMedia(intruder, b.id)],
      ["getMedia", () => getMedia(intruder, media.id)],
      ["deleteMedia", () => deleteMedia(intruder, w.storage, media.id)],
      ["uploadMedia", () => uploadMedia(intruder, w.storage, b.id, "x.png", pngBytes())],
      ["createUploadTicket", () => createUploadTicket(intruder, b.id, "x.png")],
      ["listAccounts", () => listAccounts(intruder, b.id)],
      ["listPlans", () => listPlans(intruder, b.id)],
      ["planStatus", () => planStatus(intruder, b.id, {})],
      ["markPublished", () => markPublished(intruder, targetId)],
      ["skipTarget", () => skipTarget(intruder, targetId, "motivo")],
      ["retryTarget", () => retryTarget(intruder, targetId)],
      ["importPlan", () => importPlan(intruder, {
        brand: b.id, plan: { external_ref: "p", title: "P", period_start: "2027-01-01", period_end: "2027-01-31" },
        posts: [{ external_ref: "1", title: "x", format: "post" }] })],
    ];
    for (const [name, attempt] of attempts) await expect(attempt(), name).rejects.toMatchObject({ code: "not_found" });

    expect((await visibleBrands(w.db, intruder.actor)).map((x) => x.id)).toEqual([a.id]);
    expect(await listPosts(intruder)).toEqual([]);
    expect(await listAccounts(intruder)).toEqual([]);
    expect(await listAwaiting(intruder)).toEqual([]);
    expect(await countAwaiting(intruder)).toBe(0);
    expect((await overview(intruder)).map((x) => x.id)).toEqual([a.id]);
  });

  it("non si possono usare account o media di un altro brand, neanche da admin", async () => {
    const a = await w.makeBrand();
    const b = await w.makeBrand();
    const account = await w.account(b.id);
    const media = await w.image(b.id);
    await expect(w.post(a.id, [account.id])).rejects.toThrow(/Account non presente/);
    await expect(w.post(a.id, [], { mediaIds: [media.id] })).rejects.toThrow(/Media non presente/);
  });
});

describe("ruoli", () => {
  it("l'editor non approva; MCP non approva neanche da admin", async () => {
    const brand = await w.makeBrand();
    const account = await w.account(brand.id);
    const editor = await w.member(brand.id, "editor");
    const post = await w.post(brand.id, [account.id], {}, editor);
    await submitForReview(editor, post.id);
    await expect(approvePost(editor, post.id, 1)).rejects.toMatchObject({ code: "forbidden" });
    const viaMcp: Ctx = { db: w.db, actor: { ...w.root, source: "mcp" } };
    await expect(approvePost(viaMcp, post.id, 1)).rejects.toMatchObject({ code: "forbidden" });
    await expect(requestChanges(viaMcp, post.id, "x")).rejects.toMatchObject({ code: "forbidden" });
    await approvePost(await w.member(brand.id, "approver"), post.id, 1);
  });

  it("brand, account e utenti sono solo per gli admin dall'interfaccia", async () => {
    const brand = await w.makeBrand();
    const approver = await w.member(brand.id, "approver");
    await expect(createBrand(approver, { name: "Altro" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateBrand(approver, brand.id, { name: "Altro" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(createAccount(approver, KEY, brand.id, { platform: "x", name: "n", provider: "assisted" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(listUsers(approver)).rejects.toMatchObject({ code: "forbidden" });
    await expect(createInvite(approver, { email: "a@b.test", name: "A", role: "admin" })).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateUser(approver, approver.actor.userId, { role: "admin", disabled: false, brandRoles: [] })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("le credenziali sono cifrate e non escono da core", async () => {
    const brand = await w.makeBrand();
    const account = await createAccount(w.adminCtx, KEY, brand.id, {
      platform: "telegram", name: "Canale", provider: "telegram", externalId: "@canale", token: "123456:segretissimo" });
    expect(JSON.stringify(account)).not.toContain("segretissimo");
    const [row] = await w.db.select().from(socialAccounts).where(eq(socialAccounts.id, account.id));
    expect(row!.credentials).not.toContain("segretissimo");
    expect(JSON.stringify(await listAccounts(w.adminCtx, brand.id))).not.toContain("credentials\":");
    expect(JSON.stringify(await w.db.select().from(auditLog))).not.toContain("segretissimo");
  });

  it("cambiare destinazione a un account riporta in revisione i post approvati", async () => {
    const brand = await w.makeBrand();
    const account = await w.account(brand.id);
    const post = await w.approved(brand.id, [account.id]);
    await updateAccount(w.adminCtx, KEY, account.id, { platform: "facebook", name: account.name, provider: "assisted" });
    expect((await getPost(w.adminCtx, post.id)).status).toBe("in_review");
    const jobs = await w.db.select().from(publishJobs).innerJoin(postTargets, eq(postTargets.id, publishJobs.targetId))
      .where(eq(postTargets.postId, post.id));
    expect(jobs).toHaveLength(0);
  });

  it("invito, password e revoca", async () => {
    const brand = await w.makeBrand();
    const invite = await createInvite(w.adminCtx, { email: "Nuova@Example.test", name: "Nuova", role: "member",
      brandRoles: [{ brandId: brand.id, role: "editor" }] });
    await expect(acceptInvite(w.db, invite.token, "corta")).rejects.toThrow(/almeno 10/);
    await acceptInvite(w.db, invite.token, "password-lunga-1");
    await expect(acceptInvite(w.db, invite.token, "password-lunga-2")).rejects.toMatchObject({ code: "not_found" });
    const [created] = await w.db.select().from(user).where(eq(user.email, "nuova@example.test"));
    expect((await visibleBrands(w.db, await actorFor(w.db, created!.id, "ui"))).map((b) => b.id)).toEqual([brand.id]);
    await updateUser(w.adminCtx, created!.id, { role: "member", disabled: true, brandRoles: [] });
    await expect(actorFor(w.db, created!.id, "mcp")).rejects.toMatchObject({ code: "forbidden" });
    await expect(updateUser(w.adminCtx, w.root.userId, { role: "member", disabled: false, brandRoles: [] })).rejects.toThrow(/almeno un amministratore/);
  });
});
