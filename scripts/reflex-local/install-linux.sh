#!/usr/bin/env bash
# Installation de l'extraction REFLEX sur un serveur Linux (Ubuntu/Debian) à adresse IP fixe.
# À lancer en root, une seule fois :
#   curl -fsSL https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/reflex-local/install-linux.sh | sudo bash
# Relançable sans risque (met à jour l'installation, conserve la configuration existante).
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Lancez ce script avec sudo."; exit 1; }

DIR=/opt/superflash-reflex
USER_SVC=superflash

echo "== Paquets et fuseau horaire (Europe/Paris) =="
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates cron tzdata
timedatectl set-timezone Europe/Paris 2>/dev/null || ln -sf /usr/share/zoneinfo/Europe/Paris /etc/localtime

echo "== Node.js 22 =="
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "== Utilisateur et dossier =="
id "$USER_SVC" >/dev/null 2>&1 || useradd -r -m -d "$DIR" -s /usr/sbin/nologin "$USER_SVC"
mkdir -p "$DIR"
chown -R "$USER_SVC":"$USER_SVC" "$DIR"

echo "== Playwright + Chromium =="
cd "$DIR"
sudo -u "$USER_SVC" bash -c "cd $DIR && [ -f package.json ] || npm init -y >/dev/null; npm i playwright@1.49.0 @supabase/supabase-js@2 2>&1 | tail -2"
PLAYWRIGHT_BROWSERS_PATH="$DIR/browsers" "$DIR/node_modules/.bin/playwright" install --with-deps chromium
chown -R "$USER_SVC":"$USER_SVC" "$DIR"

echo "== Configuration (secrets) =="
if [ ! -f "$DIR/.env" ]; then
  ask() { local v; read -r -p "$1" v < /dev/tty; echo "$v"; }
  asks() { local v; read -r -s -p "$1" v < /dev/tty; echo >&2; echo "$v"; }
  RU=$(ask "Identifiant REFLEX : ")
  RP=$(asks "Mot de passe REFLEX (saisie masquée) : ")
  SU=$(ask "Adresse du projet Supabase (https://xxxx.supabase.co) : ")
  SK=$(asks "Clé service_role Supabase (saisie masquée) : ")
  cat > "$DIR/.env" <<ENV
REFLEX_USER=$RU
REFLEX_PASSWORD=$RP
SUPABASE_URL=$SU
SUPABASE_SERVICE_ROLE_KEY=$SK
PLAYWRIGHT_BROWSERS_PATH=$DIR/browsers
ENV
  chown "$USER_SVC":"$USER_SVC" "$DIR/.env"; chmod 600 "$DIR/.env"
else
  echo "Fichier .env déjà présent : conservé."
fi

echo "== Script de lancement et planning =="
cat > "$DIR/run-reflex.sh" <<'RUN'
#!/usr/bin/env bash
# Récupère la dernière version du script puis l'exécute (un seul lancement à la fois)
cd /opt/superflash-reflex
exec 9>.lock; flock -n 9 || { echo "$(date '+%F %T') déjà en cours"; exit 0; }
echo "=== $(date '+%F %T') ==="
curl -fsSL https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/reflex-receptions.mjs -o reflex-receptions.mjs || echo "téléchargement du script impossible : version précédente utilisée"
node --env-file=.env reflex-receptions.mjs
RUN
chmod +x "$DIR/run-reflex.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-reflex.sh"
# Groupages : n° de réception et manquants lus dans REFLEX (lecture seule), même verrou que le script ci-dessus (un seul navigateur à la fois)
cat > "$DIR/run-groupages.sh" <<'RUN2'
#!/usr/bin/env bash
cd /opt/superflash-reflex
exec 9>.lock; flock -w 170 9 || { echo "$(date '+%F %T') verrou occupé (attente dépassée)"; exit 0; }
echo "=== groupages $(date '+%F %T') ==="
curl -fsSL https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/reflex-groupages.mjs -o reflex-groupages.mjs || echo "téléchargement du script impossible : version précédente utilisée"
node --env-file=.env reflex-groupages.mjs
RUN2
chmod +x "$DIR/run-groupages.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-groupages.sh"
# Kizeo : déclaration « 04 - Envoi CMR » des groupages dont la partie REFLEX est faite. Ne traite QUE les lignes sur lesquelles le bouton « Déclarer » a été cliqué
cat > "$DIR/run-kizeo.sh" <<'RUN3'
#!/usr/bin/env bash
cd /opt/superflash-reflex
exec 9>.lock; flock -w 170 9 || { echo "$(date '+%F %T') verrou occupé (attente dépassée)"; exit 0; }
echo "=== kizeo $(date '+%F %T') ==="
curl -fsSL "https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/kizeo-declarer.mjs?t=$(date +%s)" -o kizeo-declarer.mjs || echo "téléchargement du script impossible : version précédente utilisée"
node --env-file=.env kizeo-declarer.mjs
RUN3
chmod +x "$DIR/run-kizeo.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-kizeo.sh"
# Kizeo : « 1 - Demande d'ETA » des groupages dont le bouton « Demande d'ETA » a été cliqué (envoyée à 10h30 pile, voir kizeo-eta.mjs)
cat > "$DIR/run-eta.sh" <<'RUN4'
#!/usr/bin/env bash
cd /opt/superflash-reflex
exec 9>.lock; flock -w 170 9 || { echo "$(date '+%F %T') verrou occupé (attente dépassée)"; exit 0; }
echo "=== eta $(date '+%F %T') ==="
curl -fsSL "https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/kizeo-eta.mjs?t=$(date +%s)" -o kizeo-eta.mjs || echo "téléchargement du script impossible : version précédente utilisée"
node --env-file=.env kizeo-eta.mjs
RUN4
chmod +x "$DIR/run-eta.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-eta.sh"
# Stock REFLEX : un relevé par soir (Gestion des GEI), enregistré dans l'onglet Stock (voir reflex-stock.mjs)
cat > "$DIR/run-stock.sh" <<'RUN7'
#!/usr/bin/env bash
cd /opt/superflash-reflex
exec 9>.lock; flock -w 120 9 || { echo "$(date '+%F %T') verrou occupé (attente dépassée)"; exit 0; }
curl -fsSL "https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/reflex-stock.mjs?t=$(date +%s)" -o reflex-stock.mjs || echo "téléchargement du script impossible : version précédente utilisée"
node --env-file=.env reflex-stock.mjs
RUN7
chmod +x "$DIR/run-stock.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-stock.sh"
# File de tâches : exécute les demandes inscrites dans la table robot_jobs (voir robot-runner.mjs), liste fixe de scripts
cat > "$DIR/run-jobs.sh" <<'RUN9'
#!/usr/bin/env bash
cd /opt/superflash-reflex
exec 9>.lock; flock -n 9 || exit 0
# le programme est mis à jour au plus une fois par heure (l'API GitHub limite les appels sans identification)
if [ ! -f robot-runner.mjs ] || [ -n "$(find robot-runner.mjs -mmin +60)" ]; then
  curl -fsSL -H "Accept: application/vnd.github.raw" "https://api.github.com/repos/Victor-doneo/tournees-app/contents/scripts/robot-runner.mjs?ref=main" -o robot-runner.mjs.new && mv robot-runner.mjs.new robot-runner.mjs || echo "téléchargement de robot-runner impossible : version précédente utilisée"
fi
node --env-file=.env robot-runner.mjs
RUN9
chmod +x "$DIR/run-jobs.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-jobs.sh"
# REFLEX : complète chaque soir les lignes de manquants (2e réception du même groupage sans date) avec les dates transporteur du groupage (voir reflex-lignes-manquants.mjs)
# Écriture réelle seulement si REFLEX_COMPLETE_WRITE=1 dans le .env ; sinon essai à blanc.
cat > "$DIR/run-manquants.sh" <<'RUN8'
#!/usr/bin/env bash
cd /opt/superflash-reflex
exec 9>.lock; flock -w 900 9 || { echo "$(date '+%F %T') verrou occupé (attente dépassée)"; exit 0; }
echo "=== manquants $(date '+%F %T') ==="
curl -fsSL "https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/reflex-lignes-manquants.mjs?t=$(date +%s)" -o reflex-lignes-manquants.mjs || echo "téléchargement du script impossible : version précédente utilisée"
node --env-file=.env reflex-lignes-manquants.mjs
RUN8
chmod +x "$DIR/run-manquants.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-manquants.sh"
# Urbantz : lecture des retours (toutes les 20 min, 10h-23h) et des heures (10h-15h), en doublon fiable des workflows GitHub (retardés/sautés par GitHub). Même verrou ; les scripts sont idempotents.
for J in retours import; do
cat > "$DIR/run-urbantz-$J.sh" <<RUN5
#!/usr/bin/env bash
cd /opt/superflash-reflex
exec 9>.lock; flock -w 280 9 || { echo "\$(date '+%F %T') verrou occupé (attente dépassée)"; exit 0; }
echo "=== urbantz-$J \$(date '+%F %T') ==="
curl -fsSL "https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/urbantz-$J.mjs?t=\$(date +%s)" -o urbantz-$J.mjs || echo "téléchargement du script impossible : version précédente utilisée"
node --env-file=.env urbantz-$J.mjs
RUN5
chmod +x "$DIR/run-urbantz-$J.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-urbantz-$J.sh"
done
# « MAJ Urbantz » (bouton de Colis non rapatriés) : toutes les 2 min, si des demandes sont en attente, on lance une lecture Urbantz
cat > "$DIR/run-urbantz-maj.sh" <<'RUN6'
#!/usr/bin/env bash
cd /opt/superflash-reflex
exec 8>.maj.lock; flock -n 8 || exit 0
curl -fsSL "https://raw.githubusercontent.com/Victor-doneo/tournees-app/main/scripts/urbantz-recheck-pending.mjs?t=$(date +%s)" -o urbantz-recheck-pending.mjs || true
node --env-file=.env urbantz-recheck-pending.mjs || exit 0
echo "=== maj-urbantz $(date '+%F %T') : demandes en attente ==="
/opt/superflash-reflex/run-urbantz-retours.sh
RUN6
chmod +x "$DIR/run-urbantz-maj.sh"; chown "$USER_SVC":"$USER_SVC" "$DIR/run-urbantz-maj.sh"
touch /var/log/superflash-reflex.log; chown "$USER_SVC":"$USER_SVC" /var/log/superflash-reflex.log

# Toutes les 5 min de 7h à 20h (heure de Paris), du lundi au samedi : le script s'arrête aussitôt s'il n'y a rien à traiter,
# donc les nouveaux colis LCR sont repris quelques minutes après leur apparition dans l'application
cat > /etc/cron.d/superflash-reflex <<CRON
SHELL=/bin/bash
*/5 7-19 * * 1-6 $USER_SVC $DIR/run-reflex.sh >> /var/log/superflash-reflex.log 2>&1
1-59/3 7-19 * * 1-6 $USER_SVC $DIR/run-groupages.sh >> /var/log/superflash-reflex.log 2>&1
2-59/3 7-19 * * 1-6 $USER_SVC $DIR/run-kizeo.sh >> /var/log/superflash-reflex.log 2>&1
30,33 10 * * 1-6 $USER_SVC $DIR/run-eta.sh >> /var/log/superflash-reflex.log 2>&1
7,27,47 10-22 * * 1-6 $USER_SVC $DIR/run-urbantz-retours.sh >> /var/log/superflash-reflex.log 2>&1
0 23 * * 1-6 $USER_SVC $DIR/run-urbantz-retours.sh >> /var/log/superflash-reflex.log 2>&1
12,42 10-14 * * 1-6 $USER_SVC $DIR/run-urbantz-import.sh >> /var/log/superflash-reflex.log 2>&1
*/2 10-20 * * 1-6 $USER_SVC $DIR/run-urbantz-maj.sh >> /var/log/superflash-reflex.log 2>&1
*/3 6-23 * * 1-6 $USER_SVC $DIR/run-stock.sh >> /var/log/superflash-reflex.log 2>&1
* * * * * $USER_SVC $DIR/run-jobs.sh >> /var/log/superflash-reflex.log 2>&1
40 20 * * * $USER_SVC $DIR/run-manquants.sh >> /var/log/superflash-reflex.log 2>&1
CRON
chmod 644 /etc/cron.d/superflash-reflex
cat > /etc/logrotate.d/superflash-reflex <<LR
/var/log/superflash-reflex.log { weekly rotate 4 compress missingok notifempty copytruncate }
LR
systemctl enable --now cron >/dev/null 2>&1 || service cron start || true

echo
echo "=============================================================="
echo " Installation terminée."
echo " ADRESSE IP DE SORTIE DU SERVEUR (à faire autoriser dans REFLEX) :"
echo "   $(curl -fsS https://api.ipify.org || echo 'inconnue')"
echo " Test manuel (après autorisation de l'IP) :"
echo "   sudo -u $USER_SVC $DIR/run-reflex.sh"
echo " Journal : tail -f /var/log/superflash-reflex.log"
echo "=============================================================="
