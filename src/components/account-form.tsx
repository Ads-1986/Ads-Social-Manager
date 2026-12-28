"use client";
import { useState } from "react";
import { accountAction } from "../app/actions";
import type { Account } from "../core/accounts";
import { PLATFORMS, PLATFORM_LABELS, type Platform } from "../core/platforms";
import { ActionForm } from "./action-form";
import { MODE_LABELS } from "./labels";

export function AccountForm({ brandId, account }: { brandId: string; account?: Account }) {
  const [platform, setPlatform] = useState<Platform>(account?.platform ?? "facebook");
  const [provider, setProvider] = useState(account?.provider ?? "assisted");
  const mode = provider === "telegram" && platform !== "telegram" ? "assisted" : provider;
  return (
    <ActionForm action={accountAction} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="brandId" value={brandId} />
      {account && <input type="hidden" name="accountId" value={account.id} />}
      <label className="field">
        <span>Piattaforma</span>
        <select name="platform" value={platform} onChange={(e) => setPlatform(e.target.value as Platform)}>
          {PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>)}
        </select>
      </label>
      <label className="field">
        <span>Nome</span>
        <input name="name" required defaultValue={account?.name} />
      </label>
      <label className="field">
        <span>Pubblicazione</span>
        <select name="provider" value={mode} onChange={(e) => setProvider(e.target.value as typeof provider)}>
          <option value="assisted">{MODE_LABELS.assisted}</option>
          {platform === "telegram" && <option value="telegram">{MODE_LABELS.telegram}</option>}
          <option value="simulated">{MODE_LABELS.simulated}</option>
        </select>
      </label>
      <label className="field">
        <span>{mode === "telegram" ? "Canale o chat (es. @nomecanale)" : "Id o nome utente esterno"}</span>
        <input name="externalId" required={mode === "telegram"} defaultValue={account?.externalId ?? ""} />
      </label>
      {mode === "telegram" && (
        <label className="field">
          <span>Token del bot {account?.hasCredentials ? "(salvato: lascia vuoto per tenerlo)" : ""}</span>
          <input name="token" type="password" autoComplete="off" />
        </label>
      )}
      {account?.hasCredentials && (
        <label className="flex items-center gap-1 pb-2 text-xs"><input type="checkbox" name="removeToken" /> Rimuovi il token</label>
      )}
      {mode === "simulated" && (
        <label className="field">
          <span>Esito simulato</span>
          <select name="simulate" defaultValue={account?.options.simulate ?? "ok"}>
            <option value="ok">Riuscito</option>
            <option value="permanent">Errore permanente</option>
            <option value="transient">Errore temporaneo</option>
            <option value="timeout">Esito incerto</option>
          </select>
        </label>
      )}
      <label className="field">
        <span>Scadenza accesso</span>
        <input type="date" name="expiresAt" defaultValue={account?.expiresAt?.toISOString().slice(0, 10) ?? ""} />
      </label>
      {account && (
        <label className="flex items-center gap-1 pb-2 text-xs">
          <input type="checkbox" name="disabled" defaultChecked={account.status === "disabled"} /> Disattivato
        </label>
      )}
      <button className="btn btn-primary">{account ? "Salva account" : "Aggiungi account"}</button>
    </ActionForm>
  );
}
