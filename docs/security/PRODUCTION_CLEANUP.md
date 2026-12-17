# Nettoyage des comptes de production — runbook

> **But** : supprimer les comptes de test de production tout en conservant
> l'administrateur SmartCabb et sans casser le CI ni les données de configuration.
>
> **Attention** : opération irréversible. Toujours commencer par le dry-run.

## 1. Prérequis avant toute suppression

1. **Compte admin vérifié** : connexion email + mot de passe + 2FA email OK.
2. **Crédits SMS et WhatsApp AUTHENTICATION** achetés et testés avec un numéro
   réel (OTP reçu par WhatsApp ou SMS).
3. **Sauvegarde** : exporter la table `kv_store_2eb02e52` (au minimum
   `smartcabb_global_config`, `profile:<adminId>`, `admin:<adminId>`) et la
   liste des utilisateurs Auth.
4. **CI** : si les comptes `TEST_PASSENGER_A/B` sont supprimés, mettre à jour ou
   supprimer les secrets GitHub `TEST_PASSENGER_*` (sinon le job CI échouera).
5. **Décider du sort des autres administrateurs** : ils sont conservés par
   défaut ; ajouter `--delete-other-admins` seulement si tu veux aussi les
   supprimer.

## 2. Dry-run (obligatoire)

> `--allow-production` est requis **même en dry-run** pour cibler le projet de
> production. Saisir la clé via `Read-Host` évite de la laisser dans l'historique
> PowerShell.

```powershell
cd C:\Users\smart\OneDrive\Desktop\smartcabb_v2
$env:SUPABASE_URL = "https://zaerjqchzqmcxqblkfkg.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = Read-Host "Service role key production"
npm run security:purge-users -- --keep-email georgeorlyissa@gmail.com --allow-production --purge-kv
```

Le script liste :

- les comptes conservés (email protégé + comptes `role=admin`) ;
- les comptes qui seraient supprimés (email, rôle, id, date de création).

Aucune suppression n'a lieu sans `--apply`. Vérifier qu'aucun compte à garder
n'apparaît dans la liste « À supprimer » (les autres comptes `role=admin` sont
conservés par défaut ; `--delete-other-admins` permet de les supprimer).

## 3. Suppression

Après vérification de la liste :

```powershell
npm run security:purge-users -- --keep-email georgeorlyissa@gmail.com --allow-production --purge-kv --apply
```

- `--allow-production` est obligatoire pour le projet `zaerjqchzqmcxqblkfkg`.
- `--purge-kv` supprime aussi les clés KV directes de chaque utilisateur :
  `profile:<id>`, `passenger:<id>`, `driver:<id>`, `admin:<id>`,
  `user:<id>`, `loyalty:<id>`, `fcm_token_<id>`, `fcm_user_<id>`.
- Les courses, réservations (`scheduled_rides`), alertes SOS
  (`emergency_alerts`) et autres données métier liées ne sont **pas** purgées
  par ce script ; les traiter séparément si nécessaire.

## 4. Après suppression

1. Tester la connexion admin (email + mot de passe + 2FA).
2. Vérifier que `smartcabb_global_config` et les clés admin sont intactes.
3. Supprimer ou mettre à jour les secrets GitHub `TEST_PASSENGER_*`.
4. Ne pas oublier que le staging (`mtyyjtejdxglslaovlzv`) est un projet séparé :
   sa suppression se fait après les scans ZAP, pour arrêter les 10 $/mois.
5. Ne jamais commiter la clé `service_role` ni la laisser dans l'historique du
   terminal. En fin de session PowerShell :

   ```powershell
   Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY
   Remove-Item Env:SUPABASE_URL
   ```

## 5. Rollback

Les comptes Auth supprimés ne sont pas restaurables sans sauvegarde. En cas
d'erreur, recréer les comptes via l'inscription (OTP) ou restaurer la sauvegarde
Auth/KV exportée avant l'opération.

## 6. Purge des données métier (reset à zéro)

`purge-production-users.mjs` ne supprime que les comptes Auth et leurs clés KV
directes. Pour repartir à zéro (courses, réservations, SOS, chauffeurs,
notifications, wallets, événements…), utiliser `purge-production-data.mjs`,
toujours en **dry-run** d'abord, après une sauvegarde :

```powershell
cd C:\Users\smart\OneDrive\Desktop\smartcabb_v2
$env:SUPABASE_URL = "https://zaerjqchzqmcxqblkfkg.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = Read-Host "Service role key production"
npm run security:purge-business -- --keep-email georgeorlyissa@gmail.com --allow-production
```

Vérifier la liste (tables métier, clés KV conservées, préfixes supprimés), puis :

```powershell
npm run security:purge-business -- --keep-email georgeorlyissa@gmail.com --allow-production --apply
```

**Supprimé** :

- toutes les lignes des tables métier présentes : `scheduled_rides`,
  `emergency_alerts`, `profiles` (hors comptes protégés), `rides`,
  `ride_requests`, `transactions`, `notifications`, `admin_notifications`,
  `chat_messages`, `support_conversations`, `support_messages`,
  `postpaid_requests`, `refunds`, `ratings`, `documents`, `promo_codes`,
  `vehicles`, `drivers`, `push_subscriptions`, `sms_logs_2eb02e52`,
  `audit_logs` ;
- toutes les clés KV métier (`ride:*`, `driver:*`, `passenger:*`,
  `profile:<autreId>`, `notif:*`, `event:*`, `wallet_tx:*`, `ejpay_*`,
  `loyalty*`, `financial_report:*`, `sms_log*`, etc.).

**Conservé** :

- `smartcabb_global_config`, `app:version`, `system_health:*` ;
- les clés admin des comptes protégés (`profile:<id>`, `admin:<id>`,
  `passenger:<id>`, `driver:<id>`, `user:<id>`, `loyalty:<id>`,
  `fcm_token_<id>`, `fcm_user_<id>`) ;
- les tables de configuration `settings_2eb02e52` et
  `admin_notification_settings` ;
- les comptes Auth (déjà purgés à l'étape précédente).

Le script ne supprime pas les fichiers Storage (`avatars`, `backups`) : à
nettoyer séparément dans Supabase → Storage si nécessaire, après avoir
téléchargé une sauvegarde locale. Un second dry-run après `--apply` doit
afficher `À supprimer : 0` pour les clés KV et `0 ligne(s)` pour les tables
métier (hors lignes admin de `profiles`).

### Reset total (`--wipe-all`)

Pour vider **toute** la base sauf les comptes protégés (email `--keep-email` +
`role=admin`) et leurs clés KV de profil/admin :

```powershell
npm run security:purge-business -- --keep-email georgeorlyissa@gmail.com --allow-production --wipe-all
npm run security:purge-business -- --keep-email georgeorlyissa@gmail.com --allow-production --wipe-all --apply
```

`--wipe-all` supprime aussi `smartcabb_global_config`, `app:version`,
`system_health:*`, `settings_2eb02e52` et `admin_notification_settings`. La
configuration globale est recréée avec les valeurs par défaut au prochain
`GET /config/get` ; l'admin doit revérifier taux de change, commissions,
tarifs et options SMS/OTP après le reset.

Le script découvre aussi les tables exposées par PostgREST hors liste initiale
(`chat_conversations`, `emergencies`, `favorite_locations`, `financial_reports`,
`kv_store_fe68ee11`, `ride_shares`, `settings`, `sms_logs`,
`support_conversations`, `support_messages`, etc.) et les inclut dans le
dry-run puis dans la purge. Si une table ne peut pas être comptée, elle est
signalée et ignorée : vérifier la sortie avant `--apply`.

Pour un compte admin protégé, seules les clés `profile:<id>`, `admin:<id>`,
`fcm_token_<id>` et `fcm_user_<id>` sont conservées : la clé `passenger:<id>`
d'un admin est supprimée pour éviter qu'il apparaisse comme un faux client vide
dans « Gestion des clients ».

## 7. Purge des buckets Storage (`avatars` + `backups`)

La suppression des comptes et des données métier ne touche pas au Storage.
Les buckets `avatars` (photos de test) et `backups` (sauvegardes antérieures à
la purge, contenant les comptes de test supprimés) se nettoient avec :

```powershell
cd C:\Users\smart\OneDrive\Desktop\smartcabb_v2
$env:SUPABASE_URL = "https://zaerjqchzqmcxqblkfkg.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = Read-Host "Service role key production"
npm run security:purge-storage -- --keep-email georgeorlyissa@gmail.com --allow-production
npm run security:purge-storage -- --keep-email georgeorlyissa@gmail.com --allow-production --apply
```

- `avatars` : supprime tous les objets sauf ceux dont le chemin contient l'ID
  d'un compte protégé (p. ex. `profiles/<adminId>.jpg`).
- `backups` : supprime toutes les anciennes sauvegardes (le bucket est conservé
  pour les prochains backups automatiques).
- Les buckets ne sont pas supprimés, seuls les fichiers le sont.
