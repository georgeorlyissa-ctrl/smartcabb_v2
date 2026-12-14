#!/usr/bin/env node
/**
 * Prépare une copie de docs/api/openapi.yaml pour un scan ZAP API sur staging.
 *
 * Le fichier versionné décrit la production : on remplace le bloc `servers`
 * par l'URL de staging fournie, puis on écrit `openapi.staging.yaml` à la
 * racine du dépôt. Le fichier généré n'est jamais commité.
 *
 * Usage :
 *   node scripts/prepare-openapi-staging.mjs \
 *     https://<ref-staging>.supabase.co/functions/v1/make-server-2eb02e52
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'docs/api/openapi.yaml');
const output = join(root, 'openapi.staging.yaml');
const rawTarget = process.argv[2];

if (!rawTarget) {
  console.error(
    'Usage : node scripts/prepare-openapi-staging.mjs <base-url-staging>',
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

const generated = spec.replace(
  serversBlock,
  `servers:\n  - url: ${target}\n    description: Staging (généré pour DAST)\n`,
);

if (generated.includes('zaerjqchzqmcxqblkfkg.supabase.co')) {
  console.error('❌ La spécification générée contient encore le projet de production.');
  process.exit(1);
}

writeFileSync(output, generated, 'utf8');
console.log(`✅ ${output} généré pour ${target}`);
