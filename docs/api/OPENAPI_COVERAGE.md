# Couverture OpenAPI des routes — 2026-12-14

> **But** : mesurer l'écart entre les handlers Hono réellement exposés par
> l'Edge Function `make-server-2eb02e52` et les chemins décrits dans
> `docs/api/openapi.yaml`, afin d'améliorer la couverture du scan ZAP API.
>
> **Régénérer** : `npm run security:openapi-coverage` (ou `--json`).

## Synthèse

| Indicateur | Valeur |
|---|---:|
| Routes exposées (méthode + chemin) | 197 |
| Routes documentées dans `openapi.yaml` | 28 |
| Routes non documentées | 169 |
| Entrées de la spec sans handler | 0 |

Les 169 routes manquantes ne sont **pas** recopiées dans la spec versionnée :
`scripts/prepare-openapi-staging.mjs` les injecte automatiquement dans
`openapi.staging.yaml` (fichier non commité) sous forme de stubs, pour que le
scan ZAP les teste. `--no-undocumented` permet de revenir au périmètre
strictement documenté.

## Répartition des routes manquantes

| Module | Routes manquantes |
|---|---:|
| `admin` | 38 |
| `rides` | 32 |
| `drivers` | 18 |
| `passengers` | 11 |
| `ejpay` | 9 |
| `fcm` | 9 |
| `backups` | 8 |
| `reservations` | 8 |
| `emergency` | 6 |
| `sms` | 6 |
| `cancellation` | 4 |
| `maps` | 4 |
| `auth` | 3 |
| `config` | 3 |
| `app` | 2 |
| `fix-emails` | 2 |
| `otp` | 2 |
| `purge` | 2 |
| `contact` | 1 |
| `loyalty` | 1 |

## Précautions pour le scan

- Les stubs héritent de `security: bearerAuth` sauf routes publiques connues
  (santé, login, OTP, carte publique, géocodage, webhooks).
- Le scan est authentifié avec `ZAP_AUTH_HEADER` (compte passager staging) :
  les routes admin doivent répondre `401/403`, pas exécuter l'action.
- Certaines routes sont destructives (`/admin/delete-all-users`,
  `/admin/delete-all-drivers`, `/backups/restore-test`, `/purge/*`). Le staging
  doit être jetable et ne contenir aucune donnée réelle.
- Les stubs décrivent uniquement méthode + chemin + réponses génériques ; ils
  ne remplacent pas une documentation de contrat. Les compléter au fil de l'eau
  dans `docs/api/openapi.yaml`.

## Limites

- L'extraction est statique : les routes construites dynamiquement, via
  `app.on(...)` ou des alias non montés, peuvent être ignorées.
- `/google-maps` est un alias de `/maps` et n'est volontairement pas compté
  deux fois.
- Une méthode manquante sur un chemin déjà documenté est signalée mais pas
  injectée automatiquement ; la compléter manuellement dans la spec.
