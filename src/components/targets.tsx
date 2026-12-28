import { targetAction } from "../app/actions";
import type { TargetView } from "../core/posts";
import { ActionForm } from "./action-form";
import { PlatformBadge, TARGET_LABELS } from "./labels";

const TONE: Record<string, string> = {
  published: "text-good", failed: "text-bad", needs_check: "text-bad", awaiting_manual: "text-info",
};

/** Stato di ogni invio, con le azioni possibili per chi guarda. */
export function TargetRow({ target, canApprove, manualHere = false }: { target: TargetView; canApprove: boolean; manualHere?: boolean }) {
  const doubtful = target.status === "needs_check";
  const failed = target.status === "failed";
  return (
    <div className="space-y-2 border-t border-line py-2 first:border-0">
      <p className="flex flex-wrap items-center gap-2">
        <PlatformBadge platform={target.platform} />
        <span className="font-semibold">{target.accountName}</span>
        <span className={`chip ${TONE[target.status] ?? "text-muted"}`}>{TARGET_LABELS[target.status]}</span>
        {target.url && <a className="underline" href={target.url} target="_blank" rel="noreferrer">Apri il post</a>}
      </p>
      {target.error && <p className="text-xs text-bad">{target.error}</p>}
      {target.note && <p className="text-xs text-muted">Motivo: {target.note}</p>}
      {canApprove && (failed || doubtful) && (
        <div className="flex flex-wrap items-start gap-2">
          {doubtful && <p className="w-full text-xs">Controlla sulla piattaforma prima di riprovare, per non pubblicare due volte.</p>}
          <ActionForm action={targetAction} className="flex flex-wrap gap-2">
            <input type="hidden" name="targetId" value={target.id} />
            <button className="btn btn-sm" name="intent" value="retry">Riprova l&apos;invio</button>
          </ActionForm>
          {doubtful && (
            <ActionForm action={targetAction} className="flex flex-wrap gap-2">
              <input type="hidden" name="targetId" value={target.id} />
              <input name="url" type="url" placeholder="Indirizzo del post (facoltativo)" aria-label="Indirizzo del post" />
              <button className="btn btn-sm" name="intent" value="published">È uscito: segna pubblicato</button>
            </ActionForm>
          )}
          <ActionForm action={targetAction} className="flex flex-wrap gap-2">
            <input type="hidden" name="targetId" value={target.id} />
            <input name="reason" required placeholder="Motivo" aria-label="Motivo per saltare" />
            <button className="btn btn-sm" name="intent" value="skip">Salta</button>
          </ActionForm>
        </div>
      )}
      {!manualHere && target.status === "awaiting_manual" && (
        <a className="btn btn-sm" href="/da-pubblicare">Vai a Da pubblicare</a>
      )}
    </div>
  );
}
