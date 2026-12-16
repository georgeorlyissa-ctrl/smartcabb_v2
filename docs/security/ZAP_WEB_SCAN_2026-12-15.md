# Scan ZAP web — 15–16 décembre 2026

- **Cible** : `https://staging.smartcabb.com`
- **Workflow** : `.github/workflows/dast-active.yml` (`zaproxy/action-full-scan@v0.12.0`)
- **Authentification** : `ZAP_AUTH_HEADER` (JWT staging)

## Résultats

| Niveau | 1er scan (15/12) | 2e scan (15/12) | 3e scan (16/12) |
|---|---:|---:|---:|
| High | 0 | 0 | **0** |
| Medium | 5 | 5 | **3** |
| Low | 1 | 1 | **0** |
| Informational | 6 | 6 | 6 |

## Corrections appliquées

| Alerte | Niveau | Traitement | Vérifié au 3e scan |
|---|---|---|---|
| Sub Resource Integrity Attribute Missing | Medium | Polices Google Fonts auto-hébergées dans `public/fonts/` (`/fonts/fonts.css`) | ✅ disparue |
| Cross-Origin-Opener-Policy | Low | `same-origin-allow-popups` → `same-origin` | ✅ disparue |
| Bypassing 403 | Medium | Faux positif Vercel sur `/apple-touch-icon.png/./` (icône publique) | ✅ non revue |
| CSP: style-src unsafe-inline | Medium | `style-src 'self'` + `style-src-elem`/`style-src-attr` ; ZAP considère encore la présence d'`unsafe-inline` dans les directives de style | ⚠️ reste, risque accepté |

## Alertes résiduelles (3e scan)

| Alerte | Niveau | Origine | Décision |
|---|---|---|---|
| CSP: style-src unsafe-inline | Medium | L'application React utilise des styles inline (`style={{...}}` et balises `<style>`), indispensables au rendu ; ZAP signale tout `unsafe-inline` dans une directive `style-src*` | **Risque accepté** — supprimer `unsafe-inline` casserait l'interface ; nécessiterait une refonte complète des styles (non prioritaire avant lancement) |
| Cross-Domain Misconfiguration | Medium | `Access-Control-Allow-Origin: *` ajouté par Vercel aux fichiers statiques publics (`/`, favicon, robots.txt, sitemap.xml) | **Risque accepté** — ressources publiques sans données sensibles |
| Proxy Disclosure | Medium | En-têtes Vercel / méthodes TRACE-OPTIONS | **Risque accepté** — plateforme Vercel, non modifiable côté application |
| Re-examine Cache-control / Retrieved from Cache / Storable Content | Info | Cache Vercel | Accepté |
| Modern Web Application / User Agent Fuzzer | Info | SPA | Accepté |

## Conclusion

- **0 High, 0 Low** au 3e scan.
- Les 3 Medium restants sont documentés et acceptés : 1 contrainte React (CSP inline), 2 plateforme Vercel.
- Aucune action applicative supplémentaire nécessaire avant la mise en production Play Store.
- Les issues GitHub du scan ZAP peuvent être fermées avec ce bilan.
