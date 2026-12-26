#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# RESTAVO — Management CLI (Update / Rollback / Backup / Restore / Logs)
# Installed to /usr/local/bin/restavo
# Safe zero-data-loss updates: PostgreSQL volume & uploads are NEVER touched.
# ==============================================================================

INSTALL_DIR="/opt/restavo"
if [ -d "/opt/restavo_site/.git" ]; then
  INSTALL_DIR="/opt/restavo_site"
elif [ -d "/opt/restavo-src/.git" ]; then
  INSTALL_DIR="/opt/restavo-src"
fi
BACKUP_DIR="${INSTALL_DIR}/backups"
ENV_FILE="${INSTALL_DIR}/.env"
REPO="john-mavlonov/Restavo_site"
MAX_BACKUPS=10
HEALTH_PORT="${RESTAVO_PORT:-3030}"

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

log()  { echo -e "${BLUE}[RESTAVO]${NC} $1"; }
ok()   { echo -e "${GREEN}[OK]${NC} $1"; }
warn() { echo -e "${YELLOW}[WARN]${NC} $1"; }
err()  { echo -e "${RED}[ERROR]${NC} $1"; exit 1; }

require_root() {
  if [ "${EUID:-$(id -u)}" -ne 0 ]; then
    err "Запустите команду с sudo: sudo restavo $*"
  fi
}

load_env() {
  [ -d "${INSTALL_DIR}" ] || err "Директория ${INSTALL_DIR} не найдена."
  if [ -f "${ENV_FILE}" ]; then
    # shellcheck disable=SC1090
    source "${ENV_FILE}"
  fi
  HEALTH_PORT="${RESTAVO_PORT:-3030}"
  cd "${INSTALL_DIR}"
}

validate_tag() {
  local t="$1"
  if [[ ! "${t}" =~ ^(latest|main|v?[0-9]+\.[0-9]+\.[0-9]+([a-zA-Z0-9._-]*)?)$ ]]; then
    err "Недопустимый формат тега: ${t}"
  fi
}

set_env_version() {
  local ver="$1"
  touch "${ENV_FILE}"
  if grep -q '^RESTAVO_VERSION=' "${ENV_FILE}"; then
    sed -i "s/^RESTAVO_VERSION=.*/RESTAVO_VERSION=${ver}/" "${ENV_FILE}"
  else
    echo "RESTAVO_VERSION=${ver}" >> "${ENV_FILE}"
  fi
  if grep -q '^APP_VERSION=' "${ENV_FILE}"; then
    sed -i "s/^APP_VERSION=.*/APP_VERSION=${ver}/" "${ENV_FILE}"
  else
    echo "APP_VERSION=${ver}" >> "${ENV_FILE}"
  fi
}

wait_for_health() {
  local max_sec="${1:-60}"
  log "Проверяем /api/health (порт ${HEALTH_PORT}, таймаут ${max_sec} сек)..."
  for i in $(seq 1 "${max_sec}"); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${HEALTH_PORT}/api/health" 2>/dev/null | grep -q '"status":"ok"'; then
      ok "Сервис отвечает штатно (/api/health -> ok за ${i} сек)."
      return 0
    fi
    sleep 1
  done
  return 1
}

cmd_backup() {
  load_env
  mkdir -p "${BACKUP_DIR}"
  local label="${1:-manual}"
  local ts
  ts="$(date +%Y%m%d_%H%M%S)"
  local file="${BACKUP_DIR}/pg_${label}_${ts}.sql.gz"

  log "[1/4] Создаём бэкап PostgreSQL → ${file}..."
  docker exec restavo_postgres pg_dump -U "${POSTGRES_USER:-restavo}" "${POSTGRES_DB:-restavo}" | gzip > "${file}"
  ok "Бэкап сохранён: ${file} ($(du -h "${file}" | awk '{print $1}'))"

  # Prune old backups (keep latest MAX_BACKUPS)
  (ls -1t "${BACKUP_DIR}"/pg_*.sql.gz 2>/dev/null | tail -n +"$((MAX_BACKUPS + 1))" | xargs -r rm -f) || true
}

cmd_restore() {
  load_env
  local file="${1:-}"
  if [ -z "${file}" ]; then
    echo "Доступные бэкапы:"
    ls -1t "${BACKUP_DIR}"/pg_*.sql.gz 2>/dev/null || echo "  (бэкапов нет)"
    err "Укажите файл: sudo restavo restore ${BACKUP_DIR}/<file>.sql.gz"
  fi
  [ -f "${file}" ] || err "Файл не найден: ${file}"

  warn "Восстанавливаем PostgreSQL из ${file}..."
  gunzip -c "${file}" | docker exec -i restavo_postgres psql -U "${POSTGRES_USER:-restavo}" -d "${POSTGRES_DB:-restavo}"
  docker compose restart app worker
  ok "База данных восстановлена, app и worker перезапущены."
}

fetch_latest_tag() {
  local auth=()
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    auth=(-H "Authorization: token ${GITHUB_TOKEN}")
  fi
  local latest
  latest="$(curl -fsSL "${auth[@]}" "https://api.github.com/repos/${REPO}/releases/latest" 2>/dev/null \
    | grep '"tag_name":' | head -n 1 | sed -E 's/.*"([^"]+)".*/\1/' || true)"
  if [ -z "${latest}" ]; then
    latest="$(curl -fsSL "${auth[@]}" "https://api.github.com/repos/${REPO}/tags?per_page=1" 2>/dev/null \
      | grep '"name":' | head -n 1 | sed -E 's/.*"([^"]+)".*/\1/' || true)"
  fi
  echo "${latest:-main}"
}

cmd_update() {
  load_env
  local target="${1:-}"
  if [ -z "${target}" ]; then
    target="$(fetch_latest_tag)"
    log "Последний релиз на GitHub: ${target}"
  fi
  validate_tag "${target}"

  local prev="${RESTAVO_VERSION:-main}"
  local prev_ref=""
  if [ -d "${INSTALL_DIR}/.git" ]; then
    prev_ref="$(git rev-parse --short HEAD 2>/dev/null || echo "${prev}")"
  fi
  log "Обновление RESTAVO: ${prev} → ${target} (товары, категории, фото и заказы не затрагиваются)"

  # 1. Always create DB backup before updating
  cmd_backup "before_${target}"

  # 2. Source-based install (/opt/restavo_site with .git)
  if [ -d "${INSTALL_DIR}/.git" ]; then
    log "[2/4] Загружаем код версии ${target} из Git..."
    git fetch --all --tags --force
    if [ "${target}" = "latest" ] || [ "${target}" = "main" ]; then
      git checkout main
      git pull origin main
    else
      git checkout --force "${target}"
    fi
    set_env_version "${target}"

    log "[3/4] Пересобираем и перезапускаем app и worker (postgres и uploads не трогаем)..."
    if ! docker compose up -d --build --no-deps app worker; then
      warn "Сборка ${target} завершилась с ошибкой! Выполняем автооткат на ${prev_ref}..."
      git checkout --force "${prev_ref}" || true
      set_env_version "${prev}"
      docker compose up -d --build --no-deps app worker || true
      err "Обновление отменено, восстановлена предыдущая версия ${prev}."
    fi

    [ -f "${INSTALL_DIR}/deploy/restavo.sh" ] && cp "${INSTALL_DIR}/deploy/restavo.sh" /usr/local/bin/restavo && chmod +x /usr/local/bin/restavo || true

    log "[4/4] Проверка здоровья новой версии..."
    if ! wait_for_health 60; then
      warn "Новая версия ${target} не прошла /api/health за 60 сек! Выполняем автооткат на ${prev_ref}..."
      git checkout --force "${prev_ref}" || true
      set_env_version "${prev}"
      docker compose up -d --build --no-deps app worker || true
      err "Выполнен автооткат на ${prev}. Проверьте логи: sudo restavo logs app"
    fi

    ok "RESTAVO успешно обновлён до версии ${target}!"
    echo -e "  Для отката выполните: ${YELLOW}sudo restavo rollback ${prev}${NC}"
    return
  fi

  # GHCR image-based install
  set_env_version "${target}"
  log "[2/4] Скачиваем образ версии ${target}..."
  if ! docker compose pull app worker; then
    warn "Не удалось скачать версию ${target}, возвращаем ${prev}..."
    set_env_version "${prev}"
    err "Обновление отменено."
  fi

  log "[3/4] Перезапускаем app и worker..."
  docker compose up -d --no-deps app worker
  log "[4/4] Проверка здоровья новой версии..."
  if ! wait_for_health 60; then
    warn "Новая версия не прошла проверку! Откатываемся на ${prev}..."
    set_env_version "${prev}"
    docker compose pull app worker || true
    docker compose up -d --no-deps app worker || true
    err "Выполнен автооткат на ${prev}."
  fi
  ok "RESTAVO успешно обновлён до версии ${target}!"
}

cmd_rollback() {
  load_env
  local target="${1:-}"
  if [ -z "${target}" ]; then
    echo "Последние релизы на GitHub:"
    curl -fsSL "https://api.github.com/repos/${REPO}/tags?per_page=8" 2>/dev/null \
      | grep '"name":' | sed -E 's/.*"([^"]+)".*/  - \1/' || true
    err "Укажите тег для отката: sudo restavo rollback v1.0.0"
  fi
  validate_tag "${target}"

  log "Откатываем RESTAVO на версию ${target} (БД и фото сохраняются)..."
  if [ -d "${INSTALL_DIR}/.git" ]; then
    git fetch --all --tags --force
    git checkout --force "${target}"
    set_env_version "${target}"
    docker compose up -d --build --no-deps app worker
  else
    set_env_version "${target}"
    docker compose pull app worker
    docker compose up -d --no-deps app worker
  fi
  wait_for_health 60 || warn "Проверьте логи: sudo restavo logs app"
  ok "Откат на версию ${target} выполнен!"
  echo ""
  echo "Если нужно также откатить базу PostgreSQL, выберите бэкап:"
  ls -1t "${BACKUP_DIR}"/pg_*.sql.gz 2>/dev/null | head -n 5 || echo "  (бэкапов нет)"
  echo "Команда восстановления: sudo restavo restore <путь_к_файлу>"
}

cmd_status() {
  load_env
  echo -e "${BLUE}RESTAVO версия:${NC} ${RESTAVO_VERSION:-latest}"
  docker compose ps
}

cmd_logs() {
  load_env
  local svc="${1:-app}"
  docker compose logs -f --tail=100 "${svc}"
}

show_menu() {
  load_env
  echo ""
  echo -e "${BLUE}=== RESTAVO — Меню управления (${RESTAVO_VERSION:-latest}) ===${NC}"
  echo "  1) Обновить до последней версии (с автобэкапом БД)"
  echo "  2) Обновить / переключиться на конкретный тег (vX.Y.Z)"
  echo "  3) Откатиться на предыдущую версию"
  echo "  4) Создать бэкап PostgreSQL"
  echo "  5) Восстановить бэкап PostgreSQL"
  echo "  6) Статус контейнеров"
  echo "  7) Логи app"
  echo "  0) Выход"
  echo ""
  read -rp "Выберите действие [0-7]: " choice
  case "${choice}" in
    1) cmd_update ;;
    2) read -rp "Введите тег (например v1.1.0): " t; cmd_update "${t}" ;;
    3) read -rp "Введите тег для отката (например v1.0.0): " t; cmd_rollback "${t}" ;;
    4) cmd_backup "manual" ;;
    5)
      ls -1t "${BACKUP_DIR}"/pg_*.sql.gz 2>/dev/null || true
      read -rp "Введите полный путь к файлу бэкапа: " f
      cmd_restore "${f}"
      ;;
    6) cmd_status ;;
    7) cmd_logs app ;;
    0) exit 0 ;;
    *) warn "Неверный выбор" ;;
  esac
}

ACTION="${1:-menu}"
shift || true

case "${ACTION}" in
  update)   require_root "$@"; cmd_update "$@" ;;
  rollback) require_root "$@"; cmd_rollback "$@" ;;
  backup)   require_root "$@"; cmd_backup "$@" ;;
  restore)  require_root "$@"; cmd_restore "$@" ;;
  status)   cmd_status ;;
  logs)     cmd_logs "$@" ;;
  restart)  require_root "$@"; load_env; docker compose restart app worker; ok "Перезапущено." ;;
  menu)     require_root; show_menu ;;
  *)
    echo "Использование: sudo restavo {update [tag]|rollback <tag>|backup|restore <file>|status|logs [svc]|restart}"
    exit 1
    ;;
esac
