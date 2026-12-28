#!/usr/bin/env bash
# Server web compilato. Esegue dalla radice del progetto, così i percorsi relativi restano validi.
export NODE_ENV=production HOSTNAME="${BIND_HOST:-0.0.0.0}" PORT="${PORT:-3000}"
case "${MEDIA_DIR:-.data/media}" in /*) ;; *) export MEDIA_DIR="$PWD/${MEDIA_DIR:-.data/media}" ;; esac
exec node ${WEB_NODE_OPTIONS:---max-old-space-size=384} .next/standalone/server.js
