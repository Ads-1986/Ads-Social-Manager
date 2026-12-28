import { resolve } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { createDb } from "./index";

/** Applica le migrazioni con un lock, così due avvii insieme non si accavallano. */
export async function runMigrations(url: string, folder = resolve(process.cwd(), "drizzle")): Promise<void> {
  const handle = createDb(url, 2);
  const lock = await handle.pool.connect();
  try {
    await lock.query("select pg_advisory_lock(727274)");
    await migrate(handle.db, { migrationsFolder: folder });
  } finally {
    await lock.query("select pg_advisory_unlock(727274)").catch(() => {});
    lock.release();
    await handle.close();
  }
}
