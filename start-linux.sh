#!/usr/bin/env bash
# ============================================================================
# FoodCraft — Linux / QNAP SSH / Proxmox Bare-Metal Launcher (NO DOCKER)
# ============================================================================
# Runs FoodCraft directly out of the directory containing this script.
# Ideal for smaller local databases, quick testing, or machines without Docker.
#
# Usage:
#   chmod +x start-linux.sh
#   ./start-linux.sh
# ============================================================================

set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$APP_DIR"

echo "============================================================================"
echo "  FoodCraft Direct Server (Linux x86_64 — No Docker)"
echo "  App Directory : $APP_DIR"
echo "============================================================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed. Please install Node.js 20+ or 22 LTS."
  exit 1
fi

echo "  Node.js       : $(node -v) ($(uname -m))"

if [ ! -f ".env" ]; then
  echo "[INFO] Creating local .env using ./data inside $APP_DIR..."
  cat > .env <<EOF
# FoodCraft Direct Directory Configuration (No Docker)
PORT=3000
APP_URL=http://localhost:3000
FOODCRAFT_DATA_DIR=./data
DB_ENGINE=sqlite
EOF
fi

if [ ! -d "node_modules" ]; then
  echo "[STEP 1/3] Installing npm dependencies (first run only)..."
  npm install
fi

if [ ! -f "dist/index.html" ]; then
  echo "[STEP 2/3] Building FoodCraft frontend bundle (first run only)..."
  npm run build
fi

export NODE_ENV=production
PORT_VAL="${PORT:-3000}"

echo "[STEP 3/3] Starting FoodCraft on port ${PORT_VAL}..."
echo "  Local URL : http://localhost:${PORT_VAL}"
if command -v hostname >/dev/null 2>&1; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  if [ -n "$LAN_IP" ]; then
    echo "  LAN URL   : http://${LAN_IP}:${PORT_VAL}"
  fi
fi
echo "============================================================================"

exec npx tsx server.ts
