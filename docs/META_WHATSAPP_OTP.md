# Intégration Meta WhatsApp Cloud API — OTP SmartCabb

> **Fournisseur** : Meta WhatsApp Cloud API (Graph API `v27.0`, configurable)
> **Usage** : envoi des codes OTP (`registration`, `reset-password`, `login`)
> **Template** : template `AUTHENTICATION` approuvé (défaut `smartcabb_otp`, langue `fr`, bouton `COPY_CODE`)
> **Fallback** : SMS EJ SMS (EJSARL) — conservé
> **Dernière mise à jour** : 2026-12-29

---

## 1. Vue d'ensemble

SmartCabb envoie les OTP WhatsApp via **Meta WhatsApp Cloud API** en priorité, puis bascule
automatiquement sur **SMS EJ SMS** si l'envoi Meta échoue (non configuré, timeout 8 s, refus API).
Le fournisseur WhatsApp est piloté par le secret Supabase `OTP_WHATSAPP_PROVIDER` :

| Mode `OTP_WHATSAPP_PROVIDER` | Comportement WhatsApp | Fallback SMS |
|---|---|---|
| `auto` (défaut) | Meta si configuré, sinon EJ SMS WhatsApp | Oui |
| `meta` | Meta uniquement | Oui (si Meta échoue) |
| `ejsms` | EJ SMS WhatsApp uniquement (ancien comportement) | Oui |
| `disabled` / `off` / `none` | Aucun WhatsApp | Oui (SMS uniquement) |

### Flux d'un envoi OTP

```
App (lib/otp-service.ts)
  └─ POST /functions/v1/make-server-2eb02e52/otp/send  { phone, purpose, channel }
       ├─ quotas KV (IP, téléphone, cooldown 60 s, plafond OTP_DAILY_BUDGET_MAX)
       ├─ createOTP(phone, purpose) → code 6 chiffres stocké 10 min
       ├─ sendOTPViaWhatsApp()
       │    ├─ Meta Cloud API  POST /{version}/{phone_number_id}/messages   (prioritaire)
       │    ├─ ou EJ SMS       POST /sms/whatsapp/otp                      (si mode ejsms / Meta absent)
       │    └─ si échec synchrone → sendOTPViaSMS()  EJ SMS POST /sms/send (fallback)
       └─ réponse { success, channel: "whatsapp"|"sms", provider?: "meta"|"ejsms", fallback? }
```

En cas de succès Meta, la réponse contient `messages[0].id` (identifiant `wamid…`).
Les statuts réels (`sent`, `delivered`, `read`, `failed`) arrivent ensuite sur le webhook
`POST /whatsapp/webhook`, signé par Meta (`X-Hub-Signature-256`).

> ⚠️ Si Meta accepte le message (HTTP 200) mais que la livraison échoue ensuite (`failed`),
> le SMS n'est **pas** renvoyé automatiquement (le code est déjà stocké et l'utilisateur peut
> redemander un code après le cooldown de 60 s). Le statut est conservé dans le KV
> `whatsapp_meta_msg:<wamid>`.

---

## 2. Ce qu'il faut faire côté Meta (checklist)

### 2.1 Compte et application

1. **Compte Meta Business** (Business Manager / portfolio) : `business.facebook.com`.
   - Faire vérifier l'entreprise (**Business Verification**) : documents administratifs de
     SmartCabb (RCCM, ID, justificatif d'adresse). C'est nécessaire pour passer en production
     et débloquer les limites d'envoi.
   - Ajouter un **moyen de paiement** dans WhatsApp Manager → Facturation (Meta facture les
     messages `AUTHENTICATION` selon le tarif du pays ; vérifier le tarif RDC dans le dashboard).
2. **Créer une app Meta** : `developers.facebook.com` → My Apps → Create App → type **Business**.
   - Ajouter le produit **WhatsApp** (Set up).
   - Dans **App settings → Basic**, récupérer :
     - **App ID**
     - **App Secret** (cliquer « Show ») → à coller dans `META_WHATSAPP_APP_SECRET`
3. **Numéro WhatsApp Business** :
   - Dans **WhatsApp → API Setup**, récupérer le **Phone Number ID** (identifiant numérique du
     numéro, pas le numéro lui-même) → `META_WHATSAPP_PHONE_NUMBER_ID`
   - Pour tester vite : utiliser le **numéro de test** fourni par Meta et ajouter jusqu'à 5
     destinataires de test autorisés.
   - Pour la production : ajouter un **numéro dédié** (non utilisé sur l'app WhatsApp classique
     ou Business), le vérifier par SMS/appel, faire valider le nom affiché (`SmartCabb`).
4. **Token permanent System User** (obligatoire pour la production, sinon le token temporaire
   expire en 24 h) :
   - Business Settings → Users → **System Users** → Add (rôle Admin ou Employee).
   - Assigner les actifs : l'app Meta et le **WhatsApp Business Account (WABA)**.
   - Generate New Token → sélectionner l'app → permissions :
     - `whatsapp_business_messaging`
     - `whatsapp_business_management`
   - Choisir l'expiration **Never** (ou la plus longue possible) et copier le token
     → `META_WHATSAPP_ACCESS_TOKEN`.
   - Noter aussi le **WABA ID** (WhatsApp → API Setup, ou Business Settings) : utile pour créer
     le template.

### 2.2 Créer le template OTP `AUTHENTICATION`

Le template doit être de catégorie **AUTHENTICATION**, approuvé par Meta, avec un bouton
**Copier le code** (`COPY_CODE`). Meta affiche un texte prédéfini localisé :
« `<CODE> est votre code de vérification.` » + bouton « Copier le code ».

**Via l'API** (remplacer `<WABA_ID>` et `<TOKEN>` — ne pas commiter le token) :

```bash
curl -X POST "https://graph.facebook.com/v27.0/<WABA_ID>/message_templates" \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "smartcabb_otp",
    "language": "fr",
    "category": "AUTHENTICATION",
    "message_send_ttl_seconds": 600,
    "components": [
      { "type": "BODY", "add_security_recommendation": true },
      { "type": "FOOTER", "code_expiration_minutes": 10 },
      {
        "type": "BUTTONS",
        "buttons": [
          { "type": "OTP", "otp_type": "COPY_CODE", "text": "Copier le code" }
        ]
      }
    ]
  }'
```

- `code_expiration_minutes: 10` correspond à la durée de validité OTP SmartCabb (10 min).
- Attendre le statut **APPROVED** dans WhatsApp Manager → Message templates (peut prendre
  quelques minutes à quelques heures).
- Le nom et la langue doivent correspondre aux secrets `META_WHATSAPP_TEMPLATE_NAME` et
  `META_WHATSAPP_TEMPLATE_LANG` (défaut `smartcabb_otp` / `fr`).
- Le template a un bouton : laisser `META_WHATSAPP_TEMPLATE_HAS_BUTTON=true` (défaut).
  Pour un template sans bouton (cas particulier / zero-tap), mettre `false`.
- **One-tap autofill** (optionnel, plus tard) : nécessite le package Android
  `com.smartcabb.app` et l'empreinte SHA-256 de signature de l'app ; créer alors un template
  `ONE_TAP`. Le code actuel envoie le payload compatible (body + bouton URL index 0).

### 2.3 Configurer le webhook

1. D'abord créer les secrets Supabase (§3) et déployer l'Edge Function (§6) — le webhook
   refuse toute vérification si `META_WHATSAPP_WEBHOOK_VERIFY_TOKEN` est absent.
2. Dans l'app Meta : **WhatsApp → Configuration (Webhooks)** :
   - **Callback URL** :
     `https://zaerjqchzqmcxqblkfkg.supabase.co/functions/v1/make-server-2eb02e52/whatsapp/webhook`
   - **Verify token** : la même valeur que `META_WHATSAPP_WEBHOOK_VERIFY_TOKEN`
     (générer une chaîne aléatoire longue, ex. `openssl rand -hex 24` ou
     `[guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')` en PowerShell).
   - Cliquer **Verify and save** : Meta appelle `GET /whatsapp/webhook?hub.mode=subscribe&hub.verify_token=…&hub.challenge=…`
     et l'Edge Function renvoie le `hub.challenge`.
3. Dans **Webhook fields**, souscrire au champ **`messages`** (obligatoire pour recevoir les
   statuts `sent`/`delivered`/`read`/`failed`).

> Le POST webhook est protégé par la signature HMAC-SHA256 de Meta
> (`X-Hub-Signature-256`, calculée avec l'App Secret). Sans signature valide → HTTP 401.

---

## 3. Secrets Supabase (Edge Functions → Secrets)

Aucune valeur ne doit être commitée. Projet production : `zaerjqchzqmcxqblkfkg`.

| Secret | Obligatoire | Description |
|---|---|---|
| `META_WHATSAPP_ACCESS_TOKEN` | ✅ | Token permanent System User (permissions `whatsapp_business_messaging`, `whatsapp_business_management`) |
| `META_WHATSAPP_PHONE_NUMBER_ID` | ✅ | Phone Number ID numérique (pas le numéro) |
| `META_WHATSAPP_APP_SECRET` | ✅ (webhook) | App Secret Meta pour vérifier `X-Hub-Signature-256` |
| `META_WHATSAPP_WEBHOOK_VERIFY_TOKEN` | ✅ (webhook) | Chaîne aléatoire choisie par vous, à recopier dans Meta |
| `META_WHATSAPP_TEMPLATE_NAME` | ❌ | Défaut : `smartcabb_otp` |
| `META_WHATSAPP_TEMPLATE_LANG` | ❌ | Défaut : `fr` (doit correspondre au template approuvé) |
| `META_WHATSAPP_TEMPLATE_HAS_BUTTON` | ❌ | Défaut : `true` (bouton Copier le code) |
| `META_WHATSAPP_API_VERSION` | ❌ | Défaut : `v27.0` |
| `META_WHATSAPP_API_BASE` | ❌ | Défaut : `https://graph.facebook.com` (ne pas modifier en prod) |
| `OTP_WHATSAPP_PROVIDER` | ❌ | `auto` (défaut) \| `meta` \| `ejsms` \| `disabled` |

Secrets EJ SMS à **conserver** (fallback SMS et mode `ejsms`) :
`EJSMS_CLIENT_ID`, `EJSMS_CLIENT_SECRET`, `EJSMS_SENDER=SMARTCABB`, `EJSMS_WEBHOOK_SECRET`.

> Vérifier qu'aucun secret n'a d'espace ou de guillemet parasite : `GET /whatsapp/config`
> (compte admin) renvoie des booléens/longueurs et `hasOuterWhitespace` sans jamais exposer
> les valeurs.

---

## 4. Endpoints SmartCabb

Montés sous `/functions/v1/make-server-2eb02e52` :

| Méthode | Route | Rôle |
|---|---|---|
| `GET` | `/whatsapp/webhook` | Vérification Meta (`hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`) |
| `POST` | `/whatsapp/webhook` | Réception des statuts WhatsApp (signature `X-Hub-Signature-256` obligatoire) |
| `GET` | `/whatsapp/config` | Diagnostic : `provider`, `mode`, `whatsappConfigured`, `metaConfigured`, `ejsmsConfigured`, `webhookConfigured` ; `diagnostics` réservé à l'admin |
| `POST` | `/otp/send` | Envoi OTP (inchangé côté client) — réponse enrichie `provider: "meta" \| "ejsms"` |
| `POST` | `/otp/verify` | Vérification OTP (inchangé) |

### Statuts stockés dans le KV

- `whatsapp_meta_msg:<wamid>` : créé à l'envoi (`ACCEPTED`), mis à jour par le webhook
  (`SENT`, `DELIVERED`, `READ`, `FAILED`), avec `delivered_at`, `read_at`, `failed_at`,
  `last_error`, `dlr` (sans le code OTP).
- `whatsapp_meta_status:<wamid>` : trace d'audit si un statut arrive sans enregistrement local.

Le contenu des messages entrants n'est jamais journalisé (le canal est sortant uniquement).

---

## 5. Erreurs Meta fréquentes

| Code / symptôme | Cause probable | Action |
|---|---|---|
| `190` / `102` / `463` token expiré ou invalide | Token temporaire ou révoqué | Régénérer le token System User permanent |
| `100` Invalid parameter | Numéro ou payload invalide | Vérifier le format `243XXXXXXXXX` et le template |
| `132001` Template does not exist | Nom/langue non approuvés ou mauvais `META_WHATSAPP_TEMPLATE_LANG` | Vérifier le template approuvé et les secrets |
| `132000` Number of parameters mismatch | Template modifié sans bouton / paramètres | Vérifier `META_WHATSAPP_TEMPLATE_HAS_BUTTON` et recréer le template si besoin |
| `132018` Button type mismatch | Bouton template non `COPY_CODE`/`ONE_TAP` | Recréer le template avec `otp_type: COPY_CODE` |
| `131026` Message undeliverable | Destinataire sans WhatsApp / numéro invalide / désinscrit | Le fallback SMS prend le relais si l'échec est synchrone |
| `131047` Re-engagement | Fenêtre de 24 h expirée (surtout templates MARKETING/UTILITY) | Les templates AUTHENTICATION déclenchés par l'utilisateur sont prévus pour l'OTP ; vérifier le template |
| `130429` / `131056` / `80007` | Limite de débit (numéro / paire) | Attendre, monter de palier ; le fallback SMS protège l'utilisateur |
| `131062` | Envoi vers un BSUID | Envoyer vers un numéro de téléphone (`to`) |
| Timeout 8 s | API Meta lente/injoignable | Fallback SMS automatique |

---

## 6. Déploiement et tests

### 6.1 Déployer l'Edge Function

```powershell
& "C:\Users\smart\scoop\apps\supabase\current\supabase.exe" functions deploy make-server-2eb02e52 `
  --project-ref zaerjqchzqmcxqblkfkg --use-api --no-verify-jwt
```

`verify_jwt = false` est indispensable pour que Meta puisse appeler le webhook sans JWT ;
la sécurité du endpoint repose sur la signature HMAC et le verify token.

### 6.2 Vérifier la configuration

```powershell
$anon = "<SUPABASE_ANON_KEY>"
curl "https://zaerjqchzqmcxqblkfkg.supabase.co/functions/v1/make-server-2eb02e52/whatsapp/config" `
  -H "Authorization: Bearer $anon"
```

Réponse attendue : `metaConfigured: true`, `webhookConfigured: true`, `provider: "meta"` (en mode `auto`).
Avec un JWT admin, `diagnostics.meta` donne les booléens/longueurs pour repérer un secret mal collé.

### 6.3 Tester la vérification webhook

```powershell
curl "https://zaerjqchzqmcxqblkfkg.supabase.co/functions/v1/make-server-2eb02e52/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=<VERIFY_TOKEN>&hub.challenge=12345"
# → doit renvoyer exactement : 12345
```

### 6.4 Tester un OTP réel

1. En mode test Meta : ajouter votre numéro dans **API Setup → To** (destinataires autorisés).
2. Appeler `POST /otp/send` avec le même bearer anon que l'app :

```powershell
curl -X POST "https://zaerjqchzqmcxqblkfkg.supabase.co/functions/v1/make-server-2eb02e52/otp/send" `
  -H "Content-Type: application/json" `
  -H "Authorization: Bearer $anon" `
  -d '{"phone":"+243XXXXXXXXX","purpose":"registration","channel":"auto"}'
```

3. Vérifier :
   - le message WhatsApp reçu avec le template `smartcabb_otp` et le bouton « Copier le code » ;
   - les logs Edge Function : `✅ [OTP/WHATSAPP] [Meta] Code envoyé → … id wamid…` ;
   - le webhook : `✅ [WHATSAPP/WEBHOOK] delivered → wamid…` ;
   - dans WhatsApp Manager → **Insights / Message logs**, le message et son statut.
4. Tester le fallback : avec un numéro sans WhatsApp ou en mettant temporairement un mauvais
   token Meta, `POST /otp/send` doit répondre `channel: "sms"`, `fallback: true`.

---

## 7. Sécurité, coûts et conformité

- **Secrets** : uniquement dans Supabase Secrets ; jamais dans le repo, l'app ni les logs.
- **Code OTP** : jamais journalisé en clair (ni par Meta core, ni par le webhook).
- **Webhook** : HMAC-SHA256 sur le corps brut (`X-Hub-Signature-256`), comparaison en temps
  constant ; `verify_token` comparé en temps constant ; événements d'un autre
  `phone_number_id` ignorés.
- **Anti-abus** : quotas OTP existants conservés (IP, numéro, cooldown 60 s, plafond
  `OTP_DAILY_BUDGET_MAX`).
- **Coûts** : Meta facture les messages `AUTHENTICATION` (tarif pays). Suivre la consommation
  dans WhatsApp Manager → Facturation et garder le plafond `OTP_DAILY_BUDGET_MAX` actif.
- **Données** : statuts et numéro stockés dans le KV Supabase, comme pour EJ SMS/EJPay ;
  durée de conservation alignée sur la politique de confidentialité.

---

## 8. Rollback

- **Revenir à WhatsApp EJ SMS sans redéployer** : mettre `OTP_WHATSAPP_PROVIDER=ejsms`
  dans les secrets Supabase (le fallback SMS reste actif). Si le changement de secret n'est pas
  pris en compte à chaud, redéployer l'Edge Function.
- **Passer en SMS uniquement** : `OTP_WHATSAPP_PROVIDER=disabled`.
- **Désactiver Meta uniquement** : supprimer `META_WHATSAPP_ACCESS_TOKEN` et
  `META_WHATSAPP_PHONE_NUMBER_ID` (en mode `auto`, retour à EJ SMS s'il est configuré).
- **Code** : `git revert` du commit d'intégration puis redéploiement.

---

## 9. Fichiers concernés

| Fichier | Rôle |
|---|---|
| `supabase/functions/make-server-2eb02e52/meta-whatsapp-core.ts` | Client Meta Cloud API (config, payload template, envoi, signature webhook, KV statuts) |
| `supabase/functions/make-server-2eb02e52/whatsapp-routes.ts` | Webhook Meta (`GET`/`POST`) + diagnostic `/whatsapp/config` |
| `supabase/functions/make-server-2eb02e52/otp-core.ts` | Sélection du fournisseur WhatsApp (`OTP_WHATSAPP_PROVIDER`) + fallback |
| `supabase/functions/make-server-2eb02e52/otp-routes.ts` | `/otp/send` renvoie `provider` |
| `supabase/functions/make-server-2eb02e52/index.ts` | Montage des routes `/whatsapp` |
| `lib/otp-service.ts` | Type `provider` côté client (aucun changement d'UX) |
| `docs/EJSMS_INTEGRATION.md` | Mise à jour de la chaîne OTP (Meta prioritaire, EJ SMS en secours) |
| `AGENTS.md` | Liste des secrets `META_WHATSAPP_*` et `OTP_WHATSAPP_PROVIDER` |
