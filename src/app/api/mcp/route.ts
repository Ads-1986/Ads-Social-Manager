import { getAuth } from "../../../core/auth";
import { services } from "../../../core/services";
import { mcpHandler } from "../../../mcp/handler";

export const dynamic = "force-dynamic";

let handler: ((request: Request) => Promise<Response>) | undefined;
export const POST = (request: Request) => (handler ??= mcpHandler(getAuth(), services()))(request);

/** Server senza sessioni: niente flusso GET né chiusura DELETE. */
const notAllowed = () => new Response(null, { status: 405, headers: { Allow: "POST" } });
export { notAllowed as GET, notAllowed as DELETE };
