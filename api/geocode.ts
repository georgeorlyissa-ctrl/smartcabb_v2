/**
 * 🌍 Proxy de géocodage OSM (Vercel Function)
 *
 * Pourquoi ce proxy ?
 *  - Supabase Edge Functions ne peut pas joindre Photon (connexion refusée)
 *    ni Nominatim (HTTP 403) depuis son réseau.
 *  - Le navigateur ne peut pas appeler Photon directement (pas de CORS).
 *  - Vercel sert le frontend depuis le même domaine : `/api/geocode` est
 *    same-origin, sans CORS, et Vercel peut joindre les deux fournisseurs.
 *
 * Ce endpoint reste un secours gratuit. Pour une couverture maximale
 * (numéros de rue, POI récents, trafic), activer Google Places/Geocoding
 * avec une clé serveur dédiée ou un fournisseur comme Mapbox/LocationIQ.
 */

const PHOTON_URL = 'https://photon.komoot.io/api/';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 300;

type Result = {
  id: string;
  name: string;
  description: string;
  fullAddress?: string;
  coordinates: { lat: number; lng: number };
  distance?: number;
  source: 'osm';
};

const cache = new Map<string, { at: number; results: Result[] }>();
let lastNominatimAt = 0;

function normalize(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function haversine(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson(url: string, timeoutMs = 8000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SmartCabb/1.0 (https://smartcabb.com; contact@smartcabb.com)',
      },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function photonSearch(query: string, lat: number, lng: number): Promise<Result[]> {
  const url = new URL(PHOTON_URL);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '20');
  url.searchParams.set('lang', 'fr');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lng));

  const data = await fetchJson(url.toString());
  const features = Array.isArray(data?.features) ? data.features : [];

  return features
    .map((feature: any): Result | null => {
      const props = feature?.properties || {};
      const coords = feature?.geometry?.coordinates || [];
      const featureLng = Number(coords[0]);
      const featureLat = Number(coords[1]);
      if (!Number.isFinite(featureLat) || !Number.isFinite(featureLng)) return null;
      if (props.countrycode && String(props.countrycode).toUpperCase() !== 'CD') return null;

      const name = props.name || props.street || props.locality || props.city || query;
      const parts = [props.housenumber, props.street, props.district, props.city, props.state, props.country]
        .filter(Boolean);
      const description = Array.from(new Set(parts)).join(', ') || name;
      const id = props.osm_type && props.osm_id
        ? `osm-${props.osm_type}-${props.osm_id}`
        : `osm-${featureLat.toFixed(5)}-${featureLng.toFixed(5)}`;

      return {
        id,
        name,
        description,
        fullAddress: description,
        coordinates: { lat: featureLat, lng: featureLng },
        distance: haversine(lat, lng, featureLat, featureLng),
        source: 'osm',
      };
    })
    .filter(Boolean) as Result[];
}

async function nominatimSearch(query: string, lat: number, lng: number): Promise<Result[]> {
  const wait = 1100 - (Date.now() - lastNominatimAt);
  if (wait > 0) await sleep(wait);
  lastNominatimAt = Date.now();

  const url = new URL(NOMINATIM_URL);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '20');
  url.searchParams.set('countrycodes', 'cd');
  url.searchParams.set('accept-language', 'fr');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('dedupe', '1');
  url.searchParams.set('email', 'contact@smartcabb.com');
  url.searchParams.set('viewbox', `${lng - 0.6},${lat + 0.6},${lng + 0.6},${lat - 0.6}`);
  url.searchParams.set('bounded', '0');

  const data = await fetchJson(url.toString());
  const rows = Array.isArray(data) ? data : [];

  return rows
    .map((row: any): Result | null => {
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
        source: 'osm',
      };
    })
    .filter(Boolean) as Result[];
}

function dedupe(results: Result[]): Result[] {
  const seen = new Set<string>();
  const out: Result[] = [];
  for (const result of results) {
    const key = `${normalize(result.name)}|${result.coordinates.lat.toFixed(4)}|${result.coordinates.lng.toFixed(4)}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(result);
  }
  return out;
}

function applyCors(req: any, res: any): void {
  const origin = String(req.headers?.origin || '');
  const allowed =
    origin === 'https://www.smartcabb.com' ||
    origin === 'https://smartcabb.com' ||
    origin === 'capacitor://localhost' ||
    origin === 'ionic://localhost' ||
    /^http:\/\/localhost(:\d+)?$/.test(origin);
  // Vary doit être présent même sans Origin, sinon un cache CDN peut
  // resservir une réponse sans ACAO à une requête cross-origin (APK).
  res.setHeader('Vary', 'Origin');
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type');
  }
}

export default async function handler(req: any, res: any) {
  applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  const query = String(req.query?.q || req.query?.query || '').trim();
  if (query.length < 2) {
    res.status(400).json({ success: false, error: 'Requête trop courte', results: [] });
    return;
  }

  const lat = Number(req.query?.lat) || -4.3276;
  const lng = Number(req.query?.lng) || 15.3136;
  const key = `${normalize(query)}|${lat.toFixed(2)}|${lng.toFixed(2)}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) {
    res.setHeader('Cache-Control', 'private, max-age=300, stale-while-revalidate=600');
    res.status(200).json({ success: true, results: cached.results, source: 'osm-cache' });
    return;
  }

  let photon: Result[] = [];
  let nominatim: Result[] = [];
  try {
    photon = await photonSearch(query, lat, lng);
  } catch { /* ignore */ }
  // Photon peut renvoyer 20 rues voisines sans l'adresse exacte.
  // Pour une requête qui ressemble à une adresse, Nominatim est aussi interrogé.
  const looksLikeAddress = /\b(rue|avenue|av\.?|boulevard|bd\.?|route|place|quartier|commune|num[eé]ro|n[°o]|#|\d)/i.test(query);
  if (photon.length < 8 || looksLikeAddress) {
    try {
      nominatim = await nominatimSearch(query, lat, lng);
    } catch { /* ignore */ }
  }

  const merged = dedupe([...photon, ...nominatim]);
  const withinKinshasa = merged.filter((place) => (place.distance ?? 999) <= 80);
  const scoped = withinKinshasa.length >= 1 ? withinKinshasa : merged;
  const normalizedQuery = normalize(query);
  scoped.sort((a, b) => {
    const score = (place: Result) => {
      const name = normalize(place.name);
      if (name === normalizedQuery) return 0;
      if (name.startsWith(normalizedQuery)) return 1;
      if (name.includes(normalizedQuery)) return 2;
      return 3;
    };
    return score(a) - score(b) || (a.distance ?? 999) - (b.distance ?? 999);
  });

  const results = scoped.slice(0, 25);
  if (cache.size > CACHE_MAX) {
    const oldest = Array.from(cache.entries()).sort((a, b) => a[1].at - b[1].at).slice(0, 50);
    for (const [oldKey] of oldest) cache.delete(oldKey);
  }
  cache.set(key, { at: Date.now(), results });

  res.setHeader('Cache-Control', 'private, max-age=300, stale-while-revalidate=600');
  res.status(200).json({
    success: true,
    results,
    source: photon.length > 0 ? 'photon' : nominatim.length > 0 ? 'nominatim' : 'empty',
  });
}
