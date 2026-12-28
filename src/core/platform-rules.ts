/**
 * Tabella unica dei limiti per piattaforma. `verified: true` solo per i valori
 * letti in documentazione ufficiale distribuita in un pacchetto; gli altri sono
 * indicativi e producono soltanto avvisi.
 */
import type { PostFormat } from "./db/schema";
import { PLATFORMS, type Platform } from "./platforms";

export type RuleCheck =
  | "unsupportedFormat" | "textMax" | "captionMax" | "titleMax" | "forbiddenChars" | "mediaMin" | "mediaMax"
  | "mediaKinds" | "imageBytesMax" | "videoBytesMax" | "dimensionSumMax" | "sideRatioMax"
  | "durationMax" | "durationMin" | "aspectMin" | "aspectMax";

export type PlatformRule = {
  platform: Platform;
  formats: PostFormat[];
  check: RuleCheck;
  value: number | string | string[];
  source: string;
  verified: boolean;
  /** Vale solo quando l'invio passa dalle API (non per la pubblicazione assistita). */
  apiOnly?: boolean;
};

const TG = "Telegram Bot API, testi inclusi nel pacchetto npm @grammyjs/types 5.2.0";
const YT = "YouTube Data API, testi inclusi nel pacchetto npm @googleapis/youtube 42.0.0";
const UNCONFIRMED = "Valore indicativo, non confermato su documentazione ufficiale";

const ALL: PostFormat[] = ["post", "carousel", "video", "reel", "story"];
const MB = 1024 * 1024;

type Extra = Partial<Pick<PlatformRule, "source" | "verified" | "apiOnly">>;
const rule = (platform: Platform, formats: PostFormat[], check: RuleCheck, value: PlatformRule["value"], extra: Extra = {}): PlatformRule =>
  ({ platform, formats, check, value, source: UNCONFIRMED, verified: false, ...extra });

const tg = { source: TG, verified: true, apiOnly: true };
const yt = { source: YT, verified: true };

export const PLATFORM_RULES: PlatformRule[] = [
  rule("telegram", ["post", "carousel", "video", "reel"], "textMax", 4096, tg),
  rule("telegram", ["post", "carousel", "video", "reel"], "captionMax", 1024, tg),
  rule("telegram", ALL, "imageBytesMax", 10 * MB, tg),
  rule("telegram", ALL, "videoBytesMax", 50 * MB, tg),
  rule("telegram", ALL, "dimensionSumMax", 10000, tg),
  rule("telegram", ALL, "sideRatioMax", 20, tg),
  rule("telegram", ["post", "carousel"], "mediaMax", 10, tg),
  rule("telegram", ["story"], "unsupportedFormat", "story", { source: "Adattatore Telegram di questa app: le storie non sono inviate dal bot", verified: true, apiOnly: true }),

  rule("youtube", ["video", "reel"], "titleMax", 100, yt),
  rule("youtube", ["video", "reel"], "textMax", 5000, yt),
  rule("youtube", ["video", "reel"], "forbiddenChars", "<>", yt),
  rule("youtube", ["post", "carousel", "story"], "unsupportedFormat", "solo video"),
  rule("youtube", ["reel"], "durationMax", 180),

  rule("facebook", ALL, "textMax", 63206),
  rule("facebook", ["post", "carousel"], "mediaMax", 10),
  rule("facebook", ["reel"], "durationMax", 90),
  rule("facebook", ["story"], "durationMax", 60),
  rule("facebook", ["reel", "story"], "aspectMax", 0.57),

  rule("instagram", ALL, "textMax", 2200),
  rule("instagram", ALL, "mediaMin", 1),
  rule("instagram", ["carousel"], "mediaMax", 10),
  rule("instagram", ["post", "carousel"], "aspectMin", 0.8),
  rule("instagram", ["post", "carousel"], "aspectMax", 1.91),
  rule("instagram", ["reel"], "durationMax", 900),
  rule("instagram", ["reel"], "durationMin", 3),
  rule("instagram", ["story"], "durationMax", 60),
  rule("instagram", ["reel", "story"], "aspectMax", 0.57),

  rule("threads", ALL, "textMax", 500),
  rule("threads", ["carousel"], "mediaMax", 20),
  rule("threads", ["story"], "unsupportedFormat", "story"),

  rule("tiktok", ALL, "textMax", 2200),
  rule("tiktok", ALL, "mediaMin", 1),
  rule("tiktok", ["video", "reel"], "durationMax", 600),
  rule("tiktok", ["post"], "unsupportedFormat", "solo video o carosello"),

  rule("x", ALL, "textMax", 280),
  rule("x", ["post", "carousel"], "mediaMax", 4),
  rule("x", ["video", "reel"], "durationMax", 140),
  rule("x", ["story"], "unsupportedFormat", "story"),

  rule("linkedin", ALL, "textMax", 3000),
  rule("linkedin", ["carousel"], "mediaMax", 20),
  rule("linkedin", ["video", "reel"], "durationMax", 600),
  rule("linkedin", ["story"], "unsupportedFormat", "story"),
];

export function rulesFor(platform?: Platform): PlatformRule[] {
  return platform ? PLATFORM_RULES.filter((r) => r.platform === platform) : PLATFORM_RULES;
}

export { PLATFORMS };
