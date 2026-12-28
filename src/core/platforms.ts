export const PLATFORMS = ["facebook", "instagram", "threads", "youtube", "tiktok", "x", "linkedin", "telegram"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PLATFORM_LABELS: Record<Platform, string> = {
  facebook: "Facebook", instagram: "Instagram", threads: "Threads", youtube: "YouTube",
  tiktok: "TikTok", x: "X", linkedin: "LinkedIn", telegram: "Telegram",
};

/** Pagine iniziali delle piattaforme, per la pubblicazione assistita. */
export const PLATFORM_URLS: Record<Platform, string> = {
  facebook: "https://www.facebook.com/", instagram: "https://www.instagram.com/",
  threads: "https://www.threads.net/", youtube: "https://studio.youtube.com/",
  tiktok: "https://www.tiktok.com/", x: "https://x.com/", linkedin: "https://www.linkedin.com/",
  telegram: "https://web.telegram.org/",
};
