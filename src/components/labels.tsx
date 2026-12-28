import type { PostFormat, PostStatus, TargetStatus } from "../core/db/schema";
import { PLATFORM_LABELS, type Platform } from "../core/platforms";

export const STATUS_LABELS: Record<PostStatus, string> = {
  draft: "Bozza", in_review: "Da approvare", changes_requested: "Da correggere", approved: "Approvato",
  publishing: "In uscita", published: "Pubblicato", partially_published: "Pubblicato in parte", failed: "Fallito",
  cancelled: "Annullato",
};
export const STATUS_TONE: Record<PostStatus, string> = {
  draft: "text-muted", in_review: "text-warn", changes_requested: "text-warn", approved: "text-info",
  publishing: "text-info", published: "text-good", partially_published: "text-bad", failed: "text-bad",
  cancelled: "text-muted",
};
export const TARGET_LABELS: Record<TargetStatus, string> = {
  pending: "In coda", sending: "Invio in corso", awaiting_manual: "Da pubblicare a mano", published: "Pubblicato",
  failed: "Fallito", needs_check: "Da controllare", skipped: "Saltato",
};
export const FORMAT_LABELS: Record<PostFormat, string> = {
  post: "Post", carousel: "Carosello", video: "Video", reel: "Reel", story: "Storia",
};
export const MODE_LABELS = { simulated: "Simulata", telegram: "Bot Telegram", assisted: "Assistita (a mano)" } as const;
const SHORT: Record<Platform, string> = {
  facebook: "FB", instagram: "IG", threads: "TH", youtube: "YT", tiktok: "TT", x: "X", linkedin: "IN", telegram: "TG",
};

export const StatusChip = ({ status }: { status: PostStatus }) => (
  <span className={`chip ${STATUS_TONE[status]}`}>{STATUS_LABELS[status]}</span>
);

export const PlatformBadge = ({ platform }: { platform: Platform }) => (
  <abbr
    title={PLATFORM_LABELS[platform]}
    className="inline-flex h-4 min-w-6 items-center justify-center rounded-sm bg-ink px-1 text-[9px] font-bold text-paper no-underline"
  >
    {SHORT[platform]}
  </abbr>
);

export const BrandDot = ({ color }: { color: string }) => (
  <span aria-hidden className="inline-block size-2.5 shrink-0 rounded-full" style={{ background: color }} />
);

export function MediaThumb({ id, mime, name, className = "size-14" }: { id: string; mime: string; name: string; className?: string }) {
  const src = `/api/media/${id}/file`;
  return mime.startsWith("video/") ? (
    <video src={src} className={`${className} rounded object-cover bg-ink`} preload="metadata" muted playsInline aria-label={name} />
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={name} className={`${className} rounded object-cover bg-soft`} loading="lazy" />
  );
}

export const PageHeader = ({ title, children }: { title: string; children?: React.ReactNode }) => (
  <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
    <h1>{title}</h1>
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </header>
);

export const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="card border-dashed p-6 text-center text-muted">{children}</p>
);
