#!/bin/bash
# =====================================================================
# Gen3ia — RÉPARATION COMPLÈTE en UNE commande console (2026-12-10).
#
#   curl -fsSL https://raw.githubusercontent.com/missock237-spec/gen3ia/main/scripts/vps-auto-deploy/reparation-complete-vps.sh | bash
#
# Enchaîne, SANS qu'une étape en bloque une autre :
#   1. clé publique du CD → /root/.ssh/authorized_keys (canal SSH GitHub) ;
#   2. fix-definitif-vps.sh : déblocage SSH entrant + poller pull + app ;
#   3. restore-web-gen3ia.sh : vhost nginx gen3ia.online + TLS + relance app ;
#   4. diagnostic final compact (à recopier en cas d'échec).
# Idempotent : réexécutable sans risque.
# Journal complet : /var/log/gen3ia-reparation.log
# =====================================================================
set -u
REPO=missock237-spec/gen3ia
BASE=https://raw.githubusercontent.com/$REPO/main/scripts/vps-auto-deploy
PUBURL=https://raw.githubusercontent.com/$REPO/main/infra/deploy/vps_deploy.pub
MARKER='cd-gen3ia@runner-2026-12-10'
exec > >(tee -a /var/log/gen3ia-reparation.log) 2>&1

echo "==============================================================="
echo " Gen3ia — réparation complète — $(date -u '+%F %T UTC')"
echo "==============================================================="
if [ "$(id -u)" != "0" ]; then echo "  XX  à exécuter en root (console fournisseur)"; exit 1; fi

echo "--- 1/4 Clé publique du CD ---"
mkdir -p /root/.ssh; chmod 700 /root/.ssh
touch /root/.ssh/authorized_keys; chmod 600 /root/.ssh/authorized_keys
if grep -qF "$MARKER" /root/.ssh/authorized_keys; then
  echo "  OK  clé CD déjà présente"
else
  curl -fsSL -m 30 "$PUBURL" >> /root/.ssh/authorized_keys \
    && echo "  OK  clé CD ajoutée (authorized_keys)" \
    || echo "  !!  clé CD NON ajoutée (HTTPS sortant ?)"
fi

echo "--- 2/4 Déblocage SSH + poller + app (fix-definitif) ---"
curl -fsSL -m 60 "$BASE/fix-definitif-vps.sh" | bash
echo "  (fix-definitif terminé code $?)"

echo "--- 3/4 Vhost nginx + TLS (restore-web) ---"
curl -fsSL -m 60 "$BASE/restore-web-gen3ia.sh" | bash
echo "  (restore-web terminé code $?)"

echo "--- 4/4 Diagnostic final compact ---"
echo "  hôte : $(hostname) | IP publique : $(curl -4 -fsS -m 8 https://api.ipify.org 2>/dev/null || echo '?')"
SSHD=$(systemctl is-active ssh 2>/dev/null || systemctl is-active sshd 2>/dev/null || echo INACTIF)
echo "  sshd            : $SSHD"
ss -tlnp 2>/dev/null | grep -E 'sshd|(:|\]:)22[0-9]{0,3}\b' | head -4 || echo "  écoute 22/22022 : AUCUNE — sshd arrêté ou autre port"
UFW=$(ufw status 2>/dev/null | head -1 || true)
echo "  ufw             : ${UFW:-absent}"
echo "  ports CDN/HTTP  : $(ss -tlnp 2>/dev/null | grep -E '(:|\]):(80|443)\b' | grep -c LISTEN) en écoute (80/443)"
APP=$(curl -fsS -m 6 http://127.0.0.1:3000/version.json 2>/dev/null | head -c 160)
echo "  app :3000       : ${APP:-MUETTE (le poller doit d'abord livrer)}"
VH=$(curl -kfsS -m 8 -H "Host: gen3ia.online" https://127.0.0.1/version.json 2>/dev/null | head -c 160)
echo "  vhost local     : ${VH:-MUET}"
echo
echo "  Vérification depuis l'extérieur : curl -s https://gen3ia.online/version.json"
echo "  Si sshd est actif mais 22022 reste barré de l'extérieur : ouvrir 22022/tcp"
echo "  dans le pare-feu du PANNEAU fournisseur (spaceship.com), pas seulement ufw."
echo "==============================================================="
