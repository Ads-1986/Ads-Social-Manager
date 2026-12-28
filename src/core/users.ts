import { hashPassword } from "better-auth/crypto";
import { and, asc, count, eq, gt, isNull, ne } from "drizzle-orm";
import { requireAdmin, requireUi, type BrandRole, type Ctx } from "./access";
import { audit } from "./audit";
import { hashToken, randomToken } from "./crypto";
import type { Db, Tx } from "./db";
import {
  account, brandMembers, brands, invites, oauthAccessToken, oauthConsent, oauthRefreshToken, session, user,
} from "./db/schema";
import { conflict, invalid, notFound } from "./errors";

export const MIN_PASSWORD = 10;
const INVITE_DAYS = 7;

export type BrandRoleInput = { brandId: string; role: BrandRole };
export type InviteInput = { email: string; name: string; role: "admin" | "member"; brandRoles?: BrandRoleInput[] };

export async function listUsers(ctx: Ctx) {
  requireAdmin(ctx.actor);
  const users = await ctx.db.select().from(user).orderBy(asc(user.name));
  const members = await ctx.db.select().from(brandMembers);
  return users.map((u) => ({
    id: u.id, name: u.name, email: u.email, role: u.role as "admin" | "member", disabled: u.disabled,
    brandRoles: members.filter((m) => m.userId === u.id).map((m) => ({ brandId: m.brandId, role: m.role })),
  }));
}

async function insertInvite(db: Db, input: InviteInput, createdBy: string | null) {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid("Email non valida.");
  if (!input.name.trim()) throw invalid("Il nome è obbligatorio.");
  if (input.role !== "admin" && input.role !== "member") throw invalid("Ruolo sconosciuto.");
  const token = randomToken();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
  await db.delete(invites).where(and(eq(invites.email, email), isNull(invites.usedAt)));
  await db.insert(invites).values({
    email, name: input.name.trim(), role: input.role, brandRoles: input.brandRoles ?? [],
    tokenHash: hashToken(token), expiresAt, createdBy,
  });
  return { token, expiresAt, email };
}

/** Per un'email già registrata l'invito serve solo a reimpostare la password. */
export async function createInvite(ctx: Ctx, input: InviteInput) {
  requireUi(ctx.actor);
  requireAdmin(ctx.actor);
  const invite = await insertInvite(ctx.db, input, ctx.actor.userId);
  await audit(ctx.db, ctx.actor, { action: "user.invite", entity: "invite", detail: { role: input.role } });
  return invite;
}

/** Primo amministratore, dalla riga di comando. */
export async function createAdminInvite(db: Db, email: string, name: string) {
  return insertInvite(db, { email, name, role: "admin" }, null);
}

export async function findInvite(db: Db, token: string) {
  const [row] = await db.select({ email: invites.email, name: invites.name }).from(invites)
    .where(and(eq(invites.tokenHash, hashToken(token)), isNull(invites.usedAt), gt(invites.expiresAt, new Date())));
  return row ?? null;
}

export async function acceptInvite(db: Db, token: string, password: string): Promise<{ email: string }> {
  if (password.length < MIN_PASSWORD || password.length > 128) {
    throw invalid(`La password deve avere almeno ${MIN_PASSWORD} caratteri.`);
  }
  const hash = await hashPassword(password);
  return db.transaction(async (tx) => {
    const [invite] = await tx.update(invites).set({ usedAt: new Date() })
      .where(and(eq(invites.tokenHash, hashToken(token)), isNull(invites.usedAt), gt(invites.expiresAt, new Date())))
      .returning();
    if (!invite) throw notFound("Invito (scaduto o già usato)");
    const now = new Date();
    const [existing] = await tx.select().from(user).where(eq(user.email, invite.email));
    if (existing) {
      await tx.update(account).set({ password: hash, updatedAt: now })
        .where(and(eq(account.userId, existing.id), eq(account.providerId, "credential")));
      await revokeAccess(tx, existing.id);
      return { email: existing.email };
    }
    const id = crypto.randomUUID();
    await tx.insert(user).values({ id, email: invite.email, name: invite.name, role: invite.role,
      emailVerified: true, createdAt: now, updatedAt: now });
    await tx.insert(account).values({ id: crypto.randomUUID(), accountId: id, providerId: "credential", userId: id,
      password: hash, createdAt: now, updatedAt: now });
    const existingBrands = new Set((await tx.select({ id: brands.id }).from(brands)).map((b) => b.id));
    const roles = invite.brandRoles.filter((r) => existingBrands.has(r.brandId));
    if (roles.length) await tx.insert(brandMembers).values(roles.map((r) => ({ userId: id, ...r })));
    return { email: invite.email };
  });
}

/** Chiude sessioni e token dei connettori. */
async function revokeAccess(tx: Tx, userId: string) {
  await tx.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, userId));
  await tx.delete(oauthRefreshToken).where(eq(oauthRefreshToken.userId, userId));
  await tx.delete(oauthConsent).where(eq(oauthConsent.userId, userId));
  await tx.delete(session).where(eq(session.userId, userId));
}

export async function updateUser(
  ctx: Ctx, userId: string, input: { role: "admin" | "member"; disabled: boolean; brandRoles: BrandRoleInput[] },
): Promise<void> {
  requireUi(ctx.actor);
  requireAdmin(ctx.actor);
  if (input.role !== "admin" && input.role !== "member") throw invalid("Ruolo sconosciuto.");
  await ctx.db.transaction(async (tx) => {
    const [target] = await tx.select().from(user).where(eq(user.id, userId)).for("update");
    if (!target) throw notFound("Utente");
    if (target.role === "admin" && (input.role !== "admin" || input.disabled)) {
      const [others] = await tx.select({ n: count() }).from(user)
        .where(and(eq(user.role, "admin"), eq(user.disabled, false), ne(user.id, userId)));
      if (!others!.n) throw conflict("Deve restare almeno un amministratore attivo.");
    }
    await tx.update(user).set({ role: input.role, disabled: input.disabled, updatedAt: new Date() }).where(eq(user.id, userId));
    await tx.delete(brandMembers).where(eq(brandMembers.userId, userId));
    if (input.brandRoles.length) await tx.insert(brandMembers).values(input.brandRoles.map((r) => ({ userId, ...r })));
    if (input.disabled) await revokeAccess(tx, userId);
    await audit(tx, ctx.actor, { action: "user.update", entity: "user", entityId: userId,
      detail: { role: input.role, disabled: input.disabled, brands: input.brandRoles.length } });
  });
}
