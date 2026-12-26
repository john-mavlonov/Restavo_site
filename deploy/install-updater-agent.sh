#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# RESTAVO — One-Click Browser Updater Agent Installer (systemd)
# Usage: sudo bash /opt/restavo_site/deploy/install-updater-agent.sh
# ==============================================================================

INSTALL_DIR="/opt/restavo_site"
if [ ! -d "${INSTALL_DIR}" ] && [ -d "/opt/restavo" ]; then
  INSTALL_DIR="/opt/restavo"
fi
ENV_FILE="${INSTALL_DIR}/.env"
OVERRIDE_FILE="${INSTALL_DIR}/docker-compose.override.yml"
AGENT_PORT="${UPDATER_AGENT_PORT:-3039}"

if [ "${EUID:-$(id -u)}" -ne 0 ]; then
  echo "[ERROR] Запустите с sudo: sudo bash $0"
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js не найден на хосте. Установите Node 20+: curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt-get install -y nodejs"
  exit 1
fi

# 1. Install CLI and agent script
cp "${INSTALL_DIR}/deploy/restavo.sh" /usr/local/bin/restavo
chmod +x /usr/local/bin/restavo
cp "${INSTALL_DIR}/deploy/updater-agent.mjs" /usr/local/bin/restavo-updater-agent.mjs
chmod +x /usr/local/bin/restavo-updater-agent.mjs

# 2. Ensure UPDATER_SECRET & UPDATER_WEBHOOK_URL in .env
touch "${ENV_FILE}"
SECRET="$(grep '^UPDATER_SECRET=' "${ENV_FILE}" | cut -d= -f2 || true)"
if [ -z "${SECRET}" ]; then
  SECRET="$(openssl rand -hex 32)"
  echo "UPDATER_SECRET=${SECRET}" >> "${ENV_FILE}"
fi

WEBHOOK_URL="http://host.docker.internal:${AGENT_PORT}/apply"
if grep -q '^UPDATER_WEBHOOK_URL=' "${ENV_FILE}"; then
  sed -i "s|^UPDATER_WEBHOOK_URL=.*|UPDATER_WEBHOOK_URL=${WEBHOOK_URL}|" "${ENV_FILE}"
else
  echo "UPDATER_WEBHOOK_URL=${WEBHOOK_URL}" >> "${ENV_FILE}"
fi
chmod 600 "${ENV_FILE}"

# 3. Ensure docker-compose.override.yml exposes host.docker.internal to app
if [ ! -f "${OVERRIDE_FILE}" ]; then
  cat > "${OVERRIDE_FILE}" <<'EOF'
services:
  postgres:
    container_name: restavo_postgres
  app:
    container_name: restavo_app
    ports:
      - "127.0.0.1:3030:3000"
    extra_hosts:
      - "host.docker.internal:host-gateway"
  worker:
    container_name: restavo_worker
EOF
elif ! grep -q 'host.docker.internal' "${OVERRIDE_FILE}"; then
  cat > "${OVERRIDE_FILE}" <<'EOF'
services:
  postgres:
    container_name: restavo_postgres
  app:
    container_name: restavo_app
    ports:
      - "127.0.0.1:3030:3000"
    extra_hosts:
      - "host.docker.internal:host-gateway"
  worker:
    container_name: restavo_worker
EOF
fi

# 4. Install & start systemd unit
NODE_BIN="$(command -v node)"
cat > /etc/systemd/system/restavo-updater.service <<EOF
[Unit]
Description=RESTAVO One-Click Browser Updater Agent
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
Environment=UPDATER_AGENT_PORT=${AGENT_PORT}
Environment=UPDATER_AGENT_HOST=0.0.0.0
Environment=UPDATER_SECRET=${SECRET}
Environment=RESTAVO_CLI_PATH=/usr/local/bin/restavo
ExecStart=${NODE_BIN} /usr/local/bin/restavo-updater-agent.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now restavo-updater.service
systemctl restart restavo-updater.service

# 4.5. Allow Docker bridge subnets to reach host updater agent port (never exposed publicly)
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow from 172.16.0.0/12 to any port "${AGENT_PORT}" proto tcp comment "RESTAVO Docker -> Updater Agent" >/dev/null 2>&1 || true
  ufw allow from 10.0.0.0/8 to any port "${AGENT_PORT}" proto tcp comment "RESTAVO Docker -> Updater Agent" >/dev/null 2>&1 || true
fi

# 5. Recreate app container so it picks up UPDATER_WEBHOOK_URL & host.docker.internal
cd "${INSTALL_DIR}"
docker compose up -d --no-deps --force-recreate app

echo ""
echo "[OK] Агент обновлений в 1 клик установлен и запущен!"
echo "     Статус сервиса: $(systemctl is-active restavo-updater || echo unknown)"
if docker exec restavo_app wget -qO- "http://host.docker.internal:${AGENT_PORT}/health" >/dev/null 2>&1; then
  echo "     Связь restavo_app -> updater-agent: OK"
else
  echo "     [WARN] Контейнер restavo_app не достучался до порта ${AGENT_PORT} — проверьте файрвол."
fi
echo "     Теперь в Супер-админке → «Обновления» кнопки «Обновить», «Установить» и «Откатиться» работают в 1 клик."
