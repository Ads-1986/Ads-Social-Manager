import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { and, desc, eq, gt, ilike, inArray, isNull } from "drizzle-orm";
import { fileTypeFromBuffer } from "file-type";
import { imageSizeFromFile } from "image-size/fromFile";
import { actorFor, requireBrand, type Ctx, type Source } from "./access";
import { audit } from "./audit";
import { hashToken, randomToken } from "./crypto";
import type { Db } from "./db";
import { media, mediaUploads, postMedia } from "./db/schema";
import { conflict, invalid, notFound } from "./errors";
import type { Storage } from "./storage";

export type Media = typeof media.$inferSelect;

const ALLOWED: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp",
  "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm",
};

export const DEFAULT_MAX_UPLOAD = 500 * 1024 * 1024;
const run = promisify(execFile);

export function cleanFilename(name: string): string {
  const clean = basename(name.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f]/g, "").trim().normalize("NFC");
  if (!clean || clean === "." || clean === "..") throw invalid("Nome file non valido.");
  return clean.slice(-180);
}

async function probeVideo(path: string) {
  try {
    const { stdout } = await run(
      "ffprobe",
      // Solo file locali: un contenitore malevolo non deve far scaricare nulla.
      ["-v", "error", "-protocol_whitelist", "file", "-print_format", "json", "-show_format", "-show_streams", path],
      { timeout: 30_000, maxBuffer: 1024 * 1024 },
    );
    const data = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: { codec_type?: string; width?: number; height?: number; side_data_list?: { rotation?: number }[] }[];
    };
    const video = data.streams?.find((s) => s.codec_type === "video");
    const rotated = Math.abs(video?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
    const duration = Number(data.format?.duration);
    return {
      width: (rotated ? video?.height : video?.width) ?? null,
      height: (rotated ? video?.width : video?.height) ?? null,
      durationSec: Number.isFinite(duration) ? duration : null,
    };
  } catch {
    return { width: null, height: null, durationSec: null };
  }
}

async function probeImage(path: string) {
  try {
    const size = await imageSizeFromFile(path);
    const rotated = (size.orientation ?? 1) >= 5;
    return { width: rotated ? size.height : size.width, height: rotated ? size.width : size.height, durationSec: null };
  } catch {
    throw invalid("L'immagine è danneggiata o non leggibile.");
  }
}

/** Il tipo si riconosce dall'inizio del file. */
async function detectType(path: string) {
  const file = await open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(64 * 1024), 0, 64 * 1024, 0);
    return await fileTypeFromBuffer(buffer.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
}

type Body = ReadableStream<Uint8Array> | Readable | Uint8Array;

async function ingest(
  db: Db, storage: Storage, brandId: string, userId: string, filename: string, body: Body, maxBytes: number,
): Promise<Media> {
  const originalName = cleanFilename(filename);
  const dir = await mkdtemp(join(tmpdir(), "asm-up-"));
  const path = join(dir, "upload");
  try {
    let bytes = 0;
    const hash = createHash("sha256");
    const meter = new Transform({
      transform(chunk: Buffer, _enc, done) {
        bytes += chunk.length;
        if (bytes > maxBytes) return done(invalid(`Il file supera il limite di ${Math.round(maxBytes / 1024 / 1024)} MB.`));
        hash.update(chunk);
        done(null, chunk);
      },
    });
    const source = body instanceof Uint8Array ? Readable.from([Buffer.from(body)])
      : body instanceof Readable ? body : Readable.fromWeb(body as never);
    await pipeline(source, meter, createWriteStream(path));
    if (bytes === 0) throw invalid("Il file è vuoto.");

    const detected = await detectType(path);
    const ext = detected ? ALLOWED[detected.mime] : undefined;
    if (!detected || !ext) throw invalid("Formato non ammesso: usa JPEG, PNG, GIF, WebP, MP4, MOV o WebM.");
    const info = detected.mime.startsWith("video/") ? await probeVideo(path) : await probeImage(path);
    const sha256 = hash.digest("hex");

    const [same] = await db.select().from(media)
      .where(and(eq(media.brandId, brandId), eq(media.sha256, sha256), eq(media.originalName, originalName)));
    if (same) return same;

    const storageKey = `${brandId}/${randomUUID()}.${ext}`;
    await storage.put(storageKey, path, detected.mime);
    const [row] = await db.insert(media).values({
      brandId, originalName, storageKey, mime: detected.mime, bytes, sha256, createdBy: userId, ...info,
    }).returning();
    return row!;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function uploadMedia(
  ctx: Ctx, storage: Storage, brandId: string, filename: string, body: Body, maxBytes = DEFAULT_MAX_UPLOAD,
): Promise<Media> {
  await requireBrand(ctx.db, ctx.actor, brandId);
  const row = await ingest(ctx.db, storage, brandId, ctx.actor.userId, filename, body, maxBytes);
  await audit(ctx.db, ctx.actor, { action: "media.upload", entity: "media", entityId: row.id, brandId });
  return row;
}

/** URL di caricamento monouso, per chi non ha una sessione (strumenti MCP). */
export async function createUploadTicket(ctx: Ctx, brandId: string, filename: string, ttlSeconds = 900) {
  await requireBrand(ctx.db, ctx.actor, brandId);
  const token = randomToken();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);
  await ctx.db.insert(mediaUploads).values({
    brandId, userId: ctx.actor.userId, filename: cleanFilename(filename), tokenHash: hashToken(token), expiresAt,
  });
  return { token, expiresAt };
}

export async function consumeUploadTicket(
  db: Db, storage: Storage, token: string, body: Body, maxBytes = DEFAULT_MAX_UPLOAD, source: Source = "mcp",
): Promise<Media> {
  const [ticket] = await db.update(mediaUploads).set({ usedAt: new Date() })
    .where(and(eq(mediaUploads.tokenHash, hashToken(token)), isNull(mediaUploads.usedAt), gt(mediaUploads.expiresAt, new Date())))
    .returning();
  if (!ticket) throw notFound("Caricamento (scaduto o già usato)");
  try {
    const actor = await actorFor(db, ticket.userId, source);
    return await uploadMedia({ db, actor }, storage, ticket.brandId, ticket.filename, body, maxBytes);
  } catch (error) {
    // Un invio fallito non consuma l'URL: si può ritentare fino alla scadenza.
    await db.update(mediaUploads).set({ usedAt: null }).where(eq(mediaUploads.id, ticket.id));
    throw error;
  }
}

export async function listMedia(ctx: Ctx, brandId: string, opts: { search?: string; limit?: number; offset?: number } = {}) {
  await requireBrand(ctx.db, ctx.actor, brandId);
  const where = [eq(media.brandId, brandId)];
  if (opts.search) where.push(ilike(media.originalName, `%${opts.search.replace(/[\\%_]/g, "\\$&")}%`));
  return ctx.db.select().from(media).where(and(...where)).orderBy(desc(media.createdAt))
    .limit(Math.min(opts.limit ?? 200, 500)).offset(opts.offset ?? 0);
}

export async function getMedia(ctx: Ctx, id: string): Promise<Media> {
  const [row] = await ctx.db.select().from(media).where(eq(media.id, id));
  if (!row) throw notFound("Media");
  await requireBrand(ctx.db, ctx.actor, row.brandId).catch(() => { throw notFound("Media"); });
  return row;
}

export async function mediaByIds(ctx: Ctx, brandId: string, ids: string[]): Promise<Media[]> {
  await requireBrand(ctx.db, ctx.actor, brandId);
  if (ids.length === 0) return [];
  return ctx.db.select().from(media).where(and(eq(media.brandId, brandId), inArray(media.id, ids)));
}

export async function deleteMedia(ctx: Ctx, storage: Storage, id: string): Promise<void> {
  const row = await getMedia(ctx, id);
  const [used] = await ctx.db.select().from(postMedia).where(eq(postMedia.mediaId, id)).limit(1);
  if (used) throw conflict("Il media è usato in almeno un post.");
  await ctx.db.delete(media).where(eq(media.id, id));
  await storage.delete(row.storageKey);
  await audit(ctx.db, ctx.actor, { action: "media.delete", entity: "media", entityId: id, brandId: row.brandId });
}

