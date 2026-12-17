# Version iOS SmartCabb — plan d'implémentation V1

> Statut : **en cours de préparation** (travail isolé sur la branche `ios/v1`, sans impact sur `main`, Vercel, Android ni le test fermé Play Store).
>
> Décisions validées avec SmartCabb :
> - Apple Developer Program : compte à ouvrir **fin du mois** (pas encore actif).
> - Build : **GitHub Actions macOS** (pas de Mac physique requis).
> - Périmètre V1 : **une seule app passager + chauffeur**, comme Android.
> - Géolocalisation chauffeur : **arrière-plan obligatoire**.
> - Bundle ID : **`com.smartcabb.app`** (identique à Android ; à enregistrer dans Apple Developer / App Store Connect dès que le compte est actif).

---

## 1. Ce qui a été fait dans la phase 1 (branche `ios/v1`)

| Élément | Détail |
|---|---|
| Projet iOS Capacitor | Dossier `ios/` généré avec `@capacitor/ios` 8.7.1 (Swift Package Manager, iOS 15+) |
| Bundle ID | `com.smartcabb.app` dans `ios/App/App.xcodeproj` |
| Assets embarqués | `capacitor.config.ts` ignore `server.url` quand `SMARTCABB_TARGET=ios` ; le web build `dist` est copié dans l'app |
| Script de sync | `npm run ios:sync` → `npm run build` puis `scripts/cap-sync-ios.mjs` (force `SMARTCABB_TARGET=ios`) |
| CORS API | `capacitor://localhost` et `https://localhost` ajoutés à `ALLOWED_ORIGINS` dans l'Edge Function (pas encore déployé en prod) |
| Permissions Info.plist | Localisation (dont Always), contacts, photos, caméra |
| Arrière-plan | `UIBackgroundModes` = `location`, `remote-notification` |
| Push | `AppDelegate.swift` transmet le token APNs à `@capacitor/push-notifications` ; entitlement `aps-environment` |
| Icône / splash | Icône 1024×1024 (sans alpha) et splash 2732×2732 aux couleurs SmartCabb |
| Manifest de confidentialité | `PrivacyInfo.xcprivacy` de base ajouté à la cible |
| CI iOS | `.github/workflows/ios-build.yml` : build simulateur **manuel** (sans signature), sans effet sur les workflows existants |

> ⚠️ La modification CORS de l'Edge Function n'est **pas déployée** tant que la branche `ios/v1` n'est pas fusionnée/déployée. Android et le web ne sont pas modifiés par cette branche.

---

## 2. Prérequis Apple (à faire dès que le compte est actif)

1. **Apple Developer Program** (99 $/an) — individuel ou organisation (D-U-N-S si organisation).
2. Récupérer le **Team ID** (Membership Details).
3. Créer l'**App ID** `com.smartcabb.app` avec les capacités :
   - Push Notifications
   - Background Modes (Location updates, Remote notifications)
4. Créer l'app dans **App Store Connect** :
   - nom : SmartCabb
   - langue principale : Français
   - bundle ID : `com.smartcabb.app`
   - SKU : `smartcabb-ios`
5. Créer une **clé APNs .p8** (Keys → Apple Push Notifications service) : conserver `Key ID`, `Team ID`, fichier `.p8`.
6. Créer une **clé API App Store Connect** (Users and Access → Integrations → App Store Connect API) pour les builds CI : `Issuer ID`, `Key ID`, fichier `.p8`.
7. Préparer les secrets GitHub Actions (plus tard, pour l'upload TestFlight) :
   - `APPLE_TEAM_ID`
   - `APPSTORE_ISSUER_ID`
   - `APPSTORE_API_KEY_ID`
   - `APPSTORE_API_PRIVATE_KEY`
   - certificat de distribution + profil de provisioning (ou signature automatique Xcode Cloud).

### Si `com.smartcabb.app` n'est pas disponible côté Apple

Le même identifiant peut normalement être utilisé sur Android et iOS (écosystèmes séparés). Si Apple le refuse ou s'il est déjà pris, alternatives :
- `com.smartcabb.app.ios`
- `com.smartcabb.ios`
- `cd.smartcabb.app`

Dans ce cas, il faudra modifier `appId` dans `capacitor.config.ts` et `PRODUCT_BUNDLE_IDENTIFIER` dans le projet Xcode avant le premier build signé.

---

## 3. Push notifications iOS (à implémenter en phase 2)

État actuel :
- `@capacitor/push-notifications` renvoie sur iOS un **token APNs** (alors qu'Android renvoie un token FCM).
- Le backend envoie aujourd'hui toutes les notifications via **Firebase Admin / FCM** (`sendFCMNotification`).
- Le stockage KV `fcm_token_<userId>` ne distingue pas encore la plateforme.

Deux options :

### Option recommandée : envoi APNs direct depuis l'Edge Function
- Ajouter un module `apns.ts` (JWT ES256 avec la clé `.p8` via WebCrypto, HTTP/2 vers `api.push.apple.com`).
- Secrets Supabase à ajouter : `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY`, `APNS_BUNDLE_ID` (`com.smartcabb.app`), `APNS_ENV` (`development`/`production`).
- Enregistrer la plateforme du token : `platform: 'ios'` dans `/fcm/register-driver-token` et `/fcm/register-passenger-token` + clé `push_platform_<userId>`.
- Router chaque envoi : token iOS → APNs, token Android/web → FCM existant.
- Payload APNs : `aps.alert` (title/body), `aps.sound: "default"`, `aps.badge`, et données métier (`type`, `rideId`, etc.) au premier niveau ou sous `data` selon le format attendu par `lib/native-push.ts`.
- Avantage : pas de SDK Firebase côté iOS, pas de conflit de dépendances Firebase 13.

### Option alternative : Firebase Messaging iOS
- Ajouter `GoogleService-Info.plist`, le SDK Firebase Messaging (via `@capacitor-firebase/messaging` ou intégration native), configurer la clé APNs dans Firebase Console, obtenir des tokens FCM iOS.
- Attention : `@capacitor-firebase/messaging` 8.x demande `firebase ^12.6.0` alors que le projet web est en `firebase ^13.5.0` → risque de conflit de dépendances.

---

## 4. Géolocalisation chauffeur en arrière-plan (obligatoire)

Le plugin `@capacitor/geolocation` ne fournit pas de service d'arrière-plan fiable pour les mises à jour continues quand la WebView est suspendue par iOS.

À implémenter en phase 2 (nécessite un build Xcode/macOS pour compiler et tester) :
- Plugin Capacitor natif Swift (ou plugin communautaire compatible Capacitor 8 validé sur Mac) basé sur `CLLocationManager` :
  - `allowsBackgroundLocationUpdates = true`
  - `pausesLocationUpdatesAutomatically = false`
  - `desiredAccuracy = kCLLocationAccuracyBest` / `distanceFilter` adapté
  - `showsBackgroundLocationIndicator = true`
- Info.plist déjà prêt :
  - `NSLocationAlwaysAndWhenInUseUsageDescription`
  - `NSLocationWhenInUseUsageDescription`
  - `UIBackgroundModes` = `location`
- Envoyer la position au backend via l'API existante de mise à jour de position chauffeur (ou un endpoint dédié) avec le jeton de session ; gérer la reconnexion et la batterie.
- Demander `When In Use` puis `Always` au bon moment (pendant une course / mise en ligne chauffeur), avec écran explicatif — Apple refuse les demandes `Always` sans justification claire.
- Prévoir une justification App Store Review : l'app chauffeur a besoin de la position en arrière-plan pour recevoir les courses, guider le passager et sécuriser la course. Décrire précisément dans les notes de review et fournir un compte de démonstration chauffeur.

---

## 5. Points à vérifier / adapter en phase 2

- **CORS** : déployer l'Edge Function avec les nouvelles origines (`capacitor://localhost`, `https://localhost`) — tester d'abord sur staging puis production.
- **Liens externes** : WhatsApp (`wa.me`), `tel:`, cartes, ouverture Safari dans WKWebView (`@capacitor/browser` ou `window.open`).
- **Upload photo** : galerie/caméra iOS, permissions déjà déclarées.
- **Notifications** : son en arrière-plan, tap pour ouvrir la course, comportement app tuée.
- **Audio / TTS** : `@capacitor-community/text-to-speech` sur iOS.
- **Safe areas** : encoche / Dynamic Island (CSS `env(safe-area-inset-*)`), clavier iOS.
- **Splash / icône** : remplacer les visuels provisoires par les exports officiels 1024×1024 et 2732×2732 si besoin.
- **Suppression de compte** : accessible dans l'app (exigence App Store).
- **Politique de confidentialité** : URL publique à renseigner dans App Store Connect (ex. page politique de confidentialité du site).
- **App Privacy / PrivacyInfo.xcprivacy** : compléter les données réellement collectées (email, téléphone, localisation, contacts…) et les finalités avant soumission.
- **Captures d'écran App Store** : formats iPhone 6.7"/6.9" (et 5.5" si requis) à préparer.

---

## 6. GitHub Actions iOS — fonctionnement

Workflow manuel : `.github/workflows/ios-build.yml`

- Déclenchement : **Actions → iOS build simulateur (sans signature) → Run workflow**.
- Il installe les dépendances, lance `npm run ios:sync`, vérifie que `server.url` est absent de la config iOS, puis compile avec `xcodebuild` pour le simulateur sans signature.
- Aucun déclenchement automatique sur push/PR : le CI actuel et le déploiement Play Store ne sont pas touchés.
- Quand le compte Apple sera actif, ajouter un second workflow manuel `ios-testflight.yml` (archive + export IPA + upload TestFlight) avec les secrets Apple listés au §2.

---

## 7. Feuille de route

### Phase 1 — Terminée (branche `ios/v1`)
- Scaffold Capacitor iOS + SPM.
- Config assets embarqués + script `ios:sync`.
- Info.plist (permissions, arrière-plan), AppDelegate push, entitlement, privacy manifest.
- Icône/splash, CORS préparé.
- Workflow CI macOS manuel.
- Documentation.

### Phase 2 — Dès que le compte Apple est actif
1. Créer App ID / App Store Connect / clés APNs et API.
2. Lancer le workflow iOS pour valider la compilation simulateur.
3. Implémenter l'envoi APNs (ou Firebase Messaging) + plateforme des tokens.
4. Implémenter la géolocalisation arrière-plan native.
5. Ajouter l'upload TestFlight (signature).
6. Tester sur iPhone réel via TestFlight (passager + chauffeur).

### Phase 3 — Soumission App Store
1. Compléter la fiche App Store, captures, confidentialité, notes de review.
2. Soumettre une première build.
3. Corriger les retours Apple, publier.

---

## 8. Impact Play Store / Android

Cette phase 1 est sur la branche `ios/v1` :
- `main` et `www.smartcabb.com` sont inchangés.
- Le workflow iOS est manuel et séparé.
- L'Edge Function n'est pas redéployée depuis cette branche.
- Le build Android et l'AAB `12 (1.9)` ne sont pas modifiés.
