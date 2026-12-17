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

## 3. Push notifications iOS (APNs direct implémenté en phase 2)

État actuel sur la branche `ios/v1` :
- `@capacitor/push-notifications` renvoie sur iOS un **token APNs** (hex 64) alors qu'Android renvoie un token FCM.
- `lib/native-push.ts` transmet désormais `platform: 'ios'` pour iOS (Android conserve `platform: 'native'`).
- `/fcm/register-passenger-token` enregistre `fcmPlatform` et `fcmAppVersion` (comme le chauffeur).
- `supabase/functions/make-server-2eb02e52/apns-sender.ts` implémente l'envoi APNs direct :
  - JWT ES256 (WebCrypto + djwt) avec cache 50 min ;
  - HTTP/2 POST vers `api.push.apple.com` (ou sandbox), en-têtes `apns-topic`, `apns-push-type: alert`, `apns-priority: 10` ;
  - payload `aps.alert` + `aps.sound` + `aps.badge` + `content-available`, données métier à la racine de `userInfo` (lues par `notification.data` dans `lib/native-push.ts`) ;
  - mode `APNS_ENV=auto` : retry automatique sandbox si `BadDeviceToken` / `DeviceTokenNotForTopic` ;
  - secrets : `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` (contenu .p8), `APNS_BUNDLE_ID` (défaut `com.smartcabb.app`), `APNS_ENV` (`auto` par défaut).
- `sendFCMNotification()` route automatiquement les tokens APNs (regex hex 64) vers `sendAPNsNotification()` ; tous les appelants existants (courses, réservations, broadcast, test) fonctionnent sans modification.
- `isFirebaseAdminConfigured()` retourne vrai si FCM **ou** APNs est configuré ; `/fcm/status` expose `apnsConfigured`.

À faire lors de l'ouverture du compte Apple :
1. Créer la clé APNs `.p8` et récupérer `Key ID` + `Team ID`.
2. Ajouter les secrets Supabase **staging puis production**.
3. Déployer l'Edge Function (avec le CORS iOS) sur staging puis production.
4. Tester notification course app en arrière-plan / app tuée sur iPhone réel via TestFlight.

> `APNS_ENV=development` pour les builds Xcode debug, `production` pour TestFlight/App Store ; laisser `auto` en test.

---

## 4. Géolocalisation chauffeur en arrière-plan (plugin natif implémenté en phase 2)

Le plugin `@capacitor/geolocation` ne fournit pas de service d'arrière-plan fiable quand la WebView est suspendue. Un plugin natif Swift a donc été ajouté :

- `ios/App/App/BackgroundLocationPlugin.swift` (`jsName: BackgroundLocation`) :
  - `CLLocationManager` avec `allowsBackgroundLocationUpdates = true`, `pausesLocationUpdatesAutomatically = false`, `showsBackgroundLocationIndicator = true`, `desiredAccuracy = kCLLocationAccuracyBest`, `distanceFilter` configurable (10 m par défaut) ;
  - demande `When In Use` puis `Always` (obligatoire pour l'arrière-plan) ;
  - filtre les envois : intervalle minimal 5 s (configurable) et déplacement minimal 10 m ;
  - envoie directement `POST /drivers/:driverId/location` avec `Authorization: Bearer <accessToken>` (même quand la WebView est en arrière-plan) ;
  - méthodes JS : `start`, `stop`, `updateToken`, `isRunning`, `checkPermissions`, `requestPermissions` ; événements `locationUpdate`, `locationError`, `uploadError`.
- `lib/background-location.ts` : wrapper Capacitor `registerPlugin('BackgroundLocation')`, no-op sur web/Android.
- `components/driver/DriverDashboardNew.tsx` : démarre le plugin iOS quand le chauffeur passe **en ligne**, s'arrête à la mise hors ligne / démontage, et rafraîchit le jeton toutes les 5 min via `getFreshSession()`.
- `scripts/cap-sync-ios.mjs` ajoute `BackgroundLocationPlugin` à `packageClassList` dans `capacitor.config.json` après chaque `cap sync` (le CLI ne connaît pas ce plugin local).
- `BackgroundLocationPlugin.swift` est ajouté à la cible Xcode (Sources).
- Info.plist déjà prêt : `NSLocationAlwaysAndWhenInUseUsageDescription`, `NSLocationWhenInUseUsageDescription`, `UIBackgroundModes = location`.

### À tester / renforcer sur iPhone réel
- Compilation Xcode via le workflow macOS (le plugin Swift n'a pas encore été compilé).
- Flux des permissions : `When In Use` → `Always`, puis vérifier la position reçue côté passager écran verrouillé / app en arrière-plan.
- Rafraîchissement du jeton Supabase si l'app reste en arrière-plan plus d'1 h (le timer JS de 5 min fonctionne si la WebView reste active ; sinon prévoir un refresh natif ou un jeton dédié).
- Consommation batterie et politique Apple : fournir un compte chauffeur de démo et expliquer l'usage en arrière-plan dans les notes de review.
- Le suivi JS existant (`PreciseGPSTracker`) reste actif au premier plan ; sur iOS les deux peuvent émettre (à fusionner plus tard si nécessaire).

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

### Phase 2 — Code implémenté sur `ios/v1`, à compiler/tester avec le compte Apple
- [x] Envoi APNs direct (`apns-sender.ts`) + routage automatique des tokens APNs dans `sendFCMNotification()`.
- [x] Plateforme des tokens (`platform: 'ios'` côté `native-push.ts`, `fcmPlatform` côté passager).
- [x] Plugin natif de géolocalisation arrière-plan (`BackgroundLocationPlugin.swift` + `lib/background-location.ts` + intégration chauffeur).
- [x] Statut APNs exposé dans `/fcm/status`.
- [ ] Créer App ID / App Store Connect / clés APNs `.p8` + clé API.
- [ ] Configurer secrets Supabase APNs (staging puis prod) et déployer l'Edge Function.
- [ ] Lancer le workflow iOS pour compiler le simulateur (vérifier le plugin Swift).
- [ ] Ajouter l'upload TestFlight (signature).
- [ ] Tester sur iPhone réel via TestFlight : permissions, géoloc arrière-plan, notifications app tuée/verrouillée.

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
