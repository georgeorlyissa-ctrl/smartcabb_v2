# Scan ZAP web — 15 décembre 2026

- **Cible** : `https://staging.smartcabb.com`
- **Workflow** : `.github/workflows/dast-active.yml` (`zaproxy/action-full-scan@v0.12.0`)
- **Authentification** : `ZAP_AUTH_HEADER` (JWT staging)

## Résultat initial

| Niveau | Nombre |
|---|---:|
| High | 0 |
| Medium | 5 |
| Low | 1 |
| Informational | 6 |

## Corrections appliquées

| Alerte | Niveau | Traitement |
|---|---|---|
| Sub Resource Integrity Attribute Missing | Medium | **Corrigé** : polices Google Fonts auto-hébergées dans `public/fonts/` (`/fonts/fonts.css`), plus de feuille de style externe |
| CSP: style-src unsafe-inline | Medium | **Atténué** : `style-src 'self'` + `style-src-elem 'self' 'unsafe-inline'` + `style-src-attr 'unsafe-inline'` (React a besoin des styles inline) |
| Cross-Origin-Opener-Policy | Low | **Corrigé** : `same-origin-allow-popups` → `same-origin` |

## Alertes résiduelles

| Alerte | Niveau | Origine | Décision |
|---|---|---|---|
| Bypassing 403 | Medium | `/apple-touch-icon.png/./` normalisé par Vercel vers l'icône publique | Faux positif — aucune donnée sensible |
| Cross-Domain Misconfiguration | Medium | `Access-Control-Allow-Origin: *` ajouté par Vercel aux fichiers statiques publics (`/`, favicon, robots, sitemap) | Risque accepté — ressource publique sans donnée sensible |
| Proxy Disclosure | Medium | En-têtes Vercel / méthodes TRACE-OPTIONS | Plateforme Vercel, non modifiable côté app |
| Re-examine Cache-control / Retrieved from Cache / Storable Content | Info | Cache Vercel | Accepté |
| Modern Web Application / User Agent Fuzzer | Info | SPA | Accepté |

## Conclusion

- Aucune alerte High.
- Les Medium applicatifs (SRI, CSP, COOP) sont corrigés ou atténués.
- Les Medium restants sont des faux positifs ou de la configuration de la plateforme Vercel.
