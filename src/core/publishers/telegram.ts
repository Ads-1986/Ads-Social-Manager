import { openAsBlob } from "node:fs";
import type { LocalFile } from "../storage";
import { PublishError, type Publisher, type PublishMedia, type PublishRequest } from "./types";

export const TELEGRAM_API = "https://api.telegram.org";
/** Errori di rete per cui la richiesta non è mai partita. */
const NOT_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);
const TOKEN_RE = /^\d+:[A-Za-z0-9_-]+$/;

export type TelegramOptions = { apiBase?: string; timeoutMs?: number };

type Message = { message_id: number };

function networkError(error: unknown): PublishError {
  const cause = (error as { cause?: { code?: string; errors?: { code?: string }[] } }).cause;
  const codes = cause?.errors?.map((e) => e.code) ?? [cause?.code];
  // Il messaggio originale non viene riportato: può contenere l'URL con il token.
  return codes.length > 0 && codes.every((c) => c && NOT_SENT.has(c))
    ? new PublishError("transient", `Telegram non raggiungibile (${codes[0]}).`)
    : new PublishError("ambiguous", "Connessione con Telegram interrotta: l'esito non è noto.");
}

export async function telegramCall<T>(
  token: string, method: string, body: FormData | Record<string, unknown>, opts: TelegramOptions = {},
): Promise<T> {
  if (!TOKEN_RE.test(token)) throw new PublishError("permanent", "Token Telegram non valido.");
  let response: Response;
  let data: { ok?: boolean; result?: T; description?: string; parameters?: { retry_after?: number } };
  try {
    response = await fetch(`${opts.apiBase ?? TELEGRAM_API}/bot${token}/${method}`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 120_000),
      ...(body instanceof FormData ? { body } : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
    });
  } catch (error) {
    throw networkError(error);
  }
  try {
    data = (await response.json()) as typeof data;
  } catch {
    data = {};
  }
  if (response.ok && data.ok) return data.result as T;
  const description = (data.description ?? `HTTP ${response.status}`).replaceAll(token, "***").slice(0, 300);
  if (response.status === 429) throw new PublishError("transient", `Telegram: ${description}`, data.parameters?.retry_after);
  if (response.status >= 400 && response.status < 500) throw new PublishError("permanent", `Telegram: ${description}`);
  throw new PublishError("ambiguous", `Telegram: ${description}. L'esito non è noto.`);
}

const kindOf = (m: PublishMedia) => (m.mime === "image/gif" ? "animation" : m.mime.startsWith("video/") ? "video" : "photo");

async function send(request: PublishRequest, token: string, chat: string, opts: TelegramOptions): Promise<Message[]> {
  const { media, text } = request;
  if (media.length === 0) {
    return [await telegramCall<Message>(token, "sendMessage", { chat_id: chat, text }, opts)];
  }
  if (media.length > 10) throw new PublishError("permanent", "Telegram accetta al massimo 10 media per album.");
  if (media.length > 1 && media.some((m) => kindOf(m) === "animation")) {
    throw new PublishError("permanent", "Le GIF non possono stare in un album Telegram.");
  }
  const files: LocalFile[] = [];
  try {
    const form = new FormData();
    form.set("chat_id", chat);
    const blobs: Blob[] = [];
    try {
      for (const m of media) {
        const file = await m.open();
        files.push(file);
        blobs.push(await openAsBlob(file.path, { type: m.mime }));
      }
    } catch {
      throw new PublishError("transient", "Media non disponibile nell'archivio.");
    }
    if (media.length === 1) {
      const kind = kindOf(media[0]!);
      form.set(kind, blobs[0]!, media[0]!.name);
      if (text) form.set("caption", text);
      const method = kind === "photo" ? "sendPhoto" : kind === "video" ? "sendVideo" : "sendAnimation";
      return [await telegramCall<Message>(token, method, form, opts)];
    }
    form.set("media", JSON.stringify(media.map((m, i) => ({
      type: kindOf(m), media: `attach://f${i}`, ...(i === 0 && text ? { caption: text } : {}),
    }))));
    blobs.forEach((blob, i) => form.set(`f${i}`, blob, media[i]!.name));
    return await telegramCall<Message[]>(token, "sendMediaGroup", form, opts);
  } finally {
    await Promise.all(files.map((f) => f.cleanup()));
  }
}

export function telegramPublisher(opts: TelegramOptions = {}): Publisher {
  return {
    capabilities: { formats: ["post", "carousel", "video", "reel"] },
    async publish(request) {
      if (request.format === "story") throw new PublishError("permanent", "Le storie non si possono inviare con il bot.");
      if (!request.token) throw new PublishError("permanent", "Token del bot mancante.");
      if (!request.destination) throw new PublishError("permanent", "Canale Telegram mancante.");
      const [first] = await send(request, request.token, request.destination, opts);
      const channel = /^@([A-Za-z0-9_]+)$/.exec(request.destination)?.[1];
      return {
        externalId: first ? String(first.message_id) : undefined,
        url: channel && first ? `https://t.me/${channel}/${first.message_id}` : undefined,
      };
    },
  };
}
