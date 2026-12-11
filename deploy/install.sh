#!/usr/bin/env bash
set -euo pipefail

REPO_URL="https://github.com/clubeedg-ship-it/wa-agent.git"
INSTALL_DIR="/opt/wa-agent"
umask 077

while [ "$#" -gt 0 ]; do
  case "$1" in
    --repo)
      REPO_URL="${2:?Missing value for --repo}"
      shift 2
      ;;
    --dir)
      INSTALL_DIR="${2:?Missing value for --dir}"
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this installer as root, for example: curl ... | sudo bash -s -- --repo ..." >&2
  exit 1
fi

if [ -z "${REPO_URL}" ]; then
  echo "Usage: install.sh --repo https://github.com/OWNER/REPO.git [--dir /opt/wa-agent]" >&2
  exit 2
fi

if command -v apt-get >/dev/null 2>&1; then
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl git openssl
fi

if ! command -v docker >/dev/null 2>&1; then
  . /etc/os-release
  case "${ID}" in ubuntu|debian) ;; *) echo 'Automatic Docker installation supports Ubuntu and Debian.' >&2; exit 1 ;; esac
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "https://download.docker.com/linux/${ID}/gpg" -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/%s %s stable\n' "$(dpkg --print-architecture)" "${ID}" "${UBUNTU_CODENAME:-${VERSION_CODENAME}}" > /etc/apt/sources.list.d/docker.list
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
docker compose version >/dev/null
systemctl enable --now docker
docker info >/dev/null

if [ -e "${INSTALL_DIR}/.git" ]; then
  git -C "${INSTALL_DIR}" pull --ff-only
elif [ -e "${INSTALL_DIR}" ]; then
  echo "Install directory already exists and is not a git checkout: ${INSTALL_DIR}" >&2
  exit 1
else
  git clone --depth 1 "${REPO_URL}" "${INSTALL_DIR}"
fi

cd "${INSTALL_DIR}"
install -m 755 deploy/wa-agent /usr/local/bin/wa-agent

if [ ! -f .env ]; then
  if [ ! -f .env.example ]; then
    echo "Missing .env.example in ${INSTALL_DIR}" >&2
    exit 1
  fi

  read_tty() {
    local name="$1"
    local prompt="$2"
    local default="${3:-}"
    local value
    if [ -n "${!name:-}" ]; then
      return
    fi
    if [ -n "${default}" ]; then
      printf '%s [%s]: ' "${prompt}" "${default}" >/dev/tty
    else
      printf '%s: ' "${prompt}" >/dev/tty
    fi
    IFS= read -r value </dev/tty
    if [ -z "${value}" ]; then value="${default}"; fi
    printf -v "${name}" '%s' "${value}"
  }

  random_hex() { openssl rand -hex 32; }
  random_port() { printf '%s' "$((40000 + $(od -An -N2 -tu2 /dev/urandom) % 10000))"; }

  LLM_API_KEY="${LLM_API_KEY:-}"
  BOOKING_LINK="${BOOKING_LINK:-}"
  OWNER_NAME="${OWNER_NAME:-}"
  read_tty LLM_API_KEY 'OpenRouter API key'
  read_tty BOOKING_LINK 'Calendly link (optional)'
  read_tty OWNER_NAME 'Owner name' 'Adevaldo Alves'

  for value in "$LLM_API_KEY" "$BOOKING_LINK" "$OWNER_NAME"; do
    case "$value" in *"'"*|*$'\n'*|*$'\r'*) echo 'Settings must be single-line values without apostrophes.' >&2; exit 1 ;; esac
  done
  if [ -z "$LLM_API_KEY" ]; then echo 'The LLM API key is required.' >&2; exit 1; fi

  WAHA_API_KEY="${WAHA_API_KEY:-$(random_hex)}"
  WAHA_API_KEY_PLAIN="${WAHA_API_KEY_PLAIN:-${WAHA_API_KEY}}"
  WAHA_DASHBOARD_PASSWORD="${WAHA_DASHBOARD_PASSWORD:-$(random_hex)}"
  WAHA_WEBHOOK_TOKEN="${WAHA_WEBHOOK_TOKEN:-$(random_hex)}"
  DASHBOARD_PASSWORD="${DASHBOARD_PASSWORD:-$(random_hex)}"
  WAHA_DASHBOARD_PORT="${WAHA_DASHBOARD_PORT:-$(random_port)}"

  cat > .env <<EOF
LLM_API_KEY='${LLM_API_KEY}'
LLM_BASE_URL=https://openrouter.ai/api/v1
LLM_MODEL=google/gemini-2.5-flash
PORT=8080
WAHA_BASE_URL=http://waha:3000
WAHA_API_KEY=${WAHA_API_KEY}
WAHA_API_KEY_PLAIN=${WAHA_API_KEY_PLAIN}
WAHA_DASHBOARD_USERNAME=admin
WAHA_DASHBOARD_PASSWORD=${WAHA_DASHBOARD_PASSWORD}
WHATSAPP_SWAGGER_USERNAME=admin
WHATSAPP_SWAGGER_PASSWORD=${WAHA_DASHBOARD_PASSWORD}
WAHA_SESSION=default
WAHA_WEBHOOK_TOKEN=${WAHA_WEBHOOK_TOKEN}
WAHA_DASHBOARD_PORT=${WAHA_DASHBOARD_PORT}
WAHA_WEBHOOK_HMAC_KEY=
ALLOW_UNSIGNED_WEBHOOKS=false
WAHA_DASHBOARD_URL=http://127.0.0.1:${WAHA_DASHBOARD_PORT}/dashboard
DASHBOARD_USER=admin
DASHBOARD_PASSWORD=${DASHBOARD_PASSWORD}
OWNER_NAME='${OWNER_NAME}'
TIMEZONE=America/Sao_Paulo
EVENT_FILE=/app/config/event.md
BOOKING_LINK='${BOOKING_LINK}'
OWNER_NOTIFY_URL=
DEBOUNCE_MS=2500
MAX_WAIT_MS=12000
HUMAN_COOLDOWN_MINUTES=360
LOG_LEVEL=warn
EOF
  chmod 600 .env
fi

docker compose up -d --build
bash deploy/setup-waha.sh

PORT="$(grep '^WAHA_DASHBOARD_PORT=' .env | cut -d= -f2-)"
echo
echo "Deployment complete. Dashboard port: ${PORT}"
echo "SSH tunnel: ssh -N -T -o ExitOnForwardFailure=yes -o ForwardAgent=no -L 127.0.0.1:${PORT}:127.0.0.1:${PORT} -L 127.0.0.1:8080:127.0.0.1:8080 user@your-vps"
echo "WAHA QR:  http://127.0.0.1:${PORT}/dashboard"
echo "Agent:    http://127.0.0.1:8080 (user admin; password in ${INSTALL_DIR}/.env DASHBOARD_PASSWORD)"
echo 'Future updates: sudo wa-agent update'
