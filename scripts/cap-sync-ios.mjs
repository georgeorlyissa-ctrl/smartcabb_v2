#!/usr/bin/env node
/**
 * Synchronise le build web vers le projet iOS Capacitor.
 *
 * Force SMARTCABB_TARGET=ios pour que capacitor.config.ts n'hérite pas du
 * `server.url` distant utilisé par Android : l'app iOS embarque les assets
 * locaux (webDir) pour rester conforme à la règle App Store 4.2.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const cli = join(root, 'node_modules', '@capacitor', 'cli', 'bin', 'capacitor');
const action = process.argv[2] || 'sync';
const args = [cli, action, 'ios'];
const result = spawnSync(process.execPath, args, {
  stdio: 'inherit',
  cwd: root,
  env: { ...process.env, SMARTCABB_TARGET: 'ios' },
});

if (result.error) {
  console.error(`❌ Impossible de lancer Capacitor : ${result.error.message}`);
  process.exit(1);
}
if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1);

// `cap sync` régénère ios/App/App/capacitor.config.json avec les seuls plugins
// npm : on ajoute notre plugin Swift local pour qu'il soit enregistré au runtime.
const configPath = join(root, 'ios', 'App', 'App', 'capacitor.config.json');
if (fs.existsSync(configPath)) {
  try {
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const list = Array.isArray(config.packageClassList) ? config.packageClassList : [];
    if (!list.includes('BackgroundLocationPlugin')) {
      list.push('BackgroundLocationPlugin');
      config.packageClassList = list;
      fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
      console.log('✅ Plugin local BackgroundLocationPlugin ajouté à capacitor.config.json');
    }
  } catch (error) {
    console.warn('⚠️ Impossible de mettre à jour capacitor.config.json :', error);
  }
}

