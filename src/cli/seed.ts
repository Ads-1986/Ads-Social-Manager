/** Dati dimostrativi: 15 brand inventati e 80 account simulati. */
import { crc32, deflateSync } from "node:zlib";
import { eq } from "drizzle-orm";
import type { Ctx } from "../core/access";
import { createAccount, type Account } from "../core/accounts";
import { createBrand } from "../core/brands";
import { brands, user } from "../core/db/schema";
import { importPlan, type ImportPlanInput } from "../core/import";
import { uploadMedia } from "../core/media";
import { approvePost, listPosts } from "../core/posts";
import type { Platform } from "../core/platforms";
import { createServices } from "../core/services";
import { localDay } from "../core/time";

const BRANDS: [string, string][] = [
  ["Forno Brillastella", "#c2410c"], ["Vivaio Acquachiara", "#15803d"], ["Cicli Ventotondo", "#1d4ed8"],
  ["Ottica Lumerino", "#7c3aed"], ["Pasticceria Nuvolina", "#db2777"], ["Palestra Passolungo", "#b91c1c"],
  ["Cantina Roccafelce", "#881337"], ["Studio Quadrifoglio Blu", "#0369a1"], ["Libreria Segnapagina", "#854d0e"],
  ["Gelateria Ghiacciorosa", "#be185d"], ["Officina Bullonedoro", "#a16207"], ["Agriturismo Colleverzura", "#3f6212"],
  ["Terme Fontelieve", "#0f766e"], ["Arredi Legnotenero", "#78350f"], ["Scuola di Danza Girandola", "#6d28d9"],
];
const PLATFORM_CYCLE: Platform[] = ["facebook", "instagram", "linkedin", "tiktok", "youtube", "threads", "x", "telegram"];
const TITLES = ["Dietro le quinte", "La proposta della settimana", "Tre consigli utili", "Vi presentiamo il team",
  "Orari e novità", "Domande frequenti"];

/** Immagine a tinta unita, con una banda diagonale: basta per le anteprime dimostrative. */
function solidPng(color: string, shade: number): Uint8Array {
  const size = 540;
  const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const light = (x + y) % 360 < 120 ? 1 : shade;
      rgb.forEach((c, i) => { raw[y * (size * 3 + 1) + 1 + x * 3 + i] = Math.round(255 - (255 - c) * light); });
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), data.length + 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const { env, db, handle, storage } = createServices();
try {
  if (env.production && process.env.SEED_DEMO !== "true") throw new Error("In produzione imposta SEED_DEMO=true.");
  if ((await db.select({ id: brands.id }).from(brands).limit(1)).length) throw new Error("Il database contiene già dei brand.");

  let [admin] = await db.select({ id: user.id }).from(user).where(eq(user.role, "admin")).limit(1);
  if (!admin) {
    const now = new Date();
    // Utente senza password: non può accedere.
    [admin] = await db.insert(user).values({ id: crypto.randomUUID(), name: "Dati dimostrativi", email: "demo@example.test",
      emailVerified: true, role: "admin", createdAt: now, updatedAt: now }).returning({ id: user.id });
  }
  const ctx: Ctx = { db, actor: { userId: admin!.id, role: "admin", source: "ui" } };

  const month = localDay(new Date(Date.now() + 7 * 86_400_000), "Europe/Rome").slice(0, 7);
  const tomorrow = new Date(Date.now() + 86_400_000);
  let accounts = 0;
  for (const [index, [name, color]] of BRANDS.entries()) {
    const brand = await createBrand(ctx, { name, color });
    const count = index < 5 ? 6 : 5; // 5×6 + 10×5 = 80
    const created: Account[] = [];
    for (let i = 0; i < count; i++) {
      const platform = PLATFORM_CYCLE[i]!;
      created.push(await createAccount(ctx, env.credentialsKey, brand.id, {
        platform, name: `${name} · ${platform}`, provider: "simulated",
        expiresAt: index % 4 === 0 && i === 2 ? new Date(Date.now() + 6 * 86_400_000) : null,
      }));
      accounts++;
    }
    if (index >= 12) continue; // alcuni brand senza piano, come nella realtà
    const images: string[] = [];
    for (const [i, shade] of [1, 0.62, 0.38].entries()) {
      images.push((await uploadMedia(ctx, storage, brand.id, `esempio-${i + 1}.png`, solidPng(color, shade))).id);
    }
    const posts: ImportPlanInput["posts"] = Array.from({ length: 8 }, (_, n) => {
      const day = new Date(tomorrow.getTime() + (n * 3 + (index % 3)) * 86_400_000);
      return {
        external_ref: `demo-${n}`, title: TITLES[(n + index) % TITLES.length]!, format: "post",
        text: "Testo dimostrativo di un post inventato.",
        scheduled_at: `${localDay(day, "Europe/Rome")}T${String(9 + ((n + index) % 9)).padStart(2, "0")}:30`,
        targets: [{ account: created[n % 2]!.id }, { account: created[2]!.id }],
        media: [images[n % images.length]!],
      };
    });
    const result = await importPlan(ctx, {
      brand: brand.id, submit_for_review: index % 3 !== 2,
      plan: { external_ref: month, title: `Piano ${month}`, period_start: `${month}-01`, period_end: `${month}-28` }, posts,
    });
    if (!result.committed) throw new Error(`Importazione dimostrativa fallita per ${name}: ${JSON.stringify(result.rows)}`);
    if (index % 3 === 0) {
      for (const post of (await listPosts(ctx, { brandId: brand.id, status: ["in_review"] })).slice(0, 4)) {
        await approvePost(ctx, post.id, post.version).catch(() => {});
      }
    }
  }
  console.log(`Creati ${BRANDS.length} brand e ${accounts} account simulati.`);
} finally {
  await handle.close();
}
