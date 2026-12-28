"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { moveAction } from "../app/actions";
import type { PostStatus } from "../core/db/schema";
import type { Platform } from "../core/platforms";
import { PlatformBadge, STATUS_LABELS, STATUS_TONE } from "./labels";

export type CalendarItem = {
  id: string; title: string; day: string; time: string; status: PostStatus; brand: string; color: string;
  platforms: Platform[]; movable: boolean;
};

const fmt = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("it-IT", { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const addDays = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

export function CalendarGrid({ days, items, month, today }: {
  days: string[]; items: CalendarItem[]; month: string | null; today: string;
}) {
  const router = useRouter();
  const [over, setOver] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [pending, start] = useTransition();

  function move(id: string, day: string) {
    const item = items.find((i) => i.id === id);
    if (!item?.movable || item.day === day) return;
    if (item.status === "approved" && !window.confirm("Il post è approvato: spostandolo tornerà da approvare. Continuare?")) return;
    start(async () => {
      const result = await moveAction(id, day);
      setMessage(result.error ? { text: result.error, bad: true } : { text: `"${item.title}" spostato al ${fmt(day, { day: "numeric", month: "long" })}.`, bad: false });
      router.refresh();
    });
  }

  const card = (item: CalendarItem) => (
    <Link key={item.id} href={`/post/${item.id}`} draggable={item.movable}
      onDragStart={(e) => e.dataTransfer.setData("text/post", item.id)}
      onKeyDown={(e) => {
        const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (e.altKey && by) { e.preventDefault(); move(item.id, addDays(item.day, by)); }
      }}
      aria-label={`${item.time} ${item.brand}: ${item.title}, ${STATUS_LABELS[item.status]}`}
      className="block rounded-sm border border-line border-l-4 bg-card px-1.5 py-1 text-xs hover:border-muted"
      style={{ borderLeftColor: item.color }}>
      <span className="flex items-center justify-between gap-1">
        <span className="font-bold tabular-nums">{item.time}</span>
        <span className="flex gap-0.5">{item.platforms.map((p) => <PlatformBadge key={p} platform={p} />)}</span>
      </span>
      <span className="block truncate">{item.title}</span>
      <span className="block truncate text-[10px] text-muted">
        <span className={`font-bold ${STATUS_TONE[item.status]}`}>{STATUS_LABELS[item.status]}</span> · {item.brand}
      </span>
    </Link>
  );

  const of = (day: string) => items.filter((i) => i.day === day).sort((a, b) => a.time.localeCompare(b.time));
  const busy = days.filter((d) => (month === null || d.startsWith(month)) && of(d).length);

  return (
    <div aria-busy={pending}>
      <p aria-live="polite" className={`mb-2 min-h-5 text-xs ${message?.bad ? "text-bad" : "text-muted"}`}>
        {message?.text ?? <span className="hidden md:inline">Trascina un post per cambiare giorno, oppure selezionalo e usa Alt + frecce.</span>}
      </p>

      <div className="hidden grid-cols-7 overflow-hidden rounded-md border border-line bg-line gap-px md:grid">
        {days.slice(0, 7).map((d) => (
          <div key={d} className="bg-paper px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-muted">{fmt(d, { weekday: "short" })}</div>
        ))}
        {days.map((day) => (
          <div key={day} data-day={day}
            onDragOver={(e) => { e.preventDefault(); setOver(day); }}
            onDragLeave={() => setOver((d) => (d === day ? null : d))}
            onDrop={(e) => { e.preventDefault(); setOver(null); move(e.dataTransfer.getData("text/post"), day); }}
            className={`flex min-w-0 flex-col gap-1 p-1 ${month ? "min-h-28" : "min-h-96"} ${
              over === day ? "bg-soft" : month && !day.startsWith(month) ? "bg-paper" : "bg-card"}`}>
            <div className="flex items-center justify-between">
              <span className={`text-xs font-bold ${day === today ? "rounded-full bg-accent px-1.5 text-accent-ink" : "text-muted"}`}>
                {Number(day.slice(8))}
              </span>
              <Link href={`/post/nuovo?data=${day}`} aria-label={`Nuovo post il ${fmt(day, { day: "numeric", month: "long" })}`}
                className="rounded px-1 text-muted hover:bg-soft">+</Link>
            </div>
            {of(day).map(card)}
          </div>
        ))}
      </div>

      <ol className="space-y-3 md:hidden">
        {busy.length === 0 && <li className="card border-dashed p-4 text-center text-muted">Nessun post in questo periodo.</li>}
        {busy.map((day) => (
          <li key={day}>
            <h2 className="mb-1 capitalize">{fmt(day, { weekday: "long", day: "numeric", month: "long" })}</h2>
            <div className="space-y-1">{of(day).map(card)}</div>
          </li>
        ))}
      </ol>
    </div>
  );
}
