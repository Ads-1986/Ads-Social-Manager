"use client";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, useTransition } from "react";
import { previewAction, savePostAction, type ComposerData } from "../app/actions";
import { POST_FORMATS } from "../core/db/schema";
import { PLATFORM_LABELS, type Platform } from "../core/platforms";
import type { Issue } from "../core/validation";
import { FORMAT_LABELS, MediaThumb, MODE_LABELS, PlatformBadge } from "./labels";
import { Uploader, type Uploaded } from "./upload";

export type ComposerAccount = { id: string; name: string; platform: Platform; provider: keyof typeof MODE_LABELS; disabled: boolean };

export function Composer({ brands, initial, accounts, library, timezone, locked, children }: {
  brands: { id: string; name: string }[];
  initial: ComposerData;
  accounts: ComposerAccount[];
  library: Uploaded[];
  timezone: string;
  locked: string | null;
  /** Azioni sul post salvato: nascoste se ci sono modifiche in sospeso. */
  children?: React.ReactNode;
}) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [files, setFiles] = useState(library);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [dragged, setDragged] = useState<number | null>(null);
  const [saving, startSaving] = useTransition();
  const dirty = useMemo(() => JSON.stringify(data) !== JSON.stringify(initial), [data, initial]);
  const set = (patch: Partial<ComposerData>) => { setNotice(""); setData((d) => ({ ...d, ...patch })); };

  // Validazione in tempo reale, con una breve attesa dopo l'ultima battuta.
  useEffect(() => {
    if (locked) return;
    let current = true;
    const timer = setTimeout(async () => {
      const result = await previewAction(data);
      if (!current) return;
      setIssues(result.issues);
      setProblem(result.error ?? "");
    }, 400);
    return () => { current = false; clearTimeout(timer); };
  }, [data, locked]);

  function save(submit: boolean) {
    startSaving(async () => {
      const result = await savePostAction(data, submit);
      if (!result.postId) return setProblem(result.error ?? "Salvataggio non riuscito.");
      setProblem(result.error ?? "");
      setNotice(submit && !result.error ? "Salvato e inviato in revisione." : "Salvato.");
      if (!data.postId) router.replace(`/post/${result.postId}`);
      router.refresh();
    });
  }

  const toggle = (id: string, on: boolean) => set({
    targets: on ? [...data.targets, { accountId: id, body: null }] : data.targets.filter((t) => t.accountId !== id),
  });
  const variant = (id: string, body: string | null) =>
    set({ targets: data.targets.map((t) => (t.accountId === id ? { ...t, body } : t)) });
  const moveMedia = (from: number, to: number) => {
    if (to < 0 || to >= data.mediaIds.length) return;
    const next = [...data.mediaIds];
    next.splice(to, 0, ...next.splice(from, 1));
    set({ mediaIds: next });
  };
  const file = (id: string) => files.find((f) => f.id === id);
  const matches = files.filter((f) => f.name.toLowerCase().includes(search.toLowerCase())).slice(0, 60);
  const offered = accounts.filter((a) => !a.disabled || data.targets.some((t) => t.accountId === a.id));
  const errors = issues.filter((i) => i.level === "error").length;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <form className="min-w-0 space-y-4" onSubmit={(e) => { e.preventDefault(); save(false); }}>
        {locked && <p className="card p-3 text-warn">{locked}</p>}
        <fieldset disabled={Boolean(locked) || saving} className="min-w-0 space-y-4">
          <div className="card grid gap-3 p-3 sm:grid-cols-2">
            <label className="field">
              <span>Brand</span>
              <select value={data.brandId} disabled={Boolean(data.postId)}
                onChange={(e) => router.push(`/post/nuovo?brand=${e.target.value}`)}>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Formato</span>
              <select value={data.format} onChange={(e) => set({ format: e.target.value as ComposerData["format"] })}>
                {POST_FORMATS.map((f) => <option key={f} value={f}>{FORMAT_LABELS[f]}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Titolo</span>
              <input required value={data.title} maxLength={300} onChange={(e) => set({ title: e.target.value })} />
            </label>
            <label className="field">
              <span>Data e ora ({timezone})</span>
              <input type="datetime-local" value={data.date} onChange={(e) => set({ date: e.target.value })} />
            </label>
          </div>

          <fieldset className="card min-w-0 p-3">
            <legend className="sr-only">Account</legend>
            <h2 className="mb-2">Account</h2>
            {offered.length === 0 && <p className="text-muted">Questo brand non ha account collegati.</p>}
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {offered.map((a) => (
                <label key={a.id} className="flex items-center gap-2 rounded border border-line px-2 py-1.5 has-checked:border-accent has-checked:bg-soft">
                  <input type="checkbox" checked={data.targets.some((t) => t.accountId === a.id)} onChange={(e) => toggle(a.id, e.target.checked)} />
                  <PlatformBadge platform={a.platform} />
                  <span className="min-w-0 flex-1 break-words">{a.name}</span>
                  <span className="text-[10px] text-muted">{MODE_LABELS[a.provider]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="card space-y-3 p-3">
            <label className="field">
              <span>Testo comune · {data.body.length} caratteri</span>
              <textarea rows={6} value={data.body} onChange={(e) => set({ body: e.target.value })} />
            </label>
            {data.targets.map((t) => {
              const a = accounts.find((x) => x.id === t.accountId);
              if (!a) return null;
              const label = `${PLATFORM_LABELS[a.platform]} · ${a.name}`;
              return (
                <div key={t.accountId} className="border-t border-line pt-2">
                  <label className="flex items-center gap-2 text-xs font-semibold">
                    <input type="checkbox" checked={t.body !== null} onChange={(e) => variant(t.accountId, e.target.checked ? data.body : null)} />
                    Testo diverso per {label}
                  </label>
                  {t.body !== null && (
                    <label className="field mt-1">
                      <span>{label} · {t.body.length} caratteri</span>
                      <textarea rows={4} value={t.body} onChange={(e) => variant(t.accountId, e.target.value)} />
                    </label>
                  )}
                </div>
              );
            })}
          </div>

          <div className="card space-y-3 p-3">
            <h2>Media</h2>
            {data.mediaIds.length > 0 && (
              <ol className="flex flex-wrap gap-2" aria-label="Media del post, in ordine">
                {data.mediaIds.map((id, i) => {
                  const m = file(id);
                  return (
                    <li key={id} draggable onDragStart={() => setDragged(i)} onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => { e.preventDefault(); if (dragged !== null) moveMedia(dragged, i); setDragged(null); }}
                      className="w-28 rounded border border-line p-1 text-center">
                      {m && <MediaThumb id={id} mime={m.mime} name={m.name} className="h-24 w-full" />}
                      <p className="truncate text-[10px]">{i + 1}. {m?.name}</p>
                      <div className="mt-1 flex justify-center gap-1">
                        <button type="button" className="btn btn-sm" disabled={i === 0} onClick={() => moveMedia(i, i - 1)} aria-label={`Sposta ${m?.name} prima`}>←</button>
                        <button type="button" className="btn btn-sm" disabled={i === data.mediaIds.length - 1} onClick={() => moveMedia(i, i + 1)} aria-label={`Sposta ${m?.name} dopo`}>→</button>
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => set({ mediaIds: data.mediaIds.filter((x) => x !== id) })} aria-label={`Togli ${m?.name}`}>×</button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
            <details>
              <summary className="cursor-pointer font-semibold">Aggiungi dalla libreria o carica</summary>
              <div className="mt-2 space-y-2">
                <Uploader brandId={data.brandId} onUploaded={(added) => {
                  setFiles((f) => [...added, ...f.filter((x) => !added.some((a) => a.id === x.id))]);
                  setData((d) => ({ ...d, mediaIds: [...d.mediaIds, ...added.map((a) => a.id).filter((id) => !d.mediaIds.includes(id))] }));
                }} />
                <input type="search" placeholder="Cerca per nome" aria-label="Cerca nella libreria" value={search} onChange={(e) => setSearch(e.target.value)} />
                <ul className="flex max-h-64 flex-wrap gap-2 overflow-auto">
                  {matches.map((m) => (
                    <li key={m.id}>
                      <button type="button" disabled={data.mediaIds.includes(m.id)} onClick={() => set({ mediaIds: [...data.mediaIds, m.id] })}
                        className="w-20 rounded border border-line p-1 disabled:opacity-40" aria-label={`Aggiungi ${m.name}`}>
                        <MediaThumb id={m.id} mime={m.mime} name={m.name} className="h-16 w-full" />
                        <span className="block truncate text-[10px]">{m.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          </div>
        </fieldset>

        {!locked && (
          <div className="sticky bottom-0 -mx-3 flex flex-wrap items-center gap-2 border-t border-line bg-paper px-3 py-2 sm:mx-0 sm:px-0">
            <button className="btn btn-primary" disabled={saving || (!dirty && Boolean(data.postId))}>Salva</button>
            <button type="button" className="btn" disabled={saving} onClick={() => save(true)}>Salva e manda in revisione</button>
            <span aria-live="polite" className="text-xs text-muted">{saving ? "Salvataggio…" : dirty && data.postId ? "Modifiche non salvate" : notice}</span>
          </div>
        )}
      </form>

      <aside className="space-y-3">
        {!locked && (
          <section className="card p-3" aria-label="Controlli">
            <h2 className="mb-1">Controlli</h2>
            <div aria-live="polite">
              {problem && <p className="text-bad">{problem}</p>}
              <p className={errors ? "text-bad" : "text-good"}>
                {errors ? `${errors} errori da risolvere prima dell'approvazione` : "Nessun errore bloccante"}
              </p>
              <ul className="mt-1 space-y-1 text-xs">
                {issues.map((i, n) => (
                  <li key={n} className={i.level === "error" ? "text-bad" : "text-warn"}>
                    {i.level === "error" ? "Errore" : "Avviso"}: {i.message}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
        {!dirty && children}
      </aside>
    </div>
  );
}
