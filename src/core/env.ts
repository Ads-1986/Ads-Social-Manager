import { z } from "zod";
import { parseKey } from "./crypto";
import type { S3Config } from "./storage";

export type Env = {
  databaseUrl: string;
  appUrl: string;
  authSecret: string;
  credentialsKey: Buffer;
  production: boolean;
  storage: { driver: "local"; dir: string } | ({ driver: "s3" } & S3Config);
  maxUploadBytes: number;
  telegramBotToken: string | null;
  trustedProxies: string[];
  ipHeader: string | null;
};

const isLoopback = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const production = source.NODE_ENV === "production";
  const problems: string[] = [];
  const need = (name: string) => {
    const value = source[name]?.trim();
    if (!value) problems.push(`${name} mancante`);
    return value ?? "";
  };
  const databaseUrl = need("DATABASE_URL");
  const appUrlRaw = need("APP_URL");
  const authSecret = need("BETTER_AUTH_SECRET");
  const keyRaw = need("CREDENTIALS_KEY");
  if (authSecret && authSecret.length < 32) problems.push("BETTER_AUTH_SECRET deve avere almeno 32 caratteri");

  let credentialsKey: Buffer = Buffer.alloc(0);
  if (keyRaw) {
    try {
      credentialsKey = parseKey(keyRaw);
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  let appUrl = appUrlRaw.replace(/\/+$/, "");
  if (appUrl) {
    if (!z.url().safeParse(appUrl).success) problems.push("APP_URL non è un URL valido");
    else {
      const url = new URL(appUrl);
      appUrl = url.origin;
      if (production && url.protocol !== "https:" && !isLoopback(url)) problems.push("APP_URL deve usare https in produzione");
    }
  }

  const driver = source.STORAGE_DRIVER?.trim() || "local";
  let storage: Env["storage"] = { driver: "local", dir: source.MEDIA_DIR?.trim() || ".data/media" };
  if (driver === "s3") {
    storage = {
      driver: "s3", bucket: need("S3_BUCKET"), accessKeyId: need("S3_ACCESS_KEY_ID"),
      secretAccessKey: need("S3_SECRET_ACCESS_KEY"), region: source.S3_REGION?.trim() || "auto",
      endpoint: source.S3_ENDPOINT?.trim() || undefined, forcePathStyle: source.S3_FORCE_PATH_STYLE === "true",
    };
  } else if (driver !== "local") {
    problems.push("STORAGE_DRIVER deve essere local o s3");
  } else if (production && source.ALLOW_LOCAL_STORAGE !== "true") {
    problems.push("in produzione serve STORAGE_DRIVER=s3, oppure ALLOW_LOCAL_STORAGE=true con un volume persistente in MEDIA_DIR");
  }

  if (problems.length) throw new Error(`Configurazione incompleta: ${problems.join("; ")}.`);
  const maxMb = Number(source.MAX_UPLOAD_MB);
  return {
    databaseUrl, appUrl, authSecret, credentialsKey, production, storage,
    maxUploadBytes: (Number.isFinite(maxMb) && maxMb > 0 ? maxMb : 500) * 1024 * 1024,
    telegramBotToken: source.TELEGRAM_BOT_TOKEN?.trim() || null,
    trustedProxies: (source.TRUSTED_PROXIES ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    ipHeader: source.CLIENT_IP_HEADER?.trim() || null,
  };
}
