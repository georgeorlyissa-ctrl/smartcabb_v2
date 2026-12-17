#!/usr/bin/env node
/**
 * Purge contrôlée des données métier de production (hors comptes Auth déjà purgés).
 *
 * ATTENTION : outil destructif. Toujours exécuter d'abord en dry-run (défaut).
 *
 * Ce script supprime :
 *  - toutes les lignes des tables métier (scheduled_rides, emergency_alerts,
 *    rides, transactions, etc. si elles existent) ;
 *  - les lignes de `profiles` qui ne correspondent pas aux comptes protégés ;
 *  - les clés métier de `kv_store_2eb02e52` (courses, réservations, chauffeurs,
 *    passagers, notifications, wallets, événements, SMS, etc.).
 *
 * Ce script CONSERVE :
 *  - `smartcabb_global_config` et `app:version` (sauf avec `--wipe-all`) ;
 *  - les clés `system_health:*` (sauf avec `--wipe-all`) ;
 *  - les clés `profile:<id>`, `admin:<id>`, `fcm_token_<id>`, `fcm_user_<id>`
 *    des comptes admin protégés (email `--keep-email` + comptes `role=admin`) ;
 *    pour un compte protégé non-admin, toutes ses clés `passenger:`, `driver:`,
 *    `user:`, `loyalty:` sont aussi conservées ;
 *  - les tables de configuration `settings_2eb02e52` et
 *    `admin_notification_settings` (sauf avec `--wipe-all`) ;
 *  - les comptes Auth (à purger avec `purge-production-users.mjs`).
 *
 * Avec `--wipe-all`, tout est vidé sauf les comptes protégés (email
 * `--keep-email` + `role=admin`) et leurs clés KV de profil/admin. La
 * configuration globale est supprimée et sera recréée avec les valeurs par
 * défaut par l'application (`GET /config/get`).
 *
 * Variables d'environnement :
 *  - SUPABASE_URL : https://<ref>.supabase.co
 *  - SUPABASE_SERVICE_ROLE_KEY : clé service_role du projet ciblé
 *
 * Usage :
 *   node scripts/purge-production-data.mjs --keep-email admin@exemple.com
 *   node scripts/purge-production-data.mjs --keep-email admin@exemple.com \
 *     --allow-production --apply [--wipe-all]
 */

const PRODUCTION_REF = "zaerjqchzqmcxqblkfkg";
const KV_TABLE = "kv_store_2eb02e52";
const PAGE_SIZE = 1000;
const KV_KEEP_EXACT = new Set(["smartcabb_global_config", "app:version"]);
const CANDIDATE_TABLES = [
  "scheduled_rides",
  "emergency_alerts",
  "profiles",
  "rides",
  "ride_requests",
  "transactions",
  "notifications",
  "admin_notifications",
  "chat_messages",
  "support_conversations",
  "support_messages",
  "postpaid_requests",
  "refunds",
  "ratings",
  "documents",
  "promo_codes",
  "vehicles",
  "drivers",
  "push_subscriptions",
  "sms_logs_2eb02e52",
  "audit_logs",
];
const CONFIG_TABLES = ["settings_2eb02e52", "admin_notification_settings"];

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(url, options, attempts = 3) {
  let lastError = null;
  let lastResponse = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, options);
      if (response.status < 500) return response;
      lastResponse = response;
    } catch (error) {
      lastError = error;
    }
    if (attempt < attempts) await sleep(400 * attempt);
  }
  if (lastResponse) return lastResponse;
  throw lastError instanceof Error ? lastError : new Error("fetch failed");
}

function normalizeUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function roleOf(user) {
  return String(
    user?.user_metadata?.role || user?.app_metadata?.role || "passenger",
  ).toLowerCase();
}

function parseArgs(argv) {
  const keepEmails = [];
  let apply = false;
  let allowProduction = false;
  let wipeAll = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") apply = true;
    else if (arg === "--allow-production") allowProduction = true;
    else if (arg === "--wipe-all") wipeAll = true;
    else if (arg === "--keep-email") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) fail("--keep-email attend une adresse.");
      keepEmails.push(value.trim().toLowerCase());
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage : node scripts/purge-production-data.mjs --keep-email <email> [--keep-email ...] [--allow-production] [--apply] [--wipe-all]",
      );
      process.exit(0);
    } else {
      fail(`Argument inconnu : ${arg}`);
    }
  }

  return { keepEmails, apply, allowProduction, wipeAll };
}

const { keepEmails, apply, allowProduction, wipeAll } = parseArgs(
  process.argv.slice(2),
);

if (keepEmails.length === 0) {
  fail(
    "Au moins un --keep-email est obligatoire (ex. --keep-email georgeorlyissa@gmail.com).",
  );
}

const supabaseUrl = normalizeUrl(process.env.SUPABASE_URL);
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

if (!supabaseUrl) fail("SUPABASE_URL est requis.");
if (!serviceKey) fail("SUPABASE_SERVICE_ROLE_KEY est requis.");

let url;
try {
  url = new URL(supabaseUrl);
} catch {
  fail(`URL Supabase invalide : ${supabaseUrl}`);
}
if (url.protocol !== "https:") fail("L'URL Supabase doit être en HTTPS.");
if (!/^[a-z0-9-]+\.supabase\.co$/i.test(url.hostname)) {
  fail(
    `Hôte refusé : ${url.hostname}. Utilisez l'URL d'un projet Supabase (*.supabase.co).`,
  );
}

const projectRef = url.hostname.split(".")[0];
const isProduction = projectRef === PRODUCTION_REF;

if (isProduction && !allowProduction) {
  fail(
    `Cible de production détectée (${projectRef}). Ajoutez --allow-production pour confirmer.`,
  );
}

const authHeaders = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
};

async function adminRequest(path, options = {}) {
  const response = await fetch(`${supabaseUrl}${path}`, {
    ...options,
    headers: {
      ...authHeaders,
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!response.ok) {
    const detail =
      body && typeof body === "object"
        ? body.message || body.error_description || body.error || body.msg
        : body;
    throw new Error(`HTTP ${response.status} — ${detail || "réponse vide"}`);
  }
  return body;
}

async function listUsers() {
  const users = [];
  for (let page = 1; page <= 20; page += 1) {
    const batch = await adminRequest(
      `/auth/v1/admin/users?page=${page}&per_page=${PAGE_SIZE}`,
    );
    const list = Array.isArray(batch?.users) ? batch.users : [];
    users.push(...list);
    if (list.length < PAGE_SIZE) return users;
  }
  fail("Plus de 20 000 utilisateurs : pagination interrompue par sécurité.");
}

async function listKvKeys() {
  const keys = [];
  for (let offset = 0; offset <= 1_000_000; offset += PAGE_SIZE) {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/${KV_TABLE}?select=key&order=key.asc&limit=${PAGE_SIZE}&offset=${offset}`,
      { headers: authHeaders },
    );
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`${KV_TABLE}: HTTP ${response.status} ${text}`);
    }
    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error(`${KV_TABLE}: réponse invalide.`);
    keys.push(...batch.map((row) => String(row.key)));
    if (batch.length < PAGE_SIZE) return keys;
  }
  fail("Trop de clés KV : pagination interrompue par sécurité.");
}

async function discoverTables() {
  try {
    const response = await fetch(`${supabaseUrl}/rest/v1/`, {
      headers: { ...authHeaders, Accept: "application/json" },
    });
    if (!response.ok) return { names: [], definitions: {} };
    const spec = await response.json();
    const definitions = spec?.definitions || {};
    const names = Object.keys(definitions).sort();
    return { names, definitions };
  } catch {
    return { names: [], definitions: {} };
  }
}

async function countTable(table) {
  const response = await fetchWithRetry(
    `${supabaseUrl}/rest/v1/${encodeURIComponent(table)}?select=*`,
    {
      method: "HEAD",
      headers: { ...authHeaders, Prefer: "count=exact", Range: "0-0" },
    },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const contentRange = response.headers.get("content-range") || "";
  const match = contentRange.match(/\/(\d+|\*)$/);
  if (!match || match[1] === "*") return null;
  return Number(match[1]);
}

function isProtectedKvKey(key, protectedAccounts, wipeAll) {
  if (!wipeAll) {
    if (KV_KEEP_EXACT.has(key)) return true;
    if (key.startsWith("system_health:")) return true;
  }
  for (const account of protectedAccounts) {
    const { id, role } = account;
    if (
      key === `profile:${id}` ||
      key === `admin:${id}` ||
      key === `fcm_token_${id}` ||
      key === `fcm_user_${id}`
    ) {
      return true;
    }
    if (
      role !== "admin" &&
      (key === `passenger:${id}` ||
        key === `driver:${id}` ||
        key === `user:${id}` ||
        key === `loyalty:${id}`)
    ) {
      return true;
    }
  }
  return false;
}

function prefixOf(key) {
  const idx = key.indexOf(":");
  if (idx >= 0) return `${key.slice(0, idx + 1)}*`;
  if (key.startsWith("fcm_")) return "fcm_*";
  return "(sans préfixe)";
}

function tableDeleteFilter(table, definitions, protectedIds) {
  if (table === "profiles") {
    if (protectedIds.length === 0) {
      throw new Error("Aucun compte protégé : suppression de profiles refusée.");
    }
    return `id=not.in.(${protectedIds.join(",")})`;
  }
  const props = Object.keys(definitions?.[table]?.properties || {});
  const preferred = ["id", "key", "created_at"].find((col) => props.includes(col));
  const column =
    preferred || props.find((col) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(col));
  if (!column) return null;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(column)) return null;
  return `${column}=not.is.null`;
}

async function deleteTableRows(table, filter, definitions) {
  const props = Object.keys(definitions?.[table]?.properties || {});
  const select = props.includes("id") ? "id" : "*";
  const response = await fetch(
    `${supabaseUrl}/rest/v1/${encodeURIComponent(table)}?${filter}&select=${select}`,
    {
      method: "DELETE",
      headers: { ...authHeaders, Prefer: "return=representation" },
    },
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`HTTP ${response.status} — ${text.slice(0, 200)}`);
  }
  const text = await response.text();
  if (!text) return null;
  try {
    const body = JSON.parse(text);
    return Array.isArray(body) ? body.length : null;
  } catch {
    return null;
  }
}

async function deleteKvKeys(keys) {
  let deleted = 0;
  let failed = 0;
  const batchSize = 40;

  for (let i = 0; i < keys.length; i += batchSize) {
    const batch = keys.slice(i, i + batchSize);
    const quoted = batch
      .map((key) => `"${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`)
      .join(",");
    const query = new URLSearchParams({ key: `in.(${quoted})` });
    const response = await fetch(`${supabaseUrl}/rest/v1/${KV_TABLE}?${query}`, {
      method: "DELETE",
      headers: { ...authHeaders, Prefer: "return=minimal" },
    });

    if (response.ok) {
      deleted += batch.length;
      continue;
    }

    // Repli clé par clé pour ne pas laisser des clés orphelines.
    for (const key of batch) {
      const single = await fetch(
        `${supabaseUrl}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(key)}`,
        {
          method: "DELETE",
          headers: { ...authHeaders, Prefer: "return=minimal" },
        },
      );
      if (single.ok) deleted += 1;
      else failed += 1;
    }
  }

  return { deleted, failed };
}

async function main() {
  const protectedTables = new Set([
    KV_TABLE,
    ...(wipeAll ? [] : CONFIG_TABLES),
  ]);
  console.log(`🧹 Purge des données métier — ${supabaseUrl}`);
  console.log(
    `Mode : ${apply ? "SUPPRESSION (--apply)" : "simulation (dry-run)"}${wipeAll ? " — WIPE-ALL (config supprimée)" : ""}`,
  );
  console.log(`Comptes protégés par --keep-email : ${keepEmails.join(", ")}`);
  if (isProduction) console.log("⚠️ Projet de production autorisé explicitement.");
  if (wipeAll) {
    console.log(
      "⚠️ --wipe-all : configuration globale supprimée, l'application recréera les valeurs par défaut (GET /config/get).",
    );
  }

  const users = await listUsers();
  const keep = [];
  const protectedAccounts = [];
  for (const user of users) {
    const email = String(user?.email || "").trim().toLowerCase();
    const isKeepEmail = email && keepEmails.includes(email);
    const isAdmin = roleOf(user) === "admin";
    if (isKeepEmail || isAdmin) {
      keep.push({ user, reason: isKeepEmail ? "keep-email" : "admin" });
      if (user?.id) {
        protectedAccounts.push({
          id: String(user.id),
          role: roleOf(user),
        });
      }
    }
  }
  const protectedIds = protectedAccounts.map((account) => account.id);

  if (protectedIds.length === 0) {
    fail(
      "Aucun compte protégé trouvé dans Auth (vérifiez --keep-email et la clé service_role).",
    );
  }

  console.log(`\nComptes Auth protégés (${keep.length}) :`);
  for (const item of keep) {
    console.log(
      `- ${item.user.email || "(sans email)"} | role=${roleOf(item.user)} | id=${item.user.id} | ${item.reason}`,
    );
  }

  const allTables = await discoverTables();
  const tablesToInspect = [
    ...new Set([
      ...CANDIDATE_TABLES,
      ...(wipeAll ? CONFIG_TABLES : []),
      ...allTables.names,
    ]),
  ]
    .filter((table) => !protectedTables.has(table))
    .sort();

  const existing = [];
  const tableCounts = new Map();
  const failedCounts = [];
  for (const table of tablesToInspect) {
    let count = null;
    try {
      count = await countTable(table);
    } catch (error) {
      failedCounts.push({
        table,
        error: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (count === null) continue;
    existing.push(table);
    tableCounts.set(table, count);
  }
  if (failedCounts.length > 0) {
    console.log("\n⚠️ Tables non comptées (elles seront ignorées) :");
    for (const item of failedCounts) {
      console.log(`- ${item.table}: ${item.error}`);
    }
  }

  const protectedExisting = [];
  for (const table of protectedTables) {
    if (table === KV_TABLE) continue;
    try {
      const count = await countTable(table);
      if (count !== null) protectedExisting.push({ table, count });
    } catch {
      // Table absente ou non exposée : ignorée.
    }
  }

  console.log("\nTables métier détectées :");
  if (existing.length === 0) {
    console.log("- aucune");
  } else {
    for (const table of existing) {
      const suffix = table === "profiles" ? " (profils admin conservés)" : "";
      console.log(`- ${table} : ${tableCounts.get(table)} ligne(s)${suffix}`);
    }
  }
  if (protectedExisting.length > 0) {
    console.log("\nTables de configuration conservées :");
    for (const item of protectedExisting) {
      console.log(`- ${item.table} : ${item.count} ligne(s) — conservée`);
    }
  }

  const kvKeys = await listKvKeys();
  const kvKeep = [];
  const kvDelete = [];
  for (const key of kvKeys) {
    if (isProtectedKvKey(key, protectedAccounts, wipeAll)) kvKeep.push(key);
    else kvDelete.push(key);
  }
  const groups = new Map();
  for (const key of kvDelete) {
    const prefix = prefixOf(key);
    groups.set(prefix, (groups.get(prefix) || 0) + 1);
  }

  console.log(`\nKV ${KV_TABLE} : ${kvKeys.length} clé(s) au total`);
  console.log(`✅ Conservées : ${kvKeep.length}`);
  for (const key of kvKeep) console.log(`- ${key}`);
  console.log(`🗑️ À supprimer : ${kvDelete.length}`);
  for (const [prefix, count] of [...groups.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`- ${prefix} : ${count}`);
  }

  if (!apply) {
    console.log("\nℹ️ Simulation terminée : aucune suppression.");
    console.log("Relancez avec --apply pour supprimer réellement.");
    return;
  }

  let deletedRows = 0;
  let failedTables = 0;
  console.log("\nSuppression des tables métier :");
  for (const table of existing) {
    const filter = tableDeleteFilter(table, allTables.definitions, protectedIds);
    if (!filter) {
      console.error(`❌ ${table}: colonne de filtre inconnue, table ignorée.`);
      failedTables += 1;
      continue;
    }
    try {
      const count = await deleteTableRows(table, filter, allTables.definitions);
      deletedRows += count ?? 0;
      console.log(
        `✅ ${table}: ${count === null ? "lignes supprimées" : `${count} ligne(s) supprimée(s)`}`,
      );
    } catch (error) {
      failedTables += 1;
      console.error(
        `❌ ${table}: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  console.log("\nSuppression des clés KV métier :");
  const kvResult = await deleteKvKeys(kvDelete);
  console.log(
    `✅ KV : ${kvResult.deleted} clé(s) supprimée(s), ${kvResult.failed} erreur(s).`,
  );

  console.log(
    `\nBilan : ${deletedRows} ligne(s) supprimée(s), ${kvResult.deleted} clé(s) KV supprimée(s), ${failedTables + kvResult.failed} erreur(s).`,
  );
  console.log(
    "⚠️ Les comptes Auth ne sont pas touchés par ce script (utiliser purge-production-users.mjs).",
  );

  if (failedTables > 0 || kvResult.failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(
    `❌ Erreur inattendue : ${error instanceof Error ? error.message : error}`,
  );
  process.exit(1);
});
