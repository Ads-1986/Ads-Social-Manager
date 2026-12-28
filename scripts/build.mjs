/** Dopo `next build`: impacchetta worker e comandi e completa la cartella standalone. */
import { cp, rm } from "node:fs/promises";
import { build } from "esbuild";

await rm("dist", { recursive: true, force: true });
await build({
  entryPoints: { worker: "src/worker/main.ts", migrate: "src/cli/migrate.ts", admin: "src/cli/admin.ts", seed: "src/cli/seed.ts" },
  outdir: "dist", outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", target: "node22", format: "esm",
  external: ["pg-native"], logLevel: "warning",
  // Le dipendenze CommonJS incluse hanno bisogno di `require`.
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
await cp(".next/static", ".next/standalone/.next/static", { recursive: true });
