/** URL firmati a scadenza dello storage locale (con S3 li firma il fornitore). */
import { eq } from "drizzle-orm";
import { media } from "../../../../core/db/schema";
import { services } from "../../../../core/services";
import { fileResponse } from "../../responses";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ key: string[] }> }) {
  const { db, storage } = services();
  const key = (await params).key.join("/");
  const query = new URL(request.url).searchParams;
  const name = query.get("name") ?? "";
  // Niente `instanceof`: le rotte compilate possono avere copie diverse della stessa classe.
  if (!storage.verify?.(key, query.get("exp") ?? "", query.get("sig") ?? "", name)) {
    return new Response(null, { status: 404 });
  }
  const [row] = await db.select().from(media).where(eq(media.storageKey, key));
  if (!row) return new Response(null, { status: 404 });
  return fileResponse(request, storage, row, name || undefined);
}
