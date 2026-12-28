"use client";
import { useActionState, useState } from "react";
import { acceptInviteAction } from "../app/actions";
import { authClient } from "./auth-client";

export function LoginForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const form = new FormData(e.currentTarget);
    const { data, error } = await authClient.signIn.email({ email: String(form.get("email")), password: String(form.get("password")) });
    if (error) {
      setError(error.status === 429 ? "Troppi tentativi: riprova tra un minuto." : "Email o password non corretti.");
      setBusy(false);
      return;
    }
    // Durante il collegamento di un connettore il server indica dove proseguire.
    if (!(data as { url?: string } | null)?.url) window.location.assign("/");
  }
  return (
    <form method="post" onSubmit={submit} className="space-y-3">
      <label className="field"><span>Email</span><input name="email" type="email" autoComplete="username" required /></label>
      <label className="field"><span>Password</span><input name="password" type="password" autoComplete="current-password" required /></label>
      <button className="btn btn-primary w-full" disabled={busy}>Accedi</button>
      <p aria-live="polite" className="text-bad">{error}</p>
    </form>
  );
}

export function InviteForm({ token, email }: { token: string; email: string }) {
  const [state, action, pending] = useActionState(acceptInviteAction, {});
  if (state.ok) {
    return <p>Password impostata. <a className="underline" href="/accedi">Accedi con {state.ok}</a>.</p>;
  }
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="token" value={token} />
      <label className="field"><span>Email</span><input value={email} readOnly autoComplete="username" /></label>
      <label className="field"><span>Nuova password (almeno 10 caratteri)</span><input name="password" type="password" minLength={10} autoComplete="new-password" required /></label>
      <label className="field"><span>Ripeti la password</span><input name="confirm" type="password" minLength={10} autoComplete="new-password" required /></label>
      <button className="btn btn-primary w-full" disabled={pending}>Imposta la password</button>
      <p aria-live="polite" className="text-bad">{state.error}</p>
    </form>
  );
}

export function ConsentButtons() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function answer(accept: boolean) {
    setBusy(true);
    const { data, error } = await authClient.$fetch<{ url?: string; redirect_uri?: string }>("/oauth2/consent", { method: "POST", body: { accept } });
    const url = data?.url ?? data?.redirect_uri;
    if (error || !url) {
      setError("La richiesta è scaduta o non valida: ricomincia il collegamento.");
      setBusy(false);
    } else {
      window.location.assign(url);
    }
  }
  return (
    <div className="space-y-2">
      <button type="button" className="btn btn-primary w-full" disabled={busy} onClick={() => answer(true)}>Autorizza</button>
      <button type="button" className="btn w-full" disabled={busy} onClick={() => answer(false)}>Rifiuta</button>
      <p aria-live="polite" className="text-bad">{error}</p>
    </div>
  );
}
