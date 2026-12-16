# Revue OWASP — plan trimestriel

> Référence : OWASP API Security Top 10 (2023), ASVS 4.0.3, MASVS.
> Dernière revue : 13 décembre 2026. Prochaine revue : **mars 2027**.

## 1. Calendrier

| Échéance | Action | Responsable |
|---|---|---|
| Chaque `push` sur `main` | CI : types, build, `npm audit --omit=dev`, tests d'autorisation (`scripts/security-auth-tests.mjs`), recherche de secrets | CI |
| Chaque lundi 04:00 UTC | ZAP baseline passif sur `https://www.smartcabb.com` | GitHub Actions |
| Chaque trimestre (mars, juin, septembre, décembre) | Revue OWASP API Top 10 + mise à jour de `OWASP_MAPPING.md` et `docs/api/API_INVENTORY.md` | Sécurité / lead technique |
| Avant chaque release majeure | Scan ZAP actif sur **staging** avec un compte de test | Sécurité |
| Après chaque incident | Post-mortem + ajout d'un test de non-régression | Sécurité |

## 2. Checklist de revue trimestrielle

### API1 — Broken Object Level Authorization
- [ ] Toutes les routes `/:id` vérifient le propriétaire (`requireOwnerOrAdmin`).
- [ ] Les listes admin ne sont accessibles qu'à `requireAdmin`.
- [ ] Les tests A/B de `security-auth-tests.mjs` passent avec deux comptes réels.

### API2 — Broken Authentication
- [ ] Aucune route sensible n'accepte la clé anon.
- [ ] Politique de mot de passe serveur (8+, lettre + chiffre).
- [ ] Rate limit login/signup/check-phone/OTP actif.
- [ ] Sessions expirées refusées ; 2FA admin active.

### API3 — Broken Object Property Level Authorization
- [ ] Aucun champ privilégié (`role`, `balance`, `isAdmin`) accepté depuis le client.
- [ ] Les réponses publiques sont minimisées (pas de PII, positions arrondies).
- [ ] Les profils complets ne sont renvoyés qu'aux propriétaires/admin.

### API4 — Unrestricted Resource Consumption
- [ ] Rate limit global activé si le trafic le permet (`RATE_LIMIT_GLOBAL_MAX` ; désactivé par défaut pour le CGNAT).
- [ ] Quotas création de course, OTP, SMS, SOS, contact, fidélité.
- [ ] Pagination `limit`/`offset` sur les listes admin et utilisateur.
- [ ] Taille des corps limitée (messages, photos).

### API5 — Broken Function Level Authorization
- [ ] Les routes admin hors `/admin` utilisent `requireAdmin`.
- [ ] Les actions de clôture/annulation vérifient le rôle et la propriété.
- [ ] Le balayage anti-fraude est admin-only.

### API6 — Sensitive Business Flows
- [ ] Création de course limitée (10 / 15 min).
- [ ] Réservations et acomptes liés au propriétaire.
- [ ] Fidélité : redeem/apply limités au passager propriétaire.
- [ ] Incidents/SOS liés à la course et au rôle.

### API7 — SSRF
- [ ] Aucune URL utilisateur n'est appelée côté serveur.
- [ ] Les fournisseurs (Google, OSM, EJ Pay, EJ SMS) sont fixes.

### API8 — Security Misconfiguration
- [ ] CORS limité aux domaines SmartCabb + previews du projet.
- [ ] En-têtes de sécurité et CSP actifs.
- [ ] Endpoints de debug/status protégés ou supprimés.
- [ ] Secrets uniquement dans Supabase/Vercel, jamais dans le dépôt.

### API9 — Inventory Management
- [ ] `docs/api/openapi.yaml` à jour.
- [ ] `docs/api/API_INVENTORY.md` à jour.
- [ ] Écarts code/spec suivis avec `npm run security:openapi-coverage`
  (voir `docs/api/OPENAPI_COVERAGE.md`).
- [ ] Aucune route fantôme ou version obsolète.

### API10 — Unsafe Consumption of APIs
- [ ] Webhooks EJ Pay/EJ SMS signés HMAC et horodatage vérifié.
- [ ] Réponses fournisseurs validées avant usage.
- [ ] Aucun secret fournisseur renvoyé au client.

## 3. Scan ZAP actif (staging)

- Workflow web : `.github/workflows/dast-active.yml` (déclenchement manuel).
- Workflow API : `.github/workflows/dast-active-api.yml` (OpenAPI, staging).
- Checklist d'infrastructure : `docs/security/STAGING_SETUP.md`.
- Cible : URL de staging, **jamais** la production.
- Authentification : secret `ZAP_AUTH_HEADER` (valeur complète `Bearer …`).
- La spec OpenAPI est régénérée pour le staging par
  `scripts/prepare-openapi-staging.mjs` : le serveur de production est remplacé
  par `api_target`, et le workflow refuse toute URL de production.
- Les routes détectées dans le code mais absentes de `openapi.yaml` sont
  injectées en stubs pour élargir la couverture : 197 routes exposées,
  28 documentées, 169 stubs au 2026-12-14 (voir
  `docs/api/OPENAPI_COVERAGE.md`). `--no-undocumented` limite le scan aux
  routes documentées.
- Rapports : artifacts GitHub `zap-active-report` et `zap-api-active-report`.
- Les alertes High/Critical doivent être corrigées avant la release suivante.
- **Résultat scan API du 2026-12-15** : 0 High, 0 Medium, 4 Low externes
  (cookie Cloudflare `__cf_bm`, CORP corrigé, content-type passerelle),
  5 Info. Détail et risques acceptés : `docs/security/ZAP_API_SCAN_2026-12-15.md`.
- **Scan web du 2026-12-15/16** : 1er scan 0 High / 5 Medium / 1 Low ;
  3e scan après corrections **0 High / 3 Medium / 0 Low** (CSP inline React
  accepté, CORS statique Vercel et Proxy Disclosure externes). Détail :
  `docs/security/ZAP_WEB_SCAN_2026-12-15.md`.

## 4. Comptes de test

Les secrets CI suivants sont optionnels ; s'ils sont absents, les tests A/B sont
ignorés mais les tests non authentifiés restent bloquants :

- `TEST_PASSENGER_A_EMAIL`, `TEST_PASSENGER_A_PASSWORD` ;
- `TEST_PASSENGER_B_EMAIL`, `TEST_PASSENGER_B_PASSWORD`.

Le script se connecte à Supabase Auth à chaque exécution : aucun token à
renouveler manuellement, et les IDs sont dérivés de la session.

Pour tester le staging, définir aussi :

- variable `TEST_API_BASE` = base de l'Edge Function staging ;
- variable `TEST_SUPABASE_URL` = URL du projet Supabase staging ;
- secret `TEST_SUPABASE_ANON_KEY` = clé anon staging.

Les anciens secrets `TEST_PASSENGER_*_TOKEN` / `_ID` restent supportés en local
pour un diagnostic ponctuel, mais ne sont plus utilisés par le CI : les tokens
expirent (~1 h).

Ne jamais commiter ces valeurs. Les comptes doivent être créés sur staging ou
avec des numéros dédiés, puis révoqués après la campagne. Le script
`npm run security:cleanup-test-accounts` (dry-run par défaut) supprime les
comptes Auth ciblés ; voir `docs/security/STAGING_SETUP.md` §13.
