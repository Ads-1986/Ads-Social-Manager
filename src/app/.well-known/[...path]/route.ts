/** Metadati di scoperta OAuth (RFC 8414 e RFC 9728), serviti da better-auth. */
import { getAuth } from "../../../core/auth";

export const dynamic = "force-dynamic";
export const GET = (request: Request) => getAuth().handler(request);
