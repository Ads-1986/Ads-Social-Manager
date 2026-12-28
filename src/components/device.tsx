"use client";
/** Funzioni del telefono: appunti e foglio di condivisione. */
import { useState, useSyncExternalStore } from "react";

export function CopyText({ text }: { text: string }) {
  const [state, setState] = useState<"idle" | "ok" | "error">("idle");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("ok");
    } catch {
      setState("error");
    }
    setTimeout(() => setState("idle"), 3000);
  }
  return (
    <button type="button" className="btn w-full" onClick={copy}>
      <span aria-live="polite">
        {state === "ok" ? "Testo copiato" : state === "error" ? "Copia non riuscita: seleziona il testo" : "Copia testo"}
      </span>
    </button>
  );
}

/** Compare solo dove il dispositivo sa condividere file. */
export function ShareMedia({ files }: { files: { url: string; name: string; type: string }[] }) {
  const supported = useSyncExternalStore(
    () => () => {},
    () => typeof navigator.canShare === "function" &&
      navigator.canShare({ files: files.map((f) => new File([""], f.name, { type: f.type })) }),
    () => false,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!supported) return null;

  async function share() {
    setBusy(true);
    setError("");
    try {
      const list = await Promise.all(files.map(async (f) => {
        const response = await fetch(f.url);
        if (!response.ok) throw new Error();
        return new File([await response.blob()], f.name, { type: f.type });
      }));
      await navigator.share({ files: list });
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError("Condivisione non riuscita: scarica i file uno per uno.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" className="btn w-full" onClick={share} disabled={busy}>
        {busy ? "Preparazione…" : "Condividi i media"}
      </button>
      {error && <p className="text-xs text-bad">{error}</p>}
    </div>
  );
}
