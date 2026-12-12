# Vinora derrière le tunnel Cloudflare existant (OCI)

## 1. Situation réelle sur ton serveur

Tu as déjà un tunnel **dashboard-managed** nommé `OCI_martylab` dans Cloudflare
*Networks → Tunnels*, avec des routes pour `drivly.`, `matchday.`, `martyvtc.`,
`casarenous.`, `apexgrid.` et `vinora.martylab.fr`. Ce tunnel n'est **pas**
installé sur l'hôte : `cloudflared` n'existe ni en binaire ni en service
systemd. Il tourne dans un conteneur Docker, sur le même réseau que les autres
apps — c'est pourquoi les destinations sont des noms de conteneurs
(`apex-grid-app-1:3000`, etc.).

Conséquences :

- **Ne pas installer `cloudflared` sur l'hôte**, ne pas mettre de token dans le `.env`.
- L'origine publique est **`https://vinora.martylab.fr`** (pas `cave.martylab.fr`).
  `APP_ORIGIN` doit correspondre exactement, sinon les mutations renvoient
  `403 origin_forbidden`.
- La route Cloudflare pointe vers `http://vinora-app-1:3000`. Le compose
  fournit cet alias réseau, donc **aucune modification dans le dashboard
  n'est nécessaire** si le réseau partagé est le bon.

```text
Navigateur --HTTPS--> Cloudflare (vinora.martylab.fr)
                          |  tunnel OCI_martylab
                    cloudflared (conteneur)
                          |  réseau Docker "proxy"
                    vinora-app-1:3000  (alias du conteneur vinora)
                          |
                    /api + SPA + SQLite + photos + backups
```

## 2. Vérifier le réseau partagé

Avant de lancer le compose :

```bash
docker ps --format 'table {{.Names}}\t{{.Networks}}\t{{.Status}}' | grep -iE 'cloudflare|tunnel'
docker network ls
docker network inspect proxy --format '{{range .Containers}}{{.Name}} {{end}}'
```

Sur ton instance, `docker network ls` montre qu'il n'existe pas de réseau
`proxy` : `cloudflared` est attaché à `apex-grid_default` (et au bridge).
C'est donc ce réseau qui est déclaré dans `networks.proxy.name` du compose :
c'est le seul endroit d'où `cloudflared` peut résoudre l'alias
`vinora-app-1`. Si ton organisation change, modifier cette ligne
(l'interpolation `${...}` ne lit pas le `.env` racine, donc un
`PROXY_NETWORK` dans le `.env` serait ignoré).

Si le conteneur `cloudflared` n'était sur aucun réseau commun, l'attacher à
celui déclaré dans le compose :

```bash
docker network connect apex-grid_default cloudflared
```

## 3. Serveur OCI

Le dépôt est déjà cloné dans `/srv/docker/Vinora`. Corriger la propriété si
`sudo` a créé des fichiers en root :

```bash
sudo chown -R ubuntu:ubuntu /srv/docker/Vinora
cd /srv/docker/Vinora
git pull
cp .env.example .env
nano .env
```

## 4. Variables `.env`

```dotenv
NODE_ENV=production
# APP_ORIGIN est fixé dans le compose (voir §2) : inutile ici.

# Généré avec :
#   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
AUTH_SECRET=...
# Au moins 16 caractères, privé, jamais envoyé au client :
AUTH_REGISTRATION_CODE=...

# OTP de connexion : Brevo (expéditeur vérifié), prioritaire sur Resend :
BREVO_API_KEY=...
BREVO_SENDER_EMAIL=noreply@martylab.fr
BREVO_SENDER_NAME=VINORA

# Push (les trois ensemble) :
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
VAPID_SUBJECT=mailto:admin@martylab.fr
```

`AUTH_TRUST_CF_IP=1` est fixé par le compose : le rate limiting utilise
`CF-Connecting-IP` (posé par Cloudflare, non forgeable) au lieu de l'IP du
conteneur tunnel. C'est l'équivalent du `TRUST_PROXY_HEADERS=0` d'ApexGrid.

## 5. Démarrage

```bash
cd /srv/docker/Vinora
docker compose -f deploy/cloudflare/compose.yaml config   # vérification
docker compose -f deploy/cloudflare/compose.yaml up -d --build
docker compose -f deploy/cloudflare/compose.yaml ps
```

Aucun port n'est publié sur l'hôte (volontairement) : les contrôles se font
depuis le conteneur et via Internet :

```bash
docker compose -f deploy/cloudflare/compose.yaml exec vinora \
  node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>console.log(r.status))"
curl -fsS https://vinora.martylab.fr/api/health
```

Si le second échoue, vérifier d'abord la route du tunnel dans Cloudflare
(`vinora.martylab.fr` → `http://vinora-app-1:3000`) et les logs du conteneur
`cloudflared`.

## 6. Créer le compte propriétaire (une seule fois)

L'inscription HTTP est fermée. Le script compilé tourne dans le conteneur,
sans `tsx` ni terminal interactif :

```bash
cd /srv/docker/Vinora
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
vérification, relancer avec `-e BOOTSTRAP_OTP=<code du mail>`. Ensuite, ouvrir
`https://vinora.martylab.fr` : la connexion envoie un OTP à l'adresse fournie.
Le mot de passe seul ne suffit jamais à se connecter.

## 7. Exploitation

Mise à jour :

```bash
cd /srv/docker/Vinora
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

## 8. Dépannage

| Symptôme | Cause probable |
|---|---|
| `502` via Cloudflare | route du tunnel : la destination doit être `http://vinora-app-1:3000`, et le conteneur doit être sur le même réseau que `cloudflared` |
| `403 origin_forbidden` sur une action | `APP_ORIGIN` ne correspond pas à `https://vinora.martylab.fr` |
| Page blanche / CSP | même cause, ou cache PWA : vider les données du site puis recharger |
| OTP jamais reçu | expéditeur Brevo/Resend non vérifié ou clé API invalide |
| Push inactif | une des trois variables VAPID manquante ; l'app doit être installée (PWA) sur iOS |
| `network proxy: not found` au démarrage | modifier `networks.proxy.name` dans le compose avec le vrai nom du réseau partagé |

En cas de PWA déjà installée qui affiche une ancienne version : vider les
données du site dans le navigateur, puis recharger.
