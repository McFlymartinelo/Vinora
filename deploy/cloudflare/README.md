# Vinora derrière un Cloudflare Tunnel existant (OCI)

Ce compose suit le même modèle qu'ApexGrid : **le tunnel n'est pas dans le
dépôt**. Il est déjà installé sur l'hôte (`cloudflared` en service systemd ou
dans un autre projet) et pointe vers `http://localhost:3000`.

Le port de Vinora est lié à **127.0.0.1 uniquement** : aucun port n'est exposé
sur Internet, la Security List OCI n'a besoin que du port 22 (SSH).

```text
Navigateur --HTTPS--> Cloudflare --tunnel--> cloudflared (sur l'hôte)
                                               |
                                        127.0.0.1:3000
                                               |
                                   vinora (conteneur Docker)
                                   /api + SPA + SQLite + photos + backups
```

## 1. Le tunnel Cloudflare sur l'hôte

Vérifier qu'il existe et qu'il tourne :

```bash
cloudflared tunnel list
sudo systemctl status cloudflared
```

**Tunnel géré localement** (`~/.cloudflared/config.yml` ou
`/etc/cloudflared/config.yml`) — ajouter l'ingress et recharger :

```yaml
tunnel: <UUID-du-tunnel>
credentials-file: /etc/cloudflared/<UUID-du-tunnel>.json

ingress:
  - hostname: cave.martylab.fr
    service: http://localhost:3000
  - service: http_status:404
```

```bash
sudo cloudflared tunnel route dns <UUID-du-tunnel> cave.martylab.fr
sudo systemctl restart cloudflared
```

**Tunnel géré par le dashboard** : dans *Zero Trust → Networks → Tunnels →
 Public Hostname*, ajouter `cave` / `martylab.fr` avec le service
`HTTP://localhost:3000`.

Dans les deux cas, vérifier que le DNS de `cave.martylab.fr` est **proxé**
(nuage orange) : sinon le tunnel n'est pas utilisé.

> Si `cloudflared` tourne dans un **autre conteneur** et non sur l'hôte, la
> cible devient `http://host.docker.internal:3000` (avec
> `--add-host=host.docker.internal:host-gateway`) ou l'IP du bridge Docker.
> Aucun jeton n'est nécessaire dans le `.env` : l'authentification du tunnel
> reste dans la configuration de `cloudflared` sur l'hôte, exactement comme
> dans ApexGrid.

## 2. Serveur OCI

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y ca-certificates curl git ufw
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER" && newgrp docker

# Seul le SSH est ouvert ; 80 et 443 sont gérés par Cloudflare.
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 22/tcp
sudo ufw enable

sudo mkdir -p /srv/vinora && sudo chown "$USER":"$USER" /srv/vinora
git clone https://github.com/McFlymartinelo/Vinora.git /srv/vinora
cd /srv/vinora
cp .env.example .env
nano .env
```

Adapter le chemin si ton dépôt est dans `/srv/docker/Vinora`.

## 3. Variables `.env`

```dotenv
NODE_ENV=production
APP_ORIGIN=https://cave.martylab.fr

# Généré avec :
#   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
AUTH_SECRET=...
# Au moins 16 caractères, privé, jamais envoyé au client :
AUTH_REGISTRATION_CODE=...

# OTP de connexion (expéditeur vérifié dans Resend) :
RESEND_API_KEY=re_...
MAIL_FROM=VINORA <noreply@martylab.fr>

# Push (les trois ensemble) :
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:admin@martylab.fr
```

`APP_ORIGIN` doit être exactement l'origine publique : Vinora compare
l'en-tête `Origin` des mutations à cette valeur (CSRF) et le cookie de session
est `Secure` en production. `AUTH_TRUST_CF_IP=1` est fixé par le compose pour
que le rate limiting utilise `CF-Connecting-IP` (non forgeable, posé par
Cloudflare) au lieu de l'IP de la boucle locale.

## 4. Démarrage

```bash
cd /srv/vinora
docker compose -f deploy/cloudflare/compose.yaml config   # vérification
docker compose -f deploy/cloudflare/compose.yaml up -d --build
docker compose -f deploy/cloudflare/compose.yaml ps
```

Vérifications :

```bash
curl -fsS http://127.0.0.1:3000/api/health          # loopback : OK
curl -fsS https://cave.martylab.fr/api/health      # via le tunnel : OK
```

Le port ne doit **jamais** être lié à `0.0.0.0` : si `ss -lntp | grep 3000`
affiche `0.0.0.0:3000`, le compose n'est pas le bon ou a été modifié.

## 5. Créer le compte propriétaire (une seule fois)

L'inscription HTTP est fermée. Le script compilé tourne dans le conteneur,
sans `tsx` ni terminal interactif :

```bash
cd /srv/vinora
read -rp "Email du propriétaire : " BOOTSTRAP_EMAIL
read -rsp "Mot de passe : " BOOTSTRAP_PASSWORD; echo

docker compose -f deploy/cloudflare/compose.yaml exec -T \
  -e BOOTSTRAP_EMAIL="$BOOTSTRAP_EMAIL" \
  -e BOOTSTRAP_PASSWORD="$BOOTSTRAP_PASSWORD" \
  vinora node dist/server/auth/bootstrap-owner.mjs

unset BOOTSTRAP_EMAIL BOOTSTRAP_PASSWORD
```

Le script est idempotent : le relancer avec le même email affiche
« déjà vérifié ». Si une tentative précédente a créé le compte sans
vérification, relancer avec `-e BOOTSTRAP_OTP=<code du mail>`. Ensuite,
ouvrir `https://cave.martylab.fr` : la connexion envoie un OTP à l'adresse
fournie. Le mot de passe seul ne suffit jamais à se connecter.

## 6. Exploitation

Mise à jour :

```bash
cd /srv/vinora
git pull
docker compose -f deploy/cloudflare/compose.yaml up -d --build
```

Sauvegarde (CLI compilé, exécutable dans le conteneur) :

```bash
docker compose -f deploy/cloudflare/compose.yaml exec vinora \
  node dist/server/backup/backup-service-cli.js
```

Restauration : arrêter le service, puis :

```bash
docker compose -f deploy/cloudflare/compose.yaml stop vinora
docker compose -f deploy/cloudflare/compose.yaml run --rm vinora \
  node dist/server/backup/restore-cli.mjs 2026-03-01T10-00-00-000Z
docker compose -f deploy/cloudflare/compose.yaml up -d vinora
```

Logs :

```bash
docker compose -f deploy/cloudflare/compose.yaml logs -f vinora
```

Un cron hôte peut appeler la commande de sauvegarde quotidiennement ; les
générations sont conservées dans le volume `vinora-backups` selon
`BACKUP_RETENTION` (14 par défaut).

## 7. Dépannage

| Symptôme | Cause probable |
|---|---|
| `502` via Cloudflare, mais `127.0.0.1:3000` répond | ingress du tunnel mal configuré : la cible doit être `http://localhost:3000` |
| `502` et `curl 127.0.0.1:3000` échoue aussi | conteneur arrêté ou port lié à une autre adresse |
| Page blanche / erreur CSP | `APP_ORIGIN` ne correspond pas à `https://cave.martylab.fr` |
| `403 origin_forbidden` sur une action | même cause : l'origine envoyée par le navigateur diffère de `APP_ORIGIN` |
| OTP jamais reçu | expéditeur Resend non vérifié ou `MAIL_FROM` invalide |
| Push inactif | une des trois variables VAPID manquante ; l'app doit être installée (PWA) sur iOS |
| `cloudflared` redémarre en boucle sur l'hôte | problème de tunnel côté Cloudflare, pas de ce dépôt : voir `journalctl -u cloudflared` |

En cas de PWA déjà installée qui affiche une ancienne version : vider les
données du site dans le navigateur, puis recharger.
