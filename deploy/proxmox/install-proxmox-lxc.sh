#!/usr/bin/env bash
# =============================================================================
# FoodCraft — Proxmox VE x86_64 LXC / Bare-Metal Debian & Ubuntu Installer (No Docker)
# Installs Node.js 22 + native SQLite build tools, builds FoodCraft, and creates
# a persistent systemd service (foodcraft.service) running out of this folder.
#
# Usage (inside your Proxmox LXC/VM as root or with sudo):
#   chmod +x deploy/proxmox/install-proxmox-lxc.sh
#   sudo ./deploy/proxmox/install-proxmox-lxc.sh
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
PORT="${PORT:-3000}"
DATA_DIR="${FOODCRAFT_DATA_DIR:-${APP_DIR}/data}"
SERVICE_USER="${SUDO_USER:-$(whoami)}"

echo "================================================================"
echo " FoodCraft — Proxmox LXC / Linux Bare-Metal Setup (x86_64)"
echo " App Directory : ${APP_DIR}"
echo " Data Directory: ${DATA_DIR}"
echo " HTTP Port     : ${PORT}"
echo " Service User  : ${SERVICE_USER}"
echo "================================================================"

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]; then
  echo "[1/5] Installing Node.js 22 LTS and native SQLite build tools..."
  apt-get update
  apt-get install -y curl ca-certificates gnupg python3 make g++
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
else
  echo "[1/5] Node.js $(node -v) detected — ensuring native build tools exist..."
  apt-get update
  apt-get install -y python3 make g++
fi

echo "[2/5] Installing FoodCraft dependencies in ${APP_DIR}..."
cd "${APP_DIR}"
npm install

echo "[3/5] Building production frontend bundle..."
npm run build

echo "[4/5] Preparing persistent data directories and .env..."
mkdir -p "${DATA_DIR}/imports" "${DATA_DIR}/exports"
if [ ! -f "${APP_DIR}/.env" ]; then
  cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
  SESSION_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
  {
    echo ""
    echo "# Auto-generated for this Proxmox host"
    echo "NODE_ENV=production"
    echo "PORT=${PORT}"
    echo "FOODCRAFT_DATA_DIR=${DATA_DIR}"
    echo "SESSION_SECRET=${SESSION_KEY}"
  } >> "${APP_DIR}/.env"
  echo "  Created ${APP_DIR}/.env with a persistent SESSION_SECRET."
fi

echo "[5/5] Writing systemd unit /etc/systemd/system/foodcraft.service..."
cat >/etc/systemd/system/foodcraft.service <<EOF
[Unit]
Description=FoodCraft Local Recipe Archive Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
EnvironmentFile=-${APP_DIR}/.env
ExecStart=/usr/bin/npx tsx ${APP_DIR}/server.ts
Restart=on-failure
RestartSec=5
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now foodcraft.service

HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo ""
echo "FoodCraft is installed and running!"
echo "  Local URL : http://127.0.0.1:${PORT}"
if [ -n "${HOST_IP}" ]; then
  echo "  LAN URL   : http://${HOST_IP}:${PORT}"
fi
echo "  Check logs: journalctl -u foodcraft -f"
echo "  Drop huge CSV/TXT files into: ${DATA_DIR}/imports/"
