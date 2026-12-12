# Vinora derrière un Cloudflare Tunnel (OCI)

Ce mode n'expose **aucun port entrant**. `cloudflared` établit une connexion
sortante vers Cloudflare ; l'instance OCI n'a besoin que du port 22 (SSH)
dans sa Security List et dans `ufw`. C'est le mode recommandé par le README
d'ApexGrid pour une PWA qui exige HTTPS (cookies `Secure`, service worker, push).

Architecture :

```text
Navigateur --HTTPS--> Cloudflare (TLS, hostname cave.martylab.fr)
                          |
                    tunnel sortant
                          |
                  cloudflared (conteneur)
                          |  réseau Docker interne "web"
                    vinora:3000
                    /api + SPA + SQLite + photos + backups
```

## 1. Cloudflare

1. Le domaine `martylab.fr` doit être géré par Cloudflare.
2. Créer le tunnel dans **Zero Trust → Networks → Tunnels** et copier son jeton.
3. Dans **Public Hostname** du tunnel :

   | Champ | Valeur |
   |---|---|
   | Subdomain | `cave` |
   | Domain | `martylab.fr` |
   | Service | `HTTP` |
   | URL | `vinora:3000` |

   `vinora` est le nom du service dans le compose, donc la cible est résolue
   par Docker sur le réseau interne — aucun `127.0.0.1`, aucun port publié.
4. Vérifier que l'enregistrement DNS de `cave.martylab.fr` est **proxé**
   (nuage orange). Sinon le tunnel n'est pas utilisé.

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

# Jeton du tunnel Cloudflare Zero Trust :
CLOUDFLARE_TUNNEL_TOKEN=eyJ...
```

`APP_ORIGIN` doit être exactement l'origine publique : Vinora compare
l'en-tête `Origin` des mutations à cette valeur (CSRF) et le cookie de session
est `Secure` en production. `AUTH_TRUST_CF_IP=1` est fixé par le compose pour
que le rate limiting utilise `CF-Connecting-IP` (non forgeable) au lieu de
l'IP du conteneur `cloudflared`.

## 4. Démarrage

```bash
cd /srv/vinora
docker compose -f deploy/cloudflare/compose.yaml config   # vérification
docker compose -f deploy/cloudflare/compose.yaml up -d --build
docker compose -f deploy/cloudflare/compose.yaml ps
```

Vérification en local puis via Internet :

```bash
curl -fsS http://127.0.0.1:3000/api/health    # depuis l'hôte : pas de port publié
docker compose -f deploy/cloudflare/compose.yaml exec vinora \
  node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>console.log(r.status))"
curl -fsS https://cave.martylab.fr/api/health
```

Le premier `curl` échoue normalement : c'est attendu et souhaité.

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

Le script affiche le compte créé. Ensuite, ouvrir
`https://cave.martylab.fr` : la connexion envoie un OTP à l'adresse fournie.
Le mot de passe seul ne suffit jamais à se connecter.

Le script est idempotent : le relancer avec le même email affiche
« déjà vérifié » sans recréer de compte. Si une tentative précédente a créé
le compte sans vérification, relancer avec `-e BOOTSTRAP_OTP=<code du mail>`.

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
docker compose -f deploy/cloudflare/compose.yaml logs -f vinora cloudflared
```

Un cron hôte peut appeler la commande de sauvegarde quotidiennement ; les
générations sont conservées dans le volume `vinora-backups` selon
`BACKUP_RETENTION` (14 par défaut).

## 7. Dépannage

| Symptôme | Cause probable |
|---|---|
| `502` ou « tunnel error » | Public Hostname mal configuré, ou service DNS `vinora:3000` incorrect |
| Page blanche /CSP | `APP_ORIGIN` ne correspond pas à `https://cave.martylab.fr` |
| `403 origin_forbidden` sur une action | même cause : l'origine envoyée par le navigateur diffère de `APP_ORIGIN` |
| OTP jamais reçu | expéditeur Resend non vérifié ou `MAIL_FROM` invalide |
| Push inactif | une des trois variables VAPID manquante ; l'app doit être installée (PWA) sur iOS |
| `cloudflared` redémarre en boucle | `CLOUDFLARE_TUNNEL_TOKEN` absent ou révoqué |

En cas de PWA déjà installée qui affiche une ancienne version : vider les
données du site dans le navigateur, puis recharger.
