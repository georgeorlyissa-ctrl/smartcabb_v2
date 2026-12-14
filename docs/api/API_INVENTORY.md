# Inventaire API — SmartCabb Edge Functions

> Version : 2.1.0 — dernière revue : 13 décembre 2026.
> Spécification détaillée : [`openapi.yaml`](./openapi.yaml).
> Toutes les routes sont préfixées par `/functions/v1/make-server-2eb02e52`.

## 1. Groupes de routes

| Groupe | Fichier | Auth | Rate limit | Pagination |
|---|---|---|---|---|
| `/auth` | `auth-routes.ts` | Public (login/signup/OTP), JWT pour le reste | 10 / 15 min par IP + identifiant (login/signup) ; 20/h/IP + 5/h/numéro (check-phone) | — |
| `/rides` | `ride-routes.ts` | JWT pour les courses ; carte `online-drivers` publique et minimisée | Quota création 10 / 15 min ; global configurable (`RATE_LIMIT_GLOBAL_MAX`) | Admin 1 000 max |
| `/drivers` | `driver-routes.ts` | JWT propriétaire/admin ; position exacte après acceptation | Global | — |
| `/reservations` | `reservation-routes.ts` | JWT propriétaire/admin ; admin pour `/admin/*` | 20/h pour `notify-created` | `limit`/`offset` sur admin et `mine` |
| `/cancellation` | `cancellation-routes.ts` | Admin pour `/all`, `/stats`, `DELETE` ; propriétaire pour le reste | Global | `limit`/`offset` sur les listes |
| `/loyalty` | `loyalty-routes.ts` | JWT propriétaire ; admin pour `/admin/stats` | 120/h lecture ; 10/15 min redeem ; 20/15 min apply | Historique limité à 20 entrées |
| `/contact` | `contact-routes.ts` | Public en écriture (10/h/IP) ; admin en lecture | 10/h/IP | `limit`/`offset` sur `/messages` |
| `/fcm` | `fcm-routes.ts` | JWT propriétaire pour l'enregistrement ; admin pour l'envoi/lecture | Global | — |
| `/maps`, `/google-maps` | `google-maps-api.ts` | Public (proxy sans clé exposée) | Global | 25 résultats max |
| `/admin` | `admin-routes.ts` | Admin + 2FA serveur | Global | Selon endpoint (`limit`) |
| `/emergency` | `emergency-routes.ts` | JWT + quotas par utilisateur/IP | 3/10 min par utilisateur ; 10/10 min par IP | — |
| `/ejpay` | `ejpay-routes.ts` | Webhooks signés + JWT | Global | — |
| `/backups` | `backup-routes.ts` | Admin + secret de sauvegarde | Global | — |
| `/config` | `config-routes.ts` | Public en lecture ; admin en écriture | Global | — |
| `/app` | `app-version-routes.ts` | Public | Global | — |

## 2. Routes publiques assumées

| Route | Données exposées | Minimisation |
|---|---|---|
| `GET /health` | état du service | aucune PII |
| `GET /config/get` | tarifs, flags, messages | aucune PII |
| `POST /auth/signup`, `/login`, `/check-phone-exists` | comptes | réponses génériques, quotas |
| `GET /rides/online-drivers` | conducteurs en ligne | nom générique « Chauffeur », position arrondie ~110 m |
| `GET /maps/search`, `/maps/directions` | adresses/itinéraires | aucune clé fournisseur exposée |
| `POST /contact` | formulaire | validation + quota |
| `GET /app/version` | version APK | aucune PII |

## 3. Règles d'autorisation

- `requireUser` : JWT Supabase obligatoire, clé anon refusée.
- `requireAdmin` : rôle admin + session 2FA serveur si `admin2faRequired`.
- `requireOwnerOrAdmin` : l'utilisateur doit être le propriétaire de la ressource.
- `requireAnyOwnerOrAdmin` : participant d'une course (passager, chauffeur) ou admin.
- Les routes de clôture recalculent le montant côté serveur pour un passager.

## 4. Réponses d'erreur

Format stable :

```json
{ "success": false, "error": "Erreur interne du serveur", "requestId": "..." }
```

- Les erreurs 4xx sont explicites et actionnables.
- Les erreurs 5xx sont normalisées par le middleware global : aucun message
  interne, SQL ou stack n'est renvoyé au client.
- Les secrets et clés fournisseur ne figurent jamais dans une réponse.

## 5. Maintenance de l'inventaire

1. Toute nouvelle route doit être ajoutée ici **et** dans `openapi.yaml`.
2. Toute route protégée doit être couverte par `scripts/security-auth-tests.mjs`.
3. Vérifier les écarts avec `npm run security:openapi-coverage` ; le rapport
   courant est dans [`OPENAPI_COVERAGE.md`](./OPENAPI_COVERAGE.md).
4. Revue trimestrielle : voir [`../security/OWASP_REVIEW_PLAN.md`](../security/OWASP_REVIEW_PLAN.md).
