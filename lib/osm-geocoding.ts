/**
 * 🌍 GÉOCODAGE OPENSTREETMAP — SECOURS SANS CLÉ / SANS FACTURATION
 *
 * Utilisé quand Google Maps n'est pas disponible (billing inactif, quota,
 * clé refusée) ou pour compléter ses résultats, plafonnés à 5 prédictions.
 *
 * Sources publiques :
 *  - Photon (Komoot) : autocomplete/adresses, rapide, CORS ouvert ;
 *  - Nominatim (OSM) : recherche exhaustive, 1 requête/seconde maximum ;
 *  - OSRM : itinéraires routiers, sans clé.
 *
 * Un cache mémoire de 10 minutes et un débit poli évitent de surcharger les
 * services publics. Pour un volume élevé, héberger Photon/Nominatim/OSRM.
 */

const PHOTON_URL = 'https://photon.komoot.io/api/';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org';
const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving';
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;

export interface OsmPlace {
  id: string;
  name: string;
  description: string;
  fullAddress?: string;
  coordinates: { lat: number; lng: number };
  distance?: number;
  source: 'osm';
}

const cache = new Map<string, { at: number; results: OsmPlace[] }>();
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

async function photonSearch(query: string, lat: number, lng: number): Promise<OsmPlace[]> {
  const url = new URL(PHOTON_URL);
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '20');
  url.searchParams.set('lang', 'fr');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lng));

  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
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
        source: 'osm' as const,
      };
    })
    .filter(Boolean) as OsmPlace[];
}

async function nominatimSearch(query: string, lat: number, lng: number): Promise<OsmPlace[]> {
  const wait = 1100 - (Date.now() - lastNominatimAt);
  // Photon peut être bloqué par CORS dans le navigateur : on attend le
  // créneau Nominatim au lieu de renvoyer vide, sinon aucune adresse
  // n'apparaît pendant que l'utilisateur tape.
  if (wait > 0) await sleep(wait);
  lastNominatimAt = Date.now();

  const url = new URL(`${NOMINATIM_URL}/search`);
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

  const response = await fetch(url.toString(), {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) return [];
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

function dedupe(results: OsmPlace[]): OsmPlace[] {
  const seen = new Set<string>();
  const out: OsmPlace[] = [];
  for (const result of results) {
    const name = normalize(result.name);
    if (!name) continue;
    // Deux rues différentes peuvent porter le même nom : on conserve la
    // position dans la clé pour ne pas masquer une adresse valide.
    const key = `${name}|${result.coordinates.lat.toFixed(4)}|${result.coordinates.lng.toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(result);
  }
  return out;
}

/** Proxy same-origin `/api/geocode` (Vercel) : contourne les blocages CORS/réseau. */
async function proxySearch(query: string, lat: number, lng: number): Promise<OsmPlace[]> {
  try {
    // URL absolue : fonctionne aussi dans l'APK Capacitor, dont l'origine
    // n'est pas toujours https://www.smartcabb.com.
    const response = await fetch(
      `https://www.smartcabb.com/api/geocode?q=${encodeURIComponent(query)}&lat=${lat.toFixed(5)}&lng=${lng.toFixed(5)}`,
      { headers: { Accept: 'application/json' } },
    );
    if (!response.ok) return [];
    const data = await response.json();
    if (!data?.success || !Array.isArray(data.results)) return [];
    return data.results as OsmPlace[];
  } catch {
    return [];
  }
}

/** Recherche OSM (proxy Vercel, puis Photon + Nominatim) avec cache. */
export async function searchOSM(
  query: string,
  lat = -4.3276,
  lng = 15.3136,
): Promise<OsmPlace[]> {
  const q = String(query || '').trim();
  if (q.length < 2) return [];

  const key = `${normalize(q)}|${lat.toFixed(2)}|${lng.toFixed(2)}`;
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.results;

  // 1) Proxy Vercel (fiable : même origine, réseau Vercel)
  let proxied = await proxySearch(q, lat, lng);
  // Adresse locale sans mention de ville : une deuxième requête avec
  // « Kinshasa » aide Photon/Nominatim à trouver les rues/quartiers.
  if (proxied.length === 0 && !/kinshasa/i.test(q)) {
    proxied = await proxySearch(`${q} Kinshasa`, lat, lng);
  }
  if (proxied.length > 0) {
    const scoped = dedupe(proxied).slice(0, 25);
    cache.set(key, { at: Date.now(), results: scoped });
    return scoped;
  }

  // 2) Appels directs (utile en local ou si le proxy n'est pas déployé)
  let photon: OsmPlace[] = [];
  try {
    photon = await photonSearch(q, lat, lng);
  } catch (error) {
    console.warn('⚠️ [OSM/PHOTON]', error);
  }

  let nominatim: OsmPlace[] = [];
  if (photon.length < 8) {
    try {
      nominatim = await nominatimSearch(q, lat, lng);
    } catch (error) {
      console.warn('⚠️ [OSM/NOMINATIM]', error);
    }
  }

  const mergedAll = dedupe([...photon, ...nominatim]);
  const withinKinshasa = mergedAll.filter((place) => (place.distance ?? 999) <= 80);
  // On privilégie Kinshasa et ses environs ; si la recherche vise explicitement
  // une autre province, on garde les résultats nationaux.
  const scoped = withinKinshasa.length >= 1 ? withinKinshasa : mergedAll;

  const normalizedQuery = normalize(q);
  const score = (place: OsmPlace) => {
    const name = normalize(place.name);
    if (name === normalizedQuery) return 0;
    if (name.startsWith(normalizedQuery)) return 1;
    if (name.includes(normalizedQuery)) return 2;
    return 3;
  };
  scoped.sort(
    (a, b) => score(a) - score(b) || (a.distance ?? 999) - (b.distance ?? 999),
  );

  const merged = scoped.slice(0, 25);
  if (cache.size > CACHE_MAX) {
    const oldest = Array.from(cache.entries()).sort((a, b) => a[1].at - b[1].at).slice(0, 40);
    for (const [oldKey] of oldest) cache.delete(oldKey);
  }
  cache.set(key, { at: Date.now(), results: merged });
  return merged;
}

/** Reverse geocoding OSM (coordonnées → adresse). */
export async function reverseOSM(lat: number, lng: number): Promise<{
  name: string;
  description: string;
  fullAddress: string;
  coordinates: { lat: number; lng: number };
} | null> {
  try {
    const wait = 1100 - (Date.now() - lastNominatimAt);
    if (wait > 0) await sleep(wait);
    lastNominatimAt = Date.now();

    const url = new URL(`${NOMINATIM_URL}/reverse`);
    url.searchParams.set('format', 'jsonv2');
    url.searchParams.set('lat', String(lat));
    url.searchParams.set('lon', String(lng));
    url.searchParams.set('accept-language', 'fr');
    url.searchParams.set('zoom', '18');

    const response = await fetch(url.toString(), { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const data = await response.json();
    if (!data?.display_name) return null;
    const addr = data.address || {};
    return {
      name: data.name || addr.road || addr.suburb || addr.city || data.display_name,
      description: data.display_name,
      fullAddress: data.display_name,
      coordinates: { lat, lng },
    };
  } catch (error) {
    console.warn('⚠️ [OSM/REVERSE]', error);
    return null;
  }
}

/** Itinéraire OSRM (secours Google Directions). */
export async function osrmRoute(
  start: { lat: number; lng: number },
  end: { lat: number; lng: number },
): Promise<{
  distance: number;
  duration: number;
  coordinates: Array<{ lat: number; lng: number }>;
  polyline: string;
  steps: any[];
} | null> {
  try {
    // Alternatives OSRM : privilégier l'itinéraire le plus court parmi ceux
    // qui restent à moins de 15 % du temps du plus rapide.
    const url = `${OSRM_URL}/${start.lng},${start.lat};${end.lng},${end.lat}?overview=full&geometries=geojson&steps=true&alternatives=true`;
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) return null;
    const data = await response.json();
    const routes = Array.isArray(data?.routes) ? data.routes : [];
    if (data?.code !== 'Ok' || routes.length === 0) return null;
    const fastest = Math.min(...routes.map((r: any) => Number(r.duration) || Infinity));
    const candidates = routes.filter((r: any) =>
      Number.isFinite(fastest) && Number(r.duration) <= fastest * 1.15
    );
    const pool = candidates.length ? candidates : routes;
    const route = pool.reduce(
      (best: any, r: any) => (Number(r.distance) < Number(best.distance) ? r : best),
      pool[0],
    );
    if (!route?.geometry?.coordinates?.length) return null;

    const coordinates = route.geometry.coordinates.map(([lng, lat]: [number, number]) => ({
      lat,
      lng,
    }));
    const rawSteps = route.legs?.[0]?.steps || [];
    return {
      distance: Number(route.distance) / 1000,
      duration: Number(route.duration) / 60,
      coordinates,
      polyline: '',
      steps: rawSteps.map((step: any, index: number) => {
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
      }),
    };
  } catch (error) {
    console.warn('⚠️ [OSRM]', error);
    return null;
  }
}
