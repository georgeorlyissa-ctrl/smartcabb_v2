# Environnement de staging — checklist et configuration

> **But** : disposer d'un environnement isolé pour les tests d'intégration, les
> comptes A/B et les scans DAST (OWASP ZAP actif), sans jamais toucher aux
> données de production.
>
> **Règle d'or** : un scan actif ne doit **jamais** viser
> `www.smartcabb.com`, `smartcabb.com` ou le projet Supabase de production
> `zaerjqchzqmcxqblkfkg`. Les workflows `dast-active.yml` et
> `dast-active-api.yml` refusent ces cibles, mais la vigilance reste humaine.

---

## 1. Vue d'ensemble

```
┌─────────────────────────┐        ┌──────────────────────────────┐
│ Vercel staging          │        │ Supabase staging             │
│ staging.smartcabb.com   │───────▶│ <ref-staging>.supabase.co    │
│ VITE_SUPABASE_* staging │        │ Edge Function + DB séparées  │
└─────────────────────────┘        └──────────────────────────────┘
            ▲                                   ▲
            │                                   │
      ZAP full scan                      ZAP API scan
      (dast-active.yml)                  (dast-active-api.yml)
```

Le staging doit être **isolé** :

- projet Supabase distinct (base, Auth, Storage, Edge Functions) ;
- projet Vercel (ou branche dédiée) avec les variables `VITE_*` du staging ;
- fournisseurs SMS / paiement en mode test ou désactivés ;
- données jetables, aucun client réel.

---

## 2. Prérequis

- Accès administrateur au projet Supabase de production (pour dupliquer le schéma).
- Accès au dashboard Vercel et au DNS de `smartcabb.com`.
- CLI Supabase installée (`supabase --version`).
- Un numéro de téléphone dédié pour chaque compte de test (A et B).
- Un budget / quota Google Maps séparé pour le staging (recommandé).

---

## 3. Étape 1 — Créer le projet Supabase staging

1. Supabase Dashboard → **New project**.
2. Noter :
   - **Project ref** (`<ref-staging>`) ;
   - **URL** `https://<ref-staging>.supabase.co` ;
   - **anon key** ;
   - **service_role key** (ne jamais la mettre dans le frontend).
3. Dans le **SQL Editor** du projet staging, exécuter
   `supabase/staging/00_bootstrap_core.sql` : il crée les tables historiques
   `kv_store_2eb02e52` et `profiles` (absentes des migrations, car créées
   directement en production) avant les policies RLS.
4. Appliquer les migrations du dépôt (`supabase/migrations/*.sql`) :
   - **Option SQL Editor (recommandée sur Windows)** : exécuter
     `supabase/staging/02_schema_migrations.sql`, copie consolidée des
     migrations (sans le cron de production) ;
   - **Option CLI** :
     ```bash
     supabase link --project-ref <ref-staging>
     supabase db push
     ```
     Puis re-lier la production si nécessaire :
     ```bash
     supabase link --project-ref zaerjqchzqmcxqblkfkg
     ```
5. Exécuter `supabase/staging/01_after_migrations.sql` : la migration
   `20260611000000_setup_scheduled_rides.sql` crée un cron qui pointe vers
   **la production** avec un secret placeholder. Le script supprime tout cron
   référencant `zaerjqchzqmcxqblkfkg` ou nommé `process-scheduled-rides`.
   (Sans objet si l'option SQL Editor consolidée a été utilisée, mais le
   script reste une vérification utile.)
6. Vérifier que les tables `kv_store_2eb02e52`, `profiles`, `scheduled_rides`
   et `emergency_alerts` existent.
7. **Ne pas appliquer** `supabase/setup-backups-cron.sql` ni
   `supabase/setup-scheduled-rides-cron.sql` sur le staging : ces scripts
   contiennent des URL/secrets de production.

> ⚠️ Ne jamais pointer la CLI sur la production pour un `db push` de test.
> Vérifier le project ref affiché avant chaque commande.

---

## 4. Étape 2 — Déployer l'Edge Function

Depuis la racine du dépôt :

```bash
supabase functions deploy make-server-2eb02e52 \
  --project-ref <ref-staging> \
  --use-api \
  --no-verify-jwt
```

Sous PowerShell, mettre la commande sur une seule ligne (les `\` de continuation
sont propres à Bash) :

```powershell
supabase functions deploy make-server-2eb02e52 --project-ref <ref-staging> --use-api --no-verify-jwt
```

`--no-verify-jwt` est volontaire : la fonction vérifie elle-même les JWT
Supabase et applique ses gardes (`requireUser`, `requireAdmin`, etc.).

### Secrets Edge Functions (staging)

Supabase Dashboard → **Project Settings → Edge Functions → Secrets**, ou CLI :

| Secret | Valeur staging |
|---|---|
| `ADMIN_CREATION_SECRET` | secret différent de la production |
| `ADMIN_2FA_EMAIL` | boîte email de test |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | boîte test / Mailtrap |
| `EJSMS_CLIENT_ID`, `EJSMS_CLIENT_SECRET`, `EJSMS_SENDER` | compte test ou désactivé |
| `EJSMS_WEBHOOK_SECRET` | secret de test |
| `EJSMS_SCOPE`, `EJSMS_TOKEN_URL`, `EJSMS_API_BASE`, `EJSMS_CALLBACK_URL` | optionnels |
| `FIREBASE_PROJECT_ID`, `FIREBASE_SERVICE_ACCOUNT_JSON` | projet Firebase staging (ou projet test) |
| `EJPAY_CLIENT_ID`, `EJPAY_CLIENT_SECRET`, `EJPAY_WEBHOOK_SECRET` | mode test |
| `GOOGLE_MAPS_API_KEY` | clé navigateur **staging** (restreinte par referrer) |
| `GOOGLE_MAPS_SERVER_API_KEY` | clé serveur **staging** (API restreintes, quotas) |
| `ALLOWED_CORS_ORIGINS` | `https://staging.smartcabb.com` |
| `RATE_LIMIT_GLOBAL_MAX` | optionnel (laisser vide si CGNAT) |

Ne jamais réutiliser les secrets de production, surtout `ADMIN_CREATION_SECRET`,
les secrets SMTP/SMS et les clés Google.

---

## 5. Étape 3 — Déployer le frontend staging

### Option recommandée : projet Vercel séparé

1. Vercel → **Add New Project** → importer le même dépôt GitHub.
2. Branche de production du projet : `main` ou une branche `staging` dédiée.
3. Variables d'environnement (Production + Preview) :

| Variable | Valeur |
|---|---|
| `VITE_SUPABASE_PROJECT_ID` | `<ref-staging>` |
| `VITE_SUPABASE_ANON_KEY` | anon key staging |
| `VITE_FIREBASE_API_KEY` | Firebase staging |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase staging |
| `VITE_FIREBASE_PROJECT_ID` | Firebase staging |
| `VITE_FIREBASE_STORAGE_BUCKET` | Firebase staging |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase staging |
| `VITE_FIREBASE_APP_ID` | Firebase staging |
| `VITE_FIREBASE_MEASUREMENT_ID` | Firebase staging |
| `VITE_FIREBASE_VAPID_KEY` | Firebase staging |
| `VITE_GOOGLE_PLACES_API_KEY` | clé navigateur staging (si utilisée) |

4. Ajouter le domaine `staging.smartcabb.com` (CNAME vers Vercel).
5. **Désactiver Vercel Deployment Protection** pour ce domaine, sinon ZAP
   recevra une page de login au lieu de l'application. À défaut, utiliser un
   protection bypass token et l'ajouter aux workflows.
6. Vérifier que le build ne contient aucune clé de production :

   ```bash
   curl -s https://staging.smartcabb.com/ | grep -o 'assets/index-[^"]*\.js'
   ```

   puis rechercher `zaerjqchzqmcxqblkfkg` dans le bundle : il ne doit pas
   apparaître.

### Option alternative : branche `staging` dans le projet Vercel existant

Possible, mais les variables « Preview » s'appliquent à toutes les previews.
Il faut donc soit utiliser un environnement Vercel dédié, soit accepter que
toutes les previews pointent vers le staging. L'option projet séparé est plus
sûre.

---

## 6. Étape 4 — Autoriser l'origine staging côté API

Dans les secrets Supabase staging :

```
ALLOWED_CORS_ORIGINS=https://staging.smartcabb.com
```

Pour plusieurs origines, séparer par des virgules, sans espace :

```
ALLOWED_CORS_ORIGINS=https://staging.smartcabb.com,https://smartcabb-staging.vercel.app
```

Redéployer la fonction après modification des secrets si nécessaire.

---

## 7. Étape 5 — Créer les comptes de test A et B

1. Ouvrir `https://staging.smartcabb.com`.
2. Créer **deux comptes passagers** avec deux numéros dédiés.
3. Choisir des mots de passe forts et distincts.
4. Ne jamais leur donner le rôle admin ou chauffeur.
5. Noter les emails générés : `u<numéro sans +>@smartcabb.app`
   (visibles dans Supabase → Authentication → Users).
6. Récupérer les UID si besoin (le script les dérive automatiquement de la
   session, mais ils sont utiles pour le diagnostic).

Pour le scan ZAP, utiliser le compte A et générer un token frais juste avant :

```powershell
$body = @{
  email    = "u243XXXXXXXXX@smartcabb.app"
  password = "<MOT_DE_PASSE>"
} | ConvertTo-Json

$r = Invoke-RestMethod -Method Post `
  -Uri "https://<ref-staging>.supabase.co/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = "<ANON_KEY_STAGING>"; "Content-Type" = "application/json" } `
  -Body $body

"Bearer $($r.access_token)"
```

La valeur complète `Bearer eyJ...` va dans le secret GitHub
`ZAP_AUTH_HEADER`. Le token expire (~1 h) : le générer juste avant le scan.

---

## 8. Étape 6 — Configurer GitHub

### Variables de dépôt (non secrètes)

GitHub → **Settings → Secrets and variables → Actions → Variables** :

| Variable | Exemple | Usage |
|---|---|---|
| `TEST_API_BASE` | `https://<ref-staging>.supabase.co/functions/v1/make-server-2eb02e52` | cible des tests A/B du CI |
| `TEST_SUPABASE_URL` | `https://<ref-staging>.supabase.co` | Auth Supabase staging |

Laisser ces variables vides pour que le CI teste la production. Les remplir
uniquement si le CI doit tester le staging.

### Secrets de dépôt

| Secret | Usage |
|---|---|
| `TEST_SUPABASE_ANON_KEY` | clé anon du projet ciblé par `TEST_API_BASE` |
| `TEST_PASSENGER_A_EMAIL` | compte A |
| `TEST_PASSENGER_A_PASSWORD` | mot de passe A |
| `TEST_PASSENGER_B_EMAIL` | compte B |
| `TEST_PASSENGER_B_PASSWORD` | mot de passe B |
| `ZAP_AUTH_HEADER` | `Bearer <token>` d'un compte staging, pour ZAP |

Les anciens secrets `TEST_PASSENGER_*_TOKEN` / `_ID` ne sont plus utilisés par
le CI. Ils restent supportés par le script pour un diagnostic local.

---

## 9. Étape 7 — Valider le staging

Lancer le workflow manuel **Staging smoke test** :

- `web_url` = `https://staging.smartcabb.com`
- `api_url` = `https://<ref-staging>.supabase.co/functions/v1/make-server-2eb02e52`

Il vérifie :

- la page web et le point de montage React ;
- `/health` ;
- `/config/get` ;
- `/rides/online-drivers` et le refus CORS d'une origine étrangère.

Puis lancer localement les tests d'autorisation contre le staging :

```bash
TEST_API_BASE="https://<ref-staging>.supabase.co/functions/v1/make-server-2eb02e52" \
TEST_SUPABASE_URL="https://<ref-staging>.supabase.co" \
TEST_SUPABASE_ANON_KEY="<ANON_KEY_STAGING>" \
TEST_PASSENGER_A_EMAIL="u243...@smartcabb.app" \
TEST_PASSENGER_A_PASSWORD="..." \
TEST_PASSENGER_B_EMAIL="u243...@smartcabb.app" \
TEST_PASSENGER_B_PASSWORD="..." \
npm run security:auth-tests
```

Sous PowerShell (Windows) :

```powershell
$env:TEST_API_BASE = "https://<ref-staging>.supabase.co/functions/v1/make-server-2eb02e52"
$env:TEST_SUPABASE_URL = "https://<ref-staging>.supabase.co"
$env:TEST_SUPABASE_ANON_KEY = "<ANON_KEY_STAGING>"
$env:TEST_PASSENGER_A_EMAIL = "u243...@smartcabb.app"
$env:TEST_PASSENGER_A_PASSWORD = "..."
$env:TEST_PASSENGER_B_EMAIL = "u243...@smartcabb.app"
$env:TEST_PASSENGER_B_PASSWORD = "..."
npm run security:auth-tests
```

---

## 10. Étape 8 — Lancer les scans DAST

### Scan API (OpenAPI)

1. Générer la spec staging localement pour vérifier :

   ```bash
   node scripts/prepare-openapi-staging.mjs \
     "https://<ref-staging>.supabase.co/functions/v1/make-server-2eb02e52"
   ```

   Le fichier `openapi.staging.yaml` est créé et ignoré par Git.
   La génération remplace le serveur de production et injecte par défaut des
   stubs pour les routes détectées dans le code mais absentes de la spec,
   afin que ZAP couvre tous les handlers. Utiliser `--no-undocumented` pour
   limiter le scan aux routes documentées. Vérifier les écarts avec
   `npm run security:openapi-coverage` (rapport :
   `docs/api/OPENAPI_COVERAGE.md`).

2. GitHub → Actions → **DAST API (OWASP ZAP actif — OpenAPI staging)**.
3. `api_target` = base de l'Edge Function staging.
4. `fail_on_high` = `true` pour bloquer sur High/Critical.
5. Télécharger l'artifact `zap-api-active-report`.

> ⚠️ Les stubs incluent des routes admin destructives (purge, suppression en
> masse, restauration de backup). Le scan est authentifié avec un compte
> passager : ces routes doivent répondre `401/403`. Le staging doit rester
> jetable et sans données réelles.

### Scan web complet

1. GitHub → Actions → **DAST (OWASP ZAP actif — staging)**.
2. `target` = `https://staging.smartcabb.com`.
3. `fail_on_high` = `true` si souhaité.
4. Télécharger l'artifact `zap-active-report`.

> ⚠️ Le scan actif envoie de vraies attaques et peut créer des courses,
> envoyer des SMS ou modifier des données. Le staging doit utiliser des
> fournisseurs de test et des données jetables.

---

## 11. Checklist finale

- [ ] Projet Supabase staging créé, migrations appliquées.
- [ ] `00_bootstrap_core.sql` exécuté avant les migrations.
- [ ] `01_after_migrations.sql` exécuté et aucun cron ne pointe vers la production.
- [ ] Edge Function déployée sur staging.
- [ ] Secrets Supabase staging configurés (aucun secret de production réutilisé).
- [ ] `ALLOWED_CORS_ORIGINS` contient l'URL staging.
- [ ] Vercel staging déployé, variables `VITE_*` staging.
- [ ] `staging.smartcabb.com` résout et le site répond.
- [ ] Deployment Protection désactivée ou bypass configuré.
- [ ] Bundle staging sans référence à `zaerjqchzqmcxqblkfkg`.
- [ ] Comptes A et B créés (passagers, mots de passe forts).
- [ ] Variables `TEST_API_BASE` / `TEST_SUPABASE_URL` configurées si le CI doit tester staging.
- [ ] Secrets A/B et `TEST_SUPABASE_ANON_KEY` configurés.
- [ ] `ZAP_AUTH_HEADER` configuré avec un token staging frais.
- [ ] `Staging smoke test` vert.
- [ ] `npm run security:auth-tests` vert contre staging.
- [ ] `npm run security:openapi-coverage` exécuté et écarts connus.
- [ ] Scan API ZAP lancé, rapport téléchargé.
- [ ] Scan web ZAP lancé, rapport téléchargé.
- [ ] Alertes High/Critical corrigées ou acceptées formellement.

---

## 12. Rollback / suppression

1. Supprimer le domaine `staging.smartcabb.com` dans Vercel.
2. Supprimer le projet Vercel staging.
3. Exporter les données utiles du Supabase staging, puis supprimer le projet.
4. Supprimer les secrets/variables GitHub spécifiques au staging.
5. Vérifier que la production n'a jamais été modifiée :
   - `https://www.smartcabb.com` répond ;
   - `/config/get` est accessible ;
   - aucune donnée de test dans la production.

---

## 13. Coûts et sécurité

- Supabase staging consomme du quota (DB, Edge Functions, Auth). Un projet
  gratuit peut être mis en pause ; le réactiver avant une campagne.
- Les SMS OTP réels coûtent de l'argent : utiliser un fournisseur de test ou
  des numéros dédiés.
- Les clés Google Maps staging doivent avoir leurs propres quotas.
- Ne jamais copier les données de production (PII) vers le staging.
- Les comptes A/B doivent être révoqués après la campagne.

### Supprimer les comptes de test

Le script `scripts/cleanup-test-accounts.mjs` supprime les comptes Auth ciblés
via l'API Admin Supabase. Il est en **dry-run par défaut** et refuse la
production sans `--allow-production`.

```powershell
$env:TEST_SUPABASE_URL = "https://<ref-staging>.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "<SERVICE_ROLE_KEY_STAGING>"
$env:TEST_PASSENGER_A_EMAIL = "u243...@smartcabb.app"
$env:TEST_PASSENGER_B_EMAIL = "u243...@smartcabb.app"
npm run security:cleanup-test-accounts
```

Vérifier la liste affichée, puis relancer avec `--apply` :

```powershell
npm run security:cleanup-test-accounts -- --apply
```

Pour un compte supplémentaire : `-- --email autre@exemple.com`.
La clé `service_role` ne doit jamais être commitée ni collée dans un ticket.
Les données métier (courses, fidélité, `kv_store`) ne sont pas supprimées par
ce script ; les purger séparément si nécessaire.

---

## 14. Limites connues

- Le scan API ne couvre que les routes décrites dans `docs/api/openapi.yaml`.
  Toute nouvelle route doit être ajoutée à l'inventaire.
- Le scan web ZAP peut ne pas exécuter tous les parcours SPA ; le scan API
  complète la couverture.
- Le token ZAP expire (~1 h) : un scan de 45 minutes doit démarrer juste après
  sa génération.
- Vercel Deployment Protection doit être désactivée pour le domaine staging,
  sinon ZAP ne voit que la page de login.
