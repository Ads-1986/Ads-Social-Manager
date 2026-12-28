import { notFound } from "next/navigation";
import { visibleBrands } from "../../../core/access";
import { listUsers } from "../../../core/users";
import { inviteAction, userAction } from "../../actions";
import { ActionForm } from "../../../components/action-form";
import { PageHeader } from "../../../components/labels";
import { requireCtx } from "../../server";

function BrandRoles({ brands, current }: { brands: { id: string; name: string }[]; current: { brandId: string; role: string }[] }) {
  return (
    <fieldset className="w-full">
      <legend className="mb-1 text-xs font-semibold text-muted">Ruolo per brand (per i membri)</legend>
      <div className="grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
        {brands.map((b) => (
          <label key={b.id} className="flex items-center justify-between gap-2">
            <span className="truncate">{b.name}</span>
            <select name={`brand:${b.id}`} defaultValue={current.find((r) => r.brandId === b.id)?.role ?? ""}>
              <option value="">Nessun accesso</option>
              <option value="editor">Redattore</option>
              <option value="approver">Approvatore</option>
            </select>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

const RoleSelect = ({ value }: { value: string }) => (
  <label className="field">
    <span>Ruolo generale</span>
    <select name="role" defaultValue={value}><option value="member">Membro</option><option value="admin">Amministratore</option></select>
  </label>
);

export default async function Users() {
  const ctx = await requireCtx();
  if (ctx.actor.role !== "admin") notFound();
  const users = await listUsers(ctx);
  const brands = await visibleBrands(ctx.db, ctx.actor);
  return (
    <>
      <PageHeader title="Utenti e ruoli" />
      <section className="card mb-4 p-3" aria-label="Invita">
        <h2 className="mb-2">Invita una persona</h2>
        <p className="mb-2 text-xs text-muted">Per un&apos;email già registrata il collegamento serve a reimpostare la password.</p>
        <ActionForm action={inviteAction} className="flex flex-wrap items-end gap-2">
          <label className="field"><span>Nome</span><input name="name" required /></label>
          <label className="field"><span>Email</span><input name="email" type="email" required /></label>
          <RoleSelect value="member" />
          <BrandRoles brands={brands} current={[]} />
          <button className="btn btn-primary">Crea invito</button>
        </ActionForm>
      </section>
      <div className="card divide-y divide-line">
        {users.map((u) => (
          <details key={u.id} className="px-3 py-2">
            <summary className="cursor-pointer">
              <span className="inline-flex flex-wrap items-center gap-2">
                <span className="font-semibold">{u.name}</span>
                <span className="text-xs text-muted">{u.email}</span>
                <span className="chip text-muted">{u.role === "admin" ? "Amministratore" : `Membro · ${u.brandRoles.length} brand`}</span>
                {u.disabled && <span className="chip text-bad">Disattivato</span>}
              </span>
            </summary>
            <ActionForm action={userAction} className="flex flex-wrap items-end gap-2 py-3">
              <input type="hidden" name="userId" value={u.id} />
              <RoleSelect value={u.role} />
              <label className="flex items-center gap-1 pb-2 text-xs"><input type="checkbox" name="disabled" defaultChecked={u.disabled} /> Disattivato</label>
              <BrandRoles brands={brands} current={u.brandRoles} />
              <button className="btn btn-primary">Salva ruoli</button>
            </ActionForm>
          </details>
        ))}
      </div>
    </>
  );
}
