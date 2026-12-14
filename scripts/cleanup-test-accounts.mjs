#!/usr/bin/env node
/**
 * Suppression contrôlée des comptes de test SmartCabb.
 *
 * Objectif : après une campagne de tests A/B ou un scan ZAP, supprimer les
 * comptes passagers de test sans risquer de toucher aux comptes réels.
 *
 * Sécurités :
 *  - dry-run par défaut : aucune suppression sans `--apply` ;
 *  - liste d'emails explicite (arguments ou variables A/B) ;
 *  - refus de tout hôte qui n'est pas `*.supabase.co` en HTTPS ;
 *  - la production (`zaerjqchzqmcxqblkfkg`) exige `--allow-production` ;
 *  - la clé service_role n'est jamais affichée.
 *
 * Variables d'environnement :
 *  - TEST_SUPABASE_URL ou SUPABASE_URL : URL du projet Supabase cible ;
 *  - SUPABASE_SERVICE_ROLE_KEY : clé service_role (jamais commitée) ;
 *  - TEST_PASSENGER_A_EMAIL / TEST_PASSENGER_B_EMAIL : emails A/B optionnels.
 *
 * Usage :
 *   node scripts/cleanup-test-accounts.mjs --email a@example.com --email b@example.com
 *   node scripts/cleanup-test-accounts.mjs --email a@example.com --apply
 *
 * PowerShell :
 *   $env:TEST_SUPABASE_URL = "https://<ref>.supabase.co"
 *   $env:SUPABASE_SERVICE_ROLE_KEY = "<SERVICE_ROLE_KEY>"
 *   npm run security:cleanup-test-accounts -- --email u243...@smartcabb.app
 */

const PRODUCTION_REF = "zaerjqchzqmcxqblkfkg";
const PAGE_SIZE = 1000;
const MAX_PAGES = 20;

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

function normalizeUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function parseArgs(argv) {
  const emails = [];
  let apply = false;
  let allowProduction = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") {
      apply = true;
    } else if (arg === "--allow-production") {
      allowProduction = true;
    } else if (arg === "--email") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) fail("--email attend une adresse.");
      emails.push(value.trim().toLowerCase());
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage : node scripts/cleanup-test-accounts.mjs --email <adresse> [--email ...] [--apply] [--allow-production]",
      );
      process.exit(0);
    } else {
      fail(`Argument inconnu : ${arg}`);
    }
  }

  return { emails, apply, allowProduction };
}

const { emails: cliEmails, apply, allowProduction } = parseArgs(
  process.argv.slice(2),
);

const supabaseUrl = normalizeUrl(
  process.env.TEST_SUPABASE_URL || process.env.SUPABASE_URL,
);
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";

if (!supabaseUrl) {
  fail("TEST_SUPABASE_URL (ou SUPABASE_URL) est requis.");
}
if (!serviceKey) {
  fail("SUPABASE_SERVICE_ROLE_KEY est requis (Dashboard → Settings → API).");
}

let url;
try {
  url = new URL(supabaseUrl);
} catch {
  fail(`URL Supabase invalide : ${supabaseUrl}`);
}

if (url.protocol !== "https:") {
  fail("L'URL Supabase doit être en HTTPS.");
}
if (!/^[a-z0-9-]+\.supabase\.co$/i.test(url.hostname)) {
  fail(
    `Hôte refusé : ${url.hostname}. Utilisez l'URL d'un projet Supabase (*.supabase.co).`,
  );
}

const projectRef = url.hostname.split(".")[0];
const isProduction = projectRef === PRODUCTION_REF;

if (isProduction && !allowProduction) {
  fail(
    `Cible de production détectée (${projectRef}). ` +
      "Ajoutez --allow-production si vous êtes certain de vouloir supprimer ces comptes de test.",
  );
}

const configuredEmails = [
  process.env.TEST_PASSENGER_A_EMAIL,
  process.env.TEST_PASSENGER_B_EMAIL,
]
  .filter(Boolean)
  .map((value) => value.trim().toLowerCase());

const targets = Array.from(new Set([...cliEmails, ...configuredEmails]));

if (targets.length === 0) {
  fail(
    "Aucun email ciblé. Fournissez --email ou TEST_PASSENGER_A_EMAIL / TEST_PASSENGER_B_EMAIL.",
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

async function main() {
  console.log(`🧹 Nettoyage des comptes de test — ${supabaseUrl}`);
  console.log(`Mode : ${apply ? "SUPPRESSION (--apply)" : "simulation (dry-run)"}`);
  if (isProduction) {
    console.log("⚠️ Projet de production autorisé explicitement.");
  }

  const users = await listUsers();
  const byEmail = new Map(
    users
      .filter((user) => typeof user?.email === "string")
      .map((user) => [user.email.trim().toLowerCase(), user]),
  );

  const found = [];
  const missing = [];

  for (const email of targets) {
    const user = byEmail.get(email);
    if (user) {
      found.push(user);
    } else {
      missing.push(email);
    }
  }

  console.log(`\nComptes ciblés : ${targets.length}`);
  console.log(`Trouvés : ${found.length} — absents : ${missing.length}\n`);

  for (const user of found) {
    console.log(
      `- ${user.email} | id=${user.id} | créé=${user.created_at || "?"} | dernière connexion=${user.last_sign_in_at || "jamais"}`,
    );
  }
  for (const email of missing) {
    console.log(`- ${email} | introuvable`);
  }

  if (!apply) {
    console.log(
      "\nℹ️ Simulation terminée : aucune suppression. Relancez avec --apply pour supprimer.",
    );
    if (missing.length > 0) process.exitCode = 1;
    return;
  }

  let deleted = 0;
  let errors = 0;

  for (const user of found) {
    try {
      await adminRequest(`/auth/v1/admin/users/${user.id}`, { method: "DELETE" });
      console.log(`✅ Supprimé : ${user.email}`);
      deleted += 1;
    } catch (error) {
      console.error(
        `❌ Échec pour ${user.email} : ${error instanceof Error ? error.message : error}`,
      );
      errors += 1;
    }
  }

  console.log(`\nBilan : ${deleted} supprimé(s), ${errors} erreur(s), ${missing.length} introuvable(s).`);
  console.log(
    "⚠️ Les données métier liées (courses, fidélité, kv_store) ne sont pas supprimées par ce script.",
  );

  if (errors > 0 || missing.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`❌ Erreur inattendue : ${error instanceof Error ? error.message : error}`);
  process.exit(1);
});
