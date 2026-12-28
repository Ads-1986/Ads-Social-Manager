import { describe, expect, it } from "vitest";
import { decrypt, encrypt } from "../src/core/crypto";
import { loadEnv } from "../src/core/env";
import { PLATFORM_RULES } from "../src/core/platform-rules";
import { moveToDay, parseSchedule, toLocalInput } from "../src/core/time";
import { validatePost, type ValidationInput, type ValidationTarget } from "../src/core/validation";
import { KEY } from "./helpers";

const rome = "Europe/Rome";

describe("cambio dell'ora", () => {
  it("interpreta le date senza fuso nel fuso del brand, estate e inverno", () => {
    expect(parseSchedule("2027-01-15T10:00", rome).toISOString()).toBe("2027-01-15T09:00:00.000Z");
    expect(parseSchedule("2027-07-15T10:00", rome).toISOString()).toBe("2027-07-15T08:00:00.000Z");
    expect(parseSchedule("2027-07-15T10:00", "America/New_York").toISOString()).toBe("2027-07-15T14:00:00.000Z");
  });
  it("rifiuta l'ora saltata di marzo", () => {
    expect(() => parseSchedule("2027-03-28T02:30", rome)).toThrow(/non esiste/);
    expect(parseSchedule("2027-03-28T03:00", rome).toISOString()).toBe("2027-03-28T01:00:00.000Z");
    expect(parseSchedule("2027-03-28T01:59", rome).toISOString()).toBe("2027-03-28T00:59:00.000Z");
  });
  it("rifiuta l'ora doppia di ottobre, ma accetta lo scostamento esplicito", () => {
    expect(() => parseSchedule("2027-10-31T02:30", rome)).toThrow(/due volte/);
    expect(parseSchedule("2027-10-31T02:30+02:00", rome).toISOString()).toBe("2027-10-31T00:30:00.000Z");
    expect(parseSchedule("2027-10-31T02:30+01:00", rome).toISOString()).toBe("2027-10-31T01:30:00.000Z");
  });
  it("rifiuta date impossibili o in formato libero", () => {
    expect(() => parseSchedule("2027-02-30T10:00", rome)).toThrow();
    expect(() => parseSchedule("domani alle 10", rome)).toThrow();
  });
  it("spostando il giorno mantiene l'ora locale", () => {
    const moved = moveToDay(parseSchedule("2027-03-27T10:00", rome), "2027-03-29", rome);
    expect(toLocalInput(moved, rome)).toBe("2027-03-29T10:00");
  });
});

const target = (platform: ValidationTarget["platform"], provider: ValidationTarget["provider"] = "simulated"): ValidationTarget =>
  ({ accountId: "a", accountName: "Prova", platform, provider, status: "active", expiresAt: null, body: null });
const input = (patch: Partial<ValidationInput>): ValidationInput => ({
  title: "T", body: "ciao", format: "post", scheduledAt: new Date(Date.now() + 3_600_000), media: [], targets: [target("telegram")], ...patch,
});
const levels = (patch: Partial<ValidationInput>) => validatePost(input(patch)).map((i) => `${i.level}:${i.code}`);

describe("validazione", () => {
  it("una regola verificata blocca, una non verificata avvisa", () => {
    expect(levels({ body: "a".repeat(4097) })).toContain("error:textMax");
    expect(levels({ body: "a".repeat(501), targets: [target("threads")] })).toEqual(["warning:textMax"]);
  });
  it("i limiti del bot Telegram non valgono per la pubblicazione assistita", () => {
    expect(levels({ body: "a".repeat(5000), targets: [target("telegram", "assisted")] })).toEqual([]);
  });
  it("ogni regola ha una fonte; le non verificate non diventano mai errori", () => {
    for (const rule of PLATFORM_RULES) expect(rule.source.length).toBeGreaterThan(10);
    const verified = new Set(PLATFORM_RULES.filter((r) => r.verified).map((r) => r.platform));
    expect([...verified].sort()).toEqual(["telegram", "youtube"]);
  });
  it("controlla struttura del formato, data e account", () => {
    expect(levels({ format: "carousel" })).toContain("error:media");
    expect(levels({ format: "reel" })).toContain("error:media");
    expect(levels({ targets: [] })).toContain("error:targets");
    expect(levels({ scheduledAt: null })).toContain("error:date");
    expect(levels({ scheduledAt: new Date(0) })).toContain("error:date_past");
    expect(levels({ targets: [{ ...target("facebook"), status: "disabled" }] })).toContain("error:account_disabled");
  });
});

describe("segreti e configurazione", () => {
  it("cifra con AES-GCM legato alla riga", () => {
    const secret = encrypt("123:abc", KEY, "account-1");
    expect(secret).not.toContain("123:abc");
    expect(decrypt(secret, KEY, "account-1")).toBe("123:abc");
    expect(() => decrypt(secret, KEY, "account-2")).toThrow();
  });
  it("non si avvia in produzione senza segreti o con storage locale non voluto", () => {
    expect(() => loadEnv({ NODE_ENV: "production" })).toThrow(/DATABASE_URL.*APP_URL.*BETTER_AUTH_SECRET.*CREDENTIALS_KEY/);
    const base = { NODE_ENV: "production", DATABASE_URL: "postgres://x", APP_URL: "https://app.example.test",
      BETTER_AUTH_SECRET: "s".repeat(40), CREDENTIALS_KEY: KEY.toString("base64") };
    expect(() => loadEnv(base)).toThrow(/STORAGE_DRIVER=s3/);
    expect(() => loadEnv({ ...base, ALLOW_LOCAL_STORAGE: "true" })).not.toThrow();
    expect(() => loadEnv({ ...base, ALLOW_LOCAL_STORAGE: "true", APP_URL: "http://app.example.test" })).toThrow(/https/);
    expect(() => loadEnv({ ...base, STORAGE_DRIVER: "s3" })).toThrow(/S3_BUCKET/);
  });
});
