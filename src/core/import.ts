/** Importazione di un piano intero: tutto o niente, idempotente tramite external_ref. */
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { requireBrand, visibleBrands, type Ctx } from "./access";
import { audit } from "./audit";
import type { Tx } from "./db";
import { media, POST_FORMATS, posts, socialAccounts } from "./db/schema";
import { AppError, invalid, notFound } from "./errors";
import { upsertPlanTx } from "./plans";
import { PLATFORMS } from "./platforms";
import {
  getPost, insertPostTx, issuesFor, loadDetails, lockedReason, submitForReviewTx, updatePost, updatePostTx,
  type PostDetail, type PostInput, type TargetInput,
} from "./posts";
import { parseSchedule } from "./time";
import type { Issue } from "./validation";

export const MAX_IMPORT = 200;

export const targetSchema = z.object({
  account: z.string().min(1).describe("Id o nome dell'account del brand"),
  platform: z.enum(PLATFORMS).optional().describe("Serve se più account hanno lo stesso nome"),
  text: z.string().optional().describe("Testo specifico per questo account"),
});

export const importPostSchema = z.object({
  external_ref: z.string().min(1).max(200),
  title: z.string().min(1).max(300),
  text: z.string().optional(),
  format: z.enum(POST_FORMATS),
  scheduled_at: z.string().optional().describe("AAAA-MM-GGTHH:MM nel fuso del brand, o con scostamento"),
  targets: z.array(targetSchema).optional(),
  media: z.array(z.string().min(1)).optional().describe("Id o nomi file, in ordine"),
});

export const importPlanSchema = z.object({
  brand: z.string().min(1).describe("Id, slug o nome del brand"),
  plan: z.object({
    external_ref: z.string().min(1).max(200),
    title: z.string().min(1).max(300),
    period_start: z.string(),
    period_end: z.string(),
  }),
  posts: z.array(importPostSchema).min(1).max(MAX_IMPORT),
  dry_run: z.boolean().optional(),
  submit_for_review: z.boolean().optional(),
});

export type ImportPlanInput = z.infer<typeof importPlanSchema>;

export type RowResult = {
  row: number; external_ref: string;
  action: "created" | "updated" | "unchanged" | "skipped" | "error";
  post_id?: string; errors: string[]; issues: string[];
};
export type ImportResult = {
  committed: boolean; dry_run: boolean; brand: string; plan_id?: string;
  counts: Record<RowResult["action"], number>; rows: RowResult[];
};

export async function resolveBrand(ctx: Ctx, reference: string) {
  const brands = await visibleBrands(ctx.db, ctx.actor);
  const byKey = brands.find((b) => b.id === reference || b.slug === reference);
  if (byKey) return byKey;
  const byName = brands.filter((b) => b.name.toLowerCase() === reference.toLowerCase());
  if (byName.length === 1) return byName[0]!;
  throw notFound("Brand");
}

type AccountRow = typeof socialAccounts.$inferSelect;
type MediaRow = { id: string; originalName: string };

function resolveTarget(accounts: AccountRow[], t: z.infer<typeof targetSchema>): TargetInput {
  const byId = accounts.find((a) => a.id === t.account);
  const matches = byId ? [byId] : accounts.filter((a) =>
    a.name.toLowerCase() === t.account.toLowerCase() && (!t.platform || a.platform === t.platform));
  if (matches.length === 0) throw invalid(`Account "${t.account}" non trovato in questo brand.`);
  if (matches.length > 1) throw invalid(`Il nome account "${t.account}" è ambiguo: indica la piattaforma o l'id.`);
  return { accountId: matches[0]!.id, body: t.text ?? null };
}

export function resolveMedia(library: MediaRow[], reference: string): string {
  const byId = library.find((m) => m.id === reference);
  if (byId) return byId.id;
  const name = reference.normalize("NFC").toLowerCase();
  const matches = library.filter((m) => m.originalName.toLowerCase() === name);
  if (matches.length === 0) throw invalid(`Media "${reference}" non trovato in questo brand.`);
  if (matches.length > 1) throw invalid(`Il nome "${reference}" corrisponde a ${matches.length} media: usa l'id.`);
  return matches[0]!.id;
}

export const updateByRefsSchema = z.object({
  post_id: z.string().min(1),
  expected_version: z.number().int().optional(),
  title: z.string().min(1).max(300).optional(),
  text: z.string().optional(),
  format: z.enum(POST_FORMATS).optional(),
  scheduled_at: z.string().optional().describe("AAAA-MM-GGTHH:MM nel fuso del brand, o con scostamento"),
  targets: z.array(targetSchema).optional(),
  media: z.array(z.string().min(1)).optional(),
});

/** Modifica un post indicando account e media per nome, come in importazione. */
export async function updatePostByRefs(ctx: Ctx, input: z.infer<typeof updateByRefsSchema>): Promise<PostDetail> {
  const current = await getPost(ctx, input.post_id);
  const brand = await resolveBrand(ctx, current.brandId);
  const accounts = await ctx.db.select().from(socialAccounts).where(eq(socialAccounts.brandId, brand.id));
  const library = await ctx.db.select({ id: media.id, originalName: media.originalName }).from(media)
    .where(eq(media.brandId, brand.id));
  const targets = input.targets?.map((t) => {
    const resolved = resolveTarget(accounts, t);
    return { ...resolved, options: current.targets.find((c) => c.accountId === resolved.accountId)?.options };
  });
  return updatePost(ctx, input.post_id, {
    title: input.title, body: input.text, format: input.format,
    scheduledAt: input.scheduled_at === undefined ? undefined : parseSchedule(input.scheduled_at, brand.timezone),
    targets, mediaIds: input.media?.map((m) => resolveMedia(library, m)),
  }, { expectedVersion: input.expected_version });
}

class Rollback extends Error {}

export async function importPlan(ctx: Ctx, raw: ImportPlanInput): Promise<ImportResult> {
  const parsed = importPlanSchema.safeParse(raw);
  if (!parsed.success) {
    throw invalid(parsed.error.issues.slice(0, 20).map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  }
  const input = parsed.data;
  const brand = await resolveBrand(ctx, input.brand);
  const rows: RowResult[] = [];
  let planId: string | undefined;
  let committed = false;

  try {
    await ctx.db.transaction(async (tx) => {
      await requireBrand(tx, ctx.actor, brand.id);
      const plan = await upsertPlanTx(tx, brand.id, {
        externalRef: input.plan.external_ref, title: input.plan.title,
        periodStart: input.plan.period_start, periodEnd: input.plan.period_end,
      });
      planId = plan.id;
      const accounts = await tx.select().from(socialAccounts).where(eq(socialAccounts.brandId, brand.id));
      const library = await tx.select({ id: media.id, originalName: media.originalName }).from(media)
        .where(eq(media.brandId, brand.id));
      const seen = new Set<string>();

      for (const [index, item] of input.posts.entries()) {
        const result: RowResult = { row: index + 1, external_ref: item.external_ref, action: "error", errors: [], issues: [] };
        rows.push(result);
        const collect = <T>(fn: () => T): T | undefined => {
          try {
            return fn();
          } catch (error) {
            if (!(error instanceof AppError)) throw error;
            result.errors.push(error.message);
            return undefined;
          }
        };
        if (seen.has(item.external_ref)) result.errors.push("external_ref ripetuto nel piano.");
        seen.add(item.external_ref);
        const scheduledAt = item.scheduled_at === undefined ? undefined : collect(() => parseSchedule(item.scheduled_at!, brand.timezone));
        const targets = item.targets?.map((t) => collect(() => resolveTarget(accounts, t))).filter((t) => t !== undefined);
        const mediaIds = item.media?.map((m) => collect(() => resolveMedia(library, m))).filter((m) => m !== undefined);
        if (result.errors.length) continue;

        try {
          // Punto di salvataggio: un errore su una riga non blocca il controllo delle altre.
          await tx.transaction(async (row) => {
            await importRow(row, ctx, brand.id, plan.id, result, input.submit_for_review ?? false, {
              ref: item.external_ref, title: item.title, body: item.text, format: item.format, scheduledAt, targets, mediaIds,
            });
          });
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
          result.action = "error";
          result.post_id = undefined;
          result.errors.push(error.message);
        }
      }

      if (input.dry_run || rows.some((r) => r.action === "error")) throw new Rollback();
      await audit(tx, ctx.actor, { action: "plan.import", entity: "plan", entityId: plan.id, brandId: brand.id,
        detail: { posts: input.posts.length } });
      committed = true;
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
    committed = false;
    planId = undefined;
    // Gli id dei post non salvati non esistono.
    for (const r of rows) if (r.action === "created") delete r.post_id;
  }

  const counts = { created: 0, updated: 0, unchanged: 0, skipped: 0, error: 0 };
  for (const r of rows) counts[r.action]++;
  return { committed, dry_run: Boolean(input.dry_run), brand: brand.name, plan_id: planId, counts, rows };
}

type RowInput = {
  ref: string; title: string; body?: string; format: PostInput["format"];
  scheduledAt?: Date; targets?: TargetInput[]; mediaIds?: string[];
};

async function importRow(
  tx: Tx, ctx: Ctx, brandId: string, planId: string, result: RowResult, submit: boolean, item: RowInput,
) {
  const [existing] = await tx.select().from(posts)
    .where(and(eq(posts.brandId, brandId), eq(posts.externalRef, item.ref))).for("update");
  const patch = {
    title: item.title, body: item.body, format: item.format, scheduledAt: item.scheduledAt,
    targets: item.targets, mediaIds: item.mediaIds,
  };
  let id: string;
  if (!existing) {
    id = await insertPostTx(tx, ctx.actor, brandId, { ...patch, scheduledAt: item.scheduledAt ?? null },
      { planId, externalRef: item.ref });
    result.action = "created";
  } else {
    id = existing.id;
    const detail = (await loadDetails(tx, [existing]))[0]!;
    const reason = existing.status === "cancelled" ? "Il post è stato annullato: non viene ripristinato." : lockedReason(detail);
    if (reason) {
      result.action = "skipped";
      result.post_id = id;
      result.issues.push(reason);
      return;
    }
    // Le opzioni impostate dall'interfaccia restano.
    const targets = patch.targets?.map((t) => ({ ...t, options: detail.targets.find((d) => d.accountId === t.accountId)?.options }));
    const changed = await updatePostTx(tx, ctx.actor, id, { ...patch, targets, planId });
    result.action = changed ? "updated" : "unchanged";
  }
  result.post_id = id;
  if (submit) {
    const [post] = await tx.select().from(posts).where(eq(posts.id, id));
    if (post!.status === "draft" || post!.status === "changes_requested") await submitForReviewTx(tx, ctx.actor, id);
  }
  const [post] = await tx.select().from(posts).where(eq(posts.id, id));
  const detail = (await loadDetails(tx, [post!]))[0]!;
  const issues: Issue[] = await issuesFor(tx, detail);
  result.issues = issues.map((i) => `${i.level === "error" ? "Errore" : "Avviso"}: ${i.message}`);
}
