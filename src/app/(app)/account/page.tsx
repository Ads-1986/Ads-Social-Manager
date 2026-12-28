import { visibleBrands } from "../../../core/access";
import { listAccounts } from "../../../core/accounts";
import { EXPIRY_WARNING_DAYS } from "../../../core/overview";
import { AccountForm } from "../../../components/account-form";
import { Filters } from "../../../components/filters";
import { BrandDot, Empty, MODE_LABELS, PageHeader, PlatformBadge } from "../../../components/labels";
import { requireCtx } from "../../server";

const expiryLimit = () => Date.now() + EXPIRY_WARNING_DAYS * 86_400_000;
const isPast = (date: Date) => date.getTime() < Date.now();

export default async function Accounts({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  const ctx = await requireCtx();
  const requested = (await searchParams).brand;
  const brands = await visibleBrands(ctx.db, ctx.actor);
  const shown = brands.filter((b) => !requested || b.id === requested);
  const accounts = await listAccounts(ctx);
  const admin = ctx.actor.role === "admin";
  const soon = expiryLimit();

  return (
    <>
      <PageHeader title="Account">
        <Filters filters={[{ name: "brand", label: "Brand", all: "Tutti i brand", options: brands.map((b) => [b.id, b.name]) }]} />
      </PageHeader>
      {shown.length === 0 && <Empty>Nessun brand disponibile.</Empty>}
      <div className="space-y-5">
        {shown.map((brand) => {
          const own = accounts.filter((a) => a.brandId === brand.id);
          return (
            <section key={brand.id} aria-label={brand.name}>
              <h2 className="mb-2 flex items-center gap-2"><BrandDot color={brand.color} /> {brand.name} <span className="text-muted">({own.length})</span></h2>
              <div className="card divide-y divide-line">
                {own.length === 0 && <p className="p-3 text-muted">Nessun account.</p>}
                {own.map((a) => {
                  const expired = a.expiresAt && isPast(a.expiresAt);
                  const expiring = a.expiresAt && a.expiresAt.getTime() < soon;
                  const row = (
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <PlatformBadge platform={a.platform} />
                      <span className="font-semibold">{a.name}</span>
                      <span className="text-xs text-muted">{MODE_LABELS[a.provider]}{a.externalId ? ` · ${a.externalId}` : ""}</span>
                      {a.status === "disabled" && <span className="chip text-muted">Disattivato</span>}
                      {expiring && <span className="chip text-bad">{expired ? "Accesso scaduto" : "Accesso in scadenza"} {a.expiresAt!.toLocaleDateString("it-IT")}</span>}
                    </span>
                  );
                  return admin ? (
                    <details key={a.id} className="px-3 py-2">
                      <summary className="cursor-pointer">{row}</summary>
                      <div className="pt-3 pb-1"><AccountForm brandId={brand.id} account={a} /></div>
                    </details>
                  ) : <div key={a.id} className="px-3 py-2">{row}</div>;
                })}
                {admin && (
                  <details className="px-3 py-2">
                    <summary className="cursor-pointer text-xs font-bold text-accent">Nuovo account per {brand.name}</summary>
                    <div className="pt-3 pb-1"><AccountForm brandId={brand.id} /></div>
                  </details>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </>
  );
}
