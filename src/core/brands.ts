import { and, eq, inArray } from "drizzle-orm";
import { requireAdmin, requireBrand, requireUi, type Ctx } from "./access";
import { audit } from "./audit";
import { brands, posts, socialAccounts } from "./db/schema";
import { conflict, invalid } from "./errors";
import { revertApprovedPosts } from "./posts";
import { isValidTimeZone } from "./time";

export type BrandInput = { name: string; timezone?: string; color?: string; alertChatId?: string | null; slug?: string };

export const slugify = (name: string) =>
  name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

function clean(input: Partial<BrandInput>) {
  const out: Partial<typeof brands.$inferInsert> = {};
  if (input.name !== undefined) {
    if (!input.name.trim()) throw invalid("Il nome del brand è obbligatorio.");
    out.name = input.name.trim().slice(0, 100);
  }
  if (input.timezone !== undefined) {
    if (!isValidTimeZone(input.timezone)) throw invalid("Fuso orario sconosciuto.");
    out.timezone = input.timezone;
  }
  if (input.color !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(input.color)) throw invalid("Colore non valido.");
    out.color = input.color;
  }
  if (input.alertChatId !== undefined) out.alertChatId = input.alertChatId?.trim() || null;
  return out;
}

export async function createBrand(ctx: Ctx, input: BrandInput) {
  requireUi(ctx.actor);
  requireAdmin(ctx.actor);
  const values = clean(input);
  if (!values.name) throw invalid("Il nome del brand è obbligatorio.");
  const slug = slugify(input.slug ?? values.name);
  if (!slug) throw invalid("Il nome deve contenere lettere o numeri.");
  const [row] = await ctx.db.insert(brands).values({ ...values, name: values.name, slug }).onConflictDoNothing().returning();
  if (!row) throw conflict("Esiste già un brand con questo nome.");
  await audit(ctx.db, ctx.actor, { action: "brand.create", entity: "brand", entityId: row.id, brandId: row.id });
  return row;
}

export async function updateBrand(ctx: Ctx, brandId: string, input: Partial<BrandInput> & { archived?: boolean }) {
  requireUi(ctx.actor);
  requireAdmin(ctx.actor);
  await requireBrand(ctx.db, ctx.actor, brandId);
  const values = clean(input);
  if (input.archived !== undefined) values.archived = input.archived;
  await ctx.db.transaction(async (tx) => {
    if (Object.keys(values).length) await tx.update(brands).set(values).where(eq(brands.id, brandId));
    if (input.archived) {
      const accounts = await tx.select({ id: socialAccounts.id }).from(socialAccounts).where(eq(socialAccounts.brandId, brandId));
      const approved = await tx.select({ id: posts.id }).from(posts)
        .where(and(eq(posts.brandId, brandId), inArray(posts.status, ["approved"])));
      if (accounts.length && approved.length) await revertApprovedPosts(tx, ctx.actor, approved.map((p) => p.id), "brand archiviato");
    }
    await audit(tx, ctx.actor, { action: "brand.update", entity: "brand", entityId: brandId, brandId, detail: values });
  });
}
