/**
 * Coda di pubblicazione. Regola principale: mai pubblicare due volte. Il target
 * passa a `sending` con commit prima di ogni chiamata esterna, e da `sending`
 * non riparte mai un invio senza la verifica dell'adattatore o di una persona.
 */
import { and, asc, eq, isNull, lt, lte, or } from "drizzle-orm";
import { audit } from "./audit";
import { decrypt } from "./crypto";
import type { Db, Tx } from "./db";
import { brands, postTargets, posts, publishJobs, socialAccounts } from "./db/schema";
import { PLATFORM_LABELS } from "./platforms";
import { loadDetails, refreshStatus, type PostDetail } from "./posts";
import { PublishError, type Publisher, type PublishRequest, type Publishers, type PublishResult } from "./publishers";
import type { Storage } from "./storage";
import { formatDateTime } from "./time";

export const MAX_RETRIES = 4;
export const LATE_LIMIT_MS = 60 * 60_000;
export const BACKOFF_SEC = [60, 180, 540, 1200];

export type Alert = { chatId: string; token: string | null; text: string };

export type QueueDeps = {
  db: Db;
  storage: Storage;
  publishers: Publishers;
  credentialsKey: Buffer;
  workerId: string;
  leaseMs?: number;
  now?: () => Date;
  /** Avviso facoltativo per la pubblicazione assistita; gli errori non fermano la coda. */
  alert?: (alert: Alert) => Promise<void>;
  log?: (message: string) => void;
};

export type Job = typeof publishJobs.$inferSelect;

const nowOf = (deps: QueueDeps) => (deps.now ? deps.now() : new Date());
const leaseMs = (deps: QueueDeps) => deps.leaseMs ?? 120_000;

export async function claimJob(deps: QueueDeps): Promise<Job | null> {
  const now = nowOf(deps);
  return deps.db.transaction(async (tx) => {
    const [job] = await tx.select().from(publishJobs)
      .where(and(lte(publishJobs.runAt, now), or(isNull(publishJobs.leaseUntil), lt(publishJobs.leaseUntil, now))))
      .orderBy(asc(publishJobs.runAt)).limit(1).for("update", { skipLocked: true });
    if (!job) return null;
    const [claimed] = await tx.update(publishJobs)
      .set({ lockedBy: deps.workerId, leaseUntil: new Date(now.getTime() + leaseMs(deps)) })
      .where(eq(publishJobs.id, job.id)).returning();
    return claimed!;
  });
}

export async function renewLease(deps: QueueDeps, jobId: string): Promise<boolean> {
  const rows = await deps.db.update(publishJobs)
    .set({ leaseUntil: new Date(nowOf(deps).getTime() + leaseMs(deps)) })
    .where(and(eq(publishJobs.id, jobId), eq(publishJobs.lockedBy, deps.workerId)))
    .returning({ id: publishJobs.id });
  return rows.length > 0;
}

type Plan =
  | { kind: "none" }
  | { kind: "alert"; alert: Alert }
  | { kind: "send" | "recover"; publisher: Publisher; request: PublishRequest; key: string; token: string; postId: string; brandId: string };

async function setTarget(tx: Tx, targetId: string, values: Partial<typeof postTargets.$inferInsert>) {
  await tx.update(postTargets).set(values).where(eq(postTargets.id, targetId));
}

async function finish(tx: Tx, job: Job, postId: string) {
  await tx.delete(publishJobs).where(eq(publishJobs.id, job.id));
  await refreshStatus(tx, postId);
}

function buildRequest(deps: QueueDeps, post: PostDetail, targetId: string, account: typeof socialAccounts.$inferSelect): PublishRequest {
  const target = post.targets.find((t) => t.id === targetId)!;
  return {
    platform: account.platform, format: post.format, title: post.title, text: target.body ?? post.body,
    destination: account.externalId, simulate: account.options.simulate,
    token: account.credentials ? decrypt(account.credentials, deps.credentialsKey, account.id) : null,
    media: post.media.map((m) => ({ name: m.originalName, mime: m.mime, open: () => deps.storage.toFile(m.storageKey) })),
  };
}

/** Decide cosa fare del job e registra lo stato, tutto in una transazione. */
async function prepare(deps: QueueDeps, job: Job): Promise<Plan> {
  const now = nowOf(deps);
  return deps.db.transaction(async (tx): Promise<Plan> => {
    const [ref] = await tx.select({ postId: postTargets.postId }).from(postTargets).where(eq(postTargets.id, job.targetId));
    if (!ref) return { kind: "none" };
    const [post] = await tx.select().from(posts).where(eq(posts.id, ref.postId)).for("update");
    const [mine] = await tx.select().from(publishJobs)
      .where(and(eq(publishJobs.id, job.id), eq(publishJobs.lockedBy, deps.workerId))).for("update");
    const [target] = await tx.select().from(postTargets).where(eq(postTargets.id, job.targetId));
    if (!post || !mine || !target) return { kind: "none" };

    const approved = (post.status === "approved" || post.status === "publishing") && post.approvedVersion === post.version;
    if (!approved || (target.status !== "pending" && target.status !== "sending")) {
      await tx.delete(publishJobs).where(eq(publishJobs.id, job.id));
      return { kind: "none" };
    }
    const [account] = await tx.select().from(socialAccounts).where(eq(socialAccounts.id, target.accountId));
    const [brand] = await tx.select().from(brands).where(eq(brands.id, post.brandId));
    if (!account || !brand) return { kind: "none" };
    const log = (action: string, detail: Record<string, unknown> = {}) =>
      audit(tx, "worker", { action, entity: "target", entityId: target.id, brandId: brand.id, detail });

    const fail = async (status: "failed" | "needs_check", error: string): Promise<Plan> => {
      await setTarget(tx, target.id, { status, error });
      await log(`publish.${status}`, { error });
      await finish(tx, job, post.id);
      return { kind: "none" };
    };

    if (target.status === "pending") {
      if (brand.archived) return fail("failed", "Il brand è archiviato.");
      if (account.status !== "active") return fail("failed", "L'account è disattivato.");
      if (account.provider === "assisted") {
        await setTarget(tx, target.id, { status: "awaiting_manual", error: null });
        await log("publish.awaiting_manual");
        await finish(tx, job, post.id);
        if (!brand.alertChatId) return { kind: "none" };
        const [bot] = await tx.select().from(socialAccounts).where(and(
          eq(socialAccounts.brandId, brand.id), eq(socialAccounts.provider, "telegram"), eq(socialAccounts.status, "active"),
        )).limit(1);
        return { kind: "alert", alert: {
          chatId: brand.alertChatId,
          token: bot?.credentials ? decrypt(bot.credentials, deps.credentialsKey, bot.id) : null,
          text: `Da pubblicare: ${brand.name} · ${PLATFORM_LABELS[account.platform]} ${account.name}\n"${post.title}" (${formatDateTime(post.scheduledAt!, brand.timezone)})`,
        } };
      }
      if (now.getTime() - job.dueAt.getTime() > LATE_LIMIT_MS) {
        return fail("needs_check", "In ritardo di oltre 60 minuti: non inviato in automatico.");
      }
    }

    const publisher = account.provider === "assisted" ? undefined : deps.publishers[account.provider];
    const detail = (await loadDetails(tx, [post]))[0]!;
    const key = `${target.id}:${post.version}`;

    if (target.status === "sending") {
      // Un tentativo precedente si è interrotto dopo il commit: niente nuovo invio.
      if (!publisher?.checkStatus) return fail("needs_check", "Invio interrotto: controlla sulla piattaforma se è uscito.");
      return { kind: "recover", publisher, request: buildRequest(deps, detail, target.id, account), key,
        token: target.attemptToken ?? "", postId: post.id, brandId: brand.id };
    }
    if (!publisher) return fail("failed", "Modalità di pubblicazione non disponibile.");
    if (!publisher.capabilities.formats.includes(post.format)) return fail("failed", "Formato non supportato da questo collegamento.");

    let request: PublishRequest;
    try {
      request = buildRequest(deps, detail, target.id, account);
    } catch {
      return fail("failed", "Credenziali dell'account non leggibili: reinseriscile.");
    }
    const token = crypto.randomUUID();
    await setTarget(tx, target.id, { status: "sending", attemptToken: token, error: null });
    await refreshStatus(tx, post.id);
    return { kind: "send", publisher, request, key, token, postId: post.id, brandId: brand.id };
  });
}

type Outcome = { ok: true; result: PublishResult } | { ok: false; error: PublishError };

async function record(deps: QueueDeps, job: Job, plan: Extract<Plan, { kind: "send" | "recover" }>, outcome: Outcome) {
  const now = nowOf(deps);
  await deps.db.transaction(async (tx) => {
    await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, plan.postId)).for("update");
    const [target] = await tx.select().from(postTargets).where(eq(postTargets.id, job.targetId));
    const log = (action: string, detail: Record<string, unknown> = {}) =>
      audit(tx, "worker", { action, entity: "target", entityId: job.targetId, brandId: plan.brandId, detail });
    const current = target && target.attemptToken === plan.token &&
      (target.status === "sending" || (outcome.ok && target.status === "needs_check"));
    if (!current) {
      await log("publish.late_result", { ok: outcome.ok });
      return;
    }
    if (outcome.ok) {
      await setTarget(tx, target.id, { status: "published", publishedAt: now, error: null,
        externalId: outcome.result.externalId ?? null, url: outcome.result.url ?? null });
      await log("publish.published");
      await finish(tx, job, plan.postId);
      return;
    }
    const { error } = outcome;
    const [mine] = await tx.select().from(publishJobs)
      .where(and(eq(publishJobs.id, job.id), eq(publishJobs.lockedBy, deps.workerId))).for("update");
    if (error.kind === "transient" && mine && mine.attempts < MAX_RETRIES) {
      const wait = Math.max(BACKOFF_SEC[mine.attempts] ?? BACKOFF_SEC.at(-1)!, error.retryAfterSec ?? 0);
      await setTarget(tx, target.id, { status: "pending", attemptToken: null, error: error.message });
      await tx.update(publishJobs).set({ attempts: mine.attempts + 1, lockedBy: null, leaseUntil: null,
        runAt: new Date(now.getTime() + wait * 1000) }).where(eq(publishJobs.id, job.id));
      await log("publish.retry", { error: error.message, waitSec: wait });
      await refreshStatus(tx, plan.postId);
      return;
    }
    const status = error.kind === "ambiguous" ? "needs_check" : "failed";
    await setTarget(tx, target.id, { status, error: error.message });
    await log(`publish.${status}`, { error: error.message });
    await finish(tx, job, plan.postId);
  });
}

const asPublishError = (error: unknown) =>
  error instanceof PublishError ? error : new PublishError("ambiguous", "Errore imprevisto durante l'invio: l'esito non è noto.");

export async function processJob(deps: QueueDeps, job: Job): Promise<void> {
  const plan = await prepare(deps, job);
  if (plan.kind === "none") return;
  if (plan.kind === "alert") {
    await deps.alert?.(plan.alert).catch(() => deps.log?.("Avviso Telegram non inviato."));
    return;
  }

  const heartbeat = setInterval(() => {
    renewLease(deps, job.id).catch(() => deps.log?.("Rinnovo del lease non riuscito."));
  }, Math.max(20, Math.floor(leaseMs(deps) / 3)));
  try {
    let outcome: Outcome;
    try {
      if (plan.kind === "recover") {
        const check = await plan.publisher.checkStatus!(plan.request, plan.key);
        outcome = check.state === "published" ? { ok: true, result: check }
          : { ok: false, error: check.state === "not_published"
              ? new PublishError("transient", "Il tentativo interrotto non risulta uscito.")
              : new PublishError("ambiguous", "Invio interrotto: controlla sulla piattaforma se è uscito.") };
      } else {
        outcome = { ok: true, result: await plan.publisher.publish(plan.request, plan.key) };
      }
    } catch (error) {
      outcome = { ok: false, error: plan.kind === "recover"
        ? new PublishError("ambiguous", "Verifica non riuscita: controlla sulla piattaforma.") : asPublishError(error) };
    }
    await record(deps, job, plan, outcome);
  } finally {
    clearInterval(heartbeat);
  }
}

/** Elabora i job scaduti finché ce ne sono. Restituisce quanti ne ha presi. */
export async function runDueJobs(deps: QueueDeps, shouldStop: () => boolean = () => false): Promise<number> {
  let count = 0;
  while (!shouldStop()) {
    const job = await claimJob(deps);
    if (!job) break;
    count++;
    try {
      await processJob(deps, job);
    } catch (error) {
      // Il lease scadrà e il job verrà ripreso con le stesse garanzie.
      deps.log?.(`Job ${job.id} non completato: ${(error as Error).message}`);
    }
  }
  return count;
}
