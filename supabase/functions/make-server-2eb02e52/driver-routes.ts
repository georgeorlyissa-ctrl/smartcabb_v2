/**
 * 🚗 ROUTES CONDUCTEURS - SMARTCABB
 * ⚠️ FICHIER 100% AUTONOME — aucun import local
 * @version 3.0.0
 */

import { Hono } from "npm:hono";
import { createClient } from "npm:@supabase/supabase-js@2";
import { isOTPRequired, peekOTPToken, verifyOTPToken } from "./otp-core.ts";
import {
  optionalUser,
  passengerHasActiveRideWithDriver,
  requireAdmin,
  requireOwnerOrAdmin,
  requireUser,
  roleOf,
} from "./auth-guard.ts";
import { writeAuditLog } from "./audit-log.ts";
import {
  invalidateDriversLiteCache,
  isPlaceholderDriverRecord,
  readDriverLiveLite,
  readKvStrict,
  rebuildDriverRecord,
} from "./driver-records.ts";
import {
  migrateProfilePhotos,
  refreshPhotoUrls,
  setBucketPrivate,
  inspectPhotoDataUrl,
  storePhotoDataUrl,
} from "./photo-storage.ts";

const app = new Hono();

// ─── Table KV ────────────────────────────────────────────────────────────────
const KV_TABLE = "kv_store_2eb02e52";

// ─── KV helpers inlinés ──────────────────────────────────────────────────────

function kvClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  );
}

async function kvGet(key: string): Promise<any> {
  try {
    const { data, error } = await kvClient()
      .from(KV_TABLE).select("value").eq("key", key).maybeSingle();
    if (error) { console.error("KV get error:", key, error.message); return null; }
    return data?.value ?? null;
  } catch (e) { console.error("KV get exception:", e); return null; }
}

async function kvSet(key: string, value: any): Promise<void> {
  try {
    const { error } = await kvClient().from(KV_TABLE).upsert({ key, value });
    if (error) throw new Error(error.message);
  } catch (e) { console.error("KV set error:", key, e); throw e; }
}

async function kvDel(key: string): Promise<void> {
  try {
    const { error } = await kvClient().from(KV_TABLE).delete().eq("key", key);
    if (error) throw new Error(error.message);
  } catch (e) { console.error("KV del error:", key, e); }
}

async function kvGetByPrefix(prefix: string): Promise<any[]> {
  try {
    const { data, error } = await kvClient()
      .from(KV_TABLE).select("key, value").like("key", prefix + "%");
    if (error) { console.error("KV getByPrefix error:", prefix, error.message); return []; }
    return data?.map((d: any) => d.value) ?? [];
  } catch (e) { console.error("KV getByPrefix exception:", e); return []; }
}

/**
 * Fiche COMPLÈTE d'un conducteur, reconstruite si elle est absente ou réduite à
 * une coquille (voir driver-records.ts). Retourne `null` si le compte n'existe
 * pas ou si la base est indisponible : l'appelant répond alors 404/503 et ne
 * doit JAMAIS créer de fiche « à vide » (une lecture en échec écraserait la
 * vraie fiche : solde, véhicule, photo).
 */
async function loadDriverOrRebuild(driverId: string): Promise<any | null> {
  const current = await kvGet(`driver:${driverId}`);
  if (current && !isPlaceholderDriverRecord(current)) return current;
  return await rebuildDriverRecord(driverId);
}

// ─── Sécurité : les crédits manuels exigent le secret admin ──────────────────

function hasValidAdminSecret(c: any): boolean {
  const expected =
    Deno.env.get("EJPAY_ADMIN_SECRET") || Deno.env.get("ADMIN_CREATION_SECRET") || "";
  if (!expected) return false;
  const header = c.req.header("x-admin-secret") || "";
  return header === expected;
}

// ─── Utilitaires téléphone inlinés ───────────────────────────────────────────

function normalizePhoneNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[\s\-().]/g, "");
  if (/^\+243\d{9}$/.test(cleaned)) return cleaned;
  if (/^243\d{9}$/.test(cleaned)) return "+" + cleaned;
  if (/^00243\d{9}$/.test(cleaned)) return "+" + cleaned.substring(2);
  if (/^0\d{9}$/.test(cleaned)) return "+243" + cleaned.substring(1);
  if (/^\d{9}$/.test(cleaned)) return "+243" + cleaned;
  return null;
}

// ─── GET / — Liste TOUS les conducteurs ──────────────────────────────────────
// Appelé par le frontend : GET /drivers
app.get("/", async (c) => {
  try {
    // 🔒 Liste complète (soldes, emails, téléphones, tokens) : admin uniquement.
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    console.log("📋 [DRIVERS/GET-ALL] Récupération de tous les conducteurs...");
    const allDrivers = await kvGetByPrefix("driver:");
    console.log(`✅ [DRIVERS/GET-ALL] ${allDrivers.length} conducteur(s) trouvé(s)`);

    // Compter les stats
    const pending  = allDrivers.filter((d: any) => d.status === "pending").length;
    const approved = allDrivers.filter((d: any) => d.status === "approved").length;
    const rejected = allDrivers.filter((d: any) => d.status === "rejected").length;

    return c.json({
      success: true,
      drivers: allDrivers,
      count: allDrivers.length,
      stats: { pending, approved, rejected },
    });
  } catch (error) {
    console.error("❌ [DRIVERS/GET-ALL] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur", drivers: [] }, 500);
  }
});

// ─── POST /migrate-photos — Photos base64 (KV) → Supabase Storage ────────────
// Protégé par un jeton temporaire (`PHOTO_MIGRATION_TOKEN`, secret Supabase) :
// l'en-tête `x-migration-token` doit correspondre. Le jeton est retiré après
// la migration (la route répond alors 403).
//   body : { mode?: 'migrate'|'rewrite-urls'|'private', dryRun?: boolean, limit?: number }
app.post("/migrate-photos", async (c) => {
  const expected = Deno.env.get("PHOTO_MIGRATION_TOKEN") || "";
  const provided = c.req.header("x-migration-token") || "";
  if (!expected || provided !== expected) {
    return c.json({ success: false, error: "Non autorisé" }, 403);
  }

  const body = await c.req.json().catch(() => ({}));
  const mode = String(body?.mode || "migrate");

  try {
    // 1️⃣ Passage à des URLs signées (bucket encore public : aucune coupure).
    if (mode === "rewrite-urls") {
      const result = await refreshPhotoUrls();
      return c.json({ success: result.failed.length === 0, mode, ...result });
    }
    // 2️⃣ Bucket privé (les URLs publiques cessent de fonctionner).
    if (mode === "private") {
      const result = await setBucketPrivate();
      return c.json({ success: result.ok, mode, ...result }, result.ok ? 200 : 500);
    }
    // 3️⃣ Migration base64 → Storage.
    const report = await migrateProfilePhotos({
      dryRun: body?.dryRun === true,
      limit: Number(body?.limit) || 0,
    });
    return c.json({ success: report.failed.length === 0, mode, ...report });
  } catch (e: any) {
    console.error("❌ [PHOTOS] Opération impossible:", e);
    return c.json({ success: false, error: String(e?.message || e) }, 500);
  }
});

// ─── GET /pending — Conducteurs en attente ────────────────────────────────────
app.get("/pending", async (c) => {
  try {
    // 🔒 Candidatures (pièces d'identité, téléphones) : admin uniquement.
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    console.log("📋 [DRIVERS/PENDING] Récupération des conducteurs en attente...");
    const allDrivers = await kvGetByPrefix("driver:");
    const pendingDrivers = allDrivers.filter(
      (d: any) => d.status === "pending" || (!d.isApproved && d.status !== "rejected" && d.status !== "approved")
    );
    console.log(`✅ [DRIVERS/PENDING] ${pendingDrivers.length} candidature(s) en attente`);
    return c.json({ success: true, drivers: pendingDrivers, count: pendingDrivers.length });
  } catch (error) {
    console.error("❌ [DRIVERS/PENDING] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur", drivers: [] }, 500);
  }
});

// ─── POST /toggle-online-status — Passer en ligne / hors ligne ────────────────
app.post("/toggle-online-status", async (c) => {
  try {
    const accessToken = c.req.header("Authorization")?.split(" ")[1];
    if (!accessToken) {
      return c.json({ success: false, error: "Token d'authentification manquant" }, 401);
    }

    // Identifier le conducteur depuis son JWT
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );
    const { data: { user }, error: authError } = await supabase.auth.getUser(accessToken);
    if (authError || !user) {
      return c.json({ success: false, error: "Utilisateur non authentifié" }, 401);
    }

    const driverId = user.id;
    const { isOnline, location } = await c.req.json().catch(() => ({}));

    console.log(`🔄 [DRIVERS/TOGGLE-ONLINE] ${driverId} → ${isOnline ? "EN LIGNE" : "HORS LIGNE"}`);

    // 🚑 Fiche perdue ou réduite à une coquille : reconstruite depuis le profil,
    // Supabase Auth et l'historique. Sans cela le conducteur ne peut jamais
    // repasser en ligne (403 « compte non approuvé ») et la recherche
    // passager reste vide.
    const driver = await loadDriverOrRebuild(driverId);
    if (!driver) {
      return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
    }

    // ✅ FIX: accepter aussi status='online'/'offline' comme compte approuvé (ancien format)
    const isApprovedDriver = driver.status === "approved" || driver.isApproved ||
                             driver.status === "online" || driver.status === "offline";
    if (!isApprovedDriver) {
      return c.json({
        success: false,
        error: "Votre compte n'est pas encore approuvé. Veuillez attendre la validation de l'administrateur.",
      }, 403);
    }

    // Vérifier le solde si passage EN LIGNE
    // ⚠️ Seul un solde NÉGATIF bloque : un solde à 0 est autorisé, comme dans
    // le matching passager (`hasPositiveBalance` = >= 0). Cela évite qu'une
    // fiche reconstruite (solde inconnu → 0) interdise définitivement de
    // passer en ligne ; la commission reste contrôlée à l'acceptation.
    if (isOnline) {
      const balance = driver.creditBalance ?? driver.balance ?? 0;
      if (balance < 0) {
        return c.json({
          success: false,
          error: "Solde insuffisant ! Rechargez votre compte pour vous mettre en ligne.",
        }, 400);
      }
    }

    const now = new Date().toISOString();

    // ✅ Verrou de course obsolète (même correctif que POST /:driverId/status).
    const linkedRideId = driver.activeRideId || driver.active_ride_id ||
                         driver.currentRideId || driver.current_ride_id;
    if (linkedRideId) {
      const linkedRide = await kvGet(`ride:${linkedRideId}`);
      const stillActive = !!linkedRide && ['searching', 'pending', 'accepted', 'enroute', 'arrived', 'waiting', 'in_progress']
        .includes(linkedRide.status);
      if (!stillActive) {
        delete driver.activeRideId;
        delete driver.active_ride_id;
        delete driver.currentRideId;
        delete driver.current_ride_id;
      }
    }

    const hasActiveRide = !!(driver.activeRideId || driver.currentRideId ||
      driver.active_ride_id || driver.current_ride_id);
    const isAvailable = isOnline && !hasActiveRide;
    const updatedDriver = {
      ...driver,
      isOnline,
      is_online: isOnline,
      is_available: isAvailable,
      available: isAvailable,
      // ✅ FIX: normaliser status vers 'approved' (ne pas laisser 'online'/'offline' dans status)
      status: "approved",
      isApproved: true,
      is_approved: true,
      ...(location ? { location, lastLocation: location } : {}),
      lastOnlineChange: now,
      updated_at: now,
    };

    await kvSet(`driver:${driverId}`, updatedDriver);
    invalidateDriversLiteCache();

    // Sync profil
    const profile = await kvGet(`profile:${driverId}`);
    if (profile) {
      await kvSet(`profile:${driverId}`, {
        ...profile,
        isOnline,
        is_online: isOnline,
        is_available: isAvailable,
        available: isAvailable,
        status: "approved",
        isApproved: true,
        updated_at: now,
      });
    }

    console.log(`✅ [DRIVERS/TOGGLE-ONLINE] Statut mis à jour : ${driverId} → ${isOnline ? "EN LIGNE" : "HORS LIGNE"}`);
    return c.json({
      success: true,
      isOnline,
      driver: updatedDriver,
      message: isOnline ? "Vous êtes maintenant en ligne" : "Vous êtes maintenant hors ligne",
    });
  } catch (error) {
    console.error("❌ [DRIVERS/TOGGLE-ONLINE] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── GET /:driverId/balance — Solde principal ─────────────────────────────────
app.get("/:driverId/balance", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    // 🔒 Solde = donnée financière privée : propriétaire ou admin.
    const auth = await requireOwnerOrAdmin(c, driverId);
    if (!auth.ok) return auth.response;

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    const balance = driver.balance ?? driver.creditBalance ?? 0;
    return c.json({ success: true, balance, driverId });
  } catch (error) {
    console.error("❌ [DRIVERS/BALANCE-GET] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── GET /:driverId/stats — Note moyenne + courses effectuées (completed+rated) ─
app.get("/:driverId/stats", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    const allRides = await kvGetByPrefix("ride:");
    const done = allRides.filter((r: any) =>
      (r.driverId === driverId || r.driver_id === driverId) &&
      (r.status === "completed" || r.status === "rated")
    );
    const rated = done.filter((r: any) => typeof r.rating === "number" && r.rating > 0);
    const averageRating = rated.length > 0
      ? Math.round((rated.reduce((s: number, r: any) => s + r.rating, 0) / rated.length) * 10) / 10
      : Number(driver.rating || 0);
    return c.json({ success: true, stats: { averageRating, totalRides: done.length, driverId } });
  } catch (error) {
    console.error("❌ [DRIVERS/STATS] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── GET /:driverId/wallets — Tous les soldes (crédit, gains, bonus) ──────────
app.get("/:driverId/wallets", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    // 🔒 Soldes détaillés : propriétaire ou admin uniquement.
    const auth = await requireOwnerOrAdmin(c, driverId);
    if (!auth.ok) return auth.response;

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    return c.json({
      success: true,
      creditBalance:   driver.creditBalance   ?? driver.balance ?? 0,
      earningsBalance: driver.earningsBalance ?? 0,
      bonusBalance:    driver.bonusBalance    ?? 0,
      balance:         driver.balance         ?? driver.creditBalance ?? 0,
    });
  } catch (error) {
    console.error("❌ [DRIVERS/WALLETS] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /:driverId/balance — Ajout/Soustraction de balance (useDriverBalance) ─
app.post("/:driverId/balance", async (c) => {
  try {
    // 🔒 Modification manuelle de solde = outil ADMIN uniquement.
    // Auparavant, n'importe qui pouvait créditer un chauffeur sans limite.
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const driverId = c.req.param("driverId");
    const { operation, amount } = await c.req.json().catch(() => ({}));

    if (!operation || typeof amount !== "number" || amount <= 0) {
      return c.json({ success: false, error: "Paramètres invalides" }, 400);
    }

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    const currentBalance = driver.balance ?? driver.creditBalance ?? 0;
    let newBalance: number;

    if (operation === "add") {
      newBalance = currentBalance + amount;
    } else if (operation === "subtract") {
      newBalance = Math.max(0, currentBalance - amount);
    } else {
      return c.json({ success: false, error: "Opération invalide. Utilisez 'add' ou 'subtract'" }, 400);
    }

    const updatedDriver = {
      ...driver,
      balance: newBalance,
      creditBalance: newBalance,
      updated_at: new Date().toISOString(),
    };
    await kvSet(`driver:${driverId}`, updatedDriver);

    console.log(`💰 [DRIVERS/BALANCE-POST] ${driverId}: ${currentBalance} → ${newBalance} (${operation} ${amount})`);

    await writeAuditLog({
      action: "driver.balance",
      entityType: "driver",
      entityId: driverId,
      userId: auth.user?.id ?? null,
      details: {
        operation,
        amount,
        previousBalance: currentBalance,
        newBalance,
      },
    });

    return c.json({ success: true, balance: newBalance, driverId });
  } catch (error) {
    console.error("❌ [DRIVERS/BALANCE-POST] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /:driverId/wallet/recharge — Recharger le crédit conducteur ─────────
// ⚠️ Outil d'administration uniquement : exige `x-admin-secret`.
// Les chauffeurs rechargent leur forfait via Mobile Money (Ejpay).
app.post("/:driverId/wallet/recharge", async (c) => {
  if (!hasValidAdminSecret(c)) {
    return c.json({
      success: false,
      error: "Recharge manuelle désactivée — utilisez Mobile Money (Ejpay)",
      code: "MANUAL_RECHARGE_DISABLED",
    }, 403);
  }

  try {
    const driverId = c.req.param("driverId");
    const { amount } = await c.req.json().catch(() => ({}));

    console.log(`💳 [DRIVERS/RECHARGE] ${driverId}: +${amount} CDF`);

    if (typeof amount !== "number" || amount <= 0) {
      return c.json({ success: false, error: "Montant invalide" }, 400);
    }
    if (amount < 1000) {
      return c.json({ success: false, error: "Le montant minimum est 1 000 CDF" }, 400);
    }

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    // ✅ FIX BUG RECHARGE : Utiliser balance comme source de vérité principale
    // (creditBalance peut être désynchronisé si la course ne l'a pas mis à jour)
    // On prend le MINIMUM des deux pour ne jamais gonfler le solde artificiellement
    const balanceRaw  = driver.balance        ?? null;
    const creditRaw   = driver.creditBalance  ?? null;
    let currentCredit: number;
    if (balanceRaw !== null && creditRaw !== null) {
      // Les deux existent → prendre le plus petit (le plus à jour après déductions)
      currentCredit = Math.min(Number(balanceRaw), Number(creditRaw));
    } else {
      // L'un des deux est absent → prendre celui qui existe, ou 0
      currentCredit = Number(balanceRaw ?? creditRaw ?? 0);
    }
    const currentEarnings = driver.earningsBalance ?? 0;
    const currentBonus   = driver.bonusBalance    ?? 0;
    const newCreditBalance = currentCredit + amount;
    console.log(`💳 [RECHARGE] Solde avant: balance=${balanceRaw}, creditBalance=${creditRaw} → currentCredit utilisé: ${currentCredit} → nouveau: ${newCreditBalance}`);

    const updatedDriver = {
      ...driver,
      balance: newCreditBalance,
      creditBalance: newCreditBalance,
      earningsBalance: currentEarnings,
      bonusBalance: currentBonus,
      updated_at: new Date().toISOString(),
    };
    await kvSet(`driver:${driverId}`, updatedDriver);

    // Enregistrer la transaction
    const txId = `wallet_tx_${Date.now()}_${driverId}`;
    await kvSet(`wallet_tx:${txId}`, {
      id: txId,
      driverId,
      type: "recharge",
      amount,
      balanceBefore: currentCredit,
      balanceAfter: newCreditBalance,
      created_at: new Date().toISOString(),
    });

    console.log(`✅ [DRIVERS/RECHARGE] Nouveau solde crédit: ${newCreditBalance} CDF`);
    return c.json({
      success: true,
      newCreditBalance,
      creditBalance: newCreditBalance,
      earningsBalance: currentEarnings,
      bonusBalance: currentBonus,
      message: `Recharge de ${amount.toLocaleString()} CDF effectuée`,
    });
  } catch (error) {
    console.error("❌ [DRIVERS/RECHARGE] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /:driverId/wallet/withdraw — Retrait depuis bonus ──────────────────
app.post("/:driverId/wallet/withdraw", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    // 🔒 Retrait : propriétaire du compte ou admin.
    const auth = await requireOwnerOrAdmin(c, driverId);
    if (!auth.ok) return auth.response;

    const { amount } = await c.req.json().catch(() => ({}));

    console.log(`💸 [DRIVERS/WITHDRAW] ${driverId}: -${amount} CDF`);

    if (typeof amount !== "number" || amount <= 0) {
      return c.json({ success: false, error: "Montant invalide" }, 400);
    }
    if (amount < 5000) {
      return c.json({ success: false, error: "Le montant minimum de retrait est 5 000 CDF" }, 400);
    }

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    const currentBonus    = driver.bonusBalance    ?? 0;
    const currentCredit   = driver.creditBalance   ?? driver.balance ?? 0;
    const currentEarnings = driver.earningsBalance ?? 0;

    if (amount > currentBonus) {
      return c.json({ success: false, error: "Solde bonus insuffisant" }, 400);
    }

    const newBonusBalance = currentBonus - amount;
    const updatedDriver = {
      ...driver,
      bonusBalance: newBonusBalance,
      creditBalance: currentCredit,
      earningsBalance: currentEarnings,
      balance: currentCredit,
      updated_at: new Date().toISOString(),
    };
    await kvSet(`driver:${driverId}`, updatedDriver);

    // Enregistrer la transaction
    const txId = `wallet_tx_${Date.now()}_${driverId}`;
    await kvSet(`wallet_tx:${txId}`, {
      id: txId,
      driverId,
      type: "withdraw",
      amount,
      balanceBefore: currentBonus,
      balanceAfter: newBonusBalance,
      status: "pending", // En attente de traitement manuel
      created_at: new Date().toISOString(),
    });

    console.log(`✅ [DRIVERS/WITHDRAW] Nouveau solde bonus: ${newBonusBalance} CDF`);
    return c.json({
      success: true,
      newBonusBalance,
      creditBalance: currentCredit,
      earningsBalance: currentEarnings,
      bonusBalance: newBonusBalance,
      message: `Retrait de ${amount.toLocaleString()} CDF en cours de traitement`,
    });
  } catch (error) {
    console.error("❌ [DRIVERS/WITHDRAW] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── GET /:driverId — Un conducteur par ID ───────────────────────────────────
app.get("/:driverId", async (c) => {
  try {
    const driverId = c.req.param("driverId");

    // Lecture STRICTE : « base indisponible » ≠ « fiche absente ». Avant, une
    // lecture en échec renvoyait `null` et ce handler créait une fiche vierge
    // (solde 0, sans véhicule) écrite PAR-DESSUS la vraie fiche.
    let driver: any;
    try {
      driver = await readKvStrict(`driver:${driverId}`);
    } catch (e) {
      console.error("❌ [DRIVERS/GET-ONE] Lecture impossible:", driverId, e);
      return c.json({ success: false, error: "Service momentanément indisponible", retry: true }, 503);
    }

    // Absente ou réduite à une coquille : reconstruction depuis le profil,
    // Supabase Auth et l'historique (jamais de fiche vierge).
    if (!driver || isPlaceholderDriverRecord(driver)) {
      console.log(`⚠️ [DRIVERS/GET-ONE] Driver ${driverId} absent/incomplet dans KV → reconstruction`);
      driver = await rebuildDriverRecord(driverId);
      if (!driver) {
        return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
      }
    }

    // ✅ Normaliser la photo : profile_photo → photo + photo_url (compatibilité frontend)
    const normalizedDriver = {
      ...driver,
      photo:       driver.photo       || driver.photo_url     || driver.profile_photo || null,
      photo_url:   driver.photo_url   || driver.profile_photo || driver.photo         || null,
      // ✅ FIX : normaliser total_rides (snake_case KV) → totalRides (camelCase frontend)
      totalRides:  driver.totalRides  || driver.total_rides   || 0,
      total_rides: driver.totalRides  || driver.total_rides   || 0,
    };

    // 🔒 Fiche complète (soldes, email, token FCM…) réservée au propriétaire et
    // aux admins. Un passager avec une course active reçoit les champs utiles
    // (nom, téléphone, véhicule) ; le public n'obtient qu'un profil minimal.
    const caller = await optionalUser(c);
    const isAdmin = caller ? roleOf(caller) === "admin" : false;
    const isOwner = caller ? String(caller.id) === String(driverId) : false;
    if (!isAdmin && !isOwner) {
      const hasActiveRide = caller
        ? await passengerHasActiveRideWithDriver(String(caller.id), driverId)
        : false;

      const publicDriver: Record<string, any> = {
        id: normalizedDriver.id || driverId,
        full_name: normalizedDriver.full_name || normalizedDriver.name || null,
        name: normalizedDriver.name || normalizedDriver.full_name || null,
        photo: normalizedDriver.photo,
        photo_url: normalizedDriver.photo_url,
        vehicle: normalizedDriver.vehicle || null,
        vehicleMake: normalizedDriver.vehicleMake,
        vehicleModel: normalizedDriver.vehicleModel,
        vehiclePlate: normalizedDriver.vehiclePlate,
        vehicleColor: normalizedDriver.vehicleColor,
        vehicleType: normalizedDriver.vehicleType,
        vehicleCategory: normalizedDriver.vehicleCategory,
        vehicle_category: normalizedDriver.vehicle_category,
        rating: normalizedDriver.rating ?? 0,
        totalRides: normalizedDriver.totalRides,
        status: normalizedDriver.status,
        isOnline: normalizedDriver.isOnline,
        is_available: normalizedDriver.is_available,
      };

      // Téléphone : uniquement pendant une course active avec ce conducteur.
      if (hasActiveRide) {
        publicDriver.phone = normalizedDriver.phone || null;
        publicDriver.currentLocation = normalizedDriver.currentLocation || null;
      }

      return c.json({ success: true, driver: publicDriver });
    }

    return c.json({ success: true, driver: normalizedDriver });
  } catch (error) {
    console.error("❌ [DRIVERS/GET-ONE] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /signup ─────────────────────────────────────────────────────────────

app.post("/signup", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const {
      full_name, phone, password,
      vehicleMake, vehicleModel, vehiclePlate,
      vehicleColor, vehicleCategory, profilePhoto, vehiclePhoto, email,
    } = body;

    console.log("🚗 [DRIVERS/SIGNUP] Début inscription:", { full_name, phone, vehicleCategory });

    if (!full_name || !phone || !password) {
      return c.json({ success: false, error: "Nom, téléphone et mot de passe requis" }, 400);
    }
    if (password.length < 8) {
      return c.json({ success: false, error: "Le mot de passe doit contenir au moins 8 caractères (majuscule, minuscule et chiffre)" }, 400);
    }
    if (!vehicleMake || !vehicleModel || !vehiclePlate || !vehicleColor || !vehicleCategory) {
      return c.json({ success: false, error: "Toutes les informations du véhicule sont requises" }, 400);
    }

    // 🛡️ Photos : format, type et poids contrôlés AVANT tout décodage/stokage.
    for (const [label, value] of [
      ["Photo de profil", profilePhoto],
      ["Photo du véhicule", vehiclePhoto],
    ] as const) {
      const photoCheck = inspectPhotoDataUrl(value);
      if (!photoCheck.ok) {
        return c.json(
          { success: false, error: `${label} : ${photoCheck.error}`, code: photoCheck.code || "PHOTO_INVALID" },
          400,
        );
      }
    }

    // 🚗 Photo du véhicule obligatoire (à partir du formulaire v2).
    // Les anciennes versions de l'APK ne l'envoient pas : on ne les bloque pas
    // (signupVersion absent), pour ne pas casser les inscriptions en cours de déploiement.
    const requiresVehiclePhoto = Number(body.signupVersion || 0) >= 2;
    if (requiresVehiclePhoto && !vehiclePhoto) {
      return c.json({
        success: false,
        error: "La photo du véhicule est obligatoire pour devenir chauffeur SmartCabb.",
      }, 400);
    }
    if (!vehiclePhoto) {
      console.warn("⚠️ [DRIVERS/SIGNUP] Inscription sans photo de véhicule (client ancien)");
    }

    const normalizedPhone = normalizePhoneNumber(phone);
    if (!normalizedPhone) {
      return c.json({ success: false, error: "Numéro de téléphone invalide. Format attendu : +243XXXXXXXXX" }, 400);
    }

    // 🔐 Vérification OTP du numéro (requise seulement si activée dans la config admin)
    const otpRequired = await isOTPRequired();
    if (otpRequired) {
      const otpCheck = await verifyOTPToken(normalizedPhone, "registration", body.otpToken);
      if (!otpCheck.ok) {
        console.warn("⚠️ [DRIVERS/SIGNUP] OTP non vérifié:", otpCheck.error);
        return c.json({ success: false, error: otpCheck.error }, 400);
      }
    }

    const phoneDigits = normalizedPhone.replace(/\D/g, "");
    const finalEmail = email?.trim() || `u${phoneDigits}@smartcabb.app`;

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    // Vérifier si l'utilisateur existe déjà
    const { data: { users: existingUsers }, error: listError } = await supabase.auth.admin.listUsers();
    if (listError) {
      console.error("❌ [DRIVERS/SIGNUP] Erreur listUsers:", listError);
      return c.json({ success: false, error: "Erreur serveur interne" }, 500);
    }

    const existingUser = existingUsers?.find((u) => {
      if (u.email?.toLowerCase() === finalEmail.toLowerCase()) return true;
      const userPhone = u.user_metadata?.phone || (u as any).phone;
      return userPhone && normalizePhoneNumber(userPhone) === normalizedPhone;
    });

    if (existingUser) {
      console.log("⚠️ [DRIVERS/SIGNUP] Suppression utilisateur existant:", existingUser.id);
      try {
        await supabase.auth.admin.deleteUser(existingUser.id);
        await kvDel(`profile:${existingUser.id}`);
        await kvDel(`driver:${existingUser.id}`);
      } catch (deleteError) {
        console.error("❌ [DRIVERS/SIGNUP] Erreur suppression:", deleteError);
        return c.json({
          success: false,
          error: "Ce numéro est déjà associé à un compte. Veuillez vous connecter ou contacter le support.",
        }, 400);
      }
    }

    const { data: createData, error: createError } = await supabase.auth.admin.createUser({
      email: finalEmail,
      password,
      email_confirm: true,
      user_metadata: {
        full_name,
        name: full_name,
        phone: normalizedPhone,
        role: "driver",
      },
    });

    if (createError) {
      console.error("❌ [DRIVERS/SIGNUP] Erreur création Auth:", createError.message);
      if (createError.message?.includes("already") || createError.message?.includes("exists")) {
        return c.json({ success: false, error: "Ce numéro est déjà enregistré. Veuillez vous connecter." }, 400);
      }
      return c.json({ success: false, error: `Erreur d'inscription: ${createError.message}` }, 400);
    }

    if (!createData?.user) {
      return c.json({ success: false, error: "Erreur lors de la création du compte" }, 500);
    }

    const userId = createData.user.id;
    const now = new Date().toISOString();

    // 🖼️ Photos (profil + véhicule) : téléversées dans Storage, jamais en base64
    // dans le KV — les fiches restent petites et les lectures n'épuisent plus le
    // budget d'E/S disque. En cas d'échec du téléversement, on garde la base64
    // (aucune perte de photo).
    const profilePhotoUrl = await storePhotoDataUrl(userId, profilePhoto, "drivers");
    const vehiclePhotoUrl = await storePhotoDataUrl(userId, vehiclePhoto, "vehicles");

    const driverProfile = {
      id: userId,
      email: finalEmail,
      full_name,
      name: full_name,
      phone: normalizedPhone,
      role: "driver",
      // Infos véhicule stockées aux deux formats pour compatibilité
      vehicle_make: vehicleMake,
      vehicle_model: vehicleModel,
      vehicle_plate: vehiclePlate,
      vehicle_color: vehicleColor,
      vehicle_category: vehicleCategory,
      vehicleMake,
      vehicleModel,
      vehiclePlate,
      vehicleColor,
      vehicleCategory,         // ← champ principal utilisé par le matching
      vehicle: {
        make: vehicleMake,
        model: vehicleModel,
        license_plate: vehiclePlate,
        color: vehicleColor,
        category: vehicleCategory,
        // 🚗 Photo du véhicule — URL Storage (base64 seulement si upload échoué)
        photo: vehiclePhotoUrl ? null : (vehiclePhoto || null),
        photo_url: vehiclePhotoUrl || null,
      },
      // 🚗 Photo du véhicule à plat (compatibilité lecture admin / driver app)
      vehicle_photo: vehiclePhotoUrl ? null : (vehiclePhoto || null),
      vehicle_photo_url: vehiclePhotoUrl || null,
      photo_url: profilePhotoUrl || null,
      // ✅ Scoring intelligent : propreté du véhicule (1-5, défaut 3)
      cleanliness: 3,
      vehicle_cleanliness: 3,
      // ✅ Scoring intelligent : préférences de course
      preferences: {},
      ride_preferences: {},
      profile_photo: profilePhotoUrl ? null : (profilePhoto || null),
      // Approbation
      status: "pending",
      isApproved: false,
      is_approved: false,
      // ✅ FIX: tous les champs online initialisés (booléens ET strings)
      isOnline: false,
      is_online: false,
      is_available: false,
      available: false,
      status_online: "offline",
      // Financier
      balance: 0,
      creditBalance: 0,
      earningsBalance: 0,
      bonusBalance: 0,
      // Stats
      total_trips: 0,
      total_rides: 0,
      rating: 0,
      rating_count: 0,
      // Dates
      created_at: now,
      updated_at: now,
      last_login_at: null,
    };

    await kvSet(`profile:${userId}`, driverProfile);
    await kvSet(`driver:${userId}`, driverProfile);
    console.log("✅ [DRIVERS/SIGNUP] Profil conducteur sauvegardé:", userId);

    return c.json({
      success: true,
      message: "Inscription réussie. Votre candidature est en attente d'approbation.",
      user: createData.user,
      profile: driverProfile,
    });
  } catch (error) {
    console.error("❌ [DRIVERS/SIGNUP] Erreur inattendue:", error);
    return c.json({
      success: false,
      error: error instanceof Error ? error.message : "Erreur inattendue lors de l'inscription",
    }, 500);
  }
});

// ─── POST /:driverId/update — Mise à jour générale ────────────────────────────
app.post("/:driverId/update", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    // 🔒 Propriétaire ou admin uniquement.
    const auth = await requireOwnerOrAdmin(c, driverId);
    if (!auth.ok) return auth.response;

    const updates = await c.req.json().catch(() => ({}));
    // 🔒 Un conducteur ne peut PAS modifier lui-même son statut d'approbation,
    // ses soldes, sa note ou ses compteurs : ces champs sont réservés à l'admin.
    if (roleOf(auth.user) !== "admin" && updates && typeof updates === "object") {
      const PRIVILEGED_FIELDS = [
        "id", "role", "status", "isApproved", "is_approved",
        "balance", "creditBalance", "earningsBalance", "bonusBalance",
        "rating", "totalRides", "total_rides", "totalRidesCount",
        "commissionHold", "accountType", "fcmToken", "fcmPlatform",
        "documentsVerified", "verified",
      ];
      for (const key of PRIVILEGED_FIELDS) delete (updates as any)[key];

      // 🔒 Photo de profil : gérée par SmartCabb. Le conducteur peut fournir
      // une photo à l'inscription, mais toute modification ultérieure passe
      // obligatoirement par l'admin (à la demande du conducteur). On refuse
      // explicitement au lieu d'ignorer, pour que le client ne croie pas que
      // l'image a été enregistrée.
      const PROFILE_PHOTO_FIELDS = [
        "profile_photo", "photo", "photo_url",
        "avatar", "avatar_url", "photoBase64",
      ];
      const attemptedPhotoField = PROFILE_PHOTO_FIELDS.find((key) =>
        Object.prototype.hasOwnProperty.call(updates, key)
      );
      if (attemptedPhotoField) {
        console.warn(
          `⛔ [DRIVERS/UPDATE] ${driverId} a tenté de modifier sa photo de profil (${attemptedPhotoField})`,
        );
        return c.json({
          success: false,
          code: "PROFILE_PHOTO_LOCKED",
          error:
            "La photo de profil est gérée par SmartCabb. Contactez le support pour demander une modification.",
        }, 403);
      }
    }
    console.log(`🔄 [DRIVERS/UPDATE] ${driverId}:`, Object.keys(updates || {}).join(", "));

    // 🛡️ Photos : contrôle taille/type avant tout téléversement.
    for (const [label, value] of [
      ["Photo de profil", updates.profile_photo ?? updates.photo ?? updates.photo_url],
      ["Photo de véhicule", updates.vehicle_photo ?? updates.vehiclePhoto],
    ] as const) {
      const photoCheck = inspectPhotoDataUrl(value);
      if (!photoCheck.ok) {
        return c.json(
          { success: false, error: `${label} : ${photoCheck.error}`, code: photoCheck.code || "PHOTO_INVALID" },
          400,
        );
      }
    }

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    // 🖼️ Une nouvelle photo arrive en base64 : on la téléverse dans Storage et
    // on ne garde que l'URL (sinon la fiche regonfle et les lectures coûtent
    // cher en E/S disque). En cas d'échec, la valeur d'origine est conservée.
    const newPhotoUrl = await storePhotoDataUrl(
      driverId,
      updates.profile_photo ?? updates.photo ?? updates.photo_url,
      "drivers",
    );
    if (newPhotoUrl) {
      updates.profile_photo = null;
      updates.photo = null;
      updates.photo_url = newPhotoUrl;
    }
    const newVehiclePhotoUrl = await storePhotoDataUrl(
      driverId,
      updates.vehicle_photo ?? updates.vehiclePhoto,
      "vehicles",
    );
    if (newVehiclePhotoUrl) {
      updates.vehicle_photo = null;
      updates.vehiclePhoto = null;
      updates.vehicle_photo_url = newVehiclePhotoUrl;
    }

    // Appliquer les mises à jour
    const updatedDriver = {
      ...driver,
      ...updates,
      // S'assurer que isApproved est cohérent avec status
      ...(updates.status === 'approved' ? { isApproved: true, is_approved: true } : {}),
      ...(updates.status === 'rejected' ? { isApproved: false, is_approved: false } : {}),
      updated_at: new Date().toISOString(),
    };

    await kvSet(`driver:${driverId}`, updatedDriver);
    invalidateDriversLiteCache();

    // Sync profil
    const profile = await kvGet(`profile:${driverId}`);
    if (profile) {
      await kvSet(`profile:${driverId}`, {
        ...profile,
        ...updates,
        updated_at: new Date().toISOString(),
      });
    }

    console.log(`✅ [DRIVERS/UPDATE] Conducteur ${driverId} mis à jour`);
    return c.json({ success: true, driver: updatedDriver });
  } catch (error) {
    console.error("❌ [DRIVERS/UPDATE] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /:driverId/status — Passer en ligne / hors ligne ───────────────────
app.post("/:driverId/status", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    // 🔒 Statut en ligne/hors ligne : propriétaire ou admin.
    const auth = await requireOwnerOrAdmin(c, driverId);
    if (!auth.ok) return auth.response;

    const { status, location } = await c.req.json().catch(() => ({}));

    if (!status || !["online", "offline"].includes(status)) {
      return c.json({ success: false, error: "Statut invalide. Utilisez 'online' ou 'offline'" }, 400);
    }

    const isOnline = status === "online";
    console.log(`🔄 [DRIVERS/STATUS] ${driverId} → ${status.toUpperCase()}`);

    // 🚑 Fiche perdue ou réduite à une coquille : reconstruite (voir
    // loadDriverOrRebuild). Sans cela le conducteur ne peut jamais repasser en
    // ligne et la recherche passager reste vide.
    const driver = await loadDriverOrRebuild(driverId);
    if (!driver) {
      return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
    }

    // ✅ FIX: accepter aussi status='online'/'offline' comme compte approuvé (ancien format)
    const isApprovedDriver = driver.status === "approved" || driver.isApproved ||
                             driver.status === "online" || driver.status === "offline";
    if (!isApprovedDriver) {
      return c.json({
        success: false,
        error: "Votre compte n'est pas encore approuvé. Veuillez attendre la validation de l'administrateur.",
      }, 403);
    }

    // Vérifier le solde si passage EN LIGNE
    // ⚠️ Seul un solde NÉGATIF bloque : un solde à 0 est autorisé, comme dans
    // le matching passager (`hasPositiveBalance` = >= 0). Cela évite qu'une
    // fiche reconstruite (solde inconnu → 0) interdise définitivement de
    // passer en ligne ; la commission reste contrôlée à l'acceptation.
    if (isOnline) {
      const balance = driver.creditBalance ?? driver.balance ?? 0;
      if (balance < 0) {
        return c.json({
          success: false,
          error: "Solde insuffisant ! Rechargez votre compte pour vous mettre en ligne.",
        }, 400);
      }
    }

    const now = new Date().toISOString();

    // ✅ Verrou de course obsolète : si `activeRideId` pointe vers une course
    // terminée/annulée/inexistante, le chauffeur restait `is_available = false`
    // pour toujours (plus aucune notification). On le libère à la volée.
    const linkedRideId = driver.activeRideId || driver.active_ride_id ||
                         driver.currentRideId || driver.current_ride_id;
    if (linkedRideId) {
      const linkedRide = await kvGet(`ride:${linkedRideId}`);
      const stillActive = !!linkedRide && ['searching', 'pending', 'accepted', 'enroute', 'arrived', 'waiting', 'in_progress']
        .includes(linkedRide.status);
      if (!stillActive) {
        console.log(`🧹 [DRIVERS/STATUS] Verrou obsolète libéré (${linkedRideId}) pour ${driverId}`);
        delete driver.activeRideId;
        delete driver.active_ride_id;
        delete driver.currentRideId;
        delete driver.current_ride_id;
      }
    }

    const hasActiveRide = !!(driver.activeRideId || driver.currentRideId ||
      driver.active_ride_id || driver.current_ride_id);
    const isAvailable = isOnline && !hasActiveRide;
    const updatedDriver = {
      ...driver,
      isOnline,
      is_online: isOnline,
      is_available: isAvailable,
      available: isAvailable,
      // ✅ FIX: normaliser status vers 'approved'
      status: "approved",
      isApproved: true,
      is_approved: true,
      status_online: status,
      ...(location ? { location, lastLocation: location } : {}),
      lastOnlineChange: now,
      updated_at: now,
    };

    await kvSet(`driver:${driverId}`, updatedDriver);
    invalidateDriversLiteCache();

    // Sync profil
    const profile = await kvGet(`profile:${driverId}`);
    if (profile) {
      await kvSet(`profile:${driverId}`, {
        ...profile,
        isOnline,
        is_online: isOnline,
        is_available: isAvailable,
        available: isAvailable,
        status: "approved",
        isApproved: true,
        updated_at: now,
      });
    }

    console.log(`✅ [DRIVERS/STATUS] ${driverId} → ${status.toUpperCase()} OK`);
    return c.json({
      success: true,
      isOnline,
      status,
      driver: updatedDriver,
      message: isOnline ? "Vous êtes maintenant en ligne" : "Vous êtes maintenant hors ligne",
    });
  } catch (error) {
    console.error("❌ [DRIVERS/STATUS] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /delete-user-by-phone ───────────────────────────────────────────────

app.post("/delete-user-by-phone", async (c) => {
  try {
    const { phone, otpToken } = await c.req.json().catch(() => ({}));
    if (!phone) return c.json({ success: false, error: "Téléphone requis" }, 400);

    const normalizedPhone = normalizePhoneNumber(phone);
    if (!normalizedPhone) return c.json({ success: false, error: "Format invalide" }, 400);

    // 🔒 Suppression d'un compte conducteur : uniquement par le propriétaire du
    // numéro, prouvé par un jeton OTP « registration » valide. Sans ce garde-fou,
    // l'API permettait de supprimer le compte de n'importe quel numéro.
    const proof = await peekOTPToken(normalizedPhone, "registration", otpToken);
    if (!proof.ok) {
      console.warn("⛔ [DRIVERS/DELETE-BY-PHONE] Jeton OTP absent/invalide pour", normalizedPhone);
      return c.json({ success: false, error: proof.error || "Vérification du numéro requise" }, 403);
    }

    const phoneDigits = normalizedPhone.replace(/\D/g, "");
    const generatedEmail = `u${phoneDigits}@smartcabb.app`;

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: { users } } = await supabase.auth.admin.listUsers();
    const targetUser = users?.find((u) => {
      if (u.email?.toLowerCase() === generatedEmail.toLowerCase()) return true;
      const userPhone = u.user_metadata?.phone || (u as any).phone;
      return userPhone && normalizePhoneNumber(userPhone) === normalizedPhone;
    });

    let deletedAuth = false;
    let deletedProfile = false;

    if (targetUser) {
      try { await supabase.auth.admin.deleteUser(targetUser.id); deletedAuth = true; } catch (_) {}
      try {
        await kvDel(`profile:${targetUser.id}`);
        await kvDel(`driver:${targetUser.id}`);
        await kvDel(`passenger:${targetUser.id}`);
        deletedProfile = true;
      } catch (_) {}
    }

    return c.json({ success: true, deletedAuth, deletedProfile });
  } catch (error) {
    console.error("❌ [DRIVERS/DELETE-BY-PHONE] Erreur:", error);
    return c.json({ success: true, deletedAuth: false, deletedProfile: false });
  }
});

// ─── GET /location/:driverId — Position GPS du conducteur ────────────────────
app.get("/location/:driverId", async (c) => {
  try {
    const driverId = c.req.param("driverId");

    // 🔒 Position d'un conducteur : réservée aux utilisateurs connectés
    // (évite le scrapage anonyme des positions en temps réel).
    const auth = await requireUser(c);
    if (!auth.ok) return auth.response;

    console.log(`📍 [DRIVERS/LOCATION-GET] ${driverId}`);

    // Lecture ciblée (position seulement) : cette route est sondée toutes les
    // quelques secondes par les écrans de suivi, inutile de charger la photo.
    let driver: any;
    try {
      driver = await readDriverLiveLite(driverId);
    } catch (e) {
      console.error("❌ [DRIVERS/LOCATION-GET] Lecture impossible:", e);
      return c.json({ success: false, error: "Service momentanément indisponible", retry: true }, 503);
    }
    if (!driver) {
      return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
    }

    const location =
      driver.currentLocation ||
      driver.lastLocation ||
      driver.location ||
      driver.current_location ||
      null;

    return c.json({
      success: true,
      driverId,
      location,
      isOnline: driver.isOnline ?? driver.is_online ?? false,
    });
  } catch (error) {
    console.error(" [DRIVERS/LOCATION-GET] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── GET /:driverId/location — Alias de /location/:driverId ──────────────────
// Conservé pour les anciennes versions de l'application passager qui
// interrogeaient `/drivers/<id>/location` (404 silencieux sinon).
app.get("/:driverId/location", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    const auth = await requireUser(c);
    if (!auth.ok) return auth.response;

    let driver: any;
    try {
      driver = await readDriverLiveLite(driverId);
    } catch (e) {
      console.error("❌ [DRIVERS/LOCATION-GET-ALIAS] Lecture impossible:", e);
      return c.json({ success: false, error: "Service momentanément indisponible", retry: true }, 503);
    }
    if (!driver) {
      return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
    }

    const location =
      driver.currentLocation ||
      driver.lastLocation ||
      driver.location ||
      driver.current_location ||
      null;

    return c.json({
      success: true,
      driverId,
      location,
      isOnline: driver.isOnline ?? driver.is_online ?? false,
    });
  } catch (error) {
    console.error("❌ [DRIVERS/LOCATION-GET-ALIAS] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /:driverId/location — Mettre à jour la position ────────────────────
app.post("/:driverId/location", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    // 🔒 Seul le conducteur (ou un admin) peut publier SA position.
    const auth = await requireOwnerOrAdmin(c, driverId);
    if (!auth.ok) return auth.response;

    const body = await c.req.json().catch(() => ({}));
    const lat = body.lat ?? body.latitude;
    const lng = body.lng ?? body.longitude;

    if (lat === undefined || lng === undefined) {
      return c.json({ success: false, error: "lat et lng requis" }, 400);
    }

    console.log(`📍 [DRIVERS/LOCATION-POST] ${driverId}: (${lat}, ${lng})`);

    // 🚑 Fiche perdue ou coquille : on la reconstruit pour ne pas perdre la
    // position (c'est elle qui alimente les marqueurs de la carte passager).
    const driver = await loadDriverOrRebuild(driverId);
    if (!driver) {
      return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
    }

    const locationObj = { lat, lng, updatedAt: new Date().toISOString() };
    const updatedDriver = {
      ...driver,
      location: locationObj,
      currentLocation: locationObj,
      lastLocation: locationObj,
      current_location: locationObj,
      updated_at: new Date().toISOString(),
    };

    await kvSet(`driver:${driverId}`, updatedDriver);

    return c.json({ success: true, driverId, location: locationObj });
  } catch (error) {
    console.error("❌ [DRIVERS/LOCATION-POST] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /update-driver-location — Endpoint alternatif de localisation ───────
app.post("/update-driver-location", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const driverId = body.driverId;
    // 🔒 Seul le conducteur (ou un admin) peut publier sa position.
    const auth = await requireOwnerOrAdmin(c, driverId);
    if (!auth.ok) return auth.response;

    const lat = body.lat ?? body.latitude ?? body.location?.lat;
    const lng = body.lng ?? body.longitude ?? body.location?.lng;

    if (!driverId || lat === undefined || lng === undefined) {
      return c.json({ success: false, error: "driverId, lat et lng requis" }, 400);
    }

    console.log(`📍 [DRIVERS/UPDATE-LOCATION] ${driverId}: (${lat}, ${lng})`);

    // 🚑 Fiche perdue ou coquille : reconstruction (nom, catégorie, solde).
    // On ne crée JAMAIS de fiche minimale : une lecture en échec l'aurait
    // écrite par-dessus la vraie fiche du conducteur.
    const driver = await loadDriverOrRebuild(driverId);
    if (!driver) {
      return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
    }

    const locationObj = { lat, lng, updatedAt: new Date().toISOString() };
    const updatedDriver = {
      ...driver,
      location: locationObj,
      currentLocation: locationObj,
      lastLocation: locationObj,
      current_location: locationObj,
      updated_at: new Date().toISOString(),
    };

    await kvSet(`driver:${driverId}`, updatedDriver);

    return c.json({ success: true, driverId, location: locationObj });
  } catch (error) {
    console.error("❌ [DRIVERS/UPDATE-LOCATION] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /migrate-status — Migration: corriger status='online'/'offline' → isOnline boolean ─
// À appeler UNE SEULE FOIS depuis le diagnostic pour normaliser tous les vieux enregistrements
app.post("/migrate-status", async (c) => {
  try {
    // 🔒 Migration de données : admin uniquement.
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    console.log("🔧 [DRIVERS/MIGRATE] Début migration des statuts...");
    const allDrivers = await kvGetByPrefix("driver:");
    let migrated = 0;
    let skipped = 0;

    for (const driver of allDrivers) {
      if (!driver?.id) { skipped++; continue; }

      // Drivers avec status='online' ou 'offline' (ancien format)
      if (driver.status === "online" || driver.status === "offline") {
        const isOnline = driver.status === "online";
        const hasActiveRide = !!(driver.activeRideId || driver.currentRideId ||
          driver.active_ride_id || driver.current_ride_id);
        const isAvailable = isOnline && !hasActiveRide;
        const now = new Date().toISOString();
        const updatedDriver = {
          ...driver,
          isOnline,
          is_online: isOnline,
          is_available: isAvailable,
          available: isOnline,
          status: "approved",   // normaliser le champ status vers son vrai rôle
          isApproved: true,
          is_approved: true,
          updated_at: now,
          migratedAt: now,
        };
        await kvSet(`driver:${driver.id}`, updatedDriver);

        // Sync profil si existe
        const profile = await kvGet(`profile:${driver.id}`);
        if (profile) {
          await kvSet(`profile:${driver.id}`, {
            ...profile,
            isOnline,
            is_online: isOnline,
            is_available: isAvailable,
            available: isOnline,
            status: "approved",
            isApproved: true,
            updated_at: now,
          });
        }

        console.log(`✅ Migré: ${driver.full_name || driver.name} (${driver.status} → isOnline=${isOnline}, status=approved)`);
        migrated++;
      } else {
        skipped++;
      }
    }

    console.log(`🎉 [DRIVERS/MIGRATE] Terminé: ${migrated} migrés, ${skipped} ignorés`);
    return c.json({
      success: true,
      migrated,
      skipped,
      total: allDrivers.length,
      message: `Migration terminée: ${migrated} chauffeur(s) corrigé(s)`,
    });
  } catch (error) {
    console.error("❌ [DRIVERS/MIGRATE] Erreur:", error);
    return c.json({ success: false, error: `Erreur migration: ${error.message}` }, 500);
  }
});

// ─── POST /reset-fcm-tokens — Supprimer TOUS les tokens FCM (reset complet) ──
// À utiliser uniquement lors d'un reset total de la base chauffeurs
app.post("/reset-fcm-tokens", async (c) => {
  try {
    // 🔒 Reset global des tokens push : admin uniquement.
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    console.log("🗑️ [DRIVERS/RESET-FCM] Début suppression des tokens FCM orphelins...");

    // Supprimer les clés fcm_token:driver:*
    const supabase = kvClient();
    const { data: fcmRows, error: fcmErr } = await supabase
      .from(KV_TABLE)
      .select("key")
      .like("key", "fcm_token:driver:%");

    if (fcmErr) throw new Error(fcmErr.message);

    let deleted = 0;
    for (const row of fcmRows ?? []) {
      await kvDel(row.key);
      deleted++;
    }

    // Aussi nettoyer le champ fcmToken dans chaque driver:*
    const allDrivers = await kvGetByPrefix("driver:");
    for (const driver of allDrivers) {
      if (!driver?.id) continue;
      if (driver.fcmToken || driver.fcm_token) {
        const cleaned = { ...driver };
        delete cleaned.fcmToken;
        delete cleaned.fcm_token;
        cleaned.updated_at = new Date().toISOString();
        await kvSet(`driver:${driver.id}`, cleaned);
        deleted++;
      }
    }

    console.log(`✅ [DRIVERS/RESET-FCM] ${deleted} entrée(s) supprimée(s)`);
    return c.json({ success: true, deleted, message: `${deleted} token(s) FCM supprimé(s)` });
  } catch (error) {
    console.error("❌ [DRIVERS/RESET-FCM] Erreur:", error);
    return c.json({ success: false, error: `Erreur reset: ${error.message}` }, 500);
  }
});

export default app;
