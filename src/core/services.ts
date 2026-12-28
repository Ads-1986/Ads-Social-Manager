/** Risorse condivise di un processo, create alla prima richiesta. */
import { sign } from "./crypto";
import { createDb, type DbHandle } from "./db";
import { loadEnv, type Env } from "./env";
import { LocalStorage, S3Storage, type Storage } from "./storage";

export type Services = { env: Env; db: DbHandle["db"]; handle: DbHandle; storage: Storage };

export function createStorage(env: Env): Storage {
  return env.storage.driver === "s3"
    ? new S3Storage(env.storage)
    : new LocalStorage(env.storage.dir, env.appUrl, sign("media-url", env.authSecret));
}

export function createServices(env: Env = loadEnv()): Services {
  const handle = createDb(env.databaseUrl, 8);
  return { env, handle, db: handle.db, storage: createStorage(env) };
}

const holder = globalThis as { __asmServices?: Services };

export const services = (): Services => (holder.__asmServices ??= createServices());
