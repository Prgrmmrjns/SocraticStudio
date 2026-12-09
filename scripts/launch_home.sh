#!/usr/bin/env bash
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOG_DIR="$HOME/.local/share/home"
mkdir -p "$LOG_DIR"

# 1. Start Python FastAPI backend if not running
if ! curl -sf --noproxy "*" http://127.0.0.1:8768/api/health >/dev/null 2>&1; then
  nohup "$REPO/.venv/bin/uvicorn" home_app.server:app \
    --host 127.0.0.1 --port 8768 \
    > "$LOG_DIR/backend.log" 2>&1 &
fi

# 2. Start Next.js frontend if not running
if ! curl -sf --noproxy "*" http://127.0.0.1:3000/ >/dev/null 2>&1; then
  cd "$REPO/web"
  if [ -d ".next" ]; then
    nohup npm run start -- -H 127.0.0.1 -p 3000 > "$LOG_DIR/web.log" 2>&1 &
  else
    nohup npm run dev -- -H 127.0.0.1 -p 3000 > "$LOG_DIR/web.log" 2>&1 &
  fi
fi

# 3. Wait for health (up to 15s)
for _ in $(seq 1 30); do
  if curl -sf --noproxy "*" http://127.0.0.1:8768/api/health >/dev/null 2>&1 && curl -sf --noproxy "*" http://127.0.0.1:3000/ >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

# 4. Open in frameless Chrome App window (falls back to default browser)
if [ -d "/Applications/Google Chrome.app" ]; then
  open -na "Google Chrome" --args --app="http://127.0.0.1:3000"
else
  open "http://127.0.0.1:3000"
fi
