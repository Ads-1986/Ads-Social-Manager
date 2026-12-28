/** Controlli su un post. Puro: nessun accesso a database o rete. */
import type { PostFormat } from "./db/schema";
import { PLATFORM_LABELS, type Platform } from "./platforms";
import { PLATFORM_RULES, type PlatformRule } from "./platform-rules";

export type Issue = { level: "error" | "warning"; code: string; message: string; accountId?: string };

export type ValidationMedia = {
  name: string; mime: string; width: number | null; height: number | null; durationSec: number | null; bytes: number;
};
export type ValidationTarget = {
  accountId: string; accountName: string; platform: Platform;
  provider: "simulated" | "telegram" | "assisted";
  status: "active" | "disabled"; expiresAt: Date | null; body: string | null;
};
export type ValidationInput = {
  title: string; body: string; format: PostFormat; scheduledAt: Date | null;
  media: ValidationMedia[]; targets: ValidationTarget[]; now?: Date;
};

const isVideo = (m: ValidationMedia) => m.mime.startsWith("video/");

function structural(input: ValidationInput): Issue[] {
  const issues: Issue[] = [];
  const error = (code: string, message: string) => issues.push({ level: "error", code, message });
  const { format, media } = input;
  if (!input.title.trim()) error("title", "Manca il titolo.");
  if (input.targets.length === 0) error("targets", "Scegli almeno un account.");
  if (!input.scheduledAt) error("date", "Manca la data di pubblicazione.");
  else if (input.scheduledAt <= (input.now ?? new Date())) error("date_past", "La data di pubblicazione è passata.");
  if (format === "carousel" && media.length < 2) error("media", "Un carosello richiede almeno 2 media.");
  if ((format === "video" || format === "reel") && (media.length !== 1 || !isVideo(media[0]!))) {
    error("media", "Questo formato richiede esattamente un video.");
  }
  if (format === "story" && media.length === 0) error("media", "Una storia richiede almeno un media.");
  if (format === "post" && media.length === 0 && !input.body.trim() && input.targets.some((t) => !t.body?.trim())) {
    error("empty", "Il post è vuoto: aggiungi un testo o un media.");
  }
  return issues;
}

const fmtMb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

/** Restituisce il problema trovato da una regola, oppure null. */
function apply(rule: PlatformRule, input: ValidationInput, text: string): string | null {
  const { media } = input;
  const max = typeof rule.value === "number" ? rule.value : 0;
  const images = media.filter((m) => !isVideo(m));
  const videos = media.filter(isVideo);
  const sized = media.filter((m) => m.width && m.height);
  const first = <T extends ValidationMedia>(list: T[], test: (m: T) => boolean) => list.find(test)?.name;
  let name: string | undefined;
  switch (rule.check) {
    case "unsupportedFormat":
      return `formato non supportato (${rule.value}).`;
    case "textMax":
      return media.length === 0 || rule.platform !== "telegram"
        ? (text.length > max ? `testo di ${text.length} caratteri, massimo ${max}.` : null)
        : null;
    case "captionMax":
      return media.length > 0 && text.length > max
        ? `con un media il testo può avere al massimo ${max} caratteri (ora ${text.length}).` : null;
    case "titleMax":
      return input.title.length > max ? `titolo di ${input.title.length} caratteri, massimo ${max}.` : null;
    case "forbiddenChars":
      return [...String(rule.value)].some((c) => text.includes(c) || input.title.includes(c))
        ? `titolo e testo non possono contenere i caratteri ${rule.value}.` : null;
    case "mediaMin":
      return media.length < max ? `serve almeno ${max} media.` : null;
    case "mediaMax":
      return media.length > max ? `massimo ${max} media (ora ${media.length}).` : null;
    case "mediaKinds":
      return media.some((m) => !(rule.value as string[]).includes(isVideo(m) ? "video" : "image"))
        ? "tipo di media non ammesso." : null;
    case "imageBytesMax":
      name = first(images, (m) => m.bytes > max);
      return name ? `l'immagine "${name}" supera ${fmtMb(max)}.` : null;
    case "videoBytesMax":
      name = first(videos, (m) => m.bytes > max);
      return name ? `il video "${name}" supera ${fmtMb(max)}.` : null;
    case "dimensionSumMax":
      name = first(sized.filter((m) => !isVideo(m)), (m) => m.width! + m.height! > max);
      return name ? `"${name}": larghezza più altezza oltre ${max} pixel.` : null;
    case "sideRatioMax":
      name = first(sized.filter((m) => !isVideo(m)), (m) => Math.max(m.width! / m.height!, m.height! / m.width!) > max);
      return name ? `"${name}": rapporto tra i lati oltre ${max}.` : null;
    case "durationMax":
      name = first(videos, (m) => (m.durationSec ?? 0) > max);
      return name ? `il video "${name}" supera ${max} secondi.` : null;
    case "durationMin":
      name = first(videos, (m) => m.durationSec !== null && m.durationSec < max);
      return name ? `il video "${name}" dura meno di ${max} secondi.` : null;
    case "aspectMin":
      name = first(sized, (m) => m.width! / m.height! < max - 0.005);
      return name ? `"${name}" è troppo verticale (rapporto minimo ${max}).` : null;
    case "aspectMax":
      name = first(sized, (m) => m.width! / m.height! > max + 0.005);
      return name ? `"${name}" è troppo largo (rapporto massimo ${max}).` : null;
  }
}

export function validatePost(input: ValidationInput, rules: PlatformRule[] = PLATFORM_RULES): Issue[] {
  const issues = structural(input);
  const now = input.now ?? new Date();
  for (const target of input.targets) {
    const label = `${PLATFORM_LABELS[target.platform]} · ${target.accountName}`;
    const add = (level: Issue["level"], code: string, message: string) =>
      issues.push({ level, code, accountId: target.accountId, message: `${label}: ${message}` });
    if (target.status !== "active") add("error", "account_disabled", "account disattivato.");
    if (target.expiresAt && target.expiresAt <= (input.scheduledAt ?? now)) {
      add("warning", "account_expiry", "l'accesso risulta scaduto alla data di pubblicazione.");
    }
    const text = target.body ?? input.body;
    for (const rule of rules) {
      if (rule.platform !== target.platform || !rule.formats.includes(input.format)) continue;
      if (rule.apiOnly && target.provider === "assisted") continue;
      const problem = apply(rule, input, text);
      if (problem) {
        add(rule.verified ? "error" : "warning", rule.check, rule.verified ? problem : `${problem} (limite da verificare)`);
      }
    }
  }
  return issues;
}

export const hasErrors = (issues: Issue[]) => issues.some((i) => i.level === "error");
