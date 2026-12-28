import { writeFile, mkdtemp } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { telegramPublisher } from "../src/core/publishers/telegram";
import type { PublishRequest } from "../src/core/publishers";
import { pngBytes } from "./helpers";

const TOKEN = "123456:SEGRETO-token";
let server: Server;
let base = "";
let file = "";
let reply: { status: number; body: unknown } | "hang" | "cut";
const seen: { url: string; type: string; body: string }[] = [];

beforeAll(async () => {
  file = join(await mkdtemp(join(tmpdir(), "asm-tg-")), "f.png");
  await writeFile(file, pngBytes());
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seen.push({ url: req.url!, type: req.headers["content-type"]!, body: Buffer.concat(chunks).toString("latin1") });
      if (reply === "hang") return;
      if (reply === "cut") return void req.socket.destroy();
      res.writeHead(reply.status, { "content-type": "application/json" }).end(JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { seen.length = 0; reply = { status: 200, body: { ok: true, result: { message_id: 7 } } }; });

const media = (name: string, mime: string) => ({ name, mime, open: async () => ({ path: file, cleanup: async () => {} }) });
const request = (patch: Partial<PublishRequest> = {}): PublishRequest => ({
  platform: "telegram", format: "post", title: "t", text: "Ciao", destination: "@canale", token: TOKEN, media: [], ...patch,
});
const publish = (patch: Partial<PublishRequest> = {}, apiBase = base) =>
  telegramPublisher({ apiBase, timeoutMs: 500 }).publish(request(patch), "k");

describe("adattatore Telegram (server finto locale)", () => {
  it("testo", async () => {
    expect(await publish()).toEqual({ externalId: "7", url: "https://t.me/canale/7" });
    expect(seen[0]!.url).toBe(`/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(seen[0]!.body)).toEqual({ chat_id: "@canale", text: "Ciao" });
  });
  it("foto, video e album", async () => {
    await publish({ media: [media("a.png", "image/png")] });
    await publish({ media: [media("a.mp4", "video/mp4")] });
    reply = { status: 200, body: { ok: true, result: [{ message_id: 9 }, { message_id: 10 }] } };
    const album = await publish({ media: [media("a.png", "image/png"), media("b.mp4", "video/mp4")] });
    expect(seen.map((s) => s.url.split("/").at(-1))).toEqual(["sendPhoto", "sendVideo", "sendMediaGroup"]);
    expect(seen[0]!.type).toMatch(/multipart\/form-data/);
    expect(seen[2]!.body).toContain('"media":"attach://f0","caption":"Ciao"');
    expect(album.externalId).toBe("9");
  });
  it("classifica gli errori senza mai riportare il token", async () => {
    const cases = [
      [{ status: 429, body: { ok: false, description: "Too Many Requests", parameters: { retry_after: 30 } } }, "transient"],
      [{ status: 400, body: { ok: false, description: `chat not found for bot${TOKEN}` } }, "permanent"],
      [{ status: 502, body: {} }, "ambiguous"],
      ["cut", "ambiguous"],
      ["hang", "ambiguous"],
    ] as const;
    for (const [response, kind] of cases) {
      reply = response;
      const error = await publish().catch((e) => e);
      expect(error.kind, JSON.stringify(response)).toBe(kind);
      expect(`${error.message} ${error.stack}`).not.toContain("SEGRETO");
    }
  });
  it("server non raggiungibile: certamente non inviato", async () => {
    const closed = createServer();
    await new Promise<void>((r) => closed.listen(0, "127.0.0.1", r));
    const port = (closed.address() as { port: number }).port;
    await new Promise((r) => closed.close(r));
    const error = await publish({}, `http://127.0.0.1:${port}`).catch((e) => e);
    expect(error.kind).toBe("transient");
    expect(error.message).not.toContain("SEGRETO");
  });
  it("rifiuta storie e token malformati senza chiamare", async () => {
    await expect(publish({ format: "story" })).rejects.toMatchObject({ kind: "permanent" });
    await expect(publish({ token: "1:a/../x" })).rejects.toMatchObject({ kind: "permanent" });
    expect(seen).toHaveLength(0);
  });
});
