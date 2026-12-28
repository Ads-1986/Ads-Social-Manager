import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { sign, verifySignature } from "./crypto";

export type ByteRange = { start: number; end: number };
export type LocalFile = { path: string; cleanup: () => Promise<void> };

export interface Storage {
  put(key: string, filePath: string, mime: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** Copia locale del file, per invii e analisi. */
  toFile(key: string): Promise<LocalFile>;
  stream(key: string, range?: ByteRange): Promise<ReadableStream<Uint8Array>>;
  /** URL temporaneo, scaricabile senza sessione. */
  signedUrl(key: string, ttlSeconds: number, filename?: string): Promise<string>;
  /** Solo per gli URL firmati serviti dall'app stessa. */
  verify?(key: string, exp: string, sig: string, name: string): boolean;
}

export class LocalStorage implements Storage {
  constructor(private dir: string, private appUrl: string, private secret: string) {}

  path(key: string): string {
    const root = resolve(this.dir);
    const full = resolve(root, key);
    if (!full.startsWith(root + sep)) throw new Error("Chiave di storage non valida.");
    return full;
  }

  async put(key: string, filePath: string) {
    const target = this.path(key);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(filePath, target);
  }

  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }

  async toFile(key: string): Promise<LocalFile> {
    const path = this.path(key);
    await stat(path);
    return { path, cleanup: async () => {} };
  }

  async stream(key: string, range?: ByteRange) {
    return Readable.toWeb(createReadStream(this.path(key), range)) as ReadableStream<Uint8Array>;
  }

  async signedUrl(key: string, ttlSeconds: number, filename?: string) {
    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    const name = filename ?? "";
    const query = new URLSearchParams({ exp: String(exp), sig: sign(`${key}\n${exp}\n${name}`, this.secret) });
    if (name) query.set("name", name);
    return `${this.appUrl}/api/files/${key}?${query}`;
  }

  verify(key: string, exp: string, sig: string, name: string): boolean {
    if (!/^\d+$/.test(exp) || Number(exp) * 1000 < Date.now()) return false;
    return verifySignature(`${key}\n${exp}\n${name}`, sig, this.secret);
  }
}

export type S3Config = {
  bucket: string; region: string; endpoint?: string; accessKeyId: string; secretAccessKey: string; forcePathStyle?: boolean;
};

export const contentDisposition = (filename: string) =>
  `attachment; filename="${filename.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(filename)}`;

export class S3Storage implements Storage {
  private client: S3Client;
  constructor(private config: S3Config) {
    this.client = new S3Client({
      region: config.region,
      endpoint: config.endpoint,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }

  async put(key: string, filePath: string, mime: string) {
    const { size } = await stat(filePath);
    await this.client.send(new PutObjectCommand({
      Bucket: this.config.bucket, Key: key, Body: createReadStream(filePath), ContentLength: size, ContentType: mime,
    }));
  }

  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }

  private async get(key: string, range?: ByteRange) {
    const out = await this.client.send(new GetObjectCommand({
      Bucket: this.config.bucket, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined,
    }));
    return out.Body as Readable;
  }

  async toFile(key: string): Promise<LocalFile> {
    const dir = await mkdtemp(join(tmpdir(), "asm-"));
    const path = join(dir, "media");
    const cleanup = () => rm(dir, { recursive: true, force: true });
    try {
      await pipeline(await this.get(key), createWriteStream(path));
    } catch (error) {
      await cleanup();
      throw error;
    }
    return { path, cleanup };
  }

  async stream(key: string, range?: ByteRange) {
    return Readable.toWeb(await this.get(key, range)) as ReadableStream<Uint8Array>;
  }

  async signedUrl(key: string, ttlSeconds: number, filename?: string) {
    return getSignedUrl(this.client, new GetObjectCommand({
      Bucket: this.config.bucket, Key: key,
      ResponseContentDisposition: filename ? contentDisposition(filename) : undefined,
    }), { expiresIn: ttlSeconds });
  }
}
