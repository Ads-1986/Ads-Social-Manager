import type { PostFormat, SimulatedOutcome } from "../db/schema";
import type { Platform } from "../platforms";
import type { LocalFile } from "../storage";

export type PublishMedia = { name: string; mime: string; open: () => Promise<LocalFile> };

export type PublishRequest = {
  platform: Platform;
  format: PostFormat;
  title: string;
  text: string;
  /** Identificativo della destinazione (es. canale Telegram). */
  destination: string | null;
  token: string | null;
  simulate?: SimulatedOutcome;
  media: PublishMedia[];
};

export type PublishResult = { externalId?: string; url?: string };

/**
 * transient: l'invio è certamente non avvenuto, si può ritentare.
 * permanent: rifiutato, non ritentare da soli.
 * ambiguous: non si sa se sia uscito, serve un controllo umano.
 */
export type ErrorKind = "transient" | "permanent" | "ambiguous";

export class PublishError extends Error {
  constructor(public readonly kind: ErrorKind, message: string, public readonly retryAfterSec?: number) {
    super(message);
    this.name = "PublishError";
  }
}

export type StatusCheck = ({ state: "published" } & PublishResult) | { state: "not_published" } | { state: "unknown" };

export interface Publisher {
  capabilities: { formats: PostFormat[] };
  publish(request: PublishRequest, idempotencyKey: string): Promise<PublishResult>;
  checkStatus?(request: PublishRequest, idempotencyKey: string): Promise<StatusCheck>;
}
