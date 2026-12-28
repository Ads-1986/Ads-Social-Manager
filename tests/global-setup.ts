import pg from "pg";
import { runMigrations } from "../src/core/db/migrate";

export const TEMPLATE = "asm_template";

export const adminUrl = () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error("Imposta TEST_DATABASE_URL (un PostgreSQL vero, con permesso di creare database).");
  return url;
};

export const withDatabase = (name: string) => {
  const url = new URL(adminUrl());
  url.pathname = `/${name}`;
  return url.toString();
};

export default async function setup() {
  const client = new pg.Client({ connectionString: adminUrl() });
  await client.connect();
  const stale = await client.query("select datname from pg_database where datname ~ '^asm_t_[0-9a-f]{12}$'");
  for (const row of stale.rows) await client.query(`drop database if exists "${row.datname}" with (force)`);
  await client.query(`drop database if exists ${TEMPLATE} with (force)`);
  await client.query(`create database ${TEMPLATE}`);
  await client.end();
  await runMigrations(withDatabase(TEMPLATE));
}
