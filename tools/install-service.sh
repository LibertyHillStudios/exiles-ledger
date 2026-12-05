#!/usr/bin/env bash
# Installs the companion as a user service that starts with the desktop and restarts itself.
# Run it from the checkout the service should run: tools/install-service.sh
# Remove it with: tools/install-service.sh --remove
set -euo pipefail
unit="$HOME/.config/systemd/user/poe2-companion.service"
if [ "${1:-}" = "--remove" ]; then
  systemctl --user disable --now poe2-companion.service 2>/dev/null || true
  rm -f "$unit"
  systemctl --user daemon-reload
  echo "removed"
  exit 0
fi
root="$(cd "$(dirname "$0")/.." && pwd)"
node="$(command -v node)"
mkdir -p "$(dirname "$unit")"
cat > "$unit" <<UNIT
[Unit]
Description=Path of Exile 2 companion (live character dashboard)
After=graphical-session.target
PartOf=graphical-session.target

[Service]
WorkingDirectory=$root
ExecStart=$node $root/companion/server.mjs
Environment=PATH=$(dirname "$node"):$HOME/.local/bin:/usr/local/bin:/usr/bin:/bin
Restart=on-failure
RestartSec=5
# Background work: it gives way to the game and the desktop.
Nice=10
CPUWeight=20
TimeoutStopSec=20

[Install]
WantedBy=graphical-session.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now poe2-companion.service
sleep 2
systemctl --user --no-pager --lines=0 status poe2-companion.service | head -6
echo "dashboard: http://127.0.0.1:47822/"
