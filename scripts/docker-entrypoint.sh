#!/bin/sh
# Dans l'image, les volumes nommés peuvent avoir appartenu à l'ancien
# utilisateur Alpine (UID différent) après le passage à Debian. On se charge,
# en root au démarrage, de remettre les répertoires persistants au nom de
# l'utilisateur applicatif, puis on abandonne les privilèges.
set -eu

if [ "$(id -u)" = "0" ]; then
  for dir in /data /uploads /backups; do
    mkdir -p "$dir"
    chown -R vinora:vinora "$dir"
  done
  if command -v setpriv >/dev/null 2>&1; then
    exec setpriv --reuid=vinora --regid=vinora --init-groups -- "$@"
  fi
  exec runuser -u vinora -p -- "$@"
fi

exec "$@"
