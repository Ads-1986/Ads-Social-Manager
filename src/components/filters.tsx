"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

export type FilterSpec = { name: string; label: string; options: [string, string][]; all?: string };

/** Filtri che vivono nell'indirizzo della pagina. */
export function Filters({ filters }: { filters: FilterSpec[] }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  return (
    <>
      {filters.map((f) => (
        <select key={f.name} aria-label={f.label} value={params.get(f.name) ?? (f.all ? "" : f.options[0]?.[0])}
          onChange={(e) => {
            const next = new URLSearchParams(params);
            if (e.target.value) next.set(f.name, e.target.value);
            else next.delete(f.name);
            router.push(`${path}?${next}`);
          }}>
          {f.all && <option value="">{f.all}</option>}
          {f.options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      ))}
    </>
  );
}
