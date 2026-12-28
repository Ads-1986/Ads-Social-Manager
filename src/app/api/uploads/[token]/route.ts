/** Caricamento con URL monouso, creato dallo strumento MCP create_media_upload. */
import { consumeUploadTicket } from "../../../../core/media";
import { services } from "../../../../core/services";
import { errorResponse } from "../../responses";

export const dynamic = "force-dynamic";

export async function PUT(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const { db, storage, env } = services();
  try {
    if (!request.body) return Response.json({ error: "Manca il contenuto del file." }, { status: 400 });
    const row = await consumeUploadTicket(db, storage, (await params).token, request.body, env.maxUploadBytes);
    return Response.json({ media_id: row.id, name: row.originalName, mime: row.mime }, { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}
