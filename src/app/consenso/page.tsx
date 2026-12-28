import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "../../core/auth";
import { AuthCard } from "../../components/auth-card";
import { ConsentButtons } from "../../components/auth-forms";
import { sessionCtx } from "../server";

export const dynamic = "force-dynamic";

export default async function Consent({ searchParams }: { searchParams: Promise<{ client_id?: string; redirect_uri?: string }> }) {
  const params = await searchParams;
  const requestHeaders = await headers();
  const ctx = await sessionCtx(requestHeaders);
  if (!ctx) redirect("/accedi");
  const client = params.client_id
    ? await getAuth().api.getOAuthClientPublic({ query: { client_id: params.client_id }, headers: requestHeaders }).catch(() => null)
    : null;
  let host = "";
  try {
    host = new URL(params.redirect_uri ?? "").host;
  } catch {}

  return (
    <AuthCard title="Collegare un'applicazione?">
      {client && host ? (
        <>
          <p>
            <strong>{client.client_name || "Applicazione senza nome"}</strong> chiede di agire come <strong>{ctx.email}</strong>:
            leggere i brand a cui hai accesso, creare e modificare bozze, caricare media.
          </p>
          <p>Non potrà approvare né pubblicare.</p>
          <p className="rounded bg-soft p-2 text-xs">
            Tornerai su <strong className="break-all">{host}</strong>. Il nome è dichiarato dall&apos;applicazione: autorizza solo se hai avviato tu il collegamento.
          </p>
          <ConsentButtons />
        </>
      ) : <p>Richiesta non valida. Ricomincia il collegamento dall&apos;applicazione.</p>}
    </AuthCard>
  );
}
