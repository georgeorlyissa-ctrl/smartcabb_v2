#!/usr/bin/env node
/**
 * Tests d'autorisation API — SmartCabb (P2 OWASP).
 *
 * Toujours exécutés :
 *  - routes protégées sans session -> 401/403 ;
 *  - CORS refuse une origine étrangère ;
 *  - carte publique : pas de nom réel ni de position précise.
 *
 * Tests A/B : deux façons de configurer les comptes.
 *  1. Recommandé (pas d'expiration) :
 *     TEST_PASSENGER_A_EMAIL, TEST_PASSENGER_A_PASSWORD,
 *     TEST_PASSENGER_B_EMAIL, TEST_PASSENGER_B_PASSWORD.
 *     Le script se connecte à Supabase Auth et dérive les IDs.
 *  2. Legacy (tokens expirant ~1 h) :
 *     TEST_PASSENGER_A_TOKEN, TEST_PASSENGER_B_TOKEN,
 *     TEST_PASSENGER_A_ID, TEST_PASSENGER_B_ID.
 *
 * Cible :
 *  - TEST_API_BASE (optionnel) : base de l'Edge Function à tester.
 *    Par défaut : production (`utils/supabase/info.ts`).
 *  - TEST_SUPABASE_URL / TEST_SUPABASE_ANON_KEY (optionnels) : projet
 *    Supabase associé à TEST_API_BASE (obligatoire si staging).
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const info = readFileSync(join(root, 'utils/supabase/info.ts'), 'utf8');
const defaultProjectId = (info.match(/VITE_SUPABASE_PROJECT_ID[^"]*"([^"]+)"/) || [])[1];
const defaultAnonKey = (info.match(/(eyJ[A-Za-z0-9._-]+)/) || [])[1];

if (!defaultProjectId || !defaultAnonKey) {
  console.error('❌ projectId ou clé anon introuvable dans utils/supabase/info.ts');
  process.exit(1);
}

function normalizeBase(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

const productionApiBase = `https://${defaultProjectId}.supabase.co/functions/v1/make-server-2eb02e52`;
const API_BASE = normalizeBase(process.env.TEST_API_BASE) || productionApiBase;
const explicitSupabaseUrl = normalizeBase(process.env.TEST_SUPABASE_URL);
const isCustomTarget = API_BASE !== productionApiBase || Boolean(explicitSupabaseUrl);

function resolveSupabaseUrl(apiBase) {
  if (explicitSupabaseUrl) return explicitSupabaseUrl;

  const match = apiBase.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co\/functions\/v1\//i);
  if (match) return `https://${match[1]}.supabase.co`;

  if (apiBase !== productionApiBase) {
    console.warn(
      '⚠️ TEST_SUPABASE_URL non défini : utilisation du projet Supabase de production pour l’authentification.',
    );
  }
  return `https://${defaultProjectId}.supabase.co`;
}

const SUPABASE_URL = resolveSupabaseUrl(API_BASE);
// En production, on ignore TEST_SUPABASE_ANON_KEY : il pourrait appartenir au
// staging et ne pas correspondre au projet d'authentification par défaut.
const AUTH_ANON_KEY =
  (isCustomTarget ? process.env.TEST_SUPABASE_ANON_KEY : '') || defaultAnonKey;

const uuid = '00000000-0000-4000-8000-000000000001';
let failures = 0;

function pass(label, detail = '') {
  console.log(`✅ ${label}${detail ? ` — ${detail}` : ''}`);
}

function fail(label, detail = '') {
  failures += 1;
  console.error(`❌ ${label}${detail ? ` — ${detail}` : ''}`);
}

async function request(path, { method = 'GET', token, body, headers = {} } = {}) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await fetch(`${API_BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token || AUTH_ANON_KEY}`,
          'Content-Type': 'application/json',
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
    }
  }
  throw lastError;
}

async function expectStatus(label, path, allowed, options) {
  try {
    const response = await request(path, options);
    if (allowed.includes(response.status)) {
      pass(label, `HTTP ${response.status}`);
    } else {
      fail(label, `HTTP ${response.status} (attendu ${allowed.join('/')})`);
    }
    return response;
  } catch (error) {
    fail(label, `réseau : ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

/**
 * Connexion Supabase Auth par email + mot de passe.
 * Les comptes téléphone du projet utilisent l'email généré
 * `u<numéro sans +>@smartcabb.app` (visible dans Authentication → Users).
 */
async function signIn(email, password, label) {
  let response;
  try {
    response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: AUTH_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email, password }),
    });
  } catch (error) {
    throw new Error(
      `${label} : réseau (${error instanceof Error ? error.message : error})`,
    );
  }

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.access_token || !data?.user?.id) {
    const detail =
      data?.error_description ||
      data?.msg ||
      data?.error ||
      `HTTP ${response.status}`;
    throw new Error(
      `${label} : ${detail}. Vérifiez l'email, le mot de passe et TEST_SUPABASE_ANON_KEY.`,
    );
  }

  return { token: data.access_token, id: data.user.id };
}

async function runAbTests(accountA, accountB) {
  if (String(accountA.id) === String(accountB.id)) {
    fail('Comptes A/B identiques', 'Utilisez deux comptes passagers distincts.');
    return;
  }

  await expectStatus('A lit sa propre fidélité', `/loyalty/${accountA.id}`, [200], {
    token: accountA.token,
  });
  await expectStatus('A lit la fidélité de B', `/loyalty/${accountB.id}`, [403], {
    token: accountA.token,
  });
  await expectStatus('A lit la course active de B', `/rides/active/${accountB.id}`, [403], {
    token: accountA.token,
  });
  await expectStatus('A lit les réservations de B', `/reservations/mine/${accountB.id}`, [403], {
    token: accountA.token,
  });
}

async function main() {
  console.log(`🔐 Tests d'autorisation — ${API_BASE}`);
  if (API_BASE !== productionApiBase) {
    console.log(`🔗 Authentification Supabase — ${SUPABASE_URL}`);
  }

  await expectStatus('Admin rides sans session', '/admin/rides', [401, 403]);
  await expectStatus('Messages contact sans session', '/contact/messages', [401, 403]);
  await expectStatus('Annulations sans session', '/cancellation/all', [401, 403]);
  await expectStatus('Fidélité sans session', `/loyalty/${uuid}`, [401, 403]);
  await expectStatus('Réservations admin sans session', '/reservations/admin/all', [401, 403]);
  await expectStatus('Jeton FCM sans session', `/fcm/get-token/${uuid}`, [401, 403]);
  await expectStatus('Position chauffeur sans session', `/drivers/location/${uuid}`, [401, 403]);
  await expectStatus('Course active sans session', `/rides/active/${uuid}`, [401, 403]);

  const publicDrivers = await expectStatus('Carte publique accessible', '/rides/online-drivers', [200]);
  if (publicDrivers?.ok) {
    const json = await publicDrivers.json().catch(() => null);
    const drivers = Array.isArray(json?.drivers) ? json.drivers : [];
    const named = drivers.filter((driver) => driver?.name && driver.name !== 'Chauffeur');
    if (named.length > 0) fail('Noms de chauffeurs exposés', `${named.length} conducteur(s)`);
    else pass('Noms de chauffeurs masqués', `${drivers.length} conducteur(s)`);

    const precise = drivers.filter((driver) => {
      const lat = String(driver?.lat ?? '');
      const lng = String(driver?.lng ?? '');
      const decimals = (value) => (value.split('.')[1] || '').length;
      return decimals(lat) > 3 || decimals(lng) > 3;
    });
    if (precise.length > 0) fail('Positions précises exposées', `${precise.length} conducteur(s)`);
    else pass('Positions arrondies', '≤ 3 décimales');
  }

  try {
    const cors = await request('/rides/online-drivers', {
      headers: { Origin: 'https://evil.example' },
    });
    const allowOrigin = cors.headers.get('access-control-allow-origin');
    if (allowOrigin === 'https://evil.example') {
      fail('CORS origine étrangère', `ACAO=${allowOrigin}`);
    } else {
      pass('CORS origine étrangère refusée', `ACAO=${allowOrigin ?? 'absent'}`);
    }
  } catch (error) {
    fail('CORS origine étrangère', String(error));
  }

  const emailA = process.env.TEST_PASSENGER_A_EMAIL;
  const passwordA = process.env.TEST_PASSENGER_A_PASSWORD;
  const emailB = process.env.TEST_PASSENGER_B_EMAIL;
  const passwordB = process.env.TEST_PASSENGER_B_PASSWORD;
  const tokenA = process.env.TEST_PASSENGER_A_TOKEN;
  const tokenB = process.env.TEST_PASSENGER_B_TOKEN;
  const idA = process.env.TEST_PASSENGER_A_ID;
  const idB = process.env.TEST_PASSENGER_B_ID;

  const hasCredentials = Boolean(emailA && passwordA && emailB && passwordB);
  const hasLegacy = Boolean(tokenA && tokenB && idA && idB);
  const anyConfigured = [
    emailA, passwordA, emailB, passwordB,
    tokenA, tokenB, idA, idB,
  ].some(Boolean);

  if (hasCredentials) {
    if (hasLegacy) {
      console.log('ℹ️ Secrets TOKEN/ID ignorés : les identifiants A/B sont prioritaires.');
    }

    let accountA = null;
    let accountB = null;
    try {
      accountA = await signIn(emailA, passwordA, 'Passager A');
    } catch (error) {
      fail('Connexion passager A', error instanceof Error ? error.message : String(error));
    }
    try {
      accountB = await signIn(emailB, passwordB, 'Passager B');
    } catch (error) {
      fail('Connexion passager B', error instanceof Error ? error.message : String(error));
    }

    if (accountA && accountB) await runAbTests(accountA, accountB);
  } else if (hasLegacy) {
    console.warn(
      '⚠️ Mode legacy TOKEN/ID : les tokens expirent (~1 h). Préférez EMAIL/PASSWORD.',
    );
    await runAbTests({ token: tokenA, id: idA }, { token: tokenB, id: idB });
  } else if (anyConfigured) {
    fail(
      'Configuration A/B incomplète',
      'Fournissez soit A_EMAIL/A_PASSWORD + B_EMAIL/B_PASSWORD, soit A_TOKEN/A_ID + B_TOKEN/B_ID.',
    );
  } else {
    console.log(
      'ℹ️ Tests A/B ignorés : TEST_PASSENGER_A_EMAIL/PASSWORD et B_EMAIL/PASSWORD non configurés.',
    );
  }

  if (failures > 0) {
    console.error(`\n❌ ${failures} test(s) d'autorisation en échec.`);
    process.exit(1);
  }
  console.log('\n✅ Tous les tests d\'autorisation sont passés.');
}

main().catch((error) => {
  console.error('❌ Erreur inattendue:', error);
  process.exit(1);
});
