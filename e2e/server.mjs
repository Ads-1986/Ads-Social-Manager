/** Ricrea il database di prova e avvia web e worker come in produzione. */
import { spawn } from "node:child_process";
import pg from "pg";

const target = new URL(process.env.DATABASE_URL);
const name = target.pathname.slice(1);
if (!/^asm_e2e[a-z0-9_]*$/.test(name)) throw new Error("Il database end-to-end deve chiamarsi asm_e2e…");

const client = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
await client.connect();
await client.query(`drop database if exists ${name} with (force)`);
await client.query(`create database ${name}`);
await client.end();

const child = spawn("bash", ["scripts/start-all.sh"], { stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code) => process.exit(code ?? 0));
