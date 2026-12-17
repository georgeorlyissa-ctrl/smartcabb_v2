#!/usr/bin/env node
/**
 * Purge contrôlée des buckets Storage de production (avatars + backups).
 *
 * ATTENTION : outil destructif. Toujours exécuter d'abord en dry-run (défaut).
 *
 * Ce script supprime :
 *  - tous les fichiers du bucket `avatars` SAUF ceux dont le chemin contient
 *    l'identifiant d'un compte protégé (`--keep-email` + comptes `role=admin`) ;
 *  - tous les fichiers du bucket `backups` (anciennes sauvegardes contenant les
 *    comptes et données de test supprimés).
 *
 * Les buckets ne sont pas supprimés, seuls les objets le sont.
 *
 * Variables d'environnement :
 *  - SUPABASE_URL : https://<ref>.supabase.co
 *  - SUPABASE_SERVICE_ROLE_KEY : clé service_role du projet ciblé
 *
 * Usage :
 *   node scripts/purge-production-storage.mjs --keep-email admin@exemple.com
 *   node scripts/purge-production-storage.mjs --keep-email admin@exemple.com \
 *     --allow-production --apply
 */

const PRODUCTION_REF = "zaerjqchzqmcxqblkfkg";
const AVATAR_BUCKET = "avatars";
const BACKUP_BUCKET = "backups";
const PAGE_SIZE = 1000;

// Certains buckets (backups) sont privés : on utilise l'API Storage avec le
// service_role, qui contourne les politiques RLS.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") apply = true;
    else if (arg === "--allow-production") allowProduction = true;
    else if (arg === "--keep-email") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) fail("--keep-email attend une adresse.");
      keepEmails.push(value.trim().toLowerCase());
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage : node scripts/purge-production-storage.mjs --keep-email <email> [--keep-email ...] [--allow-production] [--apply]",
      );
      process.exit(0);
    } else {
      fail(`Argument inconnu : ${arg}`);
    }
  }

  return { keepEmails, apply, allowProduction };
}

const { keepEmails, apply, allowProduction } = parseArgs(process.argv.slice(2));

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

async function listUsers() {
  const users = [];
  for (let page = 1; page <= 20; page += 1) {
    const response = await fetch(
      `${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=${PAGE_SIZE}`,
      { headers: authHeaders },
    );
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Auth listUsers: HTTP ${response.status} — ${text.slice(0, 200)}`);
    }
    const body = await response.json();
    const list = Array.isArray(body?.users) ? body.users : [];
    users.push(...list);
    if (list.length < PAGE_SIZE) return users;
    await sleep(200);
  }
  fail("Plus de 20 000 utilisateurs : pagination interrompue par sécurité.");
}

async function listObjects(bucket, prefix = "") {
  const result = [];
  let offset = 0;

  for (;;) {
    const response = await fetch(
      `${supabaseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`,
      {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          prefix,
          limit: 100,
          offset,
          sortBy: { column: "name", order: "asc" },
        }),
      },
    );

    if (response.status === 400 || response.status === 404) {
      const text = await response.text();
      if (/bucket not found/i.test(text) || response.status === 404) {
        throw new Error(`Bucket ${bucket} introuvable (${response.status}).`);
      }
    }
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`list ${bucket}/${prefix}: HTTP ${response.status} — ${text.slice(0, 200)}`);
    }

    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error(`list ${bucket}: réponse invalide.`);

    for (const item of batch) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      const isFolder = !item.id && !item.metadata;
      if (isFolder) {
        result.push(...(await listObjects(bucket, path)));
      } else {
        result.push({
          path,
          size: Number(item.metadata?.size) || 0,
          updated_at: item.updated_at || null,
        });
      }
    }

    if (batch.length < 100) return result;
    offset += 100;
    await sleep(150);
  }
}

async function deleteObjects(bucket, paths) {
  let deleted = 0;
  let failed = 0;
  const batchSize = 100;

  for (let i = 0; i < paths.length; i += batchSize) {
    const batch = paths.slice(i, i + batchSize);
    const response = await fetch(
      `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}`,
      {
        method: "DELETE",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({ prefixes: batch }),
      },
    );

    if (response.ok) {
      deleted += batch.length;
      continue;
    }

    // Repli objet par objet.
    for (const path of batch) {
      const single = await fetch(
        `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}`,
        {
          method: "DELETE",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ prefixes: [path] }),
        },
      );
      if (single.ok) deleted += 1;
      else failed += 1;
    }
  }

  return { deleted, failed };
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${bytes} o`;
}

function printSample(label, items, limit = 10) {
  if (items.length === 0) return;
  console.log(`${label} (${items.length}) :`);
  for (const item of items.slice(0, limit)) {
    console.log(`- ${item.path} (${formatBytes(item.size)})`);
  }
  if (items.length > limit) {
    console.log(`- … et ${items.length - limit} autre(s)`);
  }
}

async function main() {
  console.log(`🧹 Purge Storage — ${supabaseUrl}`);
  console.log(`Mode : ${apply ? "SUPPRESSION (--apply)" : "simulation (dry-run)"}`);
  console.log(`Comptes protégés par --keep-email : ${keepEmails.join(", ")}`);
  if (isProduction) console.log("⚠️ Projet de production autorisé explicitement.");

  const users = await listUsers();
  const protectedIds = [];
  for (const user of users) {
    const email = String(user?.email || "").trim().toLowerCase();
    if ((email && keepEmails.includes(email)) || roleOf(user) === "admin") {
      if (user?.id) protectedIds.push(String(user.id));
    }
  }
  if (protectedIds.length === 0) {
    fail("Aucun compte protégé trouvé dans Auth (vérifiez --keep-email et la clé service_role).");
  }
  console.log(`Comptes protégés (${protectedIds.length}) : ${protectedIds.join(", ")}`);

  let avatarKept = [];
  let avatarDelete = [];
  let backupObjects = [];
  let avatarError = null;
  let backupError = null;

  try {
    const objects = await listObjects(AVATAR_BUCKET);
    for (const object of objects) {
      if (protectedIds.some((id) => object.path.includes(id))) {
        avatarKept.push(object);
      } else {
        avatarDelete.push(object);
      }
    }
  } catch (error) {
    avatarError = error instanceof Error ? error.message : String(error);
  }

  try {
    backupObjects = await listObjects(BACKUP_BUCKET);
  } catch (error) {
    backupError = error instanceof Error ? error.message : String(error);
  }

  console.log("\nBucket avatars :");
  if (avatarError) {
    console.log(`⚠️ ${avatarError}`);
  } else {
    console.log(
      `- ${avatarKept.length + avatarDelete.length} objet(s) au total`,
    );
    console.log(`- ✅ Conservés (compte admin) : ${avatarKept.length}`);
    printSample("- Fichiers admin conservés", avatarKept);
    console.log(`- 🗑️ À supprimer : ${avatarDelete.length}`);
    printSample("- Fichiers à supprimer", avatarDelete);
  }

  console.log("\nBucket backups :");
  if (backupError) {
    console.log(`⚠️ ${backupError}`);
  } else {
    const totalSize = backupObjects.reduce((sum, item) => sum + item.size, 0);
    console.log(
      `- 🗑️ ${backupObjects.length} fichier(s) à supprimer (${formatBytes(totalSize)})`,
    );
    printSample("- Anciennes sauvegardes à supprimer", backupObjects);
  }

  if (!apply) {
    console.log("\nℹ️ Simulation terminée : aucune suppression.");
    console.log("Relancez avec --apply pour supprimer réellement.");
    return;
  }

  console.log("\nSuppression réelle :");
  let failures = 0;

  if (avatarError) {
    console.error(`❌ avatars non traités : ${avatarError}`);
    failures += 1;
  } else if (avatarDelete.length > 0) {
    const result = await deleteObjects(
      AVATAR_BUCKET,
      avatarDelete.map((item) => item.path),
    );
    console.log(
      `✅ avatars : ${result.deleted} objet(s) supprimé(s), ${result.failed} erreur(s).`,
    );
    failures += result.failed;
  } else {
    console.log("ℹ️ avatars : rien à supprimer.");
  }

  if (backupError) {
    console.error(`❌ backups non traités : ${backupError}`);
    failures += 1;
  } else if (backupObjects.length > 0) {
    const result = await deleteObjects(
      BACKUP_BUCKET,
      backupObjects.map((item) => item.path),
    );
    console.log(
      `✅ backups : ${result.deleted} fichier(s) supprimé(s), ${result.failed} erreur(s).`,
    );
    failures += result.failed;
  } else {
    console.log("ℹ️ backups : rien à supprimer.");
  }

  console.log(
    `\nBilan : ${failures === 0 ? "0 erreur" : `${failures} erreur(s)`}.`,
  );
  if (failures > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(
    `❌ Erreur inattendue : ${error instanceof Error ? error.message : error}`,
  );
  process.exit(1);
});
