#!/usr/bin/env bash
# Installe Wordhold sur Debian 12 (conteneur LXC, VM ou machine).
# Usage, depuis le dossier Wordhold copié sur la machine :  sudo bash deploy/install.sh
# Une mise à jour se fait pareil : data/ (records) et .env (la clé) sont conservés.
set -euo pipefail

APP_DIR=/opt/wordhold
APP_USER=wordhold
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

if [ "$(id -u)" -ne 0 ]; then echo "Lance-moi avec sudo."; exit 1; fi

echo "==> Paquets de base"
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg rsync tzdata >/dev/null

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  echo "==> Node.js 22"
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update -qq && apt-get install -y -qq nodejs >/dev/null
fi
echo "    node $(node -v)"

echo "==> Utilisateur $APP_USER"
id "$APP_USER" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"

echo "==> Copie dans $APP_DIR (data/ et .env existants conservés)"
mkdir -p "$APP_DIR"
# Seulement ce qui sert au serveur : pas les sources de l'écran, l'aperçu, les outils ni les tests
rsync -a --delete \
  --exclude node_modules --exclude .git --exclude 'data/' --exclude '.env' \
  --exclude client-src --exclude preview --exclude tools --exclude test --exclude assets \
  "$SRC_DIR"/ "$APP_DIR"/
mkdir -p "$APP_DIR/data"
[ -f "$APP_DIR/.env" ] || cp "$SRC_DIR/.env" "$APP_DIR/.env" 2>/dev/null || cp "$APP_DIR/.env.example" "$APP_DIR/.env"
chmod 600 "$APP_DIR/.env"
if ! grep -qE '^WORDBOMB_KEY=.+' "$APP_DIR/.env"; then
  echo
  echo "  !! La clé du bot manque : mets-la dans $APP_DIR/.env (WORDBOMB_KEY=...) puis : systemctl restart wordhold"
  echo
fi

echo "==> Dépendances"
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund >/dev/null 2>&1 || npm install --omit=dev --no-audit --no-fund >/dev/null
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
chmod 0750 "$APP_DIR"

echo "==> Service systemd"
install -m 0644 "$APP_DIR/deploy/wordhold.service" /etc/systemd/system/wordhold.service
systemctl daemon-reload
systemctl enable wordhold >/dev/null
systemctl restart wordhold

echo
echo "C'est installé. Commandes utiles :"
echo "  journalctl -u wordhold -f          voir ce qu'il fait en direct"
echo "  systemctl restart wordhold         le relancer"
echo "  systemctl status wordhold          son état"
echo "  nano $APP_DIR/.env                 la clé et les réglages (puis relancer)"
echo "  sudo bash deploy/install.sh        mettre à jour depuis un nouveau dossier"
