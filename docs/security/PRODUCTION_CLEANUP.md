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

```powershell
$env:SUPABASE_URL = "https://zaerjqchzqmcxqblkfkg.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "<SERVICE_ROLE_KEY>"
npm run security:purge-users -- --keep-email georgeorlyissa@gmail.com
```

Le script liste :

- les comptes conservés (email protégé + comptes `role=admin`) ;
- les comptes qui seraient supprimés (email, rôle, id, date de création).

Aucune suppression n'a lieu sans `--apply`.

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
   terminal.

## 5. Rollback

Les comptes Auth supprimés ne sont pas restaurables sans sauvegarde. En cas
d'erreur, recréer les comptes via l'inscription (OTP) ou restaurer la sauvegarde
Auth/KV exportée avant l'opération.
