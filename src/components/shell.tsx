"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { authClient } from "./auth-client";

export type NavItem = { href: string; label: string; badge?: number };

function toggleTheme() {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("tema", root.dataset.theme); } catch {}
}

async function signOut() {
  await authClient.signOut();
  window.location.assign("/accedi");
}

export function Shell({ items, user, children }: { items: NavItem[]; user: string; children: React.ReactNode }) {
  const path = usePathname();
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <div className="lg:flex lg:min-h-screen">
      <a href="#contenuto" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:btn">Vai al contenuto</a>
      <aside className="bg-rail text-rail-ink lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-52 lg:shrink-0 lg:flex-col">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <span className="font-display text-lg leading-tight">Ads Social</span>
          <div className="flex gap-1 lg:hidden">
            <button type="button" onClick={toggleTheme} className="rounded border border-white/20 px-2 py-1 text-xs">Tema</button>
            <button type="button" onClick={signOut} className="rounded border border-white/20 px-2 py-1 text-xs">Esci</button>
          </div>
        </div>
        <nav aria-label="Sezioni" className="flex gap-1 overflow-x-auto px-2 pb-2 lg:flex-col lg:overflow-visible">
          {items.map((item) => (
            <Link key={item.href} href={item.href} aria-current={active(item.href) ? "page" : undefined}
              className={`flex shrink-0 items-center justify-between gap-2 rounded px-3 py-1.5 font-semibold ${
                active(item.href) ? "bg-white/15" : "opacity-75 hover:bg-white/10 hover:opacity-100"}`}>
              {item.label}
              {item.badge ? <span className="rounded-full bg-[#e8543f] px-1.5 text-[11px] text-white">{item.badge}</span> : null}
            </Link>
          ))}
        </nav>
        <div className="mt-auto hidden flex-col gap-2 border-t border-white/10 p-3 text-xs lg:flex">
          <span className="truncate opacity-70">{user}</span>
          <div className="flex gap-2">
            <button type="button" onClick={toggleTheme} className="rounded border border-white/20 px-2 py-1">Tema chiaro/scuro</button>
            <button type="button" onClick={signOut} className="rounded border border-white/20 px-2 py-1">Esci</button>
          </div>
        </div>
      </aside>
      <main id="contenuto" className="min-w-0 flex-1 px-3 py-4 sm:px-6">{children}</main>
    </div>
  );
}
