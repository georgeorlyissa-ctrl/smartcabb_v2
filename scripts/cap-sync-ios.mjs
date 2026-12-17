#!/usr/bin/env node
/**
 * Synchronise le build web vers le projet iOS Capacitor.
 *
 * Force SMARTCABB_TARGET=ios pour que capacitor.config.ts n'hérite pas du
 * `server.url` distant utilisé par Android : l'app iOS embarque les assets
 * locaux (webDir) pour rester conforme à la règle App Store 4.2.
 */
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor');
const args = [cli, ...process.argv.slice(2), 'ios'];
const result = spawnSync(process.execPath, args, {
  stdio: 'inherit',
  cwd: root,
  env: { ...process.env, SMARTCABB_TARGET: 'ios' },
});

if (result.error) {
  console.error(`❌ Impossible de lancer Capacitor : ${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
