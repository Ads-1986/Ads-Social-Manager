import { and, asc, eq, inArray } from "drizzle-orm";
import { requireAdmin, requireBrand, requireUi, visibleBrands, type Ctx } from "./access";
import { audit } from "./audit";
import { encrypt } from "./crypto";
import { postTargets, posts, socialAccounts, type SimulatedOutcome } from "./db/schema";
import { conflict, invalid, notFound } from "./errors";
import { PLATFORMS, type Platform } from "./platforms";
import { revertApprovedPosts } from "./posts";

type Row = typeof socialAccounts.$inferSelect;
/** Vista pubblica: le credenziali non escono mai da core. */
export type Account = Omit<Row, "credentials"> & { hasCredentials: boolean };

export const toAccount = ({ credentials, ...rest }: Row): Account => ({ ...rest, hasCredentials: credentials !== null });

export type AccountInput = {
  platform: Platform; name: string; provider: Row["provider"]; externalId?: string | null;
  token?: string | null; expiresAt?: Date | null; status?: Row["status"]; simulate?: SimulatedOutcome;
};

export async function listAccounts(ctx: Ctx, brandId?: string): Promise<Account[]> {
  let ids: string[];
  if (brandId) {
    await requireBrand(ctx.db, ctx.actor, brandId);
    ids = [brandId];
  } else {
    ids = (await visibleBrands(ctx.db, ctx.actor)).map((b) => b.id);
  }
  if (ids.length === 0) return [];
  const rows = await ctx.db.select().from(socialAccounts).where(inArray(socialAccounts.brandId, ids))
    .orderBy(asc(socialAccounts.platform), asc(socialAccounts.name));
  return rows.map(toAccount);
}

function check(input: AccountInput) {
  if (!PLATFORMS.includes(input.platform)) throw invalid("Piattaforma sconosciuta.");
  if (!["simulated", "telegram", "assisted"].includes(input.provider)) throw invalid("Modalità di pubblicazione sconosciuta.");
  if (!input.name.trim()) throw invalid("Il nome dell'account è obbligatorio.");
  if (input.provider === "telegram") {
    if (input.platform !== "telegram") throw invalid("La modalità Telegram vale solo per account Telegram.");
    if (!input.externalId?.trim()) throw invalid("Indica il canale o la chat Telegram (es. @nomecanale).");
  }
  if (input.expiresAt && Number.isNaN(input.expiresAt.getTime())) throw invalid("Scadenza non valida.");
}

export async function createAccount(ctx: Ctx, key: Buffer, brandId: string, input: AccountInput): Promise<Account> {
  requireUi(ctx.actor);
  requireAdmin(ctx.actor);
  await requireBrand(ctx.db, ctx.actor, brandId);
  check(input);
  const id = crypto.randomUUID();
  const [row] = await ctx.db.insert(socialAccounts).values({
    id, brandId, platform: input.platform, name: input.name.trim(), provider: input.provider,
    externalId: input.externalId?.trim() || null, expiresAt: input.expiresAt ?? null, status: input.status ?? "active",
    options: input.simulate ? { simulate: input.simulate } : {},
    credentials: input.token ? encrypt(input.token.trim(), key, id) : null,
  }).returning();
  await audit(ctx.db, ctx.actor, { action: "account.create", entity: "account", entityId: id, brandId });
  return toAccount(row!);
}

/** `token`: undefined lascia quello salvato, stringa vuota o null lo rimuove. */
export async function updateAccount(ctx: Ctx, key: Buffer, accountId: string, input: AccountInput): Promise<Account> {
  requireUi(ctx.actor);
  requireAdmin(ctx.actor);
  check(input);
  return ctx.db.transaction(async (tx) => {
    const [before] = await tx.select().from(socialAccounts).where(eq(socialAccounts.id, accountId)).for("update");
    if (!before) throw notFound("Account");
    const externalId = input.externalId?.trim() || null;
    const rerouted = before.provider !== input.provider || before.externalId !== externalId ||
      before.platform !== input.platform || Boolean(input.token) || input.token === null;
    if (rerouted) {
      // Cambiare destinazione richiede una nuova approvazione dei post già approvati.
      const open = await tx.select({ postId: posts.id, status: posts.status, target: postTargets.status })
        .from(postTargets).innerJoin(posts, eq(posts.id, postTargets.postId))
        .where(and(eq(postTargets.accountId, accountId), inArray(posts.status, ["approved", "publishing"])));
      if (open.some((o) => o.status === "publishing" && (o.target === "pending" || o.target === "sending"))) {
        throw conflict("Ci sono invii in corso su questo account: riprova tra poco.");
      }
      await revertApprovedPosts(tx, ctx.actor, open.filter((o) => o.status === "approved").map((o) => o.postId), "account modificato");
    }
    const [row] = await tx.update(socialAccounts).set({
      platform: input.platform, name: input.name.trim(), provider: input.provider, externalId,
      expiresAt: input.expiresAt ?? null, status: input.status ?? before.status,
      options: input.simulate ? { simulate: input.simulate } : {},
      ...(input.token !== undefined ? { credentials: input.token ? encrypt(input.token.trim(), key, accountId) : null } : {}),
    }).where(eq(socialAccounts.id, accountId)).returning();
    await audit(tx, ctx.actor, { action: "account.update", entity: "account", entityId: accountId, brandId: before.brandId });
    return toAccount(row!);
  });
}
