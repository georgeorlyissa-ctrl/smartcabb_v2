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
- [ ] Aucune route fantôme ou version obsolète.

### API10 — Unsafe Consumption of APIs
- [ ] Webhooks EJ Pay/EJ SMS signés HMAC et horodatage vérifié.
- [ ] Réponses fournisseurs validées avant usage.
- [ ] Aucun secret fournisseur renvoyé au client.

## 3. Scan ZAP actif (staging)

- Workflow : `.github/workflows/dast-active.yml` (déclenchement manuel).
- Cible : URL de staging, **jamais** la production.
- Authentification : secret `ZAP_AUTH_HEADER` (valeur complète `Bearer …`).
- Rapport : artifact GitHub `zap-active-report`.
- Les alertes High/Critical doivent être corrigées avant la release suivante.

## 4. Comptes de test

Les secrets CI suivants sont optionnels ; s'ils sont absents, les tests A/B sont
ignorés mais les tests non authentifiés restent bloquants :

- `TEST_PASSENGER_A_TOKEN`, `TEST_PASSENGER_B_TOKEN` ;
- `TEST_PASSENGER_A_ID`, `TEST_PASSENGER_B_ID`.

Ne jamais commiter ces valeurs. Les comptes doivent être créés sur staging ou
avec des numéros dédiés, puis révoqués après la campagne.
