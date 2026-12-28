import { visibleBrands } from "../../../core/access";
import { listAwaiting } from "../../../core/manual";
import { PLATFORMS, PLATFORM_LABELS, PLATFORM_URLS, type Platform } from "../../../core/platforms";
import { formatDateTime } from "../../../core/time";
import { targetAction } from "../../actions";
import { ActionForm } from "../../../components/action-form";
import { CopyText, ShareMedia } from "../../../components/device";
import { Filters } from "../../../components/filters";
import { BrandDot, Empty, FORMAT_LABELS, MediaThumb, PageHeader, PlatformBadge } from "../../../components/labels";
import { requireCtx } from "../../server";

function lateness(at: Date): string | null {
  const minutes = Math.floor((Date.now() - at.getTime()) / 60_000);
  if (minutes < 15) return null;
  if (minutes < 120) return `In ritardo di ${minutes} minuti`;
  if (minutes < 2880) return `In ritardo di ${Math.floor(minutes / 60)} ore`;
  return `In ritardo di ${Math.floor(minutes / 1440)} giorni`;
}

const downloadName = (index: number, name: string) => `${String(index + 1).padStart(2, "0")}-${name}`;

export default async function ToPublish({ searchParams }: { searchParams: Promise<{ brand?: string; piattaforma?: string }> }) {
  const ctx = await requireCtx();
  const params = await searchParams;
  const brands = await visibleBrands(ctx.db, ctx.actor);
  const items = await listAwaiting(ctx, {
    brandId: brands.some((b) => b.id === params.brand) ? params.brand : undefined,
    platform: PLATFORMS.includes(params.piattaforma as Platform) ? (params.piattaforma as Platform) : undefined,
  });

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Da pubblicare">
        <Filters filters={[
          { name: "brand", label: "Brand", all: "Tutti i brand", options: brands.map((b) => [b.id, b.name]) },
          { name: "piattaforma", label: "Piattaforma", all: "Tutte le piattaforme", options: PLATFORMS.map((p) => [p, PLATFORM_LABELS[p]]) },
        ]} />
      </PageHeader>
      {items.length === 0 && <Empty>Niente da pubblicare adesso.</Empty>}
      <ul className="space-y-4">
        {items.map(({ post, target, brand }) => {
          const body = target.body ?? post.body;
          const late = lateness(post.scheduledAt!);
          const files = post.media.map((m, i) => ({
            url: `/api/media/${m.id}/file`, name: downloadName(i, m.originalName), type: m.mime,
          }));
          return (
            <li key={target.id} className="card overflow-hidden border-t-4" style={{ borderTopColor: brand.color }}>
              <article className="space-y-3 p-3" aria-label={`${brand.name}: ${post.title}`}>
                <header>
                  <p className="flex flex-wrap items-center gap-2 text-xs">
                    <BrandDot color={brand.color} /> <span className="font-bold">{brand.name}</span>
                    <PlatformBadge platform={target.platform} /> <span>{target.accountName}</span>
                  </p>
                  <h2 className="mt-1">{post.title}</h2>
                  <p className="text-xs text-muted">
                    {FORMAT_LABELS[post.format]} · {formatDateTime(post.scheduledAt!, brand.timezone)}
                    {late && <strong className="ml-2 text-bad">{late}</strong>}
                  </p>
                </header>

                {body && (
                  <div className="space-y-2">
                    <p className="max-h-40 overflow-auto whitespace-pre-wrap rounded bg-paper p-2">{body}</p>
                    <CopyText text={body} />
                  </div>
                )}

                {post.media.length > 0 && (
                  <div className="space-y-2">
                    <ol className="flex gap-2 overflow-x-auto" aria-label="Media in ordine">
                      {post.media.map((m, i) => (
                        <li key={`${m.id}-${i}`} className="w-24 shrink-0 text-center">
                          <MediaThumb id={m.id} mime={m.mime} name={m.originalName} className="size-24" />
                          <a className="btn btn-sm mt-1 w-full" href={`/api/media/${m.id}/file?download=${encodeURIComponent(downloadName(i, m.originalName))}`}>
                            Scarica {i + 1}
                          </a>
                        </li>
                      ))}
                    </ol>
                    <ShareMedia files={files} />
                  </div>
                )}

                <a className="btn w-full" href={PLATFORM_URLS[target.platform]} target="_blank" rel="noreferrer">
                  Apri {PLATFORM_LABELS[target.platform]}
                </a>

                <ActionForm action={targetAction} className="space-y-2 border-t border-line pt-3">
                  <input type="hidden" name="targetId" value={target.id} />
                  <input name="url" type="url" inputMode="url" placeholder="Indirizzo del post (facoltativo)" aria-label="Indirizzo del post" className="w-full" />
                  <button className="btn btn-primary w-full" name="intent" value="published">Segna come pubblicato</button>
                </ActionForm>
                <details>
                  <summary className="cursor-pointer py-1 text-xs font-semibold text-muted">Salta questo invio</summary>
                  <ActionForm action={targetAction} className="mt-2 flex flex-wrap gap-2">
                    <input type="hidden" name="targetId" value={target.id} />
                    <input name="reason" required placeholder="Motivo" aria-label="Motivo" className="min-w-0 flex-1" />
                    <button className="btn btn-danger" name="intent" value="skip">Salta</button>
                  </ActionForm>
                </details>
              </article>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
