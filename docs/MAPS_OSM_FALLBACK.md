# Cartes et adresses — secours OpenStreetMap

> **Réf.** : MAP-OSM-001 · **Date** : 3 décembre 2026
> **Contexte** : la facturation Google Maps n'est pas active. Google Places
> Autocomplete est aussi plafonné à **5 prédictions** par requête, ce qui
> masquait des adresses pourtant présentes à Kinshasa.

## 1. Ce qui a changé

| Élément | Avant | Maintenant |
|---|---|---|
| Carte | Google Maps par défaut, repli OSM après erreur | **OpenStreetMap par défaut** (`provider="auto"`), Google possible via `provider="google"` |
| Recherche d'adresses | Google Places uniquement (max 5), puis base locale si 0 résultat | **Google + Photon + Nominatim + base locale**, fusionnés et dédupliqués |
| Itinéraires | Google Directions, puis ligne droite | Google Directions, puis **OSRM** (vraies routes), puis ligne droite |
| Reverse geocoding | Google Geocoding | Google, puis **Nominatim reverse** |
| Adresses hors Kinshasa | Mélangées aux résultats | Filtrées si au moins un résultat à Kinshasa ; recherche nationale si aucun résultat local |

## 2. Sources utilisées

| Service | Usage | Clé | Limite / politique |
|---|---|---|---|
| **Photon (Komoot)** | Autocomplete/adresses | Aucune | Service public, fair use |
| **Nominatim (OSM)** | Recherche exhaustive + reverse | Aucune | **1 requête/seconde**, User-Agent/Referer identifiable |
| **OSRM** | Itinéraires routiers | Aucune | Serveur de démonstration public, fair use |
| **Tuiles OSM** | Fond de carte Leaflet | Aucune | Attribution obligatoire |
| **Base locale Kinshasa** | 800+ lieux connus | — | Toujours fusionnée |

> Pour un volume élevé ou un SLA, héberger Photon/Nominatim/OSRM ou passer à un
> fournisseur avec clé (Mapbox, LocationIQ, Geoapify, HERE). Les services
> publics ne doivent pas être utilisés comme infrastructure critique.

## 3. Comportement de recherche

1. L'utilisateur tape au moins 1 caractère (débounce 250–380 ms).
2. La base locale Kinshasa est interrogée immédiatement (nom, commune,
   quartier, type) et affichée sans attendre.
3. Le backend `/maps/search` interroge Google (si clé/billing) puis OSM.
4. Le frontend interroge aussi Photon/Nominatim en parallèle : même si le
   backend Google échoue, les adresses OSM apparaissent.
5. Les résultats sont fusionnés, dédupliqués (nom + position) et triés par
   pertinence puis distance.
6. Les résultats à Kinshasa (≤ 80 km) sont prioritaires ; les autres provinces
   ne sont conservées que si aucun résultat local n'existe.
7. Jusqu'à **25 résultats** sont affichés (au lieu de 5).

### Exemples vérifiés

| Requête | Résultat |
|---|---|
| `Mondjiba` | **Avenue Colonel Mondjiba**, Basoko, Kinshasa (4,8 km) en premier |
| `Bongolo` | Avenue Bongolo, Avenue Henri Bongolo, Rond-point Henri Bongolo, Engen Bongolo, CNSS Bongolo (Kinshasa) |
| `Avenue` | Rues/avenues de Kinshasa + POI locaux |

## 4. Cartes

- `MapView` utilise **OpenStreetMap/Leaflet** par défaut : aucune clé, aucun
  billing.
- Le badge « OpenStreetMap » est affiché discrètement sur la carte.
- `provider="google"` permet de revenir à Google Maps si le billing est activé.
- Les marqueurs, itinéraires, positions chauffeur et suivi temps réel restent
  compatibles.

## 5. Configuration / sécurité

- CSP Vercel (`vercel.json`) autorise déjà `nominatim.openstreetmap.org`,
  `router.project-osrm.org` et les tuiles OSM ; `photon.komoot.io` a été ajouté
  à `connect-src`.
- Aucune clé API n'est exposée.
- Les requêtes contiennent la recherche et une position approximative
  (Kinshasa par défaut) ; aucune donnée de compte n'est envoyée.
- Cache mémoire de 10 minutes pour limiter les appels.
- Nominatim est limité à 1 requête/seconde ; Photon est utilisé en premier.

## 6. Limites connues

- Les services publics OSM peuvent être lents ou indisponibles ponctuellement ;
  le backend et le frontend ont chacun un repli.
- La couverture OSM de certaines rues secondaires de Kinshasa peut être
  incomplète ; la base locale et Google complètent.
- Pas de trafic temps réel sur OSM (Google Traffic uniquement).
- Les adresses très récentes peuvent manquer dans OSM.

## 7. Fichiers concernés

- `lib/osm-geocoding.ts` — Photon, Nominatim, OSRM, cache.
- `lib/google-maps-service.ts` — fusion Google + OSM, repli itinéraire/reverse.
- `components/AddressSearchInput.tsx` — recherche locale élargie + fusion.
- `components/passenger/YangoStyleSearch.tsx` — résultats et attribution.
- `components/MapView.tsx` — OSM par défaut.
- `supabase/functions/make-server-2eb02e52/google-maps-api.ts` — fallback backend.
- `vercel.json` — CSP `photon.komoot.io`.
