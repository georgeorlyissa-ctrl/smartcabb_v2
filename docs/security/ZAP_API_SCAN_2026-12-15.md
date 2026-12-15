# Scan ZAP API — 15 décembre 2026

- **Cible** : `https://mtyyjtejdxglslaovlzv.supabase.co/functions/v1/make-server-2eb02e52` (staging)
- **Outil** : workflow `.github/workflows/dast-active-api.yml` — `zaproxy/action-api-scan@v0.10.0`
- **Spec** : `docs/api/openapi.yaml` + 169 stubs générés (197 opérations)
- **Authentification** : `ZAP_AUTH_HEADER` frais, compte passager A staging

## Résultats

| Niveau | 1er scan | 2e scan (après corrections) |
|---|---:|---:|
| High | 0 | **0** |
| Medium | 1 | **0** |
| Low | 6 | **4** |
| Informational | 5 | 5 |

### Corrigé entre les deux scans

- **Cross-Domain Misconfiguration (Medium)** : plus d'`Access-Control-Allow-Origin: *`.
- **Server Error 500/503 (Low, 31 instances)** : validation JSON globale (400),
  fallback `{}` dans les handlers, services désactivés en 403.
- **Application Error Disclosure (Low, 15 instances)** : plus de 500 sur entrées
  invalides, erreurs normalisées.
- **X-Content-Type-Options (Low)** : `nosniff` ajouté sur toutes les réponses.
- **Cross-Origin-Resource-Policy (Low)** : `cross-origin` ajouté (commit `5d07f1e`).

## Alertes résiduelles (2e scan)

| Alerte | Niveau | Origine | Décision |
|---|---|---|---|
| Cookie with SameSite Attribute None | Low | Cookie `__cf_bm` Cloudflare/Supabase | Risque accepté — non modifiable par l'Edge Function |
| Timestamp Disclosure - Unix | Low | Cookie `__cf_bm` Cloudflare/Supabase | Risque accepté — timestamp non sensible |
| Unexpected Content-Type text/html | Low | Chemins hors Edge Function / passerelle Supabase | Risque accepté — nos routes inconnues renvoient du JSON 404 |
| Loosely Scoped Cookie | Info | Cookie `__cf_bm` | Risque accepté |
| Non-Storable Content | Info | En-têtes passerelle Supabase | Risque accepté |
| Re-examine Cache-control Directives | Info | En-têtes passerelle Supabase | Risque accepté |
| Session Management Response Identified | Info | Cookie `__cf_bm` | Risque accepté |
| A Client Error response code | Info | 401/403/404 attendus | Comportement voulu |

## Conclusion

- Aucune alerte High ou Medium.
- Les Low restantes sont externes (Cloudflare/Supabase) ou non applicables.
- Le scan web (`dast-active.yml`) reste à exécuter sur `https://staging.smartcabb.com`
  avec un token frais.
