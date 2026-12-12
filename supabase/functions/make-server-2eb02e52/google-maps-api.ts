/**
 * 🗺️ GOOGLE MAPS API - SmartCabb
 * Stratégie hybride : Autocomplete (frappe) + Text Search (fallback)
 */

import { Hono } from 'npm:hono@4.6.14';

const app = new Hono();

// ─── Helper : clé API ────────────────────────────────────────────────────────
function getApiKey(): string | null {
  return Deno.env.get('GOOGLE_MAPS_SERVER_API_KEY') ||
         Deno.env.get('GOOGLE_MAPS_API_KEY') ||
         null;
}

// ─── Helper : calcul distance Haversine ──────────────────────────────────────
function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ─── Secours OpenStreetMap (sans clé, sans facturation) ──────────────────────
// Photon = autocomplete/POI, Nominatim = adresses exhaustives.
// Les deux services sont publics : on les utilise avec un User-Agent explicite,
// un cache court et un débit poli (Nominatim : 1 requête/seconde maximum).

const OSM_CACHE_TTL_MS = 10 * 60 * 1000;
const OSM_CACHE_MAX = 300;
const osmCache = new Map<string, { at: number; results: OsmPlace[] }>();
let lastNominatimAt = 0;

type OsmPlace = {
  id: string;
  placeId?: string;
  name: string;
  description: string;
  fullAddress?: string;
  coordinates: { lat: number; lng: number };
  distance?: number;
  source: 'osm';
};

function normalizeQuery(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function photonSearch(
  query: string,
  lat: number,
  lng: number,
  limit = 20,
): Promise<OsmPlace[]> {
  const url = new URL('https://photon.komoot.io/api/');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('lang', 'fr');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lng));

  const response = await fetch(url.toString(), {
    headers: {
      'User-Agent': 'SmartCabb/1.0 (https://smartcabb.com; contact@smartcabb.com)',
      'Accept': 'application/json',
    },
  });
  if (!response.ok) return [];
  const data = await response.json();
  const features = Array.isArray(data?.features) ? data.features : [];

  return features
    .map((feature: any) => {
      const props = feature?.properties || {};
      const coords = feature?.geometry?.coordinates || [];
      const featureLng = Number(coords[0]);
      const featureLat = Number(coords[1]);
      if (!Number.isFinite(featureLat) || !Number.isFinite(featureLng)) return null;
      if (props.countrycode && String(props.countrycode).toUpperCase() !== 'CD') return null;

      const name = props.name || props.street || props.locality || props.city || query;
      const parts = [
        props.housenumber,
        props.street,
        props.district,
        props.city,
        props.state,
        props.country,
      ].filter(Boolean);
      const description = Array.from(new Set(parts)).join(', ') || name;
      const osmKey = props.osm_type && props.osm_id
        ? `osm-${props.osm_type}-${props.osm_id}`
        : `osm-${featureLat.toFixed(5)}-${featureLng.toFixed(5)}`;

      return {
        id: osmKey,
        name,
        description,
        fullAddress: description,
        coordinates: { lat: featureLat, lng: featureLng },
        distance: haversine(lat, lng, featureLat, featureLng),
        source: 'osm' as const,
      };
    })
    .filter(Boolean) as OsmPlace[];
}

async function nominatimSearch(
  query: string,
  lat: number,
  lng: number,
  limit = 20,
): Promise<OsmPlace[]> {
  const wait = 1000 - (Date.now() - lastNominatimAt);
  if (wait > 0) await sleep(wait);
  lastNominatimAt = Date.now();

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('countrycodes', 'cd');
  url.searchParams.set('accept-language', 'fr');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('dedupe', '1');
  url.searchParams.set('email', 'contact@smartcabb.com');
  // Biais doux autour de Kinshasa : bounded=0 => n'exclut pas le reste du pays.
  url.searchParams.set('viewbox', `${lng - 0.6},${lat + 0.6},${lng + 0.6},${lat - 0.6}`);
  url.searchParams.set('bounded', '0');

  const response = await fetch(url.toString(), {
    headers: {
      'User-Agent': 'SmartCabb/1.0 (https://smartcabb.com; contact@smartcabb.com)',
      'Accept': 'application/json',
    },
  });
  if (!response.ok) throw new Error(`Nominatim HTTP ${response.status}`);
  const data = await response.json();
  const rows = Array.isArray(data) ? data : [];

  return rows
    .map((row: any) => {
      const addr = row?.address || {};
      if (addr.country_code && String(addr.country_code).toLowerCase() !== 'cd') return null;
      const rowLat = Number(row?.lat);
      const rowLng = Number(row?.lon);
      if (!Number.isFinite(rowLat) || !Number.isFinite(rowLng)) return null;

      const name = row.name || addr.road || addr.suburb || addr.city || row.display_name || query;
      const description = row.display_name || name;
      const id = row.osm_type && row.osm_id
        ? `osm-${row.osm_type}-${row.osm_id}`
        : `osm-${rowLat.toFixed(5)}-${rowLng.toFixed(5)}`;

      return {
        id,
        name,
        description,
        fullAddress: description,
        coordinates: { lat: rowLat, lng: rowLng },
        distance: haversine(lat, lng, rowLat, rowLng),
        source: 'osm' as const,
      };
    })
    .filter(Boolean) as OsmPlace[];
}

function dedupeOsm(results: OsmPlace[]): OsmPlace[] {
  const seen = new Set<string>();
  const out: OsmPlace[] = [];
  for (const result of results) {
    const key = `${normalizeQuery(result.name)}|${result.coordinates.lat.toFixed(4)}|${result.coordinates.lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(result);
  }
  return out;
}

/**
 * Recherche OSM multi-source : Photon (rapide) puis Nominatim (exhaustif).
 * Retourne jusqu'à 25 résultats, même si Google est indisponible.
 */
async function osmSearch(
  query: string,
  lat: number,
  lng: number,
): Promise<OsmPlace[]> {
  const q = String(query || '').trim();
  if (q.length < 2) return [];

  const cacheKey = `${normalizeQuery(q)}|${lat.toFixed(2)}|${lng.toFixed(2)}`;
  const cached = osmCache.get(cacheKey);
  if (cached && Date.now() - cached.at < OSM_CACHE_TTL_MS) {
    return cached.results;
  }

  let photon: OsmPlace[] = [];
  try {
    photon = await photonSearch(q, lat, lng, 20);
  } catch (error) {
    console.warn('⚠️ [OSM/PHOTON]', error);
  }

  let nominatim: OsmPlace[] = [];
  // Photon peut renvoyer beaucoup de résultats approximatifs (rues voisines)
  // tout en ratant l'adresse exacte. Pour une requête qui ressemble à une
  // adresse, on interroge aussi Nominatim, plus exhaustif.
  const looksLikeAddress = /\b(rue|avenue|av\.?|boulevard|bd\.?|route|place|quartier|commune|num[eé]ro|n[°o]|#|\d)/i.test(q);
  if (photon.length < 8 || looksLikeAddress) {
    try {
      nominatim = await nominatimSearch(q, lat, lng, 20);
    } catch (error) {
      console.warn('⚠️ [OSM/NOMINATIM]', error);
    }
  }

  const mergedAll = dedupeOsm([...photon, ...nominatim]);
  const withinKinshasa = mergedAll.filter((place) => (place.distance ?? 999) <= 80);
  const scoped = withinKinshasa.length >= 1 ? withinKinshasa : mergedAll;

  const normalizedQuery = normalizeQuery(q);
  scoped.sort((a, b) => {
    const score = (place: OsmPlace) => {
      const name = normalizeQuery(place.name);
      if (name === normalizedQuery) return 0;
      if (name.startsWith(normalizedQuery)) return 1;
      if (name.includes(normalizedQuery)) return 2;
      return 3;
    };
    return score(a) - score(b) || (a.distance ?? 999) - (b.distance ?? 999);
  });

  const results = scoped.slice(0, 25);
  if (osmCache.size > OSM_CACHE_MAX) {
    const oldest = Array.from(osmCache.entries())
      .sort((a, b) => a[1].at - b[1].at)
      .slice(0, 50);
    for (const [key] of oldest) osmCache.delete(key);
  }
  osmCache.set(cacheKey, { at: Date.now(), results });
  return results;
}

// ─── GET /autocomplete — Suggestions temps réel (Google + secours OSM) ────────
app.get('/autocomplete', async (c) => {
  try {
    const input = c.req.query('input') || c.req.query('query');
    if (!input || input.trim().length < 1) {
      return c.json({ predictions: [], results: [] });
    }

    const userLat = Number(c.req.query('lat') || '-4.3276');
    const userLng = Number(c.req.query('lng') || '15.3136');
    const apiKey = getApiKey();
    let googleResults: any[] = [];

    if (apiKey) {
      try {
        const params = new URLSearchParams({
          input: input.trim(),
          location: `${userLat},${userLng}`,
          radius: '50000',
          components: 'country:cd',
          language: 'fr',
          types: 'geocode|establishment',
          key: apiKey,
        });
        const response = await fetch(
          `https://maps.googleapis.com/maps/api/place/autocomplete/json?${params}`,
        );
        const data = await response.json();
        if (data.status === 'OK' && Array.isArray(data.predictions)) {
          googleResults = data.predictions.map((p: any) => ({
            id: p.place_id,
            placeId: p.place_id,
            name: p.structured_formatting?.main_text || p.description,
            description: p.description,
            coordinates: { lat: 0, lng: 0 },
            source: 'google_autocomplete',
          }));
        } else if (data.status === 'REQUEST_DENIED') {
          console.warn('⚠️ [AUTOCOMPLETE] Google refusé → secours OpenStreetMap');
        }
      } catch (error) {
        console.warn('⚠️ [AUTOCOMPLETE] Google indisponible:', error);
      }
    }

    // Secours OSM systématique : même si Google répond, la liste Google est
    // plafonnée à 5 prédictions. OSM apporte les adresses/rues manquantes.
    const osmResults = await osmSearch(input, userLat, userLng).catch(() => []);
    const seen = new Set<string>();
    const merged: any[] = [];
    for (const result of [...googleResults, ...osmResults]) {
      const key = normalizeQuery(result.name) || result.id;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(result);
    }

    const results = merged.slice(0, 25);
    console.log(`✅ [AUTOCOMPLETE] ${googleResults.length} Google + ${osmResults.length} OSM → ${results.length}`);
    return c.json({ predictions: results, results });
  } catch (error) {
    console.error('❌ [AUTOCOMPLETE] Erreur:', error);
    return c.json({ predictions: [], results: [], error: 'Erreur serveur' }, 500);
  }
});

// ─── GET /search — Recherche principale (Autocomplete + Text Search) ──────────
app.get('/search', async (c) => {
  try {
    const query = c.req.query('query');
    if (!query || query.trim().length < 1) {
      return c.json({ results: [] });
    }

    // ⚠️ Les coordonnées doivent être définies AVANT le branchement sans clé :
    // l'ancien code utilisait `userLatNum`/`userLngNum` avant leur déclaration
    // (TDZ), ce qui faisait échouer toute la recherche OSM sans clé Google.
    const userLat = c.req.query('lat') || '-4.3276';
    const userLng = c.req.query('lng') || '15.3136';
    const userLatNum = parseFloat(userLat);
    const userLngNum = parseFloat(userLng);

    const apiKey = getApiKey();
    if (!apiKey) {
      console.warn('⚠️ [SEARCH] Clé Google absente → recherche OpenStreetMap');
      const osmResults = await osmSearch(query, userLatNum, userLngNum);
      return c.json({ results: osmResults, status: 'OK', source: 'osm' });
    }

    console.log(`🔍 [SEARCH] "${query}" depuis (${userLat}, ${userLng})`);

    // ═══════════════════════════════════════════════════
    // ÉTAPE 1 : Places Autocomplete (prioritaire — rapide)
    // ═══════════════════════════════════════════════════
    let autocompleteResults: any[] = [];

    try {
      const acParams = new URLSearchParams({
        input:      query.trim(),
        location:   `${userLat},${userLng}`,
        radius:     '50000',
        components: 'country:cd',
        language:   'fr',
        types:      'geocode|establishment',
        key:        apiKey,
      });

      const acResponse = await fetch(
        `https://maps.googleapis.com/maps/api/place/autocomplete/json?${acParams}`
      );
      const acData = await acResponse.json();

      console.log(`📡 [AUTOCOMPLETE] Status: ${acData.status}, ${acData.predictions?.length || 0} prédictions`);

      if (acData.status === 'OK' && acData.predictions?.length > 0) {
        // Pour les prédictions autocomplete, on enrichit avec les détails du lieu
        // On batch les appels Place Details pour les 5 premiers résultats
        const topPredictions = acData.predictions.slice(0, 8);

        const detailsPromises = topPredictions.map(async (p: any) => {
          try {
            const detailsParams = new URLSearchParams({
              place_id: p.place_id,
              fields: 'geometry,name,formatted_address,rating,user_ratings_total',
              language: 'fr',
              key: apiKey,
            });
            const detailsResp = await fetch(
              `https://maps.googleapis.com/maps/api/place/details/json?${detailsParams}`
            );
            const detailsData = await detailsResp.json();

            if (detailsData.status === 'OK' && detailsData.result) {
              const r = detailsData.result;
              const dist = haversine(
                userLatNum, userLngNum,
                r.geometry.location.lat, r.geometry.location.lng
              );
              return {
                id: p.place_id,
                placeId: p.place_id,
                name: p.structured_formatting?.main_text || r.name || p.description,
                description: p.description || r.formatted_address,
                coordinates: {
                  lat: r.geometry.location.lat,
                  lng: r.geometry.location.lng,
                },
                rating: r.rating,
                userRatingsTotal: r.user_ratings_total,
                distance: dist,
                source: 'google_autocomplete',
              };
            }
          } catch (_) {}
          // Fallback sans coordonnées
          return {
            id: p.place_id,
            placeId: p.place_id,
            name: p.structured_formatting?.main_text || p.description,
            description: p.description,
            coordinates: { lat: 0, lng: 0 },
            distance: undefined,
            source: 'google_autocomplete',
          };
        });

        autocompleteResults = (await Promise.all(detailsPromises)).filter(Boolean);
        console.log(`✅ [AUTOCOMPLETE+DETAILS] ${autocompleteResults.length} résultats enrichis`);
      }
    } catch (e) {
      console.warn('⚠️ [AUTOCOMPLETE] Erreur:', e);
    }

    // ═══════════════════════════════════════════════════
    // ÉTAPE 2 : Text Search (fallback ou complément)
    // ═══════════════════════════════════════════════════
    let textSearchResults: any[] = [];
    const seenIds = new Set(autocompleteResults.map((r: any) => r.placeId));

    if (autocompleteResults.length < 10) {
      try {
        const searchVariants = [
          query,
          `${query} Kinshasa`,
        ];

        for (const searchQuery of searchVariants) {
          const tsParams = new URLSearchParams({
            query:    searchQuery,
            location: `${userLat},${userLng}`,
            radius:   '50000',
            language: 'fr',
            region:   'cd',
            key:      apiKey,
          });

          const tsResponse = await fetch(
            `https://maps.googleapis.com/maps/api/place/textsearch/json?${tsParams}`
          );
          const tsData = await tsResponse.json();

          console.log(`📡 [TEXTSEARCH] "${searchQuery}": ${tsData.status}, ${tsData.results?.length || 0} résultats`);

          if (tsData.status === 'OK' && tsData.results?.length > 0) {
            for (const place of tsData.results) {
              if (!seenIds.has(place.place_id)) {
                seenIds.add(place.place_id);
                textSearchResults.push(place);
              }
            }
          }

          if (autocompleteResults.length + textSearchResults.length >= 10) break;
        }
      } catch (e) {
        console.warn('⚠️ [TEXTSEARCH] Erreur:', e);
      }
    }

    // ═══════════════════════════════════════════════════
    // ÉTAPE 3 : Transformer Text Search en format unifié
    // ═══════════════════════════════════════════════════
    const transformedTextSearch = textSearchResults.slice(0, 10).map((place: any) => {
      const dist = haversine(
        userLatNum, userLngNum,
        place.geometry.location.lat, place.geometry.location.lng
      );
      return {
        id: place.place_id,
        placeId: place.place_id,
        name: place.name,
        description: place.formatted_address,
        coordinates: {
          lat: place.geometry.location.lat,
          lng: place.geometry.location.lng,
        },
        rating: place.rating,
        userRatingsTotal: place.user_ratings_total,
        distance: dist,
        source: 'google_textsearch',
      };
    });

    // ═══════════════════════════════════════════════════
    // ÉTAPE 3bis : Google Geocoding (si Places est refusé/limite)
    // Permet de retrouver une adresse même quand Places API n'est pas activée,
    // à condition que Geocoding API le soit sur la clé serveur.
    // ═══════════════════════════════════════════════════
    let geocodeResults: any[] = [];
    if (autocompleteResults.length + transformedTextSearch.length === 0) {
      try {
        const geoParams = new URLSearchParams({
          address: `${query}, Kinshasa, RDC`,
          components: 'country:CD',
          language: 'fr',
          key: apiKey,
        });
        const geoResponse = await fetch(
          `https://maps.googleapis.com/maps/api/geocode/json?${geoParams}`
        );
        const geoData = await geoResponse.json();
        if (geoData.status === 'OK' && Array.isArray(geoData.results)) {
          geocodeResults = geoData.results.slice(0, 10).map((r: any) => {
            const lat = Number(r.geometry?.location?.lat);
            const lng = Number(r.geometry?.location?.lng);
            const name = r.address_components?.[0]?.long_name
              || String(r.formatted_address || query).split(',')[0];
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            return {
              id: r.place_id,
              placeId: r.place_id,
              name,
              description: r.formatted_address,
              coordinates: { lat, lng },
              distance: haversine(userLatNum, userLngNum, lat, lng),
              source: 'google_geocoding',
            };
          }).filter(Boolean);
          console.log(`✅ [GEOCODING] ${geocodeResults.length} adresses pour "${query}"`);
        } else {
          console.warn(`⚠️ [GEOCODING] Google: ${geoData.status}`);
        }
      } catch (e) {
        console.warn('⚠️ [GEOCODING] Erreur:', e);
      }
    }

    // ═══════════════════════════════════════════════════
    // ÉTAPE 4 : Secours OpenStreetMap (toujours, pour compléter)
    // Google Autocomplete est plafonné à 5 prédictions ; OSM apporte
    // les rues/adresses qui manquent, même sans facturation Google.
    // ═══════════════════════════════════════════════════
    const osmResults = await osmSearch(query, userLatNum, userLngNum).catch(() => []);

    const seen = new Set<string>();
    const merged: any[] = [];
    for (const result of [...autocompleteResults, ...transformedTextSearch, ...geocodeResults, ...osmResults]) {
      const name = normalizeQuery(result.name);
      if (!name) continue;
      const lat = Number(result?.coordinates?.lat);
      const lng = Number(result?.coordinates?.lng);
      const key = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)
        ? `${name}|${lat.toFixed(2)}|${lng.toFixed(2)}`
        : name;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(result);
    }

    merged.sort((a: any, b: any) => (a.distance ?? 999) - (b.distance ?? 999));

    const finalResults = merged.slice(0, 25);

    console.log(`🎯 [SEARCH] ${finalResults.length} résultats finaux pour "${query}" (Google: ${autocompleteResults.length + transformedTextSearch.length}, OSM: ${osmResults.length})`);
    if (finalResults.length > 0) {
      console.log('📋 Top 5:', finalResults.slice(0, 5).map((r: any) =>
        `${r.name} | ${r.distance !== undefined ? r.distance.toFixed(1) + ' km' : '?'}`
      ));
    }

    return c.json({ results: finalResults, status: 'OK' });

  } catch (error) {
    console.error('❌ [SEARCH] Erreur:', error);
    return c.json({ error: 'Search failed', results: [] }, 500);
  }
});

// ─── GET /place-details — Détails d'un lieu (coordonnées après sélection) ────
app.get('/place-details', async (c) => {
  try {
    const placeId = c.req.query('place_id') || c.req.query('placeId');
    if (!placeId) {
      return c.json({ error: 'place_id required' }, 400);
    }

    const apiKey = getApiKey();
    if (!apiKey) return c.json({ error: 'API key not configured' }, 500);

    const params = new URLSearchParams({
      place_id: placeId,
      fields:   'geometry,name,formatted_address,rating,user_ratings_total',
      language: 'fr',
      key:      apiKey,
    });

    const response = await fetch(
      `https://maps.googleapis.com/maps/api/place/details/json?${params}`
    );
    const data = await response.json();

    if (data.status !== 'OK' || !data.result) {
      console.error(`❌ [PLACE-DETAILS] ${data.status}`);
      return c.json({ error: `Place Details: ${data.status}` }, 404);
    }

    const r = data.result;
    const result = {
      id: placeId,
      placeId,
      name: r.name,
      description: r.formatted_address,
      fullAddress: r.formatted_address,
      coordinates: {
        lat: r.geometry.location.lat,
        lng: r.geometry.location.lng,
      },
      rating: r.rating,
      userRatingsTotal: r.user_ratings_total,
      source: 'google_maps',
    };

    console.log(`✅ [PLACE-DETAILS] ${r.name} → (${result.coordinates.lat}, ${result.coordinates.lng})`);
    return c.json({ result });

  } catch (error) {
    console.error('❌ [PLACE-DETAILS] Erreur:', error);
    return c.json({ error: 'Place details failed' }, 500);
  }
});

// ─── GET /reverse-geocode — Reverse geocoding (coordonnées → adresse) ─────────
app.get('/reverse-geocode', async (c) => {
  try {
    const lat = c.req.query('lat');
    const lng = c.req.query('lng');
    if (!lat || !lng) return c.json({ error: 'lat/lng required' }, 400);

    const apiKey = getApiKey();
    if (!apiKey) return c.json({ error: 'API key not configured' }, 500);

    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=fr&key=${apiKey}`;
    const response = await fetch(url);
    const data = await response.json();

    if (data.status !== 'OK' || !data.results?.length) {
      return c.json({ result: null });
    }

    const r = data.results[0];
    const result = {
      id: r.place_id,
      placeId: r.place_id,
      name: r.address_components?.[0]?.long_name || r.formatted_address,
      description: r.formatted_address,
      fullAddress: r.formatted_address,
      coordinates: { lat: parseFloat(lat), lng: parseFloat(lng) },
      source: 'google_maps',
    };

    console.log(`✅ [REVERSE] (${lat}, ${lng}) → ${r.formatted_address}`);
    return c.json({ result });

  } catch (error) {
    console.error('❌ [REVERSE] Erreur:', error);
    return c.json({ error: 'Reverse geocoding failed' }, 500);
  }
});

// ─── GET /reverse — Alias pour compatibilité ─────────────────────────────────
app.get('/reverse', async (c) => {
  try {
    const lat = c.req.query('lat');
    const lng = c.req.query('lng');
    if (!lat || !lng) return c.json({ error: 'Lat/lng required' }, 400);

    const apiKey = getApiKey();
    if (!apiKey) return c.json({ error: 'API key not configured' }, 500);

    const url = `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&language=fr&key=${apiKey}`;
    const response = await fetch(url);
    const data = await response.json();

    console.log('✅ [REVERSE-ALIAS] Reverse geocoding OK');
    return c.json({ result: data.results?.[0] || null });

  } catch (error) {
    console.error('❌ [REVERSE-ALIAS] Erreur:', error);
    return c.json({ error: 'Reverse geocoding failed' }, 500);
  }
});

// ─── Secours OSRM (itinéraires sans clé Google) ──────────────────────────────
async function osrmDirections(origin: string, destination: string): Promise<any | null> {
  try {
    const [oLat, oLng] = origin.split(',').map(Number);
    const [dLat, dLng] = destination.split(',').map(Number);
    if (![oLat, oLng, dLat, dLng].every(Number.isFinite)) return null;

    // `alternatives=true` : OSRM peut proposer un itinéraire plus court que
    // le « plus rapide » par défaut. On choisit le plus court parmi ceux qui
    // ne sont pas beaucoup plus lents (≤ 15 %), pour se rapprocher de Yango.
    const url = `https://router.project-osrm.org/route/v1/driving/${oLng},${oLat};${dLng},${dLat}?overview=full&geometries=geojson&steps=true&alternatives=true`;
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'SmartCabb/1.0 (https://smartcabb.com; contact@smartcabb.com)',
        'Accept': 'application/json',
      },
    });
    if (!response.ok) return null;
    const data = await response.json();
    const routes = Array.isArray(data?.routes) ? data.routes : [];
    if (data?.code !== 'Ok' || routes.length === 0) return null;

    const fastestDuration = Math.min(...routes.map((r: any) => Number(r.duration) || Infinity));
    const candidates = routes.filter((r: any) =>
      Number.isFinite(fastestDuration) && Number(r.duration) <= fastestDuration * 1.15
    );
    const route = (candidates.length ? candidates : routes).reduce(
      (best: any, r: any) => (Number(r.distance) < Number(best.distance) ? r : best),
      (candidates.length ? candidates : routes)[0],
    );
    if (!route?.geometry?.coordinates?.length) return null;

    const coordinates = route.geometry.coordinates.map(([lng, lat]: [number, number]) => ({ lat, lng }));
    const leg = route.legs?.[0];
    return {
      distance: Number(route.distance) / 1000,
      duration: Number(route.duration) / 60,
      durationFreeFlow: Number(route.duration) / 60,
      trafficAware: false,
      coordinates,
      polyline: '',
      steps: (() => {
        const rawSteps = leg?.steps || [];
        return rawSteps.map((step: any, index: number) => {
          const startLoc = Array.isArray(step?.maneuver?.location)
            ? { lat: Number(step.maneuver.location[1]), lng: Number(step.maneuver.location[0]) }
            : coordinates[0];
          const nextLoc = rawSteps[index + 1]?.maneuver?.location;
          const endLoc = Array.isArray(nextLoc)
            ? { lat: Number(nextLoc[1]), lng: Number(nextLoc[0]) }
            : coordinates[coordinates.length - 1];
          return {
            instruction: [step.maneuver?.type, step.maneuver?.modifier, step.name].filter(Boolean).join(' ') || 'Continuer',
            distance: Number(step.distance) / 1000,
            duration: Number(step.duration) / 60,
            startLocation: startLoc,
            endLocation: endLoc,
          };
        });
      })(),
      source: 'osrm',
    };
  } catch (error) {
    console.warn('⚠️ [OSRM]', error);
    return null;
  }
}

// ─── GET /directions — Itinéraire (Google puis secours OSRM) ─────────────────
app.get('/directions', async (c) => {
  try {
    const origin      = c.req.query('origin');
    const destination = c.req.query('destination');
    const waypoints   = c.req.query('waypoints');

    if (!origin || !destination) {
      return c.json({ error: 'Origin and destination required' }, 400);
    }

    const apiKey = getApiKey();
    if (!apiKey) {
      const fallback = await osrmDirections(origin, destination);
      if (fallback) return c.json({ route: fallback, source: 'osrm' });
      return c.json({ error: 'API key not configured' }, 500);
    }

    const params = new URLSearchParams({
      origin,
      destination,
      key:            apiKey,
      mode:           'driving',
      departure_time: 'now',
      traffic_model:  'best_guess',
      language:       'fr',
    });
    if (waypoints) params.append('waypoints', waypoints);

    const response = await fetch(
      `https://maps.googleapis.com/maps/api/directions/json?${params}`
    );
    const data = await response.json();

    if (data.status !== 'OK' || !data.routes?.length) {
      console.error('❌ [DIRECTIONS] Google:', data.status, data.error_message);
      const fallback = await osrmDirections(origin, destination);
      if (fallback) return c.json({ route: fallback, source: 'osrm' });
      return c.json({ error: `Directions: ${data.status}` }, 500);
    }

    const route = data.routes[0];
    const leg   = route.legs[0];

    const coordinates: Array<{ lat: number; lng: number }> = [];
    leg.steps.forEach((step: any) => {
      coordinates.push({ lat: step.start_location.lat, lng: step.start_location.lng });
    });
    coordinates.push({ lat: leg.end_location.lat, lng: leg.end_location.lng });

    // ⏱️ Google Directions retourne `duration_in_traffic` quand
    // `departure_time` est fourni. L'ancien code utilisait `leg.duration`
    // (conditions idéales) → 12 km annoncés en 16 min à Kinshasa.
    const trafficDurationSec = Number(leg.duration_in_traffic?.value || 0);
    const freeFlowDurationSec = Number(leg.duration?.value || 0);
    const effectiveDurationSec = trafficDurationSec > 0 ? trafficDurationSec : freeFlowDurationSec;

    const routeResult = {
      distance:  leg.distance.value / 1000,
      duration:  effectiveDurationSec / 60,
      durationFreeFlow: freeFlowDurationSec > 0 ? freeFlowDurationSec / 60 : null,
      trafficAware: trafficDurationSec > 0,
      source: 'google',
      coordinates,
      polyline:  route.overview_polyline.points,
      steps:     leg.steps.map((step: any) => ({
        instruction:   step.html_instructions.replace(/<[^>]*>/g, ''),
        distance:      step.distance.value / 1000,
        duration:      step.duration.value / 60,
        startLocation: step.start_location,
        endLocation:   step.end_location,
      })),
    };

    console.log(`✅ [DIRECTIONS] ${routeResult.distance.toFixed(1)} km, ${Math.round(routeResult.duration)} min (trafic=${routeResult.trafficAware})`);
    return c.json({ route: routeResult });

  } catch (error) {
    console.error('❌ [DIRECTIONS] Erreur:', error);
    return c.json({ error: 'Directions calculation failed' }, 500);
  }
});

export default app;
