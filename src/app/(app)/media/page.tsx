import { visibleBrands } from "../../../core/access";
import { listMedia } from "../../../core/media";
import { deleteMediaAction } from "../../actions";
import { ActionForm } from "../../../components/action-form";
import { Filters } from "../../../components/filters";
import { Empty, MediaThumb, PageHeader } from "../../../components/labels";
import { LibraryUpload } from "../../../components/library-upload";
import { requireCtx } from "../../server";

const size = (bytes: number) => bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
const PAGE = 60;

export default async function MediaPage({ searchParams }: { searchParams: Promise<{ brand?: string; q?: string; pagina?: string }> }) {
  const ctx = await requireCtx();
  const params = await searchParams;
  const brands = await visibleBrands(ctx.db, ctx.actor);
  const brand = brands.find((b) => b.id === params.brand) ?? brands[0];
  if (!brand) return <Empty>Nessun brand disponibile.</Empty>;
  const page = Math.max(0, Number(params.pagina) || 0);
  const rows = await listMedia(ctx, brand.id, { search: params.q, limit: PAGE + 1, offset: page * PAGE });
  const link = (n: number) => `/media?${new URLSearchParams({ brand: brand.id, q: params.q ?? "", pagina: String(n) })}`;

  return (
    <>
      <PageHeader title="Media">
        <Filters filters={[{ name: "brand", label: "Brand", options: brands.map((b) => [b.id, b.name]) }]} />
        <form className="flex gap-2">
          <input type="hidden" name="brand" value={brand.id} />
          <input type="search" name="q" defaultValue={params.q} placeholder="Cerca per nome" aria-label="Cerca per nome" />
          <button className="btn">Cerca</button>
        </form>
      </PageHeader>
      <div className="card mb-4 p-3"><LibraryUpload key={brand.id} brandId={brand.id} /></div>
      {rows.length === 0 && <Empty>Nessun file per questo brand.</Empty>}
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-5 2xl:grid-cols-8">
        {rows.slice(0, PAGE).map((m) => (
          <li key={m.id} className="card min-w-0 p-2">
            <a href={`/api/media/${m.id}/file`} target="_blank" rel="noreferrer">
              <MediaThumb id={m.id} mime={m.mime} name={m.originalName} className="aspect-square w-full" />
            </a>
            <p className="mt-1 truncate text-xs font-semibold" title={m.originalName}>{m.originalName}</p>
            <p className="text-[11px] text-muted">
              {m.width ? `${m.width}×${m.height} · ` : ""}{m.durationSec ? `${Math.round(m.durationSec)} s · ` : ""}{size(m.bytes)}
            </p>
            <ActionForm action={deleteMediaAction} className="mt-1 flex flex-wrap gap-1">
              <input type="hidden" name="mediaId" value={m.id} />
              <a className="btn btn-sm" href={`/api/media/${m.id}/file?download=${encodeURIComponent(m.originalName)}`}>Scarica</a>
              <button className="btn btn-sm btn-danger">Elimina</button>
            </ActionForm>
          </li>
        ))}
      </ul>
      <nav className="mt-4 flex gap-2" aria-label="Pagine">
        {page > 0 && <a className="btn btn-sm" href={link(page - 1)}>Precedenti</a>}
        {rows.length > PAGE && <a className="btn btn-sm" href={link(page + 1)}>Successivi</a>}
      </nav>
    </>
  );
}
