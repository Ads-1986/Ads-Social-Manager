import { getAuth } from "../../../../core/auth";

export const dynamic = "force-dynamic";
const handle = (request: Request) => getAuth().handler(request);
export { handle as GET, handle as POST, handle as DELETE, handle as PUT, handle as PATCH };
