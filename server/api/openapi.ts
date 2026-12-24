import type { Router } from "express"

/** Contrat OpenAPI 3.1 minimal mais complet pour les routes de Vinora. */
export const openapiDocument = {
  openapi: "3.1.0",
  info: {
    title: "VINORA API",
    version: "0.1.0",
    description: "API privée de gestion de cave à vin. Toutes les routes métier exigent une session Aura (cookie httpOnly).",
  },
  servers: [{ url: "/api" }],
  security: [{ cookieAuth: [] }],
  components: {
    securitySchemes: {
      cookieAuth: { type: "apiKey", in: "cookie", name: "aura_session" },
      bearerAuth: { type: "http", scheme: "bearer" },
    },
    schemas: {
      Error: {
        type: "object",
        required: ["error", "code"],
        properties: { error: { type: "string" }, code: { type: "string" } },
      },
      Wine: {
        type: "object",
        properties: {
          id: { type: "integer" },
          name: { type: "string" },
          domaine: { type: ["string", "null"] },
          vintageYear: { type: ["integer", "null"] },
          color: { type: "string", enum: ["red", "white", "rose", "orange", "other"] },
          quantityAvailable: { type: "integer", minimum: 0 },
          drinkStatus: { type: "string", enum: ["too_young", "mature", "soon", "overdue"] },
        },
      },
      DatasetSession: {
        type: "object",
        properties: {
          id: { type: "integer" },
          storeLabel: { type: ["string", "null"] },
          startedAt: { type: "string" },
          endedAt: { type: ["string", "null"] },
          notes: { type: ["string", "null"] },
          sampleCount: { type: "integer" },
        },
      },
      DatasetSample: {
        type: "object",
        properties: {
          id: { type: "integer" },
          sessionId: { type: "integer" },
          mediaAssetId: { type: "integer" },
          kind: { type: "string", enum: ["shelf", "label", "back_label", "neck", "full_bottle"] },
          ean: { type: ["string", "null"] },
          winery: { type: ["string", "null"] },
          name: { type: ["string", "null"] },
          appellation: { type: ["string", "null"] },
          vintage: { type: ["integer", "null"] },
          color: { type: ["string", "null"], enum: ["RED", "WHITE", "ROSE", "SPARKLING", "SWEET", null] },
          boxes: { type: "array", items: { type: "object" } },
          labelStatus: { type: "string", enum: ["unlabeled", "auto", "confirmed"] },
          quality: { type: ["object", "null"] },
          createdAt: { type: "string" },
        },
      },
    },
  },
  paths: {
    "/auth/register": { post: { summary: "Fermée : création de compte hors ligne uniquement", security: [], responses: { "403": { description: "Inscription refusée" } } } },
    "/auth/login": { post: { summary: "Connexion Aura + OTP", security: [], responses: { "200": { description: "Session" } } } },
    "/dashboard": { get: { summary: "Indicateurs et sections du tableau de bord", responses: { "200": { description: "Résumé réel" } } } },
    "/bottles": {
      get: { summary: "Inventaire paginé", parameters: [
        { name: "q", in: "query", schema: { type: "string" } },
        { name: "color", in: "query", schema: { type: "string" } },
        { name: "drink_status", in: "query", schema: { type: "string" } },
        { name: "sort", in: "query", schema: { type: "string", enum: ["newest", "name", "vintage"] } },
        { name: "cursor", in: "query", schema: { type: "string" } },
        { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } },
      ], responses: { "200": { description: "Page de références" } } },
      post: { summary: "Créer une référence (+ achat initial optionnel). Idempotency-Key optionnel pour la file hors-ligne du mode courses", parameters: [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", minLength: 16, maxLength: 128 } }], responses: { "200": { description: "Référence déjà créée (relecture de la clé)" }, "201": { description: "Référence créée" }, "409": { description: "Clé réutilisée avec une requête différente" } } },
    },
    "/bottles-summary": {
      get: { summary: "Totaux de la cave (bouteilles, références, répartition par couleur et par garde)", responses: { "200": { description: "Résumé" } } },
    },
    "/bottles/by-ean/{ean}": {
      get: { summary: "Vérifier si un EAN est déjà référencé dans la cave (mode courses)", responses: { "200": { description: "Référence existante ou non" }, "400": { description: "EAN invalide" } } },
    },
    "/bottles/{id}": {
      get: { summary: "Fiche détaillée", responses: { "200": { description: "Fiche" }, "404": { description: "Introuvable" } } },
      put: { summary: "Modifier les informations éditables et le prix du dernier achat", responses: { "200": { description: "Fiche mise à jour" }, "409": { description: "Prix sans achat enregistré" } } },
      delete: { summary: "Archiver la référence et solder le stock restant (historique conservé)", responses: { "204": { description: "Archivé" }, "404": { description: "Introuvable" } } },
    },
    "/bottles/{id}/exit": {
      post: { summary: "Sortir des bouteilles de la cave (Idempotency-Key requis)", parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } }], responses: { "201": { description: "Sortie enregistrée" }, "409": { description: "Stock insuffisant" } } },
    },
    "/purchases": {
      get: { summary: "Historique des achats", responses: { "200": { description: "Achats" } } },
      post: { summary: "Ajouter un achat (Idempotency-Key requis)", parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } }], responses: { "201": { description: "Achat créé" } } },
    },
    "/tastings": {
      get: { summary: "Historique des dégustations", responses: { "200": { description: "Dégustations" } } },
      post: { summary: "Déguster (transaction atomique, Idempotency-Key requis)", parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } }], responses: { "201": { description: "Dégustation enregistrée" } } },
    },
    "/spirits": {
      get: { summary: "Spiritueux paginés (recherche, famille, tri)", parameters: [
        { name: "q", in: "query", schema: { type: "string" } },
        { name: "category", in: "query", schema: { type: "string", enum: ["whisky", "rhum", "cognac", "gin", "liqueur", "other"] } },
        { name: "gift", in: "query", schema: { type: "string", enum: ["true", "false"] } },
        { name: "sort", in: "query", schema: { type: "string", enum: ["newest", "name"] } },
        { name: "cursor", in: "query", schema: { type: "string" } },
        { name: "limit", in: "query", schema: { type: "integer", maximum: 100 } },
      ], responses: { "200": { description: "Page de références spiritueuses" } } },
      post: { summary: "Créer une référence spiritueuse (+ stock scellé initial optionnel, repère cadeau)", parameters: [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", minLength: 16, maxLength: 128 } }], responses: { "200": { description: "Référence déjà créée (relecture de la clé)" }, "201": { description: "Référence créée" }, "409": { description: "Clé réutilisée avec une requête différente" } } },
    },
    "/spirits-summary": {
      get: { summary: "Totaux du bar à spiritueux (références, bouteilles scellées et entamées, cadeaux, valeur, familles)", responses: { "200": { description: "Résumé" } } },
    },
    "/spirits/{id}": {
      get: { summary: "Fiche détaillée d’un spiritueux (stock scellé, bouteilles entamées, dégustations)", responses: { "200": { description: "Fiche" }, "404": { description: "Introuvable" } } },
      put: { summary: "Modifier les informations éditables d’un spiritueux, y compris le repère cadeau", responses: { "200": { description: "Fiche mise à jour" }, "404": { description: "Introuvable" } } },
      delete: { summary: "Archiver la référence et solder le stock (historique de dégustation conservé)", responses: { "204": { description: "Archivé" }, "404": { description: "Introuvable" } } },
    },
    "/spirits/{id}/open": {
      post: { summary: "Ouvrir une bouteille scellée à 100 % (Idempotency-Key requis)", parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } }], responses: { "201": { description: "Bouteille ouverte" }, "409": { description: "Aucune bouteille scellée en stock" } } },
    },
    "/spirits/{id}/stock": {
      post: { summary: "Ajouter des bouteilles scellées et mettre à jour le prix (Idempotency-Key requis)", parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } }], responses: { "201": { description: "Stock ajouté" } } },
    },
    "/spirits/{id}/tastings": {
      post: { summary: "Déguster un spiritueux (bouteille entamée ou scellée) et mettre à jour le niveau restant (Idempotency-Key requis)", parameters: [{ name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } }], responses: { "201": { description: "Dégustation enregistrée" }, "409": { description: "Stock insuffisant ou niveau invalide" } } },
    },
    "/stock/adjustments": { post: { summary: "Corriger le stock (motif obligatoire)", responses: { "201": { description: "Correction enregistrée" } } } },
    "/stock/transfers": { post: { summary: "Transférer un lot entre emplacements", responses: { "201": { description: "Transfert enregistré" } } } },
    "/locations": {
      get: { summary: "Arbre des emplacements", responses: { "200": { description: "Emplacements" } } },
      post: { summary: "Créer un emplacement", responses: { "201": { description: "Emplacement créé" } } },
    },
    "/locations/{id}": {
      put: { summary: "Renommer ou déplacer un emplacement", responses: { "200": { description: "Emplacement mis à jour" } } },
      delete: { summary: "Archiver si vide", responses: { "204": { description: "Archivé" }, "409": { description: "Non vide" } } },
    },
    "/alerts": { get: { summary: "Alertes de maturité et de fin de garde", responses: { "200": { description: "Alertes" } } } },
    "/statistics": { get: { summary: "Agrégats financiers et distributions", responses: { "200": { description: "Statistiques" } } } },
    "/recommendations": { post: { summary: "Accord idéal, vins à découvrir et bouteilles disponibles classées par affinité", responses: { "200": { description: "Conseils de dégustation : ideal, discoveries, ranked" } } } },
    "/games/quiz": { get: { summary: "Questions de sommelier générées depuis la cave du propriétaire (avec repli culture général)", responses: { "200": { description: "Deck de questions" } } } },
    "/games/bingo": { get: { summary: "Bingo des cépages : cases cochées par les dégustations enregistrées", responses: { "200": { description: "Grille et progression" } } } },
    "/calendar": { get: { summary: "Frise des fenêtres de garde, année par année", responses: { "200": { description: "Années et événements" } } } },
    "/cellar-health": { get: { summary: "Bilan de santé de la cave (diversité, maturité, profondeur)", responses: { "200": { description: "Score, mention et dimensions" } } } },
    "/friends": { get: { summary: "Caves partagées avec moi, amis ayant accès à la mienne et mes codes actifs", responses: { "200": { description: "Partages et invitations" } } } },
    "/friends/invites": { post: { summary: "Créer un code de partage en lecture seule (5 maximum actifs)", responses: { "201": { description: "Code créé" }, "409": { description: "Limite atteinte" } } } },
    "/friends/invites/{code}": { delete: { summary: "Révoquer un code de partage", responses: { "204": { description: "Révoqué" }, "404": { description: "Introuvable" } } } },
    "/friends/join": { post: { summary: "Accepter un partage avec le code reçu", responses: { "201": { description: "Partage créé" }, "400": { description: "Code invalide ou partage de soi-même" }, "404": { description: "Code inconnu ou révoqué" }, "409": { description: "Déjà partagé" } } } },
    "/friends/{id}/summary": { get: { summary: "Aperçu en lecture seule de la cave d'un ami", responses: { "200": { description: "Résumé" }, "404": { description: "Partage introuvable" } } } },
    "/friends/{id}/bottles/{bottleId}": { get: { summary: "Fiche en lecture seule d'une bouteille de la cave d'un ami", responses: { "200": { description: "Fiche" }, "404": { description: "Introuvable" } } } },
    "/friends/{id}": { delete: { summary: "Révoquer un partage (propriétaire ou invité)", responses: { "204": { description: "Révoqué" }, "404": { description: "Introuvable" } } } },
    "/catalog/barcode-lookup": { post: { summary: "Recherche EAN via Open Food Facts (suggestion non enregistrée)", responses: { "200": { description: "Suggestion" } } } },
    "/catalog/wine-search": { post: { summary: "Recherche d’un vin par nom via grapeminds (suggestions non enregistrées)", responses: { "200": { description: "Candidats" }, "503": { description: "Catalogue non configuré" } } } },
    "/catalog/wine-details": { post: { summary: "Fiche vin et fenêtre de garde via grapeminds (suggestion non enregistrée)", responses: { "200": { description: "Fiche et années de garde" }, "503": { description: "Catalogue non configuré" } } } },
    "/catalog/visual-search/status": { get: { summary: "Disponibilité du modèle visuel, seuil calibré et nombre d'étiquettes indexées (cave + références partagées)", responses: { "200": { description: "Statut de l'index visuel" } } } },
    "/catalog/visual-search": { post: { summary: "Recherche visuelle : index personnel prioritaire puis catalogue partagé anonyme (photo multipart, empreinte locale)", responses: { "200": { description: "Candidats (source personal/shared) et correspondance éventuelle" }, "400": { description: "Image invalide" } } } },
    "/catalog/visual-search/confirm": { post: { summary: "Associer une photo scannée à une référence pour enrichir l'index visuel", parameters: [{ name: "wineId", in: "query", required: true, schema: { type: "integer" } }], responses: { "201": { description: "Empreinte mémorisée" }, "404": { description: "Introuvable" }, "503": { description: "Recherche visuelle indisponible" } } } },
    "/catalog/label-reading": { post: { summary: "Lecture d'étiquette côté serveur (suggestion non enregistrée)", responses: { "200": { description: "Texte et millésime proposés" }, "504": { description: "Lecture impossible" } } } },
    "/wines/identify": {
      post: {
        summary: "Pipeline hybride d'identification et d'enrichissement (EAN, photo d'étiquette Vision/OCR, texte), cache catalogue partagé, IA structurée et règles déterministes",
        requestBody: {
          content: {
            "application/json": { schema: { type: "object", properties: { barcode: { type: "string" }, vintage: { type: ["integer", "null"] }, query: { type: "string" }, image: { type: "string", description: "Photo base64 ou data URL" }, extractOnly: { type: "boolean" }, purchaseDate: { type: "string", format: "date" } } } },
            "multipart/form-data": { schema: { type: "object", properties: { photo: { type: "string", format: "binary" }, barcode: { type: "string" }, vintage: { type: "string" }, query: { type: "string" }, extractOnly: { type: "string" } } } },
          },
        },
        responses: { "200": { description: "Identification, fiche catalogue enrichie et conseils de garde/service" }, "400": { description: "Entrée ou image invalide" } },
      },
    },
    "/settings": {
      get: { summary: "Paramètres de la cave (température de cave, marge avant fin de garde, fuseau)", responses: { "200": { description: "Paramètres" } } },
      put: { summary: "Mettre à jour les paramètres de la cave", responses: { "200": { description: "Paramètres mis à jour" } } },
    },
    "/cellar-config": {
      get: { summary: "Configuration de la cave (type, capacité, étagères, affectations)", responses: { "200": { description: "Configuration" } } },
      put: { summary: "Mettre à jour la configuration de la cave", responses: { "200": { description: "Configuration mise à jour" }, "400": { description: "Données invalides" } } },
    },
    "/onboarding": {
      get: { summary: "État du tutoriel « Premiers pas » (étapes déduites des données réelles)", responses: { "200": { description: "État du tutoriel" } } },
      patch: { summary: "Marquer l’accueil vu, la garde vue, masquer ou relancer le tutoriel", responses: { "200": { description: "État du tutoriel" }, "400": { description: "Données invalides" } } },
    },
    "/onboarding/cellar": {
      post: { summary: "Décrire sa cave depuis le tutoriel : configuration et emplacements « Ma cave » + une étagère par niveau si aucun emplacement n’existe", responses: { "201": { description: "Cave créée et état du tutoriel" }, "400": { description: "Données invalides" } } },
    },
    "/badges/pending": {
      get: { summary: "Badges obtenus mais pas encore annoncés ; au premier appel, la cave existante sert de point de départ", responses: { "200": { description: "Régions (niveau précédent et atteint) et collections à annoncer" } } },
    },
    "/badges/seen": {
      post: { summary: "Marquer des badges comme annoncés, au niveau atteint", responses: { "204": { description: "Badges marqués" }, "400": { description: "Données invalides" } } },
    },
    "/cellar-stock": {
      get: { summary: "Bouteilles réellement en stock, regroupées par couleur", responses: { "200": { description: "Stock par couleur" } } },
    },
    "/media": { post: { summary: "Upload d’étiquette (image réelle, ré-encodée, privée)", responses: { "201": { description: "Ressource créée" } } } },
    "/media/{id}": { get: { summary: "Lire une étiquette privée", responses: { "200": { description: "image/webp" }, "404": { description: "Introuvable" } } } },
    "/dataset/sessions": {
      get: { summary: "Lister les sessions de collecte dataset du propriétaire", responses: { "200": { description: "Sessions" } } },
      post: {
        summary: "Créer une session de collecte dataset (Idempotency-Key optionnel)",
        requestBody: { content: { "application/json": { schema: { type: "object", properties: { storeLabel: { type: ["string", "null"] }, notes: { type: ["string", "null"] } } } } } },
        responses: { "201": { description: "Session créée" }, "200": { description: "Session déjà créée (relecture idempotente)" } },
      },
    },
    "/dataset/sessions/{id}/close": {
      patch: { summary: "Clôturer une session de collecte dataset", responses: { "200": { description: "Session clôturée" }, "404": { description: "Introuvable" } } },
    },
    "/dataset/samples": {
      get: {
        summary: "Lister les échantillons dataset (filtres sessionId, status, kind, limit)",
        responses: { "200": { description: "Échantillons" }, "404": { description: "Session introuvable" } },
      },
    },
    "/dataset/sessions/{sessionId}/samples": {
      post: {
        summary: "Envoyer un échantillon dataset (multipart photo + champs, EXIF supprimé, pré-label auto optionnel, aucun vin créé)",
        parameters: [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", minLength: 16, maxLength: 128 } }],
        requestBody: {
          content: {
            "multipart/form-data": {
              schema: {
                type: "object",
                required: ["photo", "kind"],
                properties: {
                  photo: { type: "string", format: "binary" },
                  kind: { type: "string", enum: ["shelf", "label", "back_label", "neck", "full_bottle"] },
                  ean: { type: "string" },
                  winery: { type: "string" },
                  name: { type: "string" },
                  appellation: { type: "string" },
                  vintage: { type: "string" },
                  color: { type: "string", enum: ["RED", "WHITE", "ROSE", "SPARKLING", "SWEET"] },
                  boxes: { type: "string", description: "JSON des boîtes normalisées" },
                  quality: { type: "string", description: "JSON des métriques de qualité" },
                  autoLabel: { type: "string", enum: ["true", "false"] },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Échantillon créé (labelStatus auto ou unlabeled)" }, "200": { description: "Relecture idempotente" }, "400": { description: "Validation échouée" } },
      },
    },
    "/dataset/samples/{id}": {
      patch: {
        summary: "Corriger un échantillon dataset (champs, boîtes, statut de label)",
        responses: { "200": { description: "Échantillon mis à jour" }, "404": { description: "Introuvable" } },
      },
      delete: { summary: "Supprimer un échantillon et sa photo privée", responses: { "204": { description: "Supprimé" }, "404": { description: "Introuvable" } } },
    },
    "/dataset/samples/{id}/confirm": {
      post: { summary: "Confirmer le label d’un échantillon dataset", responses: { "200": { description: "Échantillon confirmé" }, "404": { description: "Introuvable" } } },
    },
    "/dataset/export": {
      get: {
        summary: "Exporter son dataset en ZIP (manifest.jsonl + images + annotations COCO ou YOLO)",
        parameters: [
          { name: "sessionId", in: "query", schema: { type: "integer" } },
          { name: "status", in: "query", schema: { type: "string", enum: ["all", "unlabeled", "auto", "confirmed"] } },
          { name: "annotations", in: "query", schema: { type: "string", enum: ["coco", "yolo"] } },
          { name: "split", in: "query", schema: { type: "string", enum: ["train", "val", "test"] } },
        ],
        responses: { "200": { description: "Archive ZIP" }, "404": { description: "Session introuvable" } },
      },
    },
    "/notifications/schedule": {
      get: { summary: "Échéances Aura Notify", responses: { "200": { description: "Calendrier" } } },
      post: { summary: "Remplacer les échéances futures", responses: { "200": { description: "Calendrier mis à jour" } } },
    },
    "/push/vapid": { get: { summary: "Clé VAPID publique", security: [], responses: { "200": { description: "Configuration push" } } } },
    "/integrations/orion/summary": { get: { summary: "Résumé de la cave pour Orion (jeton d’intégration)", security: [{ bearerAuth: [] }], responses: { "200": { description: "Nombre de bouteilles et de références" }, "401": { description: "Jeton invalide" } } } },
    "/health": { get: { summary: "Contrôle d’état", security: [], responses: { "200": { description: "OK" } } } },
  },
} as const

/** Send the JSON contract without exposing Swagger UI in production. */
export function registerOpenApi(router: Router, options: { allowDocsUi: boolean } = { allowDocsUi: false }) {
  router.get("/openapi.json", (_req, res) => res.json(openapiDocument))
  if (options.allowDocsUi) {
    router.get("/docs", (_req, res) => {
      res.type("html").send(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>VINORA API</title>
<link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css"></head><body><div id="swagger-ui"></div>
<script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
<script>SwaggerUIBundle({url:'/api/openapi.json',dom_id:'#swagger-ui'});</script></body></html>`)
    })
  }
  return openapiDocument
}
