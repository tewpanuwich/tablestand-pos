#!/usr/bin/env bash
# Tablestand POS — set up (or update) a server, e.g. Oracle Cloud's Always Free Ubuntu machine.
#
# First time, on the server (as the "ubuntu" user):
#   curl -fsSL https://raw.githubusercontent.com/tewpanuwich/tablestand-pos/main/deploy/oracle-setup.sh | bash -s -- myshop.duckdns.org
#
# To update to the latest code later, run the same command again (or ./deploy/oracle-setup.sh inside the folder).
# Safe to re-run: it never replaces .env, so secrets and the database survive.
set -euo pipefail

DOMAIN="${1:-}"
REPO="https://github.com/tewpanuwich/tablestand-pos.git"
DIR="$HOME/tablestand-pos"

say()  { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m!! %s\033[0m\n' "$*"; }
die()  { printf '\033[1;31mxx %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" -ne 0 ] || die "Run this as your normal user (e.g. ubuntu), not root. It uses sudo where needed."
command -v sudo >/dev/null || die "sudo is needed."

# ---------- 1. Docker ----------
if ! command -v docker >/dev/null; then
  say "Installing Docker"
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER" >/dev/null 2>&1 || true
DOCKER="docker"
docker info >/dev/null 2>&1 || DOCKER="sudo docker" # group membership applies from the next login

# ---------- 2. Firewall inside the machine ----------
# Oracle's Ubuntu images block everything except SSH with iptables, even after you open ports in the Oracle console.
say "Opening ports 80 and 443 in the server's firewall"
for port in 80 443; do
  if ! sudo iptables -C INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT 2>/dev/null; then
    sudo iptables -I INPUT -p tcp -m state --state NEW --dport "$port" -j ACCEPT
  fi
done
if ! sudo iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null; then
  sudo iptables -I INPUT -p udp --dport 443 -j ACCEPT # HTTP/3
fi
if command -v netfilter-persistent >/dev/null; then
  sudo netfilter-persistent save >/dev/null
else
  warn "netfilter-persistent not found: the firewall rules may not survive a reboot. Install it with: sudo apt-get install -y iptables-persistent"
fi

# ---------- 3. Some swap on small machines (building the app needs ~2 GB of memory) ----------
MEM_MB=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$MEM_MB" -lt 3000 ] && ! swapon --show | grep -q /swapfile; then
  say "Adding 2 GB of swap (this machine has ${MEM_MB} MB of memory)"
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile >/dev/null && sudo swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

# ---------- 4. The code ----------
if [ -d "$DIR/.git" ]; then
  say "Updating the code"
  git -C "$DIR" pull --ff-only
else
  say "Downloading the code"
  git clone "$REPO" "$DIR"
fi
cd "$DIR"

# ---------- 5. Settings (.env) — created once, never overwritten ----------
if [ ! -f .env ]; then
  [ -n "$DOMAIN" ] || read -r -p "Domain for this server (e.g. myshop.duckdns.org): " DOMAIN < /dev/tty
  [ -n "$DOMAIN" ] || die "A domain is needed for HTTPS. Re-run with: ... | bash -s -- myshop.duckdns.org"
  say "Creating .env with new random secrets"
  umask 077
  cat > .env <<EOF
# Tablestand settings for this server. Keep a copy somewhere safe (password manager), never commit it.
DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')
# Mixed into every PIN hash. NEVER change it: every PIN would stop working.
PIN_PEPPER=$(openssl rand -base64 48 | tr -d '\n')
EOF
  warn "Back up $DIR/.env now (e.g. cat it once and save it in your password manager). Without PIN_PEPPER, no PIN can be checked."
elif [ -n "$DOMAIN" ] && ! grep -q "^DOMAIN=$DOMAIN\$" .env; then
  warn ".env already exists, so the domain was not changed. Edit $DIR/.env yourself if you need to."
fi

# ---------- 6. Start (or restart with the new code) ----------
say "Building and starting Postgres, the app and Caddy (first time takes a few minutes)"
$DOCKER compose up -d --build
$DOCKER compose --profile tools build admin >/dev/null

say "Waiting for the app"
for _ in $(seq 1 60); do
  if $DOCKER compose exec -T app node -e "fetch('http://127.0.0.1:3000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    ok=1; break
  fi
  sleep 3
done
[ "${ok:-0}" = 1 ] || die "The app didn't become healthy. See: $DOCKER compose logs app"

# ---------- 7. Nightly backup at 03:15 (server time), kept 30 days in $DIR/backups ----------
if ! crontab -l 2>/dev/null | grep -q "deploy/backup.sh"; then
  say "Scheduling a nightly database backup"
  ( crontab -l 2>/dev/null; echo "15 3 * * * cd $DIR && ./deploy/backup.sh >> backup.log 2>&1" ) | crontab -
fi

DOMAIN_NOW=$(grep '^DOMAIN=' .env | cut -d= -f2)
say "Done"
cat <<EOF

  POS:            https://$DOMAIN_NOW
  Admin console:  https://$DOMAIN_NOW/admin

  The first visit can take up to a minute while Caddy gets the HTTPS certificate.
  If it doesn't load: check that $DOMAIN_NOW points to this server's public IP, and that ports 80 and 443
  are open in the Oracle console (Networking → Virtual cloud network → Security list → Ingress rules).

  Next, create your admin account (it prints a password and a 2FA QR code, once):
    cd $DIR && $DOCKER compose run --rm admin create-admin you@example.com "Your name"

EOF
