import { notFound } from "next/navigation";
import { visibleBrands, type Brand } from "../../../core/access";
import { brandAction } from "../../actions";
import { ActionForm } from "../../../components/action-form";
import { BrandDot, PageHeader } from "../../../components/labels";
import { requireCtx } from "../../server";

function BrandForm({ brand }: { brand?: Brand }) {
  return (
    <ActionForm action={brandAction} className="flex flex-wrap items-end gap-2">
      {brand && <input type="hidden" name="brandId" value={brand.id} />}
      <label className="field"><span>Nome</span><input name="name" required defaultValue={brand?.name} /></label>
      <label className="field"><span>Fuso orario</span><input name="timezone" required defaultValue={brand?.timezone ?? "Europe/Rome"} list="fusi" /></label>
      <label className="field"><span>Colore</span><input type="color" name="color" defaultValue={brand?.color ?? "#3b5bdb"} /></label>
      <label className="field">
        <span>Chat Telegram per gli avvisi (facoltativa)</span>
        <input name="alertChatId" defaultValue={brand?.alertChatId ?? ""} />
      </label>
      {brand && (
        <label className="flex items-center gap-1 pb-2 text-xs"><input type="checkbox" name="archived" defaultChecked={brand.archived} /> Archiviato</label>
      )}
      <button className="btn btn-primary">{brand ? "Salva brand" : "Crea brand"}</button>
    </ActionForm>
  );
}

export default async function Brands() {
  const ctx = await requireCtx();
  if (ctx.actor.role !== "admin") notFound();
  const brands = await visibleBrands(ctx.db, ctx.actor, { archived: true });
  return (
    <>
      <PageHeader title="Brand" />
      <datalist id="fusi">{Intl.supportedValuesOf("timeZone").map((z) => <option key={z} value={z} />)}</datalist>
      <section className="card mb-4 p-3" aria-label="Nuovo brand"><h2 className="mb-2">Nuovo brand</h2><BrandForm /></section>
      <div className="card divide-y divide-line">
        {brands.map((b) => (
          <details key={b.id} className="px-3 py-2">
            <summary className="cursor-pointer">
              <span className="inline-flex items-center gap-2">
                <BrandDot color={b.color} /> <span className="font-semibold">{b.name}</span>
                <span className="text-xs text-muted">{b.timezone}</span>
                {b.archived && <span className="chip text-muted">Archiviato</span>}
              </span>
            </summary>
            <div className="py-3"><BrandForm brand={b} /></div>
          </details>
        ))}
      </div>
    </>
  );
}
