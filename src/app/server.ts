/** Sessione e contesto per pagine, azioni e route. Solo lato server. */
import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { actorFor, type Ctx } from "../core/access";
import { getAuth } from "../core/auth";
import { services } from "../core/services";

export async function sessionCtx(requestHeaders: Headers): Promise<(Ctx & { name: string; email: string }) | null> {
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  const { db } = services();
  try {
    return { db, actor: await actorFor(db, session.user.id, "ui"), name: session.user.name, email: session.user.email };
  } catch {
    return null;
  }
}

export const requireCtx = cache(async () => {
  const ctx = await sessionCtx(await headers());
  if (!ctx) redirect("/accedi");
  return ctx;
});

/** Per le route: le richieste che cambiano dati devono arrivare dalla nostra origine. */
export function sameOrigin(request: Request): boolean {
  return request.headers.get("origin") === services().env.appUrl;
}
