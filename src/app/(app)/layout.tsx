import type { ReactNode } from "react";
import { countAwaiting } from "../../core/manual";
import { Shell, type NavItem } from "../../components/shell";
import { requireCtx } from "../server";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const ctx = await requireCtx();
  const items: NavItem[] = [
    { href: "/", label: "Panoramica" },
    { href: "/calendario", label: "Calendario" },
    { href: "/approvazioni", label: "Approvazioni" },
    { href: "/da-pubblicare", label: "Da pubblicare", badge: await countAwaiting(ctx) },
    { href: "/media", label: "Media" },
    { href: "/account", label: "Account" },
    ...(ctx.actor.role === "admin" ? [{ href: "/brand", label: "Brand" }, { href: "/utenti", label: "Utenti" }] : []),
  ];
  return <Shell items={items} user={`${ctx.name} · ${ctx.email}`}>{children}</Shell>;
}
