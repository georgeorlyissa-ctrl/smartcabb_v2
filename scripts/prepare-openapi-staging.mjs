#!/usr/bin/env node
/**
 * Prépare une copie de docs/api/openapi.yaml pour un scan ZAP API sur staging.
 *
 * Le fichier versionné décrit la production : on remplace le bloc `servers`
 * par l'URL de staging fournie, puis on écrit `openapi.staging.yaml` à la
 * racine du dépôt. Le fichier généré n'est jamais commité.
 *
 * Les routes détectées dans le code mais absentes de la spec sont injectées
 * automatiquement sous forme de stubs afin que ZAP puisse les tester. Utiliser
 * `--no-undocumented` pour ne scanner que les routes documentées.
 *
 * Usage :
 *   node scripts/prepare-openapi-staging.mjs \
 *     https://<ref-staging>.supabase.co/functions/v1/make-server-2eb02e52
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractRoutes, parseOpenApi } from './openapi-route-inventory.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'docs/api/openapi.yaml');
const output = join(root, 'openapi.staging.yaml');

const rawArgs = process.argv.slice(2);
const includeUndocumented = !rawArgs.includes('--no-undocumented');
const rawTarget = rawArgs.find((arg) => !arg.startsWith('--'));

if (!rawTarget) {
  console.error(
    'Usage : node scripts/prepare-openapi-staging.mjs <base-url-staging> [--no-undocumented]',
  );
  process.exit(1);
}

let url;
try {
  url = new URL(rawTarget);
} catch {
  console.error(`❌ URL invalide : ${rawTarget}`);
  process.exit(1);
}

if (url.protocol !== 'https:') {
  console.error('❌ La cible doit être en HTTPS.');
  process.exit(1);
}

const forbiddenHosts = new Set([
  'www.smartcabb.com',
  'smartcabb.com',
  'www.smartcabb.cd',
  'smartcabb.cd',
  'zaerjqchzqmcxqblkfkg.supabase.co',
]);

if (forbiddenHosts.has(url.hostname.toLowerCase())) {
  console.error(
    `❌ Cible de production interdite : ${url.hostname}. Utilisez un projet de staging.`,
  );
  process.exit(1);
}

const target = `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
const spec = readFileSync(source, 'utf8');

// Remplace le bloc `servers:` (lignes indentées) jusqu'à `security:`.
const serversBlock = /^servers:\n(?:[ \t]+.*\n)+/m;
if (!serversBlock.test(spec)) {
  console.error('❌ Bloc `servers:` introuvable dans docs/api/openapi.yaml.');
  process.exit(1);
}

let generated = spec.replace(
  serversBlock,
  `servers:\n  - url: ${target}\n    description: Staging (généré pour DAST)\n`,
);

const documented = parseOpenApi();
const documentedPaths = new Set(
  [...documented].map((key) => key.split(' ').slice(1).join(' ')),
);

const routes = extractRoutes();
const missing = routes.filter(
  (route) => !documented.has(`${route.method} ${route.path}`),
);
const injectable = missing.filter(
  (route) => !documentedPaths.has(route.path),
);
const skipped = missing.length - injectable.length;

const TAG_BY_SEGMENT = {
  admin: 'Admin',
  app: 'App',
  auth: 'Auth',
  backups: 'Backups',
  cancellation: 'Cancellations',
  config: 'Config',
  contact: 'Contact',
  drivers: 'Drivers',
  ejpay: 'Payments',
  emergency: 'Emergency',
  fcm: 'Notifications',
  'fix-emails': 'Maintenance',
  loyalty: 'Loyalty',
  maps: 'Maps',
  otp: 'Auth',
  passengers: 'Passengers',
  purge: 'Maintenance',
  reservations: 'Reservations',
  rides: 'Rides',
  sms: 'SMS',
};

const PUBLIC_ROUTES = new Set([
  'GET /health',
  'GET /config/get',
  'GET /config/version',
  'GET /config/google-maps-key',
  'POST /auth/signup',
  'POST /auth/login',
  'POST /auth/check-phone-exists',
  'POST /auth/logout',
  'POST /auth/reset-password-phone',
  'GET /rides/online-drivers',
  'POST /contact',
  'GET /app/version',
  'POST /otp/send',
  'POST /otp/verify',
  'POST /sms/dlr',
  'POST /ejpay/webhook',
  'GET /ejpay/health',
  'GET /ejpay/config',
  'GET /maps/autocomplete',
  'GET /maps/search',
  'GET /maps/directions',
  'GET /maps/reverse',
  'GET /maps/reverse-geocode',
  'GET /maps/place-details',
]);

function buildPathStub(routePath, operations) {
  const lines = [`  ${routePath}:`];
  const params = Array.from(
    new Set([...routePath.matchAll(/\{([^}]+)\}/g)].map((match) => match[1])),
  );

  for (const operation of operations.sort((a, b) =>
    a.method.localeCompare(b.method),
  )) {
    const method = operation.method.toLowerCase();
    const tag = TAG_BY_SEGMENT[routePath.split('/')[1] || ''] || 'API';
    const operationId = `${method}_${routePath
      .replace(/[{}]/g, '')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .toLowerCase()}`;

    lines.push(`    ${method}:`);
    lines.push('      tags:');
    lines.push(`        - ${tag}`);
    lines.push(
      `      summary: "${operation.method} ${routePath} — non documenté (généré pour DAST)"`,
    );
    lines.push(
      `      description: "Route détectée dans ${operation.file}. Contrat à compléter dans docs/api/openapi.yaml."`,
    );
    lines.push(`      operationId: ${operationId}`);

    if (params.length > 0) {
      lines.push('      parameters:');
      for (const param of params) {
        lines.push(`        - name: ${param}`);
        lines.push('          in: path');
        lines.push('          required: true');
        lines.push('          schema:');
        lines.push('            type: string');
      }
    }

    if (PUBLIC_ROUTES.has(`${operation.method} ${routePath}`)) {
      lines.push('      security: []');
    } else {
      lines.push('      security:');
      lines.push('        - bearerAuth: []');
    }

    lines.push('      responses:');
    lines.push("        '200':");
    lines.push('          description: "Réponse (contrat à documenter)"');
    lines.push("        '400':");
    lines.push('          description: Requête invalide');
    lines.push("        '401':");
    lines.push('          description: Non authentifié');
    lines.push("        '403':");
    lines.push('          description: Accès refusé');
  }

  return lines.join('\n');
}

let injected = 0;
if (includeUndocumented && injectable.length > 0) {
  const byPath = new Map();
  for (const route of injectable) {
    if (!byPath.has(route.path)) byPath.set(route.path, []);
    byPath.get(route.path).push(route);
  }

  const blocks = [];
  for (const [routePath, operations] of [...byPath.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    blocks.push(buildPathStub(routePath, operations));
    injected += operations.length;
  }

  const pathsMatch = generated.match(/^paths:[ \t]*$/m);
  if (!pathsMatch || pathsMatch.index === undefined) {
    console.error('❌ Bloc `paths:` introuvable dans docs/api/openapi.yaml.');
    process.exit(1);
  }

  const insertAt = pathsMatch.index + pathsMatch[0].length;
  generated = `${generated.slice(0, insertAt)}\n\n${blocks.join('\n\n')}${generated.slice(insertAt)}`;
}

if (generated.includes('zaerjqchzqmcxqblkfkg.supabase.co')) {
  console.error('❌ La spécification générée contient encore le projet de production.');
  process.exit(1);
}

writeFileSync(output, generated, 'utf8');
console.log(`✅ ${output} généré pour ${target}`);
console.log(
  `📋 ${routes.length} routes détectées, ${missing.length} non documentées, ${injected} injectée(s) pour le scan.`,
);
if (skipped > 0) {
  console.log(
    `⚠️ ${skipped} route(s) ignorée(s) : leur chemin existe déjà dans la spec (méthode manquante à compléter manuellement).`,
  );
}
if (!includeUndocumented) {
  console.log(
    'ℹ️ Mode --no-undocumented : seules les routes de docs/api/openapi.yaml seront scannées.',
  );
}
