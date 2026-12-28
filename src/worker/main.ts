import { createServices } from "../core/services";
import { startWorker } from "./loop";

const services = createServices();
const worker = startWorker(services);
console.log("[worker] avviato");

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  console.log(`[worker] ${signal}: chiusura in corso`);
  const clean = await worker.stop();
  // Un invio ancora aperto resta in "sending": al riavvio andrà in "da controllare".
  if (clean) await services.handle.close();
  process.exit(clean ? 0 : 1);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
