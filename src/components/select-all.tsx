"use client";

export function SelectAll({ formId }: { formId: string }) {
  return (
    <label className="flex items-center gap-1 text-xs font-semibold">
      <input type="checkbox" onChange={(e) => {
        document.querySelectorAll<HTMLInputElement>(`input[form="${formId}"][name="post"]:not(:disabled)`)
          .forEach((box) => { box.checked = e.target.checked; });
      }} />
      Tutti
    </label>
  );
}
