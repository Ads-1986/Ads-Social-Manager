import { getMedia } from "../../../../../core/media";
import { services } from "../../../../../core/services";
import { sessionCtx } from "../../../../server";
import { errorResponse, fileResponse } from "../../../responses";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await sessionCtx(request.headers);
  if (!ctx) return Response.json({ error: "Accesso richiesto." }, { status: 401 });
  try {
    const row = await getMedia(ctx, (await params).id);
    const name = new URL(request.url).searchParams.get("download");
    return await fileResponse(request, services().storage, row, name ?? undefined);
  } catch (error) {
    return errorResponse(error);
  }
}
