# Correspondance OWASP — SmartCabb

> Référence : **ASVS 4.0.3** (chapitres V1-V14), **OWASP API Security Top 10 (2023)**,
> **MASVS 2023** (application Android). Niveau visé : **ASVS L1** (puis L2 progressivement).
> Dernière mise à jour : 13 décembre 2026 (P1/P2 OWASP : rate limit, CORS, pagination, confidentialité carte, OpenAPI, tests CI, ZAP actif).

## 1. OWASP ASVS

| Chapitre | Sujet | État | Constat |
|---|---|---|---|
| V1 | Architecture, menace | 🟡 | modèle décrit dans `SECURITY.md` ; pas de diagramme de flux |
| V2 | Authentification | ✅ | mot de passe 8+ (maj/min/chiffre), 2FA admin, OTP SMS, anti-bruteforce |
| V3 | Session | ✅ | JWT 1 h, refresh rotation, session 2FA serveur 12 h, inactivité 30 min |
| V4 | Contrôle d'accès | ✅ | gardes centralisées (`auth-guard.ts`), RLS, propriétaire de ressource |
| V5 | Validation des entrées | 🟡 | validation des formats clés + quotas ; schémas non systématiques sur chaque route |
| V6 | Cryptographie | ✅ | TLS, AES-GCM pour les backups (optionnel), aucun algorithme maison |
| V7 | Erreurs et logs | ✅ | erreurs génériques + `requestId`, journal d'audit, purge 90 j |
| V8 | Protection des données | 🟡 | PII minimisées, profils publics assainis ; durées de conservation à formaliser |
| V9 | Communication | ✅ | HTTPS partout, HSTS, pas de trafic en clair (Android 1.9+) |
| V10 | Code malveillant | ✅ | dépendances auditées, pas de script tiers, CSP sans CDN |
| V11 | Logique métier | 🟡 | commissions et flux vérifiés côté serveur ; limites par utilisateur à généraliser |
| V12 | Fichiers et ressources | ✅ | types MIME, taille (2 Mo) et signature binaire des photos |
| V13 | API et services web | ✅ | CORS restreint, auth par route, quotas, webhooks signés |
| V14 | Configuration | ✅ | secrets hors dépôt, en-têtes de sécurité, CSP, CI de vérification |

## 2. OWASP API Security Top 10 (2023)

| Risque | État | Mitigation |
|---|---|---|
| API1 — Broken Object Level Authorization | ✅ | gardes propriétaire/admin sur réservations, annulations, contact, fidélité, FCM, incidents et positions ; tests A/B dans `scripts/security-auth-tests.mjs` (CI) |
| API2 — Broken Authentication | ✅ | JWT Supabase, clé anon refusée sur les routes sensibles, FCM lié à la session, politique de mot de passe renforcée, quotas login/signup/check-phone |
| API3 — Broken Object Property Level Authorization | ✅ | profils publics minimaux, champs privilégiés supprimés, carte publique sans nom réel ni position précise (arrondie ~110 m) |
| API4 — Unrestricted Resource Consumption | 🟡 | quotas SMS/OTP/SOS/course/réservations/fidélité/contact/check-phone ; pagination `limit`/`offset` ; rate limit global disponible via `RATE_LIMIT_GLOBAL_MAX` (désactivé par défaut à cause du CGNAT) |
| API5 — Broken Function Level Authorization | ✅ | middleware admin + gardes sur les fonctions admin hors `/admin` ; clôture et balayage réservés aux rôles autorisés |
| API6 — Unrestricted Access to Sensitive Business Flows | ✅ | course 10/15 min ; réservations, fidélité et push liés au propriétaire ; quotas dédiés |
| API7 — Server Side Request Forgery | ✅ | aucune URL fournie par l'utilisateur n'est appelée côté serveur (sauf fournisseurs fixés) |
| API8 — Security Misconfiguration | 🟡 | CORS limité aux domaines SmartCabb + previews du projet, erreurs 500 normalisées, secrets externalisés ; restriction de la clé Google Maps encore manuelle |
| API9 — Improper Inventory Management | 🟡 | inventaire versionné `docs/api/API_INVENTORY.md` + `openapi.yaml`, tests CI ; à maintenir à chaque route |
| API10 — Unsafe Consumption of APIs | ✅ | webhooks signés (Ejpay, SMS), montants vérifiés |

## 3. OWASP MASVS (Android)

| Catégorie | État | Détail |
|---|---|---|
| MASVS-STORAGE | ✅ | `allowBackup=false` (1.9+), pas de fichier sensible en clair, jeton en `localStorage` WebView |
| MASVS-CRYPTO | ✅ | primitives de la plateforme (TLS, Keystore via WebView) |
| MASVS-AUTH | ✅ | authentification déléguée au serveur, 2FA admin |
| MASVS-NETWORK | ✅ | `cleartext=false`, HTTPS obligatoire ; pinning non implémenté |
| MASVS-PLATFORM | ✅ | activité non exportée hors launcher, permissions minimales |
| MASVS-CODE | 🟡 | build release minifié, pas de code natif maison ; analyse statique via CodeQL |
| MASVS-RESILIENCE | 🟡 | signature release, R8 ; pas d'anti-tamper dédié |
| MASVS-PRIVACY | 🟡 | minimisation, permissions justifiées ; durées de conservation à documenter |

## 4. Comment utiliser ce document

- Pour un **client entreprise** : c'est la preuve qu'un référentiel reconnu a été
  parcouru, avec les écarts assumés et leur justification.
- Pour un **auditeur** : chaque ligne renvoie à un document ou un fichier de code.
- Pour **nous** : à relire à chaque évolution majeure (nouvelle route, nouveau service,
  changement de fournisseur). Les cases 🟡 sont les prochains chantiers.
