import { invalid } from "./errors";

type Parts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

export function zonedParts(date: Date, timeZone: string): Parts {
  const out: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(date)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return out as Parts;
}

const asUtc = (p: Parts) => Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
const offsetAt = (instant: number, timeZone: string) => asUtc(zonedParts(new Date(instant), timeZone)) - instant;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * Interpreta una data. Con fuso esplicito vale l'istante indicato; senza, vale
 * l'ora locale del brand. Le ore saltate o ripetute dal cambio dell'ora sono errori.
 */
export function parseSchedule(input: string, timeZone: string): Date {
  const m = DATE_RE.exec(input.trim());
  if (!m) throw invalid(`Data non valida: "${input}". Usa il formato AAAA-MM-GGTHH:MM.`);
  const [, y, mo, d, h, mi, s = "00", offset] = m;
  const parts = { year: +y!, month: +mo!, day: +d!, hour: +h!, minute: +mi!, second: +s };
  const wall = asUtc(parts);
  const check = new Date(wall);
  if (
    check.getUTCFullYear() !== parts.year || check.getUTCMonth() !== parts.month - 1 ||
    check.getUTCDate() !== parts.day || parts.hour > 23 || parts.minute > 59 || parts.second > 59
  ) {
    throw invalid(`Data inesistente: "${input}".`);
  }
  if (offset) {
    const date = new Date(input.trim().replace(" ", "T"));
    if (Number.isNaN(date.getTime())) throw invalid(`Data non valida: "${input}".`);
    return date;
  }
  const offsets = new Set([offsetAt(wall - 86_400_000, timeZone), offsetAt(wall + 86_400_000, timeZone)]);
  const matches = [...offsets]
    .map((o) => wall - o)
    .filter((instant) => asUtc(zonedParts(new Date(instant), timeZone)) === wall);
  if (matches.length === 0) {
    throw invalid(`L'orario ${input} non esiste nel fuso ${timeZone} per il cambio dell'ora.`);
  }
  if (matches.length > 1) {
    throw invalid(`L'orario ${input} si ripete due volte nel fuso ${timeZone}: indica lo scostamento (es. +02:00).`);
  }
  return new Date(matches[0]!);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "AAAA-MM-GGTHH:MM" nel fuso dato, adatto ai campi datetime-local. */
export function toLocalInput(date: Date, timeZone: string): string {
  const p = zonedParts(date, timeZone);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

export const localDay = (date: Date, timeZone: string) => toLocalInput(date, timeZone).slice(0, 10);

export function formatDateTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("it-IT", {
    timeZone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(date);
}

/** Sposta una data in un altro giorno mantenendo l'ora locale. */
export function moveToDay(date: Date, day: string, timeZone: string): Date {
  return parseSchedule(`${day}T${toLocalInput(date, timeZone).slice(11)}`, timeZone);
}
