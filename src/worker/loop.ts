import { randomUUID } from "node:crypto";
import { defaultPublishers } from "../core/publishers";
import { telegramCall } from "../core/publishers/telegram";
import { runDueJobs, type QueueDeps } from "../core/queue";
import type { Services } from "../core/services";

export type Worker = { stop: (graceMs?: number) => Promise<boolean> };

/** Avvia `concurrency` cicli indipendenti sulla coda. */
export function startWorker({ db, storage, env }: Services, opts: { concurrency?: number; pollMs?: number } = {}): Worker {
  const { concurrency = 2, pollMs = 3000 } = opts;
  let stopping = false;
  const wake = new Set<() => void>();
  const pause = () => new Promise<void>((resolve) => {
    const done = () => { clearTimeout(timer); wake.delete(done); resolve(); };
    const timer = setTimeout(done, pollMs);
    wake.add(done);
  });

  const publishers = defaultPublishers();
  const log = (message: string) => console.log(`[worker] ${message}`);

  const loops = Array.from({ length: concurrency }, async () => {
    const deps: QueueDeps = {
      db, storage, publishers, credentialsKey: env.credentialsKey, workerId: randomUUID(), log,
      alert: async ({ chatId, token, text }) => {
        const bot = env.telegramBotToken ?? token;
        if (bot) await telegramCall(bot, "sendMessage", { chat_id: chatId, text }, { timeoutMs: 10_000 });
      },
    };
    while (!stopping) {
      try {
        await runDueJobs(deps, () => stopping);
      } catch (error) {
        log(`errore della coda: ${(error as Error).message}`);
      }
      if (!stopping) await pause();
    }
  });

  return {
    /** Non prende nuovi job e aspetta quelli in corso. Restituisce false se scade il tempo. */
    async stop(graceMs = 25_000) {
      stopping = true;
      for (const resolve of [...wake]) resolve();
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<boolean>((r) => { timer = setTimeout(() => r(false), graceMs); });
      const clean = await Promise.race([Promise.all(loops).then(() => true), timeout]);
      clearTimeout(timer);
      return clean;
    },
  };
}
