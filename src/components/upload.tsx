"use client";
import { useRef, useState } from "react";

export type Uploaded = { id: string; name: string; mime: string };

export function Uploader({ brandId, onUploaded }: { brandId: string; onUploaded: (items: Uploaded[]) => void }) {
  const [status, setStatus] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const input = useRef<HTMLInputElement>(null);

  async function send(files: FileList) {
    const done: Uploaded[] = [];
    const failed: string[] = [];
    setErrors([]);
    for (const [index, file] of [...files].entries()) {
      setStatus(`Caricamento ${index + 1} di ${files.length}: ${file.name}`);
      try {
        const query = new URLSearchParams({ brand: brandId, name: file.name });
        const response = await fetch(`/api/media?${query}`, { method: "POST", body: file });
        const data = await response.json();
        if (!response.ok) failed.push(`${file.name}: ${data.error}`);
        else done.push(data);
      } catch {
        failed.push(`${file.name}: caricamento interrotto.`);
      }
    }
    setStatus("");
    setErrors(failed);
    if (input.current) input.current.value = "";
    onUploaded(done);
  }

  return (
    <div className="space-y-1">
      <label className="field">
        <span>Carica file</span>
        <input ref={input} type="file" multiple accept="image/jpeg,image/png,image/gif,image/webp,video/mp4,video/quicktime,video/webm"
          disabled={Boolean(status)} onChange={(e) => e.target.files?.length && send(e.target.files)} />
      </label>
      <p aria-live="polite" className="text-xs text-muted">{status}</p>
      {errors.map((e) => <p key={e} className="text-xs text-bad">{e}</p>)}
    </div>
  );
}
