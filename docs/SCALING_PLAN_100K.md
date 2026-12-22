# Plan technique chiffré — SmartCabb face à 100 000 visiteurs

> Date : 22 décembre 2026
> Hypothèses : **Vercel Pro déjà actif** ; backend Supabase Edge Function `make-server-2eb02e52` + table KV `kv_store_2eb02e52` ; application React/Vite servie en statique.
> Les montants sont en **USD hors taxes**, tarifs publics décembre 2026 (Vercel, Supabase, Cloudflare), à revérifier au moment de l'achat. Les coûts SMS/WhatsApp, cartes/géocodage et fournisseurs de paiement sont **hors périmètre** (à chiffrer séparément).

---

## 1. Objectif et définition de « 100 000 visiteurs »

« 100 000 visiteurs » peut désigner trois réalités très différentes. Le plan cible les trois, par ordre de priorité :

| Scénario | Définition | Priorité | Cible technique |
|---|---|---|---|
| **A — Croisière** | 100 000 visiteurs/mois (~3 300/jour, 50–100 simultanés) | P0 — obligatoire | Site + API fluides, coût maîtrisé |
| **B — Campagne** | 100 000 visiteurs/jour (~4 200/h, 500–1 000 simultanés en pointe) | P1 — objectif marketing | Site vitrine + app stables malgré les pics |
| **C — Pic viral** | 100 000 visiteurs en quelques minutes | P2 — résilience | Site vitrine toujours disponible ; API dégradée maîtrisée plutôt qu'effondrement |

**Constat actuel** : le site statique Vercel tient 100 000 visiteurs sans difficulté grâce au CDN. Le risque est concentré sur **l'API Supabase** (une seule Edge Function + une seule table KV) et sur les **appels automatiques** du frontend.

---

## 2. Modèle de trafic et volumes de requêtes

### 2.1 Hypothèses

- 1 visite = 1 chargement de page + assets statiques (CDN Vercel).
- Le site vitrine appelle `GET /config/get` au chargement et `GET /config/version` toutes les 60 s tant que l'onglet reste ouvert (`hooks/useAdminConfig.ts`).
- Session moyenne retenue : **2 minutes** → ~1,7 requêtes API par visite pour le site vitrine.
- Un utilisateur qui ouvre l'app ajoute ~5 appels initiaux (passagers, chauffeurs, courses, promos, settings) + polling actif (config, position, statut).
- Les assets Vercel comptent ~15–25 requêtes CDN par visite (HTML + JS + CSS + images).

### 2.2 Volumes estimés

| Scénario | Visites/mois | Requêtes API/mois (sans cache) | Débit moyen | Débit de pointe estimé | Requêtes CDN/mois |
|---|---:|---:|---:|---:|---:|
| **A — 100k/mois** | 100 000 | ~200 000 (config) + app | ~0,1 req/s | 2–5 req/s | ~1,5–2,5 M |
| **B — 100k/jour** | 3 000 000 | ~6–15 M (config/polling) + app | ~2–6 req/s | 30–80 req/s | ~45–75 M |
| **C — 100k simultanés** | — | 100 000 requêtes immédiates + **~1 667 req/s** de polling config | — | >2 000 req/s | pic >100k req en quelques secondes |

> **Lecture** : en scénario B, le polling `/config/version` + `/config/get` représente à lui seul plusieurs millions d'invocations Edge Function, soit **plus que le quota Pro inclus (2 M/mois)**. En scénario C, sans cache, le backend est submergé en quelques secondes. Le cache CDN de la config est donc le levier n°1.

### 2.3 Répartition cible après optimisations

| Levier | Effet attendu |
|---|---|
| Cache CDN `/config/get` + `/config/version` (TTL 30–60 s) | > 95 % de hit CDN ; origine < 1–5 req/s même en pic |
| Réduction polling frontend (60 s → 5 min / onglet visible uniquement) | −80 % d'appels `/config/version` |
| Endpoint unique `/app/bootstrap` | −60 % d'appels initiaux de l'app (5 → 1–2) |
| Cache mémoire config dans l'Edge Function (TTL 30 s) | −90 % de lectures DB pour la config |
| Caching géocodage + réduction fréquence reverse geocode chauffeur | −80 à −95 % d'appels OSM/Nominatim |
| Rate limiting/WAF + CAPTCHA OTP | Protection coûts SMS et bots |

---

## 3. Goulots d'étranglement identifiés (état actuel)

| # | Goulot | Impact | Preuve / code |
|---|---|---|---|
| 1 | `useAdminConfig` : `/config/get` à chaque visite + `/config/version` toutes les 60 s | Chaque visiteur du site vitrine génère des appels API | `hooks/useAdminConfig.ts` |
| 2 | Edge Function unique pour toutes les routes | Tout ralentit ensemble en cas de pic | `supabase/functions/make-server-2eb02e52/index.ts` |
| 3 | Table KV unique `kv_store_2eb02e52` (config, users, courses, logs, tokens…) | Lectures/écritures concentrées, lignes lourdes, pas de scalabilité horizontale simple | `kv_store.ts`, code Edge |
| 4 | Limiteur global désactivé par défaut (`RATE_LIMIT_GLOBAL_MAX=0`) | Aucune protection générale contre bots/pics | `supabase/functions/lib/rate-limit.ts` |
| 5 | Positions chauffeurs : écriture de toute la fiche `driver:<id>` toutes les ~5 s | Écritures DB fréquentes et volumineuses | `DriverDashboardNew.tsx`, `driver-routes.ts` |
| 6 | `reverseGeocode` appelé à chaque mise à jour GPS | Dépendance OSM/Nominatim public, limite d'usage | `DriverDashboardNew.tsx` |
| 7 | Dashboard/admin charge jusqu'à 1 000 courses | Réponses lourdes, CPU/egress | `useSupabaseData.ts` |
| 8 | OSM/Nominatim/OSRM publics | Ne supportent pas un trafic de masse | services tiers |
| 9 | Quotas Supabase Pro | 2 M invocations Edge, 250 Go egress, 100k MAU, Micro compute | tarifs Supabase |

---

## 4. Architecture cible

```
Visiteurs ──► Vercel CDN (Pro, Flat Rate CDN)
                 │  ├─ HTML / JS / CSS / images (cache immutable)
                 │  └─ /api/public-config (Edge Function Vercel + cache CDN)
                 │        └─ cache miss ──► Supabase /config/get
                 │
                 ├─ App : appels API directs (auth, courses, OTP…)
                 ▼
        Cloudflare (optionnel Phase 2 : WAF, rate limiting, cache règles)
                 │
                 ▼
       Supabase Edge Function (Hono)
          ├─ cache mémoire config (30 s)
          ├─ rate limiting ciblé + budget SMS
          ├─ routes publiques légères /app/bootstrap, online-drivers
          └─ Postgres
               ├─ kv_store_2eb02e52 (config, profils)
               └─ tables dédiées à partir de Phase 3 :
                  driver_locations, rides, ride_requests, notifications, rate_limits
```

**Décision d'architecture recommandée** :
- **Phase 1 (rapide, sans changement lourd)** : cache CDN de la config via proxy Edge Vercel same-origin (`/api/public-config` + `/api/config/version`) ou règles de cache Cloudflare devant `api.smartcabb.com` ; réduction du polling front ; cache mémoire Edge ; alertes et WAF.
- **Phase 2 (campagne 100k/jour)** : endpoint bootstrap, pagination, cache géocodage, rate limiting avancé, tests de charge, plan Supabase Pro + compute adapté.
- **Phase 3 (pic viral / app à fort trafic)** : sortir les écritures chaudes du KV (positions, courses, rate limits, notifications) vers des tables dédiées ; cache distribué ; file d'attente si nécessaire.

---

## 5. Plan d'action détaillé, effort et priorités

### Phase 0 — Mesure et garde-fous (2–3 jours-homme)

| Tâche | Détail | Effort | Priorité |
|---|---|---:|---|
| Tableau de bord et alertes | Supabase Usage + Vercel Spend Management, seuils 50/75/90 %, alerte budget SMS | 0,5 j | P0 |
| Baseline de charge | Test k6 sur staging : 100, 500, 1 000, 5 000 VU ; mesurer p50/p95/p99, erreurs, CPU, invocations Edge | 1 j | P0 |
| Inventaire endpoints | Classer public / auth / admin / paiement ; identifier réponses cacheables et polling | 0,5 j | P0 |
| Plan de rollback | Flags, endpoints de secours, message maintenance | 0,5 j | P0 |

**Coût** : 0 $ (outils inclus ; k6 open source). **Critère de sortie** : baseline chiffrée et seuils d'alerte actifs.

### Phase 1 — Cache et réduction du polling (4–6 jours-homme)

| Tâche | Implémentation | Effort | Priorité |
|---|---|---:|---|
| Proxy cache config | `/api/config/get` et `/api/config/version` via Edge Function Vercel (ou Cloudflare Cache Rules) avec `Cache-Control: public, s-maxage=30–60, stale-while-revalidate=300` ; fallback direct Supabase si erreur | 1,5 j | P0 |
| Réduire le polling front | `useAdminConfig` : polling 60 s → 5 min, suspendu si `document.hidden` ; cache localStorage avec TTL ; ne pas bloquer le rendu | 1 j | P0 |
| Cache mémoire Edge | `smartcabb_global_config` en mémoire 30 s dans l'Edge Function ; invalider via `configVersion` | 0,5 j | P0 |
| Rate limiting ciblé | Garder limites auth/OTP/SMS existantes ; ajouter limites par route (config via cache, auth 20/min/IP+identifiant, OTP par numéro + budget quotidien) ; activer WAF/rate limit Cloudflare/Vercel avec prudence CGNAT | 1,5 j | P0 |
| Protection coûts OTP/SMS | Plafond quotidien/mensuel, alerte à 70 %, CAPTCHA/Turnstile sur inscription si bot | 1 j | P0 |

**Coût récurrent** : Vercel Pro + $20/mois Flat Rate CDN 10 M requêtes si >1 M requêtes/mois ; Supabase Pro $25/mois ; Cloudflare Free 0 $ (optionnel).
**Effort** : 4–6 j. **Gain attendu** : origin config < 5 req/s même à 100k simultanés ; −80 % d'invocations Edge.

### Phase 2 — Backend et frontend prêts pour 100k/jour (8–12 jours-homme)

| Tâche | Détail | Effort | Priorité |
|---|---|---:|---|
| Endpoint `/app/bootstrap` | Renvoie en un appel config utile + flags (maintenance, rideOrdering) + version + infos minimales ; remplacer les appels parallèles du hook | 1,5 j | P1 |
| Alléger les réponses | Pagination par défaut, `select` ciblé, suppression des champs inutiles, compression/ETag, limite `/admin/rides` | 1,5 j | P1 |
| Cache géocodage/itinéraires | Cache mémoire/KV par adresse et coordonnées arrondies ; reverse geocode seulement si déplacement > 100 m ou toutes les 30 s ; fournisseur cartes dédié si volume | 2 j | P1 |
| Réduire polling app | Statuts/positions moins fréquents hors course active ; pas de polling quand onglet caché | 1 j | P1 |
| Optimiser images/front | WebP/AVIF, compression `hero-*`, retirer images lourdes non utilisées, vérifier poids initial (~1–2 Mo max) | 1 j | P1 |
| Tests de charge & tuning | k6 scénarios : visite site, ouverture app, polling, course active ; objectifs p95 < 500 ms, erreurs < 1 % | 2 j | P1 |
| Runbook incident | Procédure bascule cache/maintenance, contacts, flags | 1 j | P1 |

**Coût récurrent estimé** : Vercel $40/mois (Pro + Flat Rate CDN 10 M req/50 To) ; Supabase Pro $25 + compute Small $5 ou Medium +$50 selon CPU DB ; dépassements Edge ~$0–20 ; Cloudflare Workers Paid $5 (ou Pro $25) si WAF/cache API. **Total ~75–125 $/mois** hors cartes/SMS.
**Effort** : 8–12 j. **Critère de sortie** : 100k visites/jour simulées sur staging avec p95 API < 500 ms et < 1 % d'erreurs.

### Phase 3 — Résilience pic viral / montée en charge réelle (15–25 jours-homme)

| Tâche | Détail | Effort | Priorité |
|---|---|---:|---|
| Tables dédiées hautes écritures | `driver_locations` (upsert par chauffeur), `ride_requests`, `notifications`, `rate_limits`, `sms_logs` ; index et RLS | 6–10 j | P2 |
| Cache distribué | Upstash Redis / Cloudflare KV pour config, sessions rate-limit, positions chaudes | 2–3 j | P2 |
| API Edge/multi-région | Séparer fonctions publiques (config, health) des fonctions métier ; envisager régions proches RDC (ex. Afrique du Sud/Europe) | 3–5 j | P2 |
| File d'attente | Pour notifications/push/paiements et pics de matching | 2–3 j | P2 |
| Observabilité avancée | Logs structurés, traces, dashboard Grafana/Sentry, tests synthétiques | 2 j | P2 |

**Coût récurrent estimé** : Vercel ~$40–120 ; Supabase Pro + Medium/Large compute **$50–100** de plus (total ~$75–125 Supabase) ; Cloudflare Pro $25 ou Workers $5+ ; cache distribué ~$10–30 ; **total ~150–300 $/mois** (hors cartes/SMS) pour les visiteurs/lecture. Si 100k utilisateurs **actifs dans l'app** avec courses/écritures/paiements simultanés, prévoir une architecture dédiée et un budget supérieur (à chiffrer après test de charge).

---

## 6. Chiffrage récapitulatif

### 6.1 Coûts récurrents mensuels (USD HT)

| Poste | Scénario A (100k/mois) | Scénario B (100k/jour) | Scénario C (pic viral) |
|---|---:|---:|---:|
| **Vercel Pro** (plateforme + CDN) | 20–40 $ | 40 $ | 40–120 $ |
| **Supabase Pro** (plan + compute + overages) | 25 $ | 30–75 $ | 75–150 $ |
| **Cloudflare** (DNS/WAF/Workers) | 0 $ | 0–25 $ | 25–55 $ |
| **Cache distribué / monitoring** | 0 $ | 0–15 $ | 15–40 $ |
| **Total infra estimé** | **45–65 $/mois** | **70–155 $/mois** | **155–365 $/mois** |

> Non inclus : SMS/WhatsApp EJ SMS, emails transactionnels, cartes/tuiles/géocodage (OSM self-hosted ou Mapbox/MapTiler/Google), Firebase, éventuels frais bancaires/paiement. Prévoir **+10 % TVA/taxes** selon votre adresse de facturation.

### 6.2 Coût unique de mise en œuvre (jours-homme)

| Phase | Effort | Impact |
|---|---:|---|
| Phase 0 — mesure | 2–3 j | Priorisation, alertes |
| Phase 1 — cache/polling/rate limit | 4–6 j | Absorbe les pics de lecture, sécurise les coûts |
| Phase 2 — 100k/jour | 8–12 j | Objectif campagne marketing |
| Phase 3 — pic viral / app massive | 15–25 j | Résilience long terme |
| **Total Phases 0–2** | **14–21 j** | Cible recommandée avant campagne |
| **Total avec Phase 3** | **29–46 j** | Cible si 100k simultanés / forte croissance |

---

## 7. Objectifs de performance et de coût (SLO)

| Indicateur | Cible |
|---|---|
| Disponibilité site vitrine | ≥ 99,9 % |
| Disponibilité API endpoints publics | ≥ 99,5 % |
| Latence API p95 | < 500 ms (hors géocodage/paiement) |
| Taux d'erreur 5xx | < 0,5 % |
| Cache hit `/config/get` | > 95 % |
| Invocations Edge Function | < 1,5 M/mois en scénario A/B optimisé |
| Egress Supabase | < 200 Go/mois (marge sous 250 Go) |
| Budget alerte | 50 / 75 / 90 % du plafond mensuel |
| Activation des flags coûts | Alerte SMS/OTP à 70 % du budget quotidien |

---

## 8. Risques et parades

| Risque | Probabilité | Impact | Parade |
|---|---|---|---|
| Pic de polling config | Élevée | Élevé | Cache CDN + réduction polling + cache mémoire |
| Bots inscription/OTP → facture SMS | Moyenne | Élevé | Turnstile + limites par numéro/IP + budget SMS + WAF |
| Saturation DB KV (écritures positions/chauffeurs) | Moyenne | Élevé | Phase 3 tables dédiées + cache distributeur + fréquence adaptative |
| Dépendance OSM/Nominatim/OSRM public | Élevée si trafic | Moyen/Élevé | Cache + fournisseur dédié + rate limiting |
| Dépassement quota Supabase/Vercel | Moyenne | Moyen | Alertes, spend cap, Flat Rate CDN |
| Panne très longue à Kinshasa/région | Faible | Élevé | Envisager région Edge proche, monitorer latence depuis RDC |
| Fuite de clé / abus API | Faible | Élevé | Clés serveur uniquement, rotation, CORS, WAF |

---

## 9. Actions immédiates recommandées (cette semaine)

1. **Vérifier le plan Supabase actuel** et activer les alertes d'usage ; si Free → passer Pro (25 $/mois).
2. **Mettre en place le proxy cache config** (Vercel Edge) + réduire le polling `useAdminConfig`.
3. **Créer le script k6** et lancer un test baseline sur staging (jamais sur production).
4. **Auditer et plafonner** les appels OTP/SMS et externaliser/cacher le géocodage.
5. **Vérifier le trafic Vercel actuel** (CDN requests, transfer) et activer Flat Rate CDN $20/mois si > 1 M requêtes/mois.

---

## 10. Fichiers / zones du dépôt concernés

- `hooks/useAdminConfig.ts` — polling et cache config.
- `pages/LandingPage.tsx` — utilisation de `useRideOrderingStatus`.
- `supabase/functions/make-server-2eb02e52/index.ts` — rate limit, middlewares, montage routes.
- `supabase/functions/lib/rate-limit.ts` — limites par route/sujet.
- `supabase/functions/make-server-2eb02e52/ride-routes.ts`, `driver-routes.ts` — positions, matching, pagination.
- `components/driver/DriverDashboardNew.tsx` — reverse geocode, GPS, polling.
- `hooks/useSupabaseData.ts` — appels initiaux parallèles.
- `vercel.json` — headers cache, rewrites, proxy API.
- `supabase/functions/make-server-2eb02e52/config-routes.ts` — cache config / version.
- `scripts/` — ajouter tests de charge k6 et scénarios.

---

## Sources tarifaires (décembre 2026)

- Vercel Pricing / Pro / Flat Rate CDN : https://vercel.com/pricing , https://vercel.com/docs/plans/pro-plan , https://vercel.com/docs/pricing/flat-rate-cdn
- Supabase Pricing et quotas Pro : https://supabase.com/pricing , https://supabase.com/docs/guides/platform/billing-on-supabase
- Cloudflare Workers / WAF rate limiting : https://developers.cloudflare.com/workers/platform/pricing/ , https://developers.cloudflare.com/waf/rate-limiting-rules/
