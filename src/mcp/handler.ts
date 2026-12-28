import { requireMcpAuth } from "@better-auth/mcp";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { actorFor } from "../core/access";
import { authIssuer, mcpResource, type Auth } from "../core/auth";
import type { Services } from "../core/services";
import { createMcpServer } from "./server";

/** POST /api/mcp: verifica il token OAuth e agisce con i permessi di quell'utente. */
export function mcpHandler(auth: Auth, { env, db, storage }: Services): (request: Request) => Promise<Response> {
  return requireMcpAuth(auth, async (request, claims) => {
    let actor;
    try {
      actor = await actorFor(db, String(claims.sub ?? ""), "mcp");
    } catch {
      return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Utente non attivo." } }, { status: 403 });
    }
    const server = createMcpServer({ ctx: { db, actor }, storage, appUrl: env.appUrl });
    // Senza sessioni: ogni richiesta è indipendente.
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    await server.connect(transport);
    try {
      return await transport.handleRequest(request);
    } finally {
      await server.close();
    }
  }, { resource: mcpResource(env.appUrl), issuer: authIssuer(env.appUrl) });
}
