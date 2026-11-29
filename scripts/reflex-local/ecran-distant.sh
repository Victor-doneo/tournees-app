#!/usr/bin/env bash
# Affiche REFLEX (navigateur du droplet, donc avec son adresse IP autorisée) dans TON navigateur, via un tunnel SSH,
# et ENREGISTRE tes clics (Playwright codegen) : on obtient ainsi le script exact de la déclaration.
# À lancer en root sur le droplet :  sudo bash ecran-distant.sh        (Ctrl+C pour arrêter)
# Rien n'est ouvert sur Internet : l'écran n'écoute que sur le droplet lui-même (localhost), accessible uniquement par le tunnel SSH.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "Lance ce script avec sudo."; exit 1; }
DIR=/opt/superflash-reflex
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
echo "Étape 1/3 : installation des paquets (1 à 2 minutes la première fois)…"
apt-get install -y xvfb x11vnc novnc websockify xterm >/dev/null 2>&1 || { echo "ERREUR : installation des paquets impossible (relance, ou copie-moi le message : apt-get install -y xvfb x11vnc novnc websockify xterm)"; exit 1; }
echo "Paquets installés."
echo "Étape 2/3 : mot de passe de l'écran distant"
read -r -s -p "Choisis un mot de passe (8 caractères minimum, ce n'est PAS celui de REFLEX) puis Entrée : " VP < /dev/tty; echo
x11vnc -storepasswd "$VP" /root/.vnc-reflex >/dev/null 2>&1; unset VP
pkill -f "Xvfb :99" 2>/dev/null || true; pkill -f "x11vnc -display :99" 2>/dev/null || true; pkill -f "websockify.*6080" 2>/dev/null || true
echo "Étape 3/3 : démarrage de l'écran distant…"
Xvfb :99 -screen 0 1600x900x24 >/dev/null 2>&1 &
sleep 2
x11vnc -display :99 -rfbauth /root/.vnc-reflex -localhost -forever -shared -quiet >/dev/null 2>&1 &
websockify --web /usr/share/novnc 127.0.0.1:6080 127.0.0.1:5900 >/dev/null 2>&1 &
sleep 2
rm -f "$DIR/reflex-codegen.js"
cat <<MSG

Écran distant prêt. Sur TON ordinateur, ouvre un terminal (PowerShell sous Windows) et lance :
    ssh -L 6080:localhost:6080 root@ADRESSE_DU_DROPLET
puis ouvre dans ton navigateur :  http://localhost:6080/vnc.html   (mot de passe choisi ci-dessus)
Tu verras le navigateur de REFLEX : connecte-toi (double clic sur la flèche verte) et fais une déclaration comme d'habitude.
Quand tu as fini, ferme la fenêtre du navigateur dans l'écran distant : le script s'arrête et enregistre tes étapes.
MSG
sudo -u superflash env DISPLAY=:99 PLAYWRIGHT_BROWSERS_PATH="$DIR/browsers" HOME="$DIR" "$DIR/node_modules/.bin/playwright" codegen \
  --output "$DIR/reflex-codegen.js" --viewport-size 1600,900 --lang fr-FR https://ereflex.cchezvous.fr/reflex/env/production || true
pkill -f "Xvfb :99" || true; pkill -f "x11vnc -display :99" || true; pkill -f "websockify.*6080" || true
echo; echo "Étapes enregistrées dans $DIR/reflex-codegen.js : affiche-les avec  cat $DIR/reflex-codegen.js  (mot de passe masqué avant envoi !)"
