/** All'avvio del server: in produzione, senza configurazione completa non si parte. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node");
}
