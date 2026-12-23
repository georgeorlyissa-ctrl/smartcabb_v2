/**
 * Proxy cache CDN pour la configuration publique SmartCabb (Vercel Edge Function).
 *
 * Pourquoi ?
 *  - `useAdminConfig` appelait Supabase directement à chaque visite du site
 *    (`/config/get`) + toutes les 60 s (`/config/version`). À 100 000 visiteurs,
 *    cela représente des millions d'invocations Edge Function Supabase.
 *  - Ce endpoint same-origin est mis en cache par le CDN Vercel
 *    (`Cache-Control: public, s-maxage=...`) : les visiteurs sont servis par le
 *    edge, l'origine Supabase n'est appelée qu'à l'expiration du cache.
 *  - Un micro-cache mémoire par isolate absorbe en plus les rafales.
 *
 * Routes :
 *   GET /api/public-config            → configuration complète (cache 45 s CDN)
 *   GET /api/public-config?version=1  → version seule (cache 30 s CDN)
 */

declare const process: { env: Record<string, string | undefined> };

export const config = { runtime: 'edge' };

const PROJECT_ID =
  process.env.VITE_SUPABASE_PROJECT_ID ||
  process.env.SUPABASE_PROJECT_ID ||
  'zaerjqchzqmcxqblkfkg';

const ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InphZXJqcWNoenFtY3hxYmxrZmtnIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjAxNDMyOTgsImV4cCI6MjA3NTcxOTI5OH0.qwFRKsi9Gw4VVYoEGBBCIj0-lAZOxtqlGQ0eT6cPhik';

const API_BASE = `https://${PROJECT_ID}.supabase.co/functions/v1/make-server-2eb02e52`;

type CacheEntry = { body: string; status: number; expiresAt: number };

let memoryConfig: CacheEntry | null = null;
let memoryVersion: CacheEntry | null = null;

const CONFIG_MEMORY_TTL_MS = 10_000;
const VERSION_MEMORY_TTL_MS = 5_000;

function jsonResponse(body: string, status: number, headers: Record<string, string>): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}

async function fetchUpstream(path: string): Promise<{ body: string; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch(`${API_BASE}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${ANON_KEY}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    const body = await response.text();
    return { body, status: response.status };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(req: Request): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return jsonResponse(
      JSON.stringify({ success: false, error: 'Method not allowed' }),
      405,
      { 'Cache-Control': 'no-store', Allow: 'GET, HEAD' },
    );
  }

  const url = new URL(req.url);
  const isVersion = url.searchParams.get('version') === '1';
  const cacheControl = isVersion
    ? 'public, max-age=10, s-maxage=30, stale-while-revalidate=120'
    : 'public, max-age=15, s-maxage=45, stale-while-revalidate=300';

  const now = Date.now();
  const memory = isVersion ? memoryVersion : memoryConfig;
  if (memory && memory.expiresAt > now) {
    return jsonResponse(memory.body, memory.status, {
      'Cache-Control': cacheControl,
      'X-SmartCabb-Cache': 'edge-memory',
    });
  }

  try {
    const upstream = await fetchUpstream(isVersion ? '/config/version' : '/config/get');
    if (upstream.status >= 200 && upstream.status < 300) {
      const entry: CacheEntry = {
        body: upstream.body,
        status: upstream.status,
        expiresAt: now + (isVersion ? VERSION_MEMORY_TTL_MS : CONFIG_MEMORY_TTL_MS),
      };
      if (isVersion) memoryVersion = entry;
      else memoryConfig = entry;

      return jsonResponse(upstream.body, upstream.status, {
        'Cache-Control': cacheControl,
        'X-SmartCabb-Cache': 'miss',
      });
    }

    // Ne jamais mettre en cache une erreur d'origine.
    return jsonResponse(
      upstream.body || JSON.stringify({ success: false, error: 'CONFIG_UNAVAILABLE' }),
      upstream.status || 503,
      { 'Cache-Control': 'no-store', 'X-SmartCabb-Cache': 'error' },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Upstream unavailable';
    console.error('[public-config] upstream error:', message);
    return jsonResponse(
      JSON.stringify({ success: false, error: 'CONFIG_UNAVAILABLE', retry: true }),
      503,
      { 'Cache-Control': 'no-store', 'X-SmartCabb-Cache': 'error' },
    );
  }
}
