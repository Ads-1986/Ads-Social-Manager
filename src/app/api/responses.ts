import { AppError } from "../../core/errors";
import { contentDisposition, type Storage } from "../../core/storage";

const STATUS = { not_found: 404, forbidden: 403, invalid: 400, conflict: 409 } as const;

export function errorResponse(error: unknown): Response {
  if (error instanceof AppError) return Response.json({ error: error.message }, { status: STATUS[error.code] });
  console.error(error);
  return Response.json({ error: "Errore interno." }, { status: 500 });
}

/** File dello storage, con richieste parziali per l'anteprima dei video. */
export async function fileResponse(
  request: Request, storage: Storage, file: { storageKey: string; mime: string; bytes: number }, downloadName?: string,
): Promise<Response> {
  const headers = new Headers({
    "content-type": file.mime, "accept-ranges": "bytes", "x-content-type-options": "nosniff",
    "cache-control": "private, max-age=300",
  });
  if (downloadName) headers.set("content-disposition", contentDisposition(downloadName));
  const match = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
  if (match && (match[1] || match[2])) {
    const start = match[1] ? Number(match[1]) : Math.max(0, file.bytes - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), file.bytes - 1) : file.bytes - 1;
    if (start > end || start >= file.bytes) {
      return new Response(null, { status: 416, headers: { "content-range": `bytes */${file.bytes}` } });
    }
    headers.set("content-range", `bytes ${start}-${end}/${file.bytes}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(await storage.stream(file.storageKey, { start, end }), { status: 206, headers });
  }
  headers.set("content-length", String(file.bytes));
  return new Response(await storage.stream(file.storageKey), { headers });
}
