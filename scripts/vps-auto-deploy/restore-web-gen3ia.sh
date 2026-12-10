#!/bin/bash
# =====================================================================
# Gen3ia — Restauration du SERVEUR WEB production (vhost nginx + TLS).
#
# À exécuter en root depuis la console du fournisseur (spaceship.com) :
#
#   curl -fsSL https://raw.githubusercontent.com/missock237-spec/gen3ia/main/scripts/vps-auto-deploy/restore-web-gen3ia.sh | bash
#
# Contexte (2026-12-10) : le VPS répond sur :443 mais sert le certificat
# d'un AUTRE site (buyersmarkt.com) — le vhost gen3ia.online a disparu de
# nginx et l'app (pm2 gen3ia :3000) est à terre. Ce script :
#   1. vérifie/nginx, node, pm2 (installe ce qui manque) ;
#   2. neutralise les éventuels anciens vhosts gen3ia (server_name match) ;
#   3. crée le vhost HTTP gen3ia.online (ACME + proxy :3000) ;
#   4. obtient le certificat Let's Encrypt (certbot certonly — ne touche
#      PAS aux autres vhosts) ;
#   5. écrit le vhost HTTPS final (TLS + proxy + politique de cache du
#      dépôt : gen3ia-cache.conf — version.json jamais caché) ;
#   6. relance/bootstrappe le process pm2 « gen3ia » ;
#   7. vérifie et AFFICHE L'IP PUBLIQUE du VPS (pour corriger le DNS).
#
# ⚠️ DNS : gen3ia.online doit pointer UNIQUEMENT vers ce VPS. Si l'IP de
# parking du registrar (66.29.148.39) figure encore dans la réponse DNS,
# Let's Encrypt peut échouer → corriger le DNS puis RELANCER ce script
# (idempotent).
#
# Ne modifie PAS les autres vhosts nginx (ex. buyersmarkt.com).
# Journal : /var/log/gen3ia-web.log
# =====================================================================
set -u
export PATH="$PATH:/usr/local/bin:/usr/bin:/usr/sbin:/sbin:/usr/lib/node_modules/pm2/bin"
DOMAIN=gen3ia.online
WWW=www.gen3ia.online
MAIL=missock237@gmail.com
VHOST=/etc/nginx/sites-available/gen3ia.online.conf
VHOST_LINK=/etc/nginx/sites-enabled/gen3ia.online.conf
LOG=/var/log/gen3ia-web.log
mkdir -p /var/log /var/www/html
exec > >(tee -a "$LOG") 2>&1

ok(){ echo "  OK  $*"; }; warn(){ echo "  !!  $*"; }; err(){ echo "  XX  $*"; }

echo "==============================================================="
echo " Gen3ia — restauration serveur web — $(date -u '+%F %T UTC')"
echo "==============================================================="
[ "$(id -u)" = "0" ] || { err "à exécuter en root"; exit 1; }

# ---------- 1. Prérequis ----------
echo "--- 1/7 Prérequis (nginx, node, pm2) ---"
if ! command -v nginx >/dev/null 2>&1; then
  apt-get update -qq && apt-get install -y -qq nginx && ok "nginx installé" || { err "installation nginx impossible"; exit 1; }
else ok "nginx présent ($(nginx -v 2>&1 | sed 's|.*/||'))"; fi
if ! command -v node >/dev/null 2>&1; then
  warn "node absent — installation Node.js 22 (NodeSource)"
  apt-get update -qq && apt-get install -y -qq curl ca-certificates
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null 2>&1 && apt-get install -y -qq nodejs \
    && ok "node $(node -v) installé" || err "installation node impossible (l'app ne démarrera pas)"
else ok "node présent ($(node -v 2>/dev/null))"; fi
if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2 >/dev/null 2>&1 && ok "pm2 installé" || err "installation pm2 impossible"
else ok "pm2 présent"; fi

# ---------- 2. Purge des anciens vhosts gen3ia ----------
echo "--- 2/7 Anciens vhosts gen3ia ---"
PURGE=0
for f in /etc/nginx/sites-enabled/* /etc/nginx/conf.d/*.conf; do
  [ -f "$f" ] || continue
  case "$f" in "$VHOST_LINK") continue ;; esac
  if grep -qsE "server_name[^;]*${DOMAIN}" "$f"; then
    rm -f "$f" && PURGE=1 && ok "ancien vhost gén3ia retiré : $f"
  fi
done
[ "$PURGE" = "0" ] && ok "aucun ancien vhost gen3ia en conflit"

# ---------- 3. Vhost HTTP (ACME + proxy) ----------
echo "--- 3/7 Vhost HTTP (ACME + proxy :3000) ---"
cat > "$VHOST" <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name gen3ia.online www.gen3ia.online;

    location /.well-known/acme-challenge/ { root /var/www/html; default_type "text/plain"; }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
    }
}
EOF
ln -sf "$VHOST" "$VHOST_LINK"
if nginx -t 2>&1; then systemctl reload nginx && ok "vhost HTTP actif (reload nginx)"; else err "nginx -t a échoué — vhost HTTP non activé"; exit 1; fi

# ---------- 4. Diagnostic DNS + certificat TLS ----------
echo "--- 4/7 DNS + certificat Let's Encrypt ---"
IPS=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ')
echo "  DNS $DOMAIN résout vers : ${IPS:-aucune}"
if printf '%s' "$IPS" | grep -q "66.29.148.39"; then
  warn "l'IP de PARKING 66.29.148.39 est encore servie par le DNS —"
  warn "supprimez cet enregistrement A chez votre registrar (zone ns19/ns20.lwsdns.com),"
  warn "puis RELANCEZ ce script : Let's Encrypt risque d'échouer tant que le DNS est pollué."
fi
if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  ok "certificat déjà présent (/etc/letsencrypt/live/$DOMAIN)"
else
  if ! command -v certbot >/dev/null 2>&1; then
    apt-get update -qq && apt-get install -y -qq certbot python3-certbot-nginx >/dev/null 2>&1 \
      && ok "certbot installé" || warn "certbot indisponible — TLS en attente (relancer après installation)"
  fi
  if command -v certbot >/dev/null 2>&1; then
    certbot certonly --nginx -d "$DOMAIN" -d "$WWW" --non-interactive --agree-tos -m "$MAIL" --keep-until-expiring \
      && ok "certificat émis pour $DOMAIN + $WWW" \
      || { certbot certonly --nginx -d "$DOMAIN" --non-interactive --agree-tos -m "$MAIL" --keep-until-expiring \
             && ok "certificat émis pour $DOMAIN (apex seul)" \
             || err "émission du certificat ÉCHOUÉE — vérifier le DNS (parking ?) puis relancer ce script"; }
  fi
fi

# ---------- 5. Vhost HTTPS final (TLS + cache du dépôt) ----------
echo "--- 5/7 Vhost HTTPS final ---"
if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  cat > "$VHOST" <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name gen3ia.online www.gen3ia.online;
    location /.well-known/acme-challenge/ { root /var/www/html; default_type "text/plain"; }
    location / { return 301 https://gen3ia.online$request_uri; }
}
server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name gen3ia.online www.gen3ia.online;

    ssl_certificate /etc/letsencrypt/live/gen3ia.online/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/gen3ia.online/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    # politique de cache du dépôt (infra/deploy/nginx/gen3ia-cache.conf) :
    # assets hashés = cache long immutable ; version.json & html/json = jamais cachés
    location ^~ /_next/static/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_hide_header Cache-Control;
        add_header Cache-Control "public, max-age=31536000, immutable";
        add_header X-Content-Type-Options "nosniff" always;
    }
    location = /version.json {
        proxy_pass http://127.0.0.1:3000;
        proxy_hide_header Cache-Control;
        add_header Cache-Control "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0";
        expires off;
        add_header X-Content-Type-Options "nosniff" always;
    }
    location ~* \.(html|json)$ {
        proxy_pass http://127.0.0.1:3000;
        proxy_hide_header Cache-Control;
        add_header Cache-Control "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0";
        expires off;
        add_header X-Content-Type-Options "nosniff" always;
    }
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 300s;
    }
}
EOF
  if nginx -t 2>&1; then systemctl reload nginx && ok "vhost HTTPS actif (TLS + cache)"; else err "nginx -t a échoué sur le vhost HTTPS"; exit 1; fi
else
  warn "pas de certificat — le vhost reste en HTTP uniquement (relancer après correction DNS)"
fi

# ---------- 6. Process pm2 « gen3ia » ----------
echo "--- 6/7 App pm2 « gen3ia » ---"
if [ -d /opt/gen3ia ]; then
  P=$(pm2 pid gen3ia 2>/dev/null | tr -d '[:space:]')
  if [ -n "$P" ] && [ "$P" != "0" ]; then
    ok "app déjà lancée (pid $P) — restart de contrôle"
    pm2 restart gen3ia --update-env >/dev/null 2>&1 && pm2 save >/dev/null 2>&1
  else
    (cd /opt/gen3ia && PORT=3000 NODE_ENV=production pm2 start npm --name gen3ia -- start) \
      && ok "app démarrée (pm2 gen3ia, :3000)" && pm2 save >/dev/null 2>&1 \
      || err "démarrage app impossible — vérifier /opt/gen3ia et pm2 logs gen3ia"
  fi
else
  warn "/opt/gen3ia absent — l'app sera installée par le poller/CD (fix-definitif-vps.sh) puis relancer ce script"
fi

# ---------- 7. Vérification + IP publique ----------
echo "--- 7/7 Vérification ---"
sleep 3
HEALTH=$(curl -fsS -m 8 http://127.0.0.1:3000/api/health 2>/dev/null | head -c 120)
[ -n "$HEALTH" ] && ok "app locale : $HEALTH" || warn "app locale :3000 injoignable (le CD/fix-definitif doit d'abord livrer l'app)"
if [ -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  EXT=$(curl -fsS -m 10 "https://$DOMAIN/version.json" 2>/dev/null | head -c 200)
  [ -n "$EXT" ] && ok "HTTPS public : $EXT" || warn "HTTPS public pas encore prêt (DNS ou app)"
fi
IP_PUB=$(curl -4 -fsS -m 8 https://api.ipify.org 2>/dev/null || curl -4 -fsS -m 8 ifconfig.me 2>/dev/null || echo "?")
echo
echo "  ==============================================================="
echo "  IP PUBLIQUE de ce VPS : $IP_PUB"
echo "  → l'enregistrement A de gen3ia.online doit pointer UNIQUEMENT vers"
echo "    $IP_PUB (supprimer 66.29.148.39 dans la zone DNS)."
echo "  Vérif externe : curl -s https://gen3ia.online/version.json"
echo "  Journal : /var/log/gen3ia-web.log — script idempotent, relançable."
echo "  ==============================================================="
