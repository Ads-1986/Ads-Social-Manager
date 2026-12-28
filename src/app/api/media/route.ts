/** Caricamento dall'interfaccia: il corpo della richiesta è il file. */
import { uploadMedia } from "../../../core/media";
import { services } from "../../../core/services";
import { sameOrigin, sessionCtx } from "../../server";
import { errorResponse } from "../responses";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const { storage, env } = services();
  const ctx = sameOrigin(request) ? await sessionCtx(request.headers) : null;
  if (!ctx) return Response.json({ error: "Accesso richiesto." }, { status: 401 });
  const url = new URL(request.url);
  try {
    if (!request.body) return Response.json({ error: "Manca il file." }, { status: 400 });
    const row = await uploadMedia(ctx, storage, url.searchParams.get("brand") ?? "", url.searchParams.get("name") ?? "",
      request.body, env.maxUploadBytes);
    return Response.json({ id: row.id, name: row.originalName, mime: row.mime }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
