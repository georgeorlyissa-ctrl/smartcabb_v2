# Étude comparative — PawaPay vs EJPay (Mobile Money RDC)

> Date : 20 décembre 2026
> Périmètre : encaissements (C2B / collections), décaissements (B2C / payouts), intégration technique, tarifs, couverture, conformité et adéquation pour SmartCabb.
> Sources : documentation publique PawaPay (`pawapay.io/fees`, `pawapay.io/plans`, `pawapay.io/markets`, `docs.pawapay.io`) consultée le 20/12/2026 ; documentation interne SmartCabb `docs/EJPAY_INTEGRATION.md` (guide EJ PAY API v3.6.7, janvier 2026) et code `ejpay-core.ts` / `ejpay-routes.ts`.

---

## 1. Synthèse exécutive

| | PawaPay | EJPay (EJSARL) |
|---|---|---|
| **Positionnement** | Agrégateur panafricain (PawaPay UK Limited), 24 marchés / 42 MMO revendiqués | Agrégateur congolais local (EJSARL, Kinshasa) |
| **RDC — opérateurs** | Airtel Money, Orange Money, Vodacom M-Pesa (**pas d'Afrimoney**) | M-Pesa, Orange Money, Airtel Money, **Afrimoney** |
| **Devises RDC** | CDF et USD | CDF et USD |
| **Tarifs publics** | Oui, grille par opérateur (collecte **2,5–3,2 %**, décaissement **1–2,16 %** hors taxes) | **Non publiés** dans le guide API / nos docs — à confirmer au contrat |
| **Sandbox** | Oui, auto-inscription immédiate, isolée de la prod | Non documenté dans notre intégration |
| **Produits** | Dépôts, payouts, **refunds**, **remittances**, paiements en lot, **Payment Page** hébergée | C2B, B2C, B2C bulk, statut, wallets ; pas de refund/checkout hébergé documenté |
| **Sécurité API** | Bearer token généré dans le dashboard (10 tokens max, révocables) + **signature optionnelle** des requêtes (ECDSA P-384/RSA) + callbacks signés (clés tournantes) | OAuth 2.0 client_credentials (token 300 s) + **HMAC-SHA512** sur callbacks (`X-EJPay-Signature`) |
| **Callbacks** | URL configurée dans le dashboard, jusqu'à **8 tentatives / ~25 min**, renvoi possible pendant 90 jours | URL passée dans chaque requête (`callbackUrl`), **3 tentatives**, doivent répondre 200 en < 10 s |
| **Règlement marchand** | Local **T+2 à T+11 jours ouvrés** (selon pays/MMO), wallet par pays, payouts préfinancés | Non détaillé dans nos docs (à confirmer) |
| **Intégration SmartCabb** | **À faire** (environ 3–5 jours backend + front + tests) | **Déjà faite** et testée (`ejpay-core.ts`, `ejpay-routes.ts`, UI, admin, flag `ejpayEnabled`) |
| **Support / langue** | 24/7, Discord (Standard) ou Slack dédié (Enterprise), docs en anglais | Contact local RDC, français, déjà en relation avec EJSARL (SMS/OTP) |
| **Expansion** | 24 pays (Congo-Brazzaville, Rwanda, Zambie, Kenya, etc.) | RDC uniquement (à confirmer) |

**Recommandation court terme** : conserver **EJPay comme fournisseur principal RDC** pour le lancement Play Store. Il est déjà intégré, couvre les 4 opérateurs (Afrimoney inclus) et bénéficie d'un support local francophone. **PawaPay** est pertinent comme **deuxième fournisseur / solution de repli** ou pour une **expansion multi-pays**, et mérite un test en sandbox + une demande de devis ciblé RDC/transport. Ne pas remplacer EJPay sans comparaison des tarifs réels EJPay et des taux de succès par opérateur.

---

## 2. PawaPay — ce que propose la plateforme

### 2.1 Couverture RDC

- Opérateurs disponibles en RDC : **Airtel Money** (`AIRTEL_COD`), **Orange Money** (`ORANGE_COD`), **Vodacom M-Pesa** (`VODACOM_MPESA_COD`).
- **Africell / Afrimoney n'est pas listé** en RDC chez PawaPay.
- Devises : **CDF** et **USD** pour les trois opérateurs.
- Décimales : Vodacom M-Pesa **CDF sans décimales** ; Airtel/Orange et USD acceptent **2 décimales**.
- Autorisation : `PROVIDER_AUTH` (le client valide sur son téléphone, modèle asynchrone).
- Modèle RDC : **Aggregator** (PawaPay détient les autorisations/relations locales, collecte pour le marchand et règle ensuite). Les modèles « Orchestration » concernent Lesotho, Liberia, Mali, Nigeria, Soudan du Sud.

### 2.2 Produits

- **Deposits / Collections** (`POST /v2/deposits`) : encaissement Mobile Money.
- **Payouts** (`POST /v2/payouts`) : décaissement unitaire ou en lot. Les payouts sont préfinancés depuis le wallet PawaPay pays ; en cas d'échec, les fonds sont restitués immédiatement.
- **Refunds** : remboursement d'un dépôt.
- **Remittances** : transferts transfrontaliers.
- **Payment Page** : page de paiement hébergée basse intégration.
- **Dashboard** : URLs de callback, tokens API, transactions, statements, rôles/permissions par pays, soldes wallets.
- **Treasury / settlement** : règlement local ou transfrontalier, conversion de devises.

### 2.3 API et sécurité

- API **Merchant API v2**, REST JSON, base sandbox `https://api.sandbox.pawapay.io/` et production `https://api.pawapay.io/`.
- Authentification par **Bearer token** généré dans le dashboard (sandbox et production séparés). Max 10 tokens actifs, révocation immédiate.
- **Signature des requêtes financières en option** : clé publique déclarée dans le dashboard, algorithme recommandé **ECDSA P-384 (`ecdsa-p384-sha384`)**, RSA ≥ 3072 accepté.
- **Callbacks** : URL configurée dans le dashboard ; en-têtes de signature `Signature`, `Signature-Input`, `Signature-Date`, `Content-Digest` si activé. PawaPay publie ses clés publiques (endpoint à interroger/cacher, clés tournantes).
- **Idempotence** : `depositId` / `payoutId` en UUIDv4 généré par le marchand ; un ID réutilisé est rejeté.
- **Reprises** : jusqu'à **8 tentatives de callback sur ~25 minutes** ; renvoi manuel/API possible pendant **90 jours** ; polling de statut toujours disponible.
- **Sandbox** : compte gratuit auto-inscrit, totalement isolé de la production, avec dashboard et tokens dédiés.

### 2.4 Tarifs PawaPay RDC (grille publique au 20/12/2026, hors taxes)**

| Opérateur RDC | Collecte (payée par le marchand) | Détail collecte | Décaissement | Détail décaissement |
|---|---:|---|---:|---|
| **Airtel Money** | **3,2 %** | 2,2 % MMO + 1 % PawaPay | **2,16 %** | 1,16 % MMO + 1 % PawaPay |
| **Orange Money** | **3,0 %** | 2 % MMO + 1 % PawaPay | **1,0 %** | 1 % PawaPay |
| **Vodacom M-Pesa** | **2,5 %** | 1,5 % MMO + 1 % PawaPay | **2,0 %** | 1 % MMO + 1 % PawaPay |

- Les frais MMO sont répercutés tels quels ; la part PawaPay est fixe à **1 %** (offre Standard : pas d'abonnement ni de frais de mise en service ; offre Enterprise sur devis).
- **Taxes applicables en sus** (TVA éventuelle) — à confirmer au contrat.
- Certains marchés ont des tarifs sectoriels (ex. Ouganda : transport & logistics 0,5 % de frais agrégateur) : **à demander pour la RDC / le secteur transport**.
- Exemple pour **10 000 CDF encaissés** : net marchand avant taxes = 9 680 CDF (Airtel), 9 700 CDF (Orange), 9 750 CDF (M-Pesa). Pour un **payout de 10 000 CDF**, coût supplémentaire débité du wallet = 216 CDF (Airtel), 100 CDF (Orange), 200 CDF (M-Pesa).

### 2.5 Règlement et conformité

- Règlement local : **T+2 à T+11 jours ouvrés** selon pays/MMO ; transfrontalier : **T+3 à T+12 jours ouvrés**.
- Un **wallet par pays** consolidant les MMO ; le marchand doit préfinancer son wallet PawaPay pour les payouts.
- PawaPay met en avant **ISO 27001**, conformité **OWASP ASVS**, tests d'intrusion, 2FA dashboard et rôles granulaires.
- Entité : **PawaPay UK Limited** (Royaume-Uni).

---

## 3. EJPay — rappel de ce qui est déjà en place chez SmartCabb

### 3.1 Couverture et produits

- Fournisseur **EJ PAY v3.6.7 (EJSARL)**, société congolaise (Kinshasa), API `https://api.ejsarl.cd`, guide janvier 2026.
- Opérateurs : **Vodacom M-Pesa (9)**, **Orange Money (10)**, **Airtel Money (17)**, **Africell Afrimoney (19)**.
- Devises : **CDF** et **USD** ; minimums configurables (`EJPAY_MIN_CDF=100`, `EJPAY_MIN_USD=1`).
- API : `POST /payment/c2b`, `POST /payment/b2c`, `POST /payment/b2c/bulk`, `GET /payment/{reference}`, `GET /payment/wallets`.
- Paiements **asynchrones** : réponse initiale toujours `PENDING`, validation client sur téléphone, statut final par callback signé ou polling.
- Statuts : `1` PENDING, `2` SUCCESS, `3` FAILED.

### 3.2 Intégration SmartCabb (déjà livrée)

- Backend : `ejpay-core.ts` (OAuth 2.0 client_credentials, token 300 s renouvelé à 90 %, cache mémoire + KV), `ejpay-routes.ts` (`/ejpay/config`, `/health`, `/collect`, `/status/:orderId`, `/webhook`, `/payout`, `/orders`, `/wallets`, `/orders/:orderId/refresh`).
- Sécurité : signature **HMAC-SHA512** `X-EJPay-Signature` sur le corps brut ; comparaison en temps constant ; idempotence par `orderId` ; contrôle du montant (statut `REVIEW` si écart > 1) ; `settledAt` anti-double crédit ; routes sortantes protégées par `X-Admin-Secret`.
- Callbacks : `callbackUrl` envoyée à chaque requête (pas de configuration dashboard) ; réponse 200 < 10 s ; **3 tentatives**.
- Règlement métier branché : recharge portefeuille passager, paiement de course, acompte de réservation, recharge chauffeur, retraits B2C avec réservation/recrédit automatique, push chauffeur.
- UI : `lib/ejpay-service.ts`, provider `ejpayProvider`, `useEjpayCheckout`, écrans passager/chauffeur, écran admin « Transactions Mobile Money », diagnostic `/ejpay/health`.
- Activation : drapeau `ejpayEnabled` dans `smartcabb_global_config` (désactivé par défaut) + secrets `EJPAY_CLIENT_ID`, `EJPAY_CLIENT_SECRET`, `EJPAY_WEBHOOK_SECRET`.

### 3.3 Points non documentés / à confirmer EJPay

- **Grille tarifaire** (C2B/B2C par opérateur, taxes, éventuels frais fixes) : absente du guide API et de nos docs → demander le contrat/grille écrite.
- **Délais de règlement** et modalités de settlement (vers compte bancaire / wallet opérateur).
- **Sandbox** dédié : non documenté dans notre intégration actuelle.
- **Remboursements** et **page de paiement hébergée** : non documentés.
- **Limites de transaction** par opérateur et taux de succès opérationnels.

---

## 4. Comparaison détaillée

| Critère | PawaPay | EJPay |
|---|---|---|
| Couverture géographique | 24 pays, 42 MMO | RDC (à confirmer si extension) |
| Opérateurs RDC | Airtel, Orange, Vodacom M-Pesa | M-Pesa, Orange, Airtel, **Afrimoney** |
| Devises | CDF, USD | CDF, USD |
| Collecte C2B | Oui, API v2 + Payment Page | Oui, API C2B (custom UI) |
| Décaissement B2C | Oui, unitaire + batch | Oui, unitaire + bulk |
| Remboursements | Oui (API refunds) | Non documenté |
| Remittances / cross-border | Oui | Non documenté |
| Sandbox | Oui, immédiat, isolé | Non documenté |
| Auth API | Bearer token dashboard + signature requêtes optionnelle | OAuth 2.0 client_credentials (token 5 min) |
| Sécurité callbacks | Signature HTTP Message Signatures (clés publiques tournantes) optionnelle + IP allowlist | HMAC-SHA512 statique (`whsec_…`) |
| Callbacks : configuration | Dashboard PawaPay | `callbackUrl` par requête |
| Callbacks : reprise | 8 tentatives ~25 min, renvoi 90 jours | 3 tentatives |
| Idempotence | UUID `depositId`/`payoutId` | `orderId` |
| Frais RDC | Publics : collecte 2,5–3,2 %, payout 1–2,16 % + taxes | À obtenir |
| Transparence tarifaire | Élevée (grille publique) | Faible (pas de grille publique) |
| Règlement | T+2 à T+11 jours ouvrés (local) | À confirmer |
| Préfinancement payouts | Wallet PawaPay à préfinancer | Solde wallet EJPay par opérateur/devise (`/payment/wallets`) |
| Support | 24/7, Discord / Slack Enterprise, anglais | Local RDC, français, relation existante |
| Documentation | Publique, complète, v2, anglais | Guide PDF v3.6.7, français/anglais, accès dashboard |
| Intégration SmartCabb | À développer (adaptateur + webhook + tests) | **Déjà opérationnelle** |
| Risque de migration | Moyen (nouveau provider, KYC, callbacks, tests) | Faible (inchangé) |
| Coût de switching | Développement + onboarding + double run | Nul |

---

## 5. Simulation de coûts (hors taxes, base 10 000 CDF)

| Opération | PawaPay Airtel | PawaPay Orange | PawaPay M-Pesa | EJPay |
|---|---:|---:|---:|---:|
| Encaissement 10 000 CDF — frais | 320 CDF (3,2 %) | 300 CDF (3,0 %) | 250 CDF (2,5 %) | À renseigner (contrat) |
| Net marchand | 9 680 CDF | 9 700 CDF | 9 750 CDF | À renseigner |
| Décaissement 10 000 CDF — frais | 216 CDF (2,16 %) | 100 CDF (1,0 %) | 200 CDF (2,0 %) | À renseigner |

> La comparaison financière réelle ne pourra être tranchée qu'avec la **grille EJPay écrite** (par opérateur, C2B/B2C, taxes, settlement). Les frais MMO officiels Airtel RDC indiquent par exemple 2 % C2B (payés par le client) et 1 % B2C (marchand) ; Orange fonctionne par contrat marchand avec jusqu'à 1 % client ; la marge agrégateur EJPay s'y ajoute.

---

## 6. Analyse pour SmartCabb

### 6.1 Arguments pour garder EJPay en principal

1. **Intégration terminée et testée** : backend, UI, admin, réconciliation, idempotence, sécurité webhook.
2. **Afrimoney couvert** : PawaPay ne le propose pas en RDC ; une partie des clients/chauffeurs Africell serait exclue.
3. **Support local francophone** et relation existante (EJSARL fournit aussi EJ SMS/OTP/WhatsApp).
4. **Pas de préfinancement séparé à mettre en place** immédiatement (le flux EJPay actuel fonctionne avec les wallets opérateurs).
5. **Time-to-market** : le test fermé Play Store ne doit pas être retardé par un changement de fournisseur.

### 6.2 Arguments pour PawaPay

1. **Tarifs publics et prévisibles** (1 % PawaPay + frais MMO), utiles comme référence de négociation face à EJPay.
2. **Sandbox immédiat** pour tester les parcours sans argent réel et mesurer les taux de succès par opérateur.
3. **Produits plus riches** : remboursements, paiements en lot, Payment Page, remittances, treasury/FX.
4. **Expansion internationale** : si SmartCabb ouvre Brazzaville, Kigali, Lusaka, etc., une seule intégration PawaPay couvre plusieurs marchés.
5. **Sécurité avancée** : signature des requêtes, callbacks signés avec clés tournantes, 8 tentatives de callback, reconciliation/statements.

### 6.3 Points de vigilance PawaPay

- **Pas d'Afrimoney en RDC**.
- **Frais de collecte 2,5–3,2 %** + taxes : à comparer avec EJPay ; sur des petites courses, l'impact est significatif.
- **Règlement T+2 à T+11 jours** : peut peser sur la trésorerie, surtout si les retraits chauffeurs doivent être payés rapidement alors que les fonds collectés ne sont pas encore réglés.
- **Payouts préfinancés** : il faut alimenter le wallet PawaPay avant de payer les chauffeurs.
- **Support Standard via Discord en anglais** ; un account manager dédié est réservé à Enterprise.
- **KYC/onboarding** et entité UK à intégrer dans le dossier conformité.

---

## 7. Recommandations

1. **Court terme (lancement Play Store)** : garder **EJPay** comme fournisseur actif ; demander à EJSARL sa **grille tarifaire écrite** (C2B/B2C par opérateur, taxes, settlement, limites) et un point sur les **taux de succès** et délais de règlement.
2. **Veille / négociation** : utiliser la grille publique PawaPay comme **benchmark** pour négocier les frais EJPay (notamment si volume > quelques millions CDF/mois).
3. **Test PawaPay en sandbox** (sans impact production) : créer un compte sandbox, tester dépôts/payouts sur Airtel/Orange/M-Pesa avec les montants et flux SmartCabb (recharge, course, acompte, retrait chauffeur), vérifier les callbacks et la réconciliation.
4. **Architecture multi-provider** : si PawaPay est retenu en second, ajouter un provider `pawapayProvider` derrière l'interface existante (`paymentService`) + routes `/pawapay/*` + webhook signé + mapping opérateurs (Afrimoney uniquement via EJPay), avec feature flag `pawapayEnabled`.
5. **Décision de bascule** : ne basculer 100 % que si les tests réels montrent un gain net (frais + taux de succès + settlement) et si l'absence d'Afrimoney est acceptable.
6. **Demander à PawaPay** un devis Enterprise ciblé **RDC / transport & logistics** : certains marchés ont des tarifs sectoriels (0,5 % de frais agrégateur en Ouganda par exemple) — à vérifier pour la RDC.

---

## 8. Questions à poser aux deux fournisseurs

- Grille complète C2B et B2C par opérateur en RDC (CDF et USD), **taxes incluses** ?
- Frais de settlement / retrait vers banque, délais exacts RDC, seuil minimum de settlement ?
- Préfinancement obligatoire ? Montant minimum du wallet ?
- Limites de transaction par opérateur (min/max, quotidien/mensuel) et règles sur les décimales CDF ?
- Taux de succès moyens par opérateur et procédure en cas de litige / transaction `PENDING` bloquée ?
- Remboursements et gestion des échecs de payout (recrédit automatique, délais) ?
- Support : langue, canal, SLA, horaires, interlocuteur RDC ?
- KYC/onboarding : documents requis, délais, entité contractante, facturation/TVA ?
- Sécurité : signature des callbacks obligatoire ou optionnelle, rotation des secrets, IP allowlist ?

---

## 9. Sources

- PawaPay — tarifs : https://www.pawapay.io/fees
- PawaPay — plans : https://www.pawapay.io/plans
- PawaPay — marchés : https://www.pawapay.io/markets
- PawaPay — providers / devises / décimales : https://docs.pawapay.io/v2/docs/providers
- PawaPay — démarrage, tokens, callbacks : https://docs.pawapay.io/getting_started et https://docs.pawapay.io/v2/docs/how_to_start
- PawaPay — signatures : https://docs.pawapay.io/v2/docs/signatures
- PawaPay — callbacks / reprises : https://docs.pawapay.io/v2/docs/what_to_know
- PawaPay — dépôts / payouts : https://docs.pawapay.io/v2/docs/deposits et https://docs.pawapay.io/v2/docs/payouts
- SmartCabb — intégration EJPay : `docs/EJPAY_INTEGRATION.md` (guide EJ PAY API v3.6.7, janvier 2026)
