#!/usr/bin/env bash
# Migrazioni, poi web e worker nello stesso contenitore. Se uno cade si chiude tutto
# (il gestore del contenitore riavvia); SIGTERM arriva a entrambi e si aspetta la fine.
set -u
export NODE_ENV=production
node dist/migrate.mjs || exit 1

node ${WORKER_NODE_OPTIONS:---max-old-space-size=192} dist/worker.mjs &
worker=$!
bash scripts/start-web.sh &
web=$!

stopping=0
stop() { stopping=1; kill -TERM "$web" "$worker" 2>/dev/null; }
trap stop TERM INT

wait -n "$web" "$worker"
status=$?
[ "$stopping" = 1 ] || { echo "Un processo è terminato: chiudo anche l'altro." >&2; stop; }
# Il segnale interrompe `wait`: si ripete finché i due processi non sono usciti.
while kill -0 "$web" 2>/dev/null || kill -0 "$worker" 2>/dev/null; do wait "$web" "$worker" 2>/dev/null; done
[ "$stopping" = 1 ] && [ "$status" -ge 128 ] && exit 0
exit "$status"
