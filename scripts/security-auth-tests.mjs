#!/usr/bin/env node
/**
 * Tests d'autorisation API — SmartCabb (P2 OWASP).
 *
 * Toujours exécutés :
 *  - routes protégées sans session -> 401/403 ;
 *  - CORS refuse une origine étrangère ;
 *  - carte publique : pas de nom réel ni de position précise.
 *
 * Exécutés si les secrets CI sont fournis :
 *  - passager A ne peut pas lire les ressources de B (loyalty, course active,
 *    réservations) -> 403.
 *
 * Variables optionnelles :
 *  TEST_PASSENGER_A_TOKEN, TEST_PASSENGER_B_TOKEN,
 *  TEST_PASSENGER_A_ID, TEST_PASSENGER_B_ID.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const info = readFileSync(join(root, 'utils/supabase/info.ts'), 'utf8');
const projectId = (info.match(/VITE_SUPABASE_PROJECT_ID[^"]*"([^"]+)"/) || [])[1];
const anonKey = (info.match(/(eyJ[A-Za-z0-9._-]+)/) || [])[1];

if (!projectId || !anonKey) {
  console.error('❌ projectId ou clé anon introuvable dans utils/supabase/info.ts');
  process.exit(1);
}

const BASE = `https://${projectId}.supabase.co/functions/v1/make-server-2eb02e52`;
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
      return await fetch(`${BASE}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token || anonKey}`,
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

async function main() {
  console.log(`🔐 Tests d'autorisation — ${BASE}`);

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

  const tokenA = process.env.TEST_PASSENGER_A_TOKEN;
  const tokenB = process.env.TEST_PASSENGER_B_TOKEN;
  const idA = process.env.TEST_PASSENGER_A_ID;
  const idB = process.env.TEST_PASSENGER_B_ID;

  if (tokenA && tokenB && idA && idB) {
    await expectStatus('A lit sa propre fidélité', `/loyalty/${idA}`, [200], { token: tokenA });
    await expectStatus('A lit la fidélité de B', `/loyalty/${idB}`, [403], { token: tokenA });
    await expectStatus('A lit la course active de B', `/rides/active/${idB}`, [403], { token: tokenA });
    await expectStatus('A lit les réservations de B', `/reservations/mine/${idB}`, [403], { token: tokenA });
  } else {
    console.log('ℹ️ Tests A/B ignorés : TEST_PASSENGER_A_TOKEN / B_TOKEN / A_ID / B_ID non configurés.');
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
