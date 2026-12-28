import { PublishError, type Publisher } from "./types";

/** Non contatta nessuno. L'esito si sceglie nelle opzioni dell'account. */
export const simulatedPublisher: Publisher = {
  capabilities: { formats: ["post", "carousel", "video", "reel", "story"] },
  async publish(request, idempotencyKey) {
    switch (request.simulate ?? "ok") {
      case "permanent":
        throw new PublishError("permanent", "Simulazione: contenuto rifiutato.");
      case "transient":
        throw new PublishError("transient", "Simulazione: troppe richieste (429).");
      case "timeout":
        throw new PublishError("ambiguous", "Simulazione: nessuna risposta dopo l'invio.");
      default:
        return { externalId: `sim-${idempotencyKey}` };
    }
  },
};
