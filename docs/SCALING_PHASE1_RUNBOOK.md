# Runbook — Phase 1 scaling (cache config, polling, budgets OTP/SMS)

> Date : 23 décembre 2026
> Branche : `perf/phase1` (à fusionner après vérification preview Vercel / tests).

## 1. Ce qui change

| Changement | Fichier | Effet |
|---|---|---|
| Proxy Edge Vercel cache CDN de la config publique | `api/public-config.ts` | `/api/public-config` (config) et `/api/public-config?version=1` (version) sont mis en cache CDN (`s-maxage=45` / `30`) + micro-cache mémoire 10 s / 5 s. En cas d'erreur, réponse `503 no-store` → fallback direct Supabase côté client. |
| Frontend `useAdminConfig` | `hooks/useAdminConfig.ts` | Essaie `/api/public-config` d'abord, fallback direct Supabase ; polling `/config/version` passé de 60 s à **5 min**, suspendu si onglet masqué, vérification au retour d'onglet si > 5 min. |
| Cache mémoire config Edge Function | `supabase/functions/make-server-2eb02e52/config-routes.ts` | `smartcabb_global_config` mise en cache 30 s par isolate ; invalidée immédiatement dans `/config/update` (local) et au bout de 30 s max sur les autres isolates. |
| Plafonds quotidiens globaux OTP/SMS | `supabase/functions/lib/rate-limit.ts`, `otp-routes.ts`, `sms-routes.ts` | Secrets optionnels `OTP_DAILY_BUDGET_MAX` et `SMS_DAILY_BUDGET_MAX` (désactivés si absents/0). Blocage 503 `OTP_DAILY_BUDGET_REACHED` / `SMS_DAILY_BUDGET_REACHED` quand le plafond est atteint. |

**Non modifié** : Android, iOS, paiements, logique métier, endpoints existants. Le fallback direct garantit le fonctionnement même si le proxy Vercel est indisponible (ou en `npm run dev` sans `/api`).

## 2. Déploiement

1. Pousser la branche `perf/phase1` et vérifier le **preview Vercel** (le build doit inclure la fonction Edge `api/public-config`).
2. Tester sur le preview :
   ```bash
   curl -i "https://<preview>/api/public-config"
   curl -i "https://<preview>/api/public-config?version=1"
   ```
   Vérifier :
   - HTTP 200, JSON valide ;
   - `Cache-Control: public, max-age=15, s-maxage=45, stale-while-revalidate=300` pour la config ;
   - `x-vercel-cache: HIT` (ou `MISS` puis `HIT`) sur des appels successifs ;
   - fallback : si on simule une erreur, le frontend charge quand même la config via Supabase.
3. Fusionner sur `main` après validation (déploiement Vercel production automatique).
4. Redéployer l'Edge Function Supabase (prod et staging) pour appliquer le cache config et les plafonds :
   ```powershell
   supabase functions deploy make-server-2eb02e52 --project-ref zaerjqchzqmcxqblkfkg --use-api --no-verify-jwt
   ```
5. Configurer les secrets Supabase (optionnels mais recommandés) :
   ```
   OTP_DAILY_BUDGET_MAX=500
   SMS_DAILY_BUDGET_MAX=500
   ```
   Laisser `RATE_LIMIT_GLOBAL_MAX` à 0 (CGNAT RDC) ou l'activer prudemment après mesure.

## 3. Vérifications post-déploiement

- [ ] `GET /api/public-config` répond 200 avec cache CDN.
- [ ] Le site vitrine charge la config (`rideOrderingEnabled` correct) via le réseau : requêtes vers `/api/public-config`, plus d'appel direct Supabase `/config/get` en fonctionnement normal.
- [ ] En dev local (`npm run dev`), le fallback direct Supabase fonctionne.
- [ ] Modifier la config admin : propagation visible ≤ 30–45 s (cache CDN) + vérification version (≤ 5 min pour un onglet déjà ouvert).
- [ ] Admin : sauvegarde config OK, `configVersion` continue d'augmenter, aucune régression sur `/config/get` direct.
- [ ] OTP/SMS : envoi normal tant que le plafond n'est pas atteint ; si `OTP_DAILY_BUDGET_MAX` est petit (test), le 1er envoi passe, les suivants renvoient 503 code `OTP_DAILY_BUDGET_REACHED`.
- [ ] `npm run build` OK ; `npx tsc --noEmit` sans nouvelle erreur.

## 4. Garde-fous à mettre en place côté console (hors code)

### Vercel
- Vérifier **Settings → Billing → Spend Management** : alerte à 75 % et budget max (par ex. 100 $/mois).
- Surveiller **CDN Requests / Fast Data Transfer** ; activer le palier **Flat Rate CDN 20 $/mois (10 M requêtes / 50 To)** si dépassement récurrent de 1 M/mois.
- Vérifier le cache de `/api/public-config` dans **Observability / Logs**.

### Supabase
- Passer en **Pro** (25 $/mois) si ce n'est pas déjà fait ; activer les alertes d'usage.
- Vérifier **Edge Function Invocations**, **Egress**, **CPU** ; `Spend Cap` activé par défaut sur Pro.
- Définir `/health` + `/api/public-config` comme endpoints de monitoring synthétique.

### WAF / rate limiting (Cloudflare recommandé devant l'API)
- Cloudflare **Free** : WAF managé de base + 1 règle rate limiting IP.
- Cloudflare **Pro (~20–25 $/mois)** : 2 règles rate limiting, WAF managé, Super Bot Fight Mode.
- Règles conseillées (à ajuster avec le CGNAT RDC) :
  - `/auth/login` et `/auth/signup` : 20 requêtes/min/IP + challenge si bot ;
  - `/otp/send` : 5 requêtes/15 min/numéro et 20/h/IP (déjà en code) + règle WAF 30/min/IP ;
  - `/sms/send` : 10/min/IP ;
  - `/config/get` et `/config/version` : laisser passer (cache CDN) ; bloquer les User-Agents vides suspects.
- Optionnel : CAPTCHA/Turnstile sur inscription si attaques SMS-bombing.

## 5. Rollback

- **Vercel** : redéployer le commit précédent ou retirer `api/public-config.ts` ; le frontend retombe automatiquement sur Supabase via le fallback.
- **Supabase** : `git revert` du commit puis redéploiement Edge Function ; les secrets `OTP_DAILY_BUDGET_MAX` / `SMS_DAILY_BUDGET_MAX` peuvent être supprimés sans redéploiement pour désactiver les plafonds.
