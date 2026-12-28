export type ErrorCode = "not_found" | "forbidden" | "invalid" | "conflict";

export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const notFound = (what: string) => new AppError("not_found", `${what} non trovato.`);
export const forbidden = (message = "Non hai i permessi per questa operazione.") => new AppError("forbidden", message);
export const invalid = (message: string, details?: unknown) => new AppError("invalid", message, details);
export const conflict = (message: string) => new AppError("conflict", message);
