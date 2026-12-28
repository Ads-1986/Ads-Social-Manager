/** Strumenti MCP: solo traduzione verso src/core. Nessuno approva, pubblica o cambia ruoli. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Ctx } from "../core/access";
import { listAccounts } from "../core/accounts";
import { POST_STATUSES } from "../core/db/schema";
import { AppError } from "../core/errors";
import {
  importPlan, importPlanSchema, resolveBrand, updateByRefsSchema, updatePostByRefs,
} from "../core/import";
import { createUploadTicket, listMedia } from "../core/media";
import { planStatus } from "../core/overview";
import { PLATFORMS } from "../core/platforms";
import { rulesFor } from "../core/platform-rules";
import { cancelPost, getPost, getPostIssues, listPosts, submitForReview, type PostDetail } from "../core/posts";
import type { Storage } from "../core/storage";
import { parseSchedule, toLocalInput } from "../core/time";
import { visibleBrands } from "../core/access";

export type McpDeps = { ctx: Ctx; storage: Storage; appUrl: string };

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

async function reply(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return { content: [{ type: "text", text: JSON.stringify(await fn()) }] };
  } catch (error) {
    if (!(error instanceof AppError)) console.error("Errore in uno strumento MCP:", error);
    const message = error instanceof AppError ? error.message : "Errore interno.";
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

export function createMcpServer({ ctx, storage, appUrl }: McpDeps): McpServer {
  const server = new McpServer({ name: "ads-social-manager", version: "1.0.0" }, {
    instructions:
      "Pianificazione social. I post creati qui sono bozze: l'approvazione e la pubblicazione avvengono solo nell'app, da una persona.",
  });
  const read = { readOnlyHint: true, openWorldHint: false };
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };

  const summary = (post: PostDetail, timeZone: string) => ({
    id: post.id, external_ref: post.externalRef, title: post.title, format: post.format, status: post.status,
    version: post.version,
    scheduled_at: post.scheduledAt ? toLocalInput(post.scheduledAt, timeZone) : null,
    accounts: post.targets.map((t) => ({ id: t.accountId, name: t.accountName, platform: t.platform, status: t.status })),
  });
  const zoneOf = async (brandId: string) => (await resolveBrand(ctx, brandId)).timezone;
  const detail = async (post: PostDetail) => ({
    ...summary(post, await zoneOf(post.brandId)),
    brand_id: post.brandId, text: post.body, review_note: post.reviewNote,
    media: post.media.map((m) => ({ id: m.id, name: m.originalName, mime: m.mime })),
    targets: post.targets.map((t) => ({
      account_id: t.accountId, name: t.accountName, platform: t.platform, mode: t.provider, text: t.body,
      status: t.status, url: t.url, error: t.error,
    })),
    issues: await getPostIssues(ctx, post.id),
  });

  server.registerTool("list_brands", { description: "Brand visibili all'utente.", inputSchema: {}, annotations: read },
    () => reply(async () => (await visibleBrands(ctx.db, ctx.actor)).map((b) => ({
      id: b.id, name: b.name, slug: b.slug, timezone: b.timezone, my_role: b.myRole,
    }))));

  server.registerTool("list_accounts", {
    description: "Account social di un brand (o di tutti i brand visibili).",
    inputSchema: { brand: z.string().optional().describe("Id, slug o nome") }, annotations: read,
  }, ({ brand }) => reply(async () => {
    const id = brand ? (await resolveBrand(ctx, brand)).id : undefined;
    return (await listAccounts(ctx, id)).map((a) => ({
      id: a.id, brand_id: a.brandId, name: a.name, platform: a.platform, mode: a.provider, status: a.status,
      expires_at: a.expiresAt,
    }));
  }));

  server.registerTool("get_platform_rules", {
    description: "Limiti per piattaforma. verified=false indica un valore non confermato (genera solo avvisi).",
    inputSchema: { platform: z.enum(PLATFORMS).optional() }, annotations: read,
  }, ({ platform }) => reply(async () => rulesFor(platform)));

  server.registerTool("list_posts", {
    description: "Post filtrati per brand, stato e periodo. Le date sono nel fuso del brand.",
    inputSchema: {
      brand: z.string().optional(), status: z.array(z.enum(POST_STATUSES)).optional(),
      from: z.string().optional().describe("AAAA-MM-GGTHH:MM"), to: z.string().optional(),
      limit: z.number().int().min(1).max(500).optional(), offset: z.number().int().min(0).optional(),
    },
    annotations: read,
  }, ({ brand, status, from, to, limit, offset }) => reply(async () => {
    const found = brand ? await resolveBrand(ctx, brand) : undefined;
    const zones = new Map((await visibleBrands(ctx.db, ctx.actor, { archived: true })).map((b) => [b.id, b.timezone]));
    const zone = found?.timezone ?? "Europe/Rome";
    const posts = await listPosts(ctx, {
      brandId: found?.id, status, limit: limit ?? 200, offset,
      from: from ? parseSchedule(from, zone) : undefined, to: to ? parseSchedule(to, zone) : undefined,
    });
    return posts.map((p) => ({ brand_id: p.brandId, ...summary(p, zones.get(p.brandId) ?? zone) }));
  }));

  server.registerTool("get_post", {
    description: "Un post con testi, media, account e problemi di validazione.",
    inputSchema: { post_id: z.string() }, annotations: read,
  }, ({ post_id }) => reply(async () => detail(await getPost(ctx, post_id))));

  server.registerTool("list_media", {
    description: "Libreria media di un brand, con URL temporanei.",
    inputSchema: { brand: z.string(), search: z.string().optional(), limit: z.number().int().min(1).max(500).optional() },
    annotations: read,
  }, ({ brand, search, limit }) => reply(async () => {
    const rows = await listMedia(ctx, (await resolveBrand(ctx, brand)).id, { search, limit: limit ?? 100 });
    return Promise.all(rows.map(async (m) => ({
      id: m.id, name: m.originalName, mime: m.mime, width: m.width, height: m.height, duration_sec: m.durationSec,
      bytes: m.bytes, url: await storage.signedUrl(m.storageKey, 900),
    })));
  }));

  server.registerTool("get_plan_status", {
    description: "Conteggio dei post per stato, di un piano (plan_ref) o di un mese (AAAA-MM).",
    inputSchema: { brand: z.string(), plan_ref: z.string().optional(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() },
    annotations: read,
  }, ({ brand, plan_ref, month }) => reply(async () =>
    planStatus(ctx, (await resolveBrand(ctx, brand)).id, { planRef: plan_ref, month })));

  server.registerTool("import_plan", {
    description:
      "Importa un piano intero (fino a 200 post) come bozze. Tutto o niente, idempotente tramite external_ref. " +
      "Usa dry_run per provare senza salvare.",
    inputSchema: importPlanSchema.shape, annotations: write,
  }, (args) => reply(() => importPlan(ctx, args)));

  server.registerTool("update_post", {
    description: "Modifica un post non pubblicato. Se era approvato torna in revisione.",
    inputSchema: updateByRefsSchema.shape, annotations: write,
  }, (args) => reply(async () => detail(await updatePostByRefs(ctx, args))));

  server.registerTool("submit_for_review", {
    description: "Invia una bozza in revisione.", inputSchema: { post_id: z.string() }, annotations: write,
  }, ({ post_id }) => reply(async () => {
    await submitForReview(ctx, post_id);
    return { post_id, status: (await getPost(ctx, post_id)).status };
  }));

  server.registerTool("cancel_post", {
    description: "Annulla un post non ancora in pubblicazione.", inputSchema: { post_id: z.string() },
    annotations: { ...write, destructiveHint: true },
  }, ({ post_id }) => reply(async () => {
    await cancelPost(ctx, post_id);
    return { post_id, status: "cancelled" };
  }));

  server.registerTool("create_media_upload", {
    description: "Crea un URL monouso (15 minuti) per caricare un file con una richiesta PUT con il contenuto nel corpo.",
    inputSchema: { brand: z.string(), filename: z.string() }, annotations: write,
  }, ({ brand, filename }) => reply(async () => {
    const ticket = await createUploadTicket(ctx, (await resolveBrand(ctx, brand)).id, filename);
    return { upload_url: `${appUrl}/api/uploads/${ticket.token}`, method: "PUT", expires_at: ticket.expiresAt };
  }));

  return server;
}
