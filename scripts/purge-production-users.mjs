#!/usr/bin/env node
/**
 * Purge contrôlée des comptes Supabase autres que ceux à conserver.
 *
 * ATTENTION : outil destructif. Toujours exécuter d'abord en dry-run (défaut).
 *
 * Sécurités :
 *  - dry-run par défaut ; suppression uniquement avec `--apply` ;
 *  - la production (`zaerjqchzqmcxqblkfkg`) exige `--allow-production` ;
 *  - un email à conserver est obligatoire (`--keep-email`) ;
 *  - les comptes administrateur (user_metadata.role = admin) sont conservés
 *    par défaut, sauf `--delete-other-admins` ;
 *  - la clé service_role n'est jamais affichée.
 *
 * Variables d'environnement :
 *  - SUPABASE_URL (ou TEST_SUPABASE_URL) : https://<ref>.supabase.co
 *  - SUPABASE_SERVICE_ROLE_KEY : clé service_role du projet ciblé
 *
 * Usage :
 *   node scripts/purge-production-users.mjs --keep-email admin@exemple.com
 *   node scripts/purge-production-users.mjs --keep-email admin@exemple.com \
 *     --allow-production --apply --purge-kv
 *
 * PowerShell :
 *   $env:SUPABASE_URL = "https://zaerjqchzqmcxqblkfkg.supabase.co"
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<SERVICE_ROLE_KEY>"
 *   npm run security:purge-users -- --keep-email georgeorlyissa@gmail.com
 */

const PRODUCTION_REF = "zaerjqchzqmcxqblkfkg";
const KV_TABLE = "kv_store_2eb02e52";
const PAGE_SIZE = 1000;
const MAX_PAGES = 20;
const KV_KEY_TEMPLATES = [
  "profile:{id}",
  "passenger:{id}",
  "driver:{id}",
  "admin:{id}",
  "user:{id}",
  "loyalty:{id}",
  "fcm_token_{id}",
  "fcm_user_{id}",
];

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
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
  let deleteOtherAdmins = false;
  let purgeKv = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") apply = true;
    else if (arg === "--allow-production") allowProduction = true;
    else if (arg === "--delete-other-admins") deleteOtherAdmins = true;
    else if (arg === "--purge-kv") purgeKv = true;
    else if (arg === "--keep-email") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) fail("--keep-email attend une adresse.");
      keepEmails.push(value.trim().toLowerCase());
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage : node scripts/purge-production-users.mjs --keep-email <email> [--keep-email ...] [--purge-kv] [--delete-other-admins] [--apply] [--allow-production]",
      );
      process.exit(0);
    } else {
      fail(`Argument inconnu : ${arg}`);
    }
  }

  return { keepEmails, apply, allowProduction, deleteOtherAdmins, purgeKv };
}

const { keepEmails, apply, allowProduction, deleteOtherAdmins, purgeKv } =
  parseArgs(process.argv.slice(2));

if (keepEmails.length === 0) {
  fail(
    "Au moins un --keep-email est obligatoire (ex. --keep-email admin@exemple.com).",
  );
}

const supabaseUrl = normalizeUrl(
  process.env.SUPABASE_URL || process.env.TEST_SUPABASE_URL,
);
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

if (!supabaseUrl) fail("SUPABASE_URL (ou TEST_SUPABASE_URL) est requis.");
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

async function adminRequest(path, options = {}) {
  const response = await fetch(`${supabaseUrl}${path}`, {
    ...options,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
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
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const batch = await adminRequest(
      `/auth/v1/admin/users?page=${page}&per_page=${PAGE_SIZE}`,
    );
    const list = Array.isArray(batch?.users) ? batch.users : [];
    users.push(...list);
    if (list.length < PAGE_SIZE) return users;
  }
  fail(
    `Plus de ${MAX_PAGES * PAGE_SIZE} utilisateurs : pagination interrompue par sécurité.`,
  );
}

async function deleteKvKeysForUser(id) {
  const keys = KV_KEY_TEMPLATES.map((template) => template.replace("{id}", id));
  let deleted = 0;
  let failed = 0;
  for (const key of keys) {
    try {
      const response = await fetch(
        `${supabaseUrl}/rest/v1/${KV_TABLE}?key=eq.${encodeURIComponent(key)}`,
        {
          method: "DELETE",
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Prefer: "return=minimal",
          },
        },
      );
      if (response.ok) deleted += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  }
  return { deleted, failed };
}

async function main() {
  console.log(`🧹 Purge des comptes — ${supabaseUrl}`);
  console.log(`Mode : ${apply ? "SUPPRESSION (--apply)" : "simulation (dry-run)"}`);
  console.log(`Protégés par --keep-email : ${keepEmails.join(", ")}`);
  if (isProduction) console.log("⚠️ Projet de production autorisé explicitement.");
  if (!deleteOtherAdmins) {
    console.log("ℹ️ Les comptes avec role=admin sont aussi conservés (sauf --delete-other-admins).");
  }

  const users = await listUsers();
  const keep = [];
  const toDelete = [];

  for (const user of users) {
    const email = String(user?.email || "").trim().toLowerCase();
    const role = roleOf(user);
    if (email && keepEmails.includes(email)) {
      keep.push({ user, reason: "keep-email" });
    } else if (role === "admin" && !deleteOtherAdmins) {
      keep.push({ user, reason: "admin" });
    } else {
      toDelete.push(user);
    }
  }

  console.log(`\nUtilisateurs trouvés : ${users.length}`);
  console.log(`À conserver : ${keep.length}`);
  console.log(`À supprimer : ${toDelete.length}\n`);

  console.log("✅ Conservés :");
  for (const item of keep) {
    console.log(
      `- ${item.user.email || "(sans email)"} | role=${roleOf(item.user)} | id=${item.user.id} | ${item.reason}`,
    );
  }

  console.log("\n🗑️ À supprimer :");
  for (const user of toDelete) {
    console.log(
      `- ${user.email || "(sans email)"} | role=${roleOf(user)} | id=${user.id} | créé=${user.created_at || "?"}`,
    );
  }

  if (!apply) {
    console.log("\nℹ️ Simulation terminée : aucune suppression.");
    if (purgeKv) {
      console.log(
        `ℹ️ Avec --purge-kv, ${KV_KEY_TEMPLATES.length} clés KV par utilisateur supprimé seraient aussi purgées.`,
      );
    }
    console.log("Relancez avec --apply (et --allow-production si production) pour supprimer.");
    return;
  }

  let deletedUsers = 0;
  let failedUsers = 0;
  let kvDeleted = 0;
  let kvFailed = 0;

  for (const user of toDelete) {
    try {
      await adminRequest(`/auth/v1/admin/users/${user.id}`, { method: "DELETE" });
      deletedUsers += 1;
      console.log(`✅ Supprimé : ${user.email || user.id}`);
      if (purgeKv) {
        const kv = await deleteKvKeysForUser(user.id);
        kvDeleted += kv.deleted;
        kvFailed += kv.failed;
      }
    } catch (error) {
      failedUsers += 1;
      console.error(
        `❌ Échec pour ${user.email || user.id} : ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  console.log(
    `\nBilan : ${deletedUsers} compte(s) supprimé(s), ${failedUsers} erreur(s).`,
  );
  if (purgeKv) {
    console.log(`KV : ${kvDeleted} clé(s) traitée(s), ${kvFailed} erreur(s)/absente(s).`);
  }
  console.log(
    "⚠️ Les courses, réservations, alertes SOS et autres données métier liées ne sont pas purgées par ce script.",
  );

  if (failedUsers > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`❌ Erreur inattendue : ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
