import type { Actor } from "./access";
import type { Db, Tx } from "./db";
import { auditLog } from "./db/schema";

export async function audit(
  db: Db | Tx,
  actor: Actor | "worker",
  entry: { action: string; entity: string; entityId?: string; brandId?: string | null; detail?: Record<string, unknown> },
): Promise<void> {
  await db.insert(auditLog).values({
    userId: actor === "worker" ? null : actor.userId,
    origin: actor === "worker" ? "worker" : actor.source,
    ...entry,
  });
}
