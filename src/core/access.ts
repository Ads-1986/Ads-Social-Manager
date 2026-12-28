import { and, asc, eq, inArray } from "drizzle-orm";
import { brandMembers, brands, user } from "./db/schema";
import type { Db, Tx } from "./db";
import { forbidden, notFound } from "./errors";

export type Source = "ui" | "mcp" | "cli";
export type BrandRole = "editor" | "approver";

export type Actor = { userId: string; role: "admin" | "member"; source: Source };
export type Ctx = { db: Db; actor: Actor };
export type Brand = typeof brands.$inferSelect;

/** Legge ruolo e stato dal database a ogni richiesta: le revoche valgono subito. */
export async function actorFor(db: Db, userId: string, source: Source): Promise<Actor> {
  const [row] = await db.select({ role: user.role, disabled: user.disabled }).from(user).where(eq(user.id, userId));
  if (!row || row.disabled) throw forbidden("Utente non attivo.");
  return { userId, role: row.role === "admin" ? "admin" : "member", source };
}

export function requireAdmin(actor: Actor): void {
  if (actor.role !== "admin") throw forbidden("Operazione riservata agli amministratori.");
}

export function requireUi(actor: Actor): void {
  if (actor.source !== "ui") throw forbidden("Operazione disponibile solo dall'interfaccia.");
}

/** Un brand non assegnato risulta inesistente, per non rivelarne la presenza. */
export async function requireBrand(
  db: Db | Tx,
  actor: Actor,
  brandId: string,
  minimum: BrandRole = "editor",
): Promise<{ brand: Brand; role: BrandRole }> {
  const [brand] = await db.select().from(brands).where(eq(brands.id, brandId));
  if (!brand) throw notFound("Brand");
  if (actor.role === "admin") return { brand, role: "approver" };
  const [membership] = await db
    .select({ role: brandMembers.role })
    .from(brandMembers)
    .where(and(eq(brandMembers.brandId, brandId), eq(brandMembers.userId, actor.userId)));
  if (!membership) throw notFound("Brand");
  if (minimum === "approver" && membership.role !== "approver") {
    throw forbidden("Serve il ruolo di approvatore per questo brand.");
  }
  return { brand, role: membership.role };
}

export type VisibleBrand = Brand & { myRole: BrandRole };

export async function visibleBrands(db: Db | Tx, actor: Actor, opts: { archived?: boolean } = {}): Promise<VisibleBrand[]> {
  let rows: VisibleBrand[];
  if (actor.role === "admin") {
    const all = await db.select().from(brands).orderBy(asc(brands.name));
    rows = all.map((b) => ({ ...b, myRole: "approver" }));
  } else {
    const memberships = await db.select().from(brandMembers).where(eq(brandMembers.userId, actor.userId));
    if (memberships.length === 0) return [];
    const found = await db
      .select()
      .from(brands)
      .where(inArray(brands.id, memberships.map((m) => m.brandId)))
      .orderBy(asc(brands.name));
    rows = found.map((b) => ({ ...b, myRole: memberships.find((m) => m.brandId === b.id)!.role }));
  }
  return opts.archived ? rows : rows.filter((b) => !b.archived);
}
