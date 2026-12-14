#!/usr/bin/env node
/**
 * Inventaire des routes Hono de l'Edge Function et couverture OpenAPI.
 *
 * Le but est de repérer les routes réellement exposées qui ne figurent pas
 * dans `docs/api/openapi.yaml` : le scan ZAP API ne peut tester que les
 * chemins décrits dans la spécification.
 *
 * Usage :
 *   node scripts/openapi-route-inventory.mjs
 *   node scripts/openapi-route-inventory.mjs --json
 *   node scripts/openapi-route-inventory.mjs --missing
 *
 * Le script est en lecture seule : il ne modifie ni le code ni la spec.
 */

import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const functionDir = join(root, "supabase/functions/make-server-2eb02e52");
const openapiPath = join(root, "docs/api/openapi.yaml");
const API_PREFIX = "/make-server-2eb02e52";

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"];

function stripApiPrefix(path) {
  if (path === API_PREFIX) return "/";
  if (path.startsWith(`${API_PREFIX}/`)) return path.slice(API_PREFIX.length);
  return path;
}

function normalizePath(path) {
  return path
    .replace(/\/+/g, "/")
    .replace(/:([A-Za-z0-9_]+)/g, "{$1}")
    .replace(/\/$/, "") || "/";
}

function parseImports(source) {
  const imports = new Map();
  const re = /import\s+([A-Za-z0-9_]+)\s+from\s+["']\.\/([A-Za-z0-9_-]+)\.ts["']/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    imports.set(match[1], `${match[2]}.ts`);
  }
  return imports;
}

function parseMounts(source, imports) {
  const mounts = [];
  const re = /app\.route\(\s*["'`]([^"'`]+)["'`]\s*,\s*([A-Za-z0-9_]+)\s*\)/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    const file = imports.get(match[2]);
    if (!file) continue;
    mounts.push({
      prefix: stripApiPrefix(match[1]).replace(/\/$/, ""),
      file,
    });
  }
  return mounts;
}

function parseHandlers(file, source) {
  const routes = [];
  // app.get("/path", ...), multi-ligne autorisé, guillemets simples/doubles.
  const re = /app\.(get|post|put|patch|delete|all)\s*\(\s*["'`]([^"'`]+)["'`]/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    const method = match[1];
    const path = match[2];
    if (!path.startsWith("/")) continue;
    if (path.includes("${") || path.includes("*")) continue;
    const methods = method === "all" ? HTTP_METHODS : [method];
    for (const verb of methods) {
      routes.push({ method: verb.toUpperCase(), path, file });
    }
  }
  return routes;
}

export function extractRoutes() {
  const files = readdirSync(functionDir).filter((name) => name.endsWith(".ts"));
  const sources = new Map(
    files.map((name) => [name, readFileSync(join(functionDir, name), "utf8")]),
  );

  const indexSource = sources.get("index.ts") || "";
  const imports = parseImports(indexSource);
  const mounts = parseMounts(indexSource, imports);

  const routes = [];
  const seen = new Set();

  // Routes montées : préfixe du mount + chemin du handler.
  for (const mount of mounts) {
    // /google-maps est un alias de /maps : on ne le compte pas deux fois.
    if (mount.prefix === "/google-maps") continue;
    const source = sources.get(mount.file);
    if (!source) continue;
    for (const route of parseHandlers(mount.file, source)) {
      const fullPath = normalizePath(
        `${mount.prefix}${route.path === "/" ? "" : route.path}`,
      );
      addRoute(routes, seen, {
        method: route.method,
        path: fullPath,
        file: mount.file,
        mount: mount.prefix,
      });
    }
  }

  // Routes déclarées directement dans index.ts (health, etc.).
  for (const route of parseHandlers("index.ts", indexSource)) {
    const fullPath = normalizePath(stripApiPrefix(route.path));
    addRoute(routes, seen, {
      method: route.method,
      path: fullPath,
      file: "index.ts",
      mount: "",
    });
  }

  return routes.sort(
    (a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method),
  );
}

function addRoute(routes, seen, route) {
  const key = `${route.method} ${route.path}`;
  if (seen.has(key)) return;
  seen.add(key);
  routes.push(route);
}

export function parseOpenApi() {
  const source = readFileSync(openapiPath, "utf8");
  const documented = new Set();
  let currentPath = null;

  for (const line of source.split(/\r?\n/)) {
    const pathMatch = line.match(/^  (\/[^:]+):\s*$/);
    if (pathMatch) {
      currentPath = pathMatch[1];
      continue;
    }
    const methodMatch = line.match(/^    (get|post|put|patch|delete|head|options):\s*$/);
    if (methodMatch && currentPath) {
      documented.add(`${methodMatch[1].toUpperCase()} ${currentPath}`);
    }
  }

  return documented;
}

function groupByPrefix(routes) {
  const groups = new Map();
  for (const route of routes) {
    const segment = route.path.split("/")[1] || "(racine)";
    if (!groups.has(segment)) groups.set(segment, []);
    groups.get(segment).push(route);
  }
  return new Map(
    [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])),
  );
}

export function main(argv = process.argv.slice(2)) {
  const args = new Set(argv);
  const json = args.has("--json");
  const missingOnly = args.has("--missing");

  const routes = extractRoutes();
  const documented = parseOpenApi();
  const routeKeys = new Set(routes.map((route) => `${route.method} ${route.path}`));

  const missing = routes.filter(
    (route) => !documented.has(`${route.method} ${route.path}`),
  );
  const stale = [...documented]
    .filter((key) => !routeKeys.has(key))
    .map((key) => {
      const [method, ...rest] = key.split(" ");
      return { method, path: rest.join(" ") };
    });

  if (json) {
    console.log(
      JSON.stringify(
        {
          totalRoutes: routes.length,
          documented: routes.length - missing.length,
          missingCount: missing.length,
          staleCount: stale.length,
          missing,
          stale,
        },
        null,
        2,
      ),
    );
    return;
  }

  console.log("📋 Couverture OpenAPI des routes Hono");
  console.log(`Routes exposées : ${routes.length}`);
  console.log(`Documentées : ${routes.length - missing.length}`);
  console.log(`Manquantes : ${missing.length}`);
  console.log(`Documentées mais introuvables : ${stale.length}`);

  if (!missingOnly && stale.length > 0) {
    console.log("\n⚠️ Entrées de la spec sans handler correspondant :");
    for (const item of stale) {
      console.log(`- ${item.method} ${item.path}`);
    }
  }

  if (missing.length > 0) {
    console.log("\n❌ Routes non documentées, par module :");
    for (const [segment, list] of groupByPrefix(missing)) {
      console.log(`\n[${segment}] ${list.length}`);
      for (const route of list) {
        console.log(`- ${route.method} ${route.path}  (${route.file})`);
      }
    }
  } else {
    console.log("\n✅ Toutes les routes sont documentées.");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
