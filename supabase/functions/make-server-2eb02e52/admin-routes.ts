/**
 * 🛡️ ROUTES ADMIN - SMARTCABB
 * ⚠️ FICHIER 100% AUTONOME — aucun import local
 * @version 3.0.0
 */

import { Hono } from "npm:hono";
import { createClient } from "npm:@supabase/supabase-js@2";
import { sendFCMNotification } from "./firebase-admin.ts";
import { listOrders, ejpayWallets } from "./ejpay-core.ts";
import { reconcileOrder } from "./ejpay-routes.ts";
import { getEjSmsBalance } from "./ej-sms-core.ts";
import {
  getAdmin2FAEmail,
  isAdmin2FARequired,
  sendEmailOTP,
  verifyEmailOTP,
} from "./admin-2fa-core.ts";
import { createAdmin2FASession, requireAdmin } from "./auth-guard.ts";

const app = new Hono();

// ─── 🛡️ Middleware d'autorisation ADMIN ─────────────────────────────────────
// Toutes les routes /admin exigent une session Supabase avec le rôle `admin`
// ET une session 2FA serveur (sauf les routes qui permettent justement de
// s'authentifier ou de réinitialiser le compte avec le secret propriétaire).
const ADMIN_AUTH_FREE = [
  /\/admin\/2fa\/send$/,
  /\/admin\/2fa\/verify$/,
  /\/admin\/reset-admin-account$/,
];

app.use("*", async (c, next) => {
  const path = c.req.path || "";
  if (ADMIN_AUTH_FREE.some((re) => re.test(path))) {
    return await next();
  }
  const auth = await requireAdmin(c);
  if (!auth.ok) return auth.response;
  return await next();
});

// ─── Sécurité : secret de création admin ──────────────────────────────────────

function hasValidAdminSecret(c: any): boolean {
  const expected = Deno.env.get("ADMIN_CREATION_SECRET");
  if (!expected) return false;
  const header = c.req.header("x-admin-secret") || "";
  return header === expected;
}

/** Vérifie un JWT de session Supabase et exige le rôle `admin`. */
async function hasValidAdminJwt(c: any): Promise<boolean> {
  const header = c.req.header("Authorization") || c.req.header("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(String(header).trim());
  if (!match) return false;

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );
    const { data, error } = await supabase.auth.getUser(match[1].trim());
    if (error || !data?.user) return false;
    const role = data.user.user_metadata?.role || data.user.app_metadata?.role || "passenger";
    return role === "admin";
  } catch (e) {
    console.error("❌ [ADMIN/AUTH] Erreur vérification jeton:", e instanceof Error ? e.message : e);
    return false;
  }
}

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

async function kvGetByPrefix(prefix: string): Promise<any[]> {
  try {
    // Paginer (Supabase limite à 1000 lignes par défaut) pour ne rater aucune course
    const all: any[] = [];
    const size = 1000;
    let from = 0;
    while (true) {
      const { data, error } = await kvClient()
        .from(KV_TABLE).select("key, value").like("key", prefix + "%").range(from, from + size - 1);
      if (error) { console.error("KV getByPrefix error:", prefix, error.message); break; }
      if (!data || data.length === 0) break;
      all.push(...data.map((d: any) => d.value));
      if (data.length < size) break;
      from += size;
    }
    return all;
  } catch (e) { console.error("KV getByPrefix exception:", e); return []; }
}

async function kvDel(key: string): Promise<void> {
  try {
    const { error } = await kvClient().from(KV_TABLE).delete().eq("key", key);
    if (error) throw new Error(error.message);
  } catch (e) { console.error("KV del error:", key, e); }
}

// ─── POST /reset-admin-account ────────────────────────────────────────────────

app.post("/reset-admin-account", async (c) => {
  try {
    // 🔒 Protégé par le secret de création admin (seul le propriétaire peut recréer le compte)
    if (!hasValidAdminSecret(c)) {
      return c.json({ success: false, error: "Code de création admin requis ou invalide" }, 403);
    }

    // ⛔ Plus AUCUN mot de passe en dur : il doit venir d'un secret Supabase.
    // L'ancien mot de passe (« SmartCabb2024! ») était présent dans le dépôt :
    // il doit être considéré comme compromis et changé immédiatement.
    const adminPassword = Deno.env.get("ADMIN_RESET_PASSWORD") || "";
    if (!adminPassword || adminPassword.length < 12) {
      return c.json({
        success: false,
        error: "Réinitialisation désactivée : configurez le secret ADMIN_RESET_PASSWORD (12 caractères minimum).",
        code: "ADMIN_RESET_NOT_CONFIGURED",
      }, 503);
    }

    const adminEmail = Deno.env.get("ADMIN_RESET_EMAIL") || "contact@smartcabb.com";
    const adminPhone = Deno.env.get("ADMIN_2FA_PHONE") || "";

    console.log("🆘 RÉINITIALISATION DU COMPTE ADMIN...");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") || "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || ""
    );

    const { data: existingUsers } = await supabase.auth.admin.listUsers();
    const existingUser = existingUsers?.users?.find((u) => u.email === adminEmail);

    let authUserId;

    if (existingUser) {
      console.log("✅ Utilisateur existant trouvé, mise à jour du mot de passe...");
      authUserId = existingUser.id;
      await supabase.auth.admin.updateUserById(authUserId, {
        password: adminPassword,
        email_confirm: true,
        user_metadata: {
          ...(existingUser.user_metadata || {}),
          role: "admin",
          phone: adminPhone || existingUser.user_metadata?.phone || null,
        },
      });
    } else {
      console.log("➕ Création d'un nouveau compte admin...");
      const { data, error } = await supabase.auth.admin.createUser({
        email: adminEmail,
        password: adminPassword,
        email_confirm: true,
        user_metadata: { full_name: "Admin SmartCabb", phone: adminPhone || null, role: "admin" },
      });

      if (error) {
        return c.json({ success: false, error: `Erreur Supabase Auth: ${error.message}` }, 500);
      }
      authUserId = data.user.id;
    }

    const adminProfile = {
      id: authUserId,
      email: adminEmail,
      phone: adminPhone || null,
      full_name: "Admin SmartCabb",
      role: "admin",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      last_login_at: null,
    };

    await kvSet(`profile:${authUserId}`, adminProfile);
    await kvSet(`admin:${authUserId}`, adminProfile);

    // ⛔ Ne JAMAIS renvoyer d'identifiants dans la réponse HTTP.
    return c.json({
      success: true,
      message: "Compte admin réinitialisé. Le mot de passe est celui du secret ADMIN_RESET_PASSWORD.",
      userId: authUserId,
    });
  } catch (error) {
    console.error("❌ Erreur réinitialisation admin:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /2fa/send — Envoyer le code 2FA par email ──────────────────────────

app.post("/2fa/send", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const { accessToken } = body;

    if (!accessToken) return c.json({ success: false, error: "Session requise" }, 401);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
    if (userError || !userData?.user) {
      return c.json({ success: false, error: "Session invalide ou expirée" }, 401);
    }

    const adminUser = userData.user;
    if ((adminUser.user_metadata?.role || "passenger") !== "admin") {
      return c.json({ success: false, error: "Compte non autorisé" }, 403);
    }

    const required = await isAdmin2FARequired();
    if (!required) {
      return c.json({ success: true, disabled: true, message: "2FA désactivé" });
    }

    const targetEmail = getAdmin2FAEmail() || adminUser.email;
    if (!targetEmail) {
      return c.json({ success: false, error: "Email 2FA non configuré (ADMIN_2FA_EMAIL)" }, 500);
    }

    const result = await sendEmailOTP(targetEmail, "login");
    if (!result.ok) {
      return c.json({
        success: false,
        error: result.error,
        retryAfterSeconds: result.retryAfterSeconds,
      }, result.retryAfterSeconds ? 429 : 500);
    }

    console.log(`✅ [2FA] Code envoyé pour l'admin ${adminUser.email}`);
    return c.json({ success: true, channel: result.channel, message: "Code envoyé par email" });
  } catch (error) {
    console.error("❌ [2FA/SEND] Erreur:", error);
    return c.json({ success: false, error: "Erreur lors de l'envoi du code" }, 500);
  }
});

// ─── POST /2fa/verify — Vérifier le code 2FA ─────────────────────────────────

app.post("/2fa/verify", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const { accessToken, code } = body;

    if (!accessToken) return c.json({ success: false, error: "Session requise" }, 401);
    if (!code) return c.json({ success: false, error: "Code requis" }, 400);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
    if (userError || !userData?.user) {
      return c.json({ success: false, error: "Session invalide ou expirée" }, 401);
    }

    const adminUser = userData.user;
    if ((adminUser.user_metadata?.role || "passenger") !== "admin") {
      return c.json({ success: false, error: "Compte non autorisé" }, 403);
    }

    const targetEmail = getAdmin2FAEmail() || adminUser.email;
    if (!targetEmail) {
      return c.json({ success: false, error: "Email 2FA non configuré (ADMIN_2FA_EMAIL)" }, 500);
    }

    const result = await verifyEmailOTP(targetEmail, "login", code);
    if (!result.ok) {
      return c.json({ success: false, error: result.error }, 400);
    }

    // 🔐 Session 2FA SERVEUR (12 h) : c'est ce jeton que le middleware admin
    // vérifie à chaque requête (header `x-admin-2fa`). L'ancien jeton OTP
    // (usage unique) n'est plus utilisé pour autoriser les appels.
    const sessionToken = await createAdmin2FASession(adminUser.id, adminUser.email);

    console.log(`✅ [2FA] Connexion admin vérifiée: ${adminUser.email}`);
    return c.json({ success: true, token: sessionToken });
  } catch (error) {
    console.error("❌ [2FA/VERIFY] Erreur:", error);
    return c.json({ success: false, error: "Erreur lors de la vérification" }, 500);
  }
});

// ─── GET /stats ───────────────────────────────────────────────────────────────

app.get("/stats", async (c) => {
  try {
    const [drivers, passengers, rides] = await Promise.all([
      kvGetByPrefix("driver:"),
      kvGetByPrefix("passenger:"),
      kvGetByPrefix("ride:"),
    ]);

    // ─── Réservations (table Supabase `scheduled_rides`) ──────────────────────
    // Les réservations ne sont pas dans le KV store : ce sont les commandes
    // « à l'avance » (Familiale / Business). On les charge ici pour pouvoir
    // ventiler les gains entre courses immédiates et réservations.
    let reservations: any[] = [];
    try {
      const { data, error } = await kvClient()
        .from("scheduled_rides")
        .select("id,status,estimated_price,category,scheduled_date,created_at,updated_at")
        .order("created_at", { ascending: false })
        .limit(5000);
      if (error) {
        console.warn("⚠️ [STATS] Réservations non chargées:", error.message);
      } else if (Array.isArray(data)) {
        reservations = data;
      }
    } catch (e) {
      console.warn("⚠️ [STATS] Erreur chargement réservations:", e);
    }

    // ─── Filtres conducteurs ──────────────────────────────────────────────────
    const approvedDrivers = drivers.filter(
      (d: any) => d.isApproved === true || d.is_approved === true || d.status === "approved"
    );
    const pendingDrivers = drivers.filter(
      (d: any) => d.status === "pending" || (!d.isApproved && !d.is_approved && d.status !== "rejected" && d.status !== "approved")
    );
    const onlineDrivers = drivers.filter(
      (d: any) => d.isOnline === true || d.is_online === true || d.status === "online" || d.is_available === true
    );

    // ─── Métriques courses ────────────────────────────────────────────────────
    const completedRides = rides.filter((r: any) => r.status === "completed" || r.status === "rated");
    // Courses vraiment actives : uniquement in_progress ou started
    const activeRides    = rides.filter((r: any) => r.status === "in_progress" || r.status === "started");
    const cancelledRides = rides.filter((r: any) => r.status === "cancelled");

    // ─── Nettoyage automatique des courses bloquées ──────────────────────────
    // Annuler les courses IMMÉDIATES "searching"/"accepted" de plus de 30 min.
    // ⚠️ Les courses programmées (isScheduled) sont exclues : créées à T-15,
    // elles peuvent attendre le chauffeur / le passager au-delà de 30 min.
    // Le balayage anti-fraude les gère avec une grâce plus longue.
    const staleThreshold = Date.now() - 30 * 60 * 1000;
    const staleRides = rides.filter((r: any) => {
      const isScheduled = r.isScheduled === true || !!r.scheduledRideId;
      if (isScheduled) return false;
      return (r.status === "searching" || r.status === "accepted") &&
        new Date(r.createdAt || r.created_at || 0).getTime() < staleThreshold;
    });
    for (const stale of staleRides) {
      try {
        const key = `ride:${stale.id}`;
        await kvSet(key, { ...stale, status: "cancelled", cancelledAt: new Date().toISOString(), cancelReason: "auto_expired" });
        // Libérer le chauffeur : sans cela, activeRideId restait bloqué sur la
        // course annulée et le chauffeur ne recevait plus de nouvelles courses.
        const did = stale.driverId || stale.driver_id;
        if (did) {
          const driver = await kvGet<any>(`driver:${did}`);
          if (driver && (driver.activeRideId === stale.id || driver.currentRideId === stale.id)) {
            const online = driver.isOnline === true || driver.is_online === true || driver.status === "online";
            await kvSet(`driver:${did}`, {
              ...driver,
              activeRideId: null,
              currentRideId: null,
              is_available: online,
              available: online,
              updated_at: new Date().toISOString(),
            });
            const profile = await kvGet<any>(`profile:${did}`);
            if (profile) {
              await kvSet(`profile:${did}`, {
                ...profile,
                activeRideId: null,
                currentRideId: null,
                available: online,
                is_available: online,
                updated_at: new Date().toISOString(),
              });
            }
          }
        }
        console.log("🧹 Course bloquée nettoyée:", stale.id, stale.status, "→ cancelled");
      } catch (e) {
        console.error("❌ Erreur nettoyage course bloquée:", stale.id, e);
      }
    }

    function ridePrice(r: any): number {
      const raw = r.totalPrice ?? r.finalPrice ?? r.finalAmount ?? r.estimatedPrice ?? r.price ?? 0;
      return typeof raw === "string" ? parseFloat(raw) || 0 : Number(raw) || 0;
    }

    const totalRevenueCDF = completedRides.reduce((s: number, r: any) => s + ridePrice(r), 0);

    // ─── Gains des réservations ───────────────────────────────────────────────
    function reservationPrice(r: any): number {
      // ⚠️ La table `scheduled_rides` ne possède QUE `estimated_price`
      // (pas de total_price / final_price : vérifié sur le schéma réel).
      const raw = r.estimated_price ?? 0;
      return typeof raw === "string" ? parseFloat(raw) || 0 : Number(raw) || 0;
    }
    const COMPLETED_RESERVATION_STATUSES = ["completed", "done", "finished", "terminee", "terminée"];
    const completedReservations = reservations.filter((r: any) =>
      COMPLETED_RESERVATION_STATUSES.includes(String(r.status || "").toLowerCase())
    );
    const reservationRevenueCDF = completedReservations.reduce(
      (s: number, r: any) => s + reservationPrice(r),
      0
    );
    const totalRevenueAllCDF = totalRevenueCDF + reservationRevenueCDF;

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const todayCompleted = completedRides.filter((r: any) => {
      const ts = r.completedAt || r.updatedAt || r.createdAt || r.created_at || "";
      return ts && new Date(ts) >= todayStart;
    });
    const revenueTodayCDF = todayCompleted.reduce((s: number, r: any) => s + ridePrice(r), 0);

    // Réservations terminées aujourd'hui (payées / honorées)
    const reservationRevenueTodayCDF = completedReservations
      .filter((r: any) => {
        const ts = r.updated_at || r.scheduled_date || r.created_at || "";
        return ts && new Date(ts) >= todayStart;
      })
      .reduce((s: number, r: any) => s + reservationPrice(r), 0);

    // ─── Série mensuelle (12 derniers mois) ───────────────────────────────────
    // Sert à visualiser la tendance : courses vs réservations.
    const MONTH_LABELS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);

    const monthKeys: string[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(monthStart);
      d.setMonth(d.getMonth() - i);
      monthKeys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
    }

    const monthlyMap: Record<string, { rides: number; reservations: number }> = {};
    monthKeys.forEach((key) => { monthlyMap[key] = { rides: 0, reservations: 0 }; });

    const monthKeyOf = (value: any): string | null => {
      if (!value) return null;
      const d = new Date(value);
      if (isNaN(d.getTime())) return null;
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    };

    completedRides.forEach((r: any) => {
      const key = monthKeyOf(r.completedAt || r.completed_at || r.updatedAt || r.updated_at || r.createdAt || r.created_at);
      if (key && monthlyMap[key]) monthlyMap[key].rides += ridePrice(r);
    });

    completedReservations.forEach((r: any) => {
      const key = monthKeyOf(r.updated_at || r.scheduled_date || r.created_at);
      if (key && monthlyMap[key]) monthlyMap[key].reservations += reservationPrice(r);
    });

    const revenueMonthly = monthKeys.map((key) => {
      const index = Number(key.split("-")[1]) - 1;
      const values = monthlyMap[key];
      return {
        month: key,
        label: `${MONTH_LABELS[index]} ${key.slice(2, 4)}`,
        shortLabel: MONTH_LABELS[index],
        ridesCDF: Math.round(values.rides),
        reservationsCDF: Math.round(values.reservations),
        totalCDF: Math.round(values.rides + values.reservations),
      };
    });

    const currentMonthKey = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
    const currentMonth = monthlyMap[currentMonthKey] || { rides: 0, reservations: 0 };

    const cancelledToday = cancelledRides.filter((r: any) => {
      const ts = r.cancelledAt || r.updatedAt || r.createdAt || r.created_at || "";
      return ts && new Date(ts) >= todayStart;
    });

    const ratedDrivers = drivers.filter((d: any) => (d.rating || 0) > 0);
    const avgRating = ratedDrivers.length > 0
      ? ratedDrivers.reduce((s: number, d: any) => s + (d.rating || 0), 0) / ratedDrivers.length
      : 0;

    console.log(`📊 Stats: ${approvedDrivers.length} conducteurs, ${passengers.length} passagers, ${rides.length} courses, ${Math.round(totalRevenueCDF)} CDF`);

    return c.json({
      success: true,
      stats: {
        totalDrivers:     approvedDrivers.length,
        totalPassengers:  passengers.length,
        pendingDrivers:   pendingDrivers.length,
        onlineDrivers:    onlineDrivers.length,
        totalRides:       rides.length,
        completedRides:   completedRides.length,
        activeRides:      activeRides.length,
        cancelledRides:   cancelledRides.length,
        cancelledToday:   cancelledToday.length,
        ridesToday:       todayCompleted.length,
        totalRevenueCDF:  Math.round(totalRevenueCDF),
        revenueTodayCDF:  Math.round(revenueTodayCDF),
        averageRating:    Math.round(avgRating * 10) / 10,

        // ─── Ventilation des gains : courses vs réservations ──────────────────
        revenue: {
          totalCDF: Math.round(totalRevenueAllCDF),
          ridesCDF: Math.round(totalRevenueCDF),
          reservationsCDF: Math.round(reservationRevenueCDF),
          todayCDF: Math.round(revenueTodayCDF + reservationRevenueTodayCDF),
          ridesTodayCDF: Math.round(revenueTodayCDF),
          reservationsTodayCDF: Math.round(reservationRevenueTodayCDF),
          monthCDF: Math.round(currentMonth.rides + currentMonth.reservations),
          ridesMonthCDF: Math.round(currentMonth.rides),
          reservationsMonthCDF: Math.round(currentMonth.reservations),
          ridesCount: completedRides.length,
          reservationsCount: completedReservations.length,
          reservationsTotal: reservations.length,
          monthly: revenueMonthly,
        },
      },
    });
  } catch (error) {
    console.error("❌ Erreur stats admin:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── Constante config ─────────────────────────────────────────────────────────
const CONFIG_KEY = "smartcabb_global_config";
const DEFAULT_SETTINGS = {
  exchangeRate: 2500, commissionRate: 15, reservationCommissionRate: 20, nightTimeStart: "21:00",
  nightTimeEnd: "06:00", freeWaitingMinutes: 3, distantZoneMultiplier: 2,
  postpaidEnabled: true, postpaidFee: 5000,
  smsEnabled: true, smsProvider: "ejsms", notificationsEnabled: true,
  appVersion: "1.0.0", maintenanceMode: false, commissionEnabled: true,
  minimumCommission: 500, paymentFrequency: "immediate", autoDeduction: true,
  postpaidInterestRate: 15,
};

/** Une course est-elle issue d'une réservation programmée ? */
function isReservationRide(ride: any): boolean {
  if (!ride || typeof ride !== "object") return false;
  return (
    ride.isScheduled === true ||
    !!ride.scheduledRideId ||
    !!ride.reservationId ||
    Number(ride.scheduledTotalPrice) > 0 ||
    ride.serviceType === "reservation"
  );
}

/** Montant facturé au passager pour cette course. */
function rideRevenue(ride: any): number {
  return Number(
    ride?.totalPrice ?? ride?.finalPrice ?? ride?.finalAmount ?? ride?.estimatedPrice ?? 0,
  ) || 0;
}

/** Commission réelle d'une course : 20 % réservation, 15 % instantanée. */
function rideCommission(cfg: any, ride: any): number {
  if (cfg?.commissionEnabled === false) return 0;
  const isReservation = isReservationRide(ride);
  const configured = Number(
    isReservation ? cfg?.reservationCommissionRate : cfg?.commissionRate,
  );
  const rate = Number.isFinite(configured) && configured > 0
    ? configured
    : (isReservation ? 20 : 15);
  const minimum = Number(cfg?.minimumCommission) || 0;
  return Math.max(Math.round(rideRevenue(ride) * rate / 100), minimum);
}

// ─── GET /settings/load — Charger la configuration globale ───────────────────
// ⚠️ Ne renvoie JAMAIS les valeurs par défaut comme si c'était la config réelle :
// l'écran admin les afficherait puis les sauvegarderait (taux de change écrasé).
app.get("/settings/load", async (c) => {
  try {
    const stored = await kvGet(CONFIG_KEY);
    if (!stored) {
      return c.json({ success: false, error: "CONFIG_UNAVAILABLE", retry: true }, 503);
    }
    return c.json({ success: true, settings: { ...DEFAULT_SETTINGS, ...stored } });
  } catch (error) {
    console.error("❌ Erreur settings/load:", error);
    return c.json({ success: false, error: "CONFIG_UNAVAILABLE", retry: true }, 503);
  }
});

// ─── POST /settings/save — Sauvegarder la configuration globale ───────────────
app.post("/settings/save", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));

    // Lecture STRICTE : une base momentanément indisponible ne doit pas faire
    // réécrire la config avec les valeurs par défaut (taux 2500, commission 15).
    const existing = await kvGet(CONFIG_KEY);
    if (!existing) {
      return c.json({ success: false, error: "CONFIG_UNAVAILABLE", retry: true }, 503);
    }

    const safeNumber = (value: any, fallback: number): number => {
      const n = typeof value === "number" ? value : Number(value);
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };

    const merged = {
      ...existing,
      ...body,
      exchangeRate: safeNumber(body.exchangeRate, safeNumber(existing.exchangeRate, DEFAULT_SETTINGS.exchangeRate)),
      commissionRate: safeNumber(body.commissionRate, safeNumber(existing.commissionRate, DEFAULT_SETTINGS.commissionRate)),
      reservationCommissionRate: safeNumber(
        body.reservationCommissionRate,
        safeNumber(existing.reservationCommissionRate, DEFAULT_SETTINGS.reservationCommissionRate),
      ),
      // Version croissante : c'est elle que les apps comparent pour se mettre à jour.
      configVersion: (Number(existing.configVersion) || 0) + 1,
      lastUpdated: new Date().toISOString(),
    };
    await kvSet(CONFIG_KEY, merged);
    console.log(`⚙️ [ADMIN/SETTINGS/SAVE] Configuration sauvegardée (v${merged.configVersion})`);
    return c.json({ success: true, settings: merged });
  } catch (error) {
    console.error("❌ Erreur settings/save:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── GET /sms/balance — Solde de crédits EJ SMS ───────────────────────────────
app.get("/sms/balance", async (c) => {
  try {
    if (!(await hasValidAdminJwt(c))) {
      return c.json({ success: false, error: "Compte administrateur requis" }, 401);
    }

    // Lire statistiques SMS depuis le KV (logs d'envoi)
    const smsLogs = await kvGetByPrefix("sms_log:");
    const isSent = (l: any) =>
      l.success === true || ["SENT", "DELIVERED"].includes(String(l.status || "").toUpperCase());
    const isFailed = (l: any) =>
      l.success === false || String(l.status || "").toUpperCase() === "FAILED";

    const totalSent      = smsLogs.filter(isSent).length;
    const totalFailed    = smsLogs.filter(isFailed).length;
    const totalAttempted = smsLogs.length;

    const byType: Record<string, number> = {};
    smsLogs.forEach((l: any) => {
      const t = l.type || "other";
      byType[t] = (byType[t] || 0) + 1;
    });

    const successRate = totalAttempted > 0
      ? `${Math.round((totalSent / totalAttempted) * 100)}%`
      : "100%";

    // Solde réel des crédits SMS chez EJ SMS
    const result = await getEjSmsBalance();
    const credits = result.ok ? (result.credits ?? 0) : 0;
    const balanceError = result.ok ? undefined : (result.error || "Solde EJ SMS indisponible");

    const costPerSms = 1; // 1 crédit par segment et par destinataire
    const remainingSms = credits;

    return c.json({
      success: true,
      provider: "ejsms",
      balance: credits,
      currency: "credits",
      balance_data: {
        amount: credits,
        currency: "credits",
        formattedBalance: `${credits.toLocaleString("fr-FR")} crédits`,
        error: balanceError,
      },
      estimation: {
        costPerSms,
        remainingSms,
        estimatedCost: {
          perSms: "1 crédit",
          per100Sms: "100 crédits",
          per1000Sms: "1 000 crédits",
        },
      },
      usage: { totalSent, totalFailed, totalAttempted, successRate, byType },
      status: result.ok ? result.statut || null : null,
      dateUpdate: result.ok ? result.dateUpdate || null : null,
      lastUpdated: new Date().toISOString(),
    });
  } catch (error) {
    console.error("❌ Erreur sms/balance:", error);
    return c.json({
      success: false,
      provider: "ejsms",
      error: String(error),
      balance: 0, currency: "credits",
      balance_data: { amount: 0, currency: "credits", formattedBalance: "0 crédit" },
      estimation: { costPerSms: 1, remainingSms: 0, estimatedCost: { perSms: "1 crédit", per100Sms: "100 crédits", per1000Sms: "1 000 crédits" } },
      usage: { totalSent: 0, totalFailed: 0, totalAttempted: 0, successRate: "0%", byType: {} },
      lastUpdated: new Date().toISOString(),
    }, 500);
  }
});

// ─── GET /rides — Liste de toutes les courses ─────────────────────────────────
app.get("/rides", async (c) => {
  try {
    const limit  = Math.min(parseInt(c.req.query("limit")  || "500"), 1000);
    const status = c.req.query("status") || null;

    const allRides = await kvGetByPrefix("ride:");

    const filtered = status
      ? allRides.filter((r: any) => r.status === status)
      : allRides;

    const sorted = filtered
      .sort((a: any, b: any) => {
        const ta = new Date(a.createdAt || a.created_at || 0).getTime();
        const tb = new Date(b.createdAt || b.created_at || 0).getTime();
        return tb - ta;
      })
      .slice(0, limit);

    // Normaliser les champs pour la compatibilité front-end
    const rides = sorted.map((r: any) => ({
      id:               r.id,
      passenger_id:     r.passengerId     || r.passenger_id     || null,
      driver_id:        r.driverId        || r.driver_id        || null,
      pickup_address:   r.pickup?.address || r.pickupAddress    || "—",
      dropoff_address:  r.destination?.address || r.destinationAddress || "—",
      total_amount:     r.totalPrice      ?? r.finalPrice ?? r.finalAmount ?? r.estimatedPrice ?? 0,
      status:           r.status          || "unknown",
      created_at:       r.createdAt       || r.created_at       || null,
      completed_at:     r.completedAt     || r.completed_at     || null,
      vehicle_category: r.vehicleCategory || r.vehicle_category || r.vehicleType || null,
      rating:           r.rating          || null,
      duration:         r.duration        || null,
      passengerName:    r.passengerName   || r.passenger_name   || null,
      driverName:       r.driverName      || r.driver_name      || null,
      cancelReason:     r.cancellationReason || r.cancelReason  || null,
    }));

    console.log(`📋 /admin/rides: ${rides.length} courses retournées`);
    return c.json({ success: true, rides, count: rides.length });
  } catch (error) {
    console.error("❌ Erreur /admin/rides:", error);
    return c.json({ success: false, rides: [], error: String(error) }, 500);
  }
});

// ─── GET /reports/financial — Lister les rapports sauvegardés ────────────────
app.get("/reports/financial", async (c) => {
  try {
    const reports = await kvGetByPrefix("financial_report:");
    const sorted = reports.sort((a: any, b: any) =>
      new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    return c.json({ success: true, reports: sorted });
  } catch (error) {
    console.error("❌ Erreur /reports/financial:", error);
    return c.json({ success: false, reports: [], error: String(error) }, 500);
  }
});

// ─── POST /reports/generate — Générer un rapport depuis le KV store ──────────
app.post("/reports/generate", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const { startDate, endDate } = body;

    if (!startDate || !endDate) {
      return c.json({ success: false, error: "startDate et endDate requis" }, 400);
    }

    const [allRides, config] = await Promise.all([
      kvGetByPrefix("ride:"),
      kvGet(CONFIG_KEY),
    ]);

    const cfg = config || DEFAULT_SETTINGS;
    const start = new Date(startDate).getTime();
    const end   = new Date(endDate).getTime();

    const periodRides = allRides.filter((ride: any) => {
      const ts = new Date(ride.createdAt || ride.created_at || 0).getTime();
      const done = ride.status === "completed" || ride.status === "rated";
      return done && ts >= start && ts <= end;
    });

    const totalRevenue = periodRides.reduce((s: number, r: any) => s + rideRevenue(r), 0);
    // 🧮 Commission réelle, course par course (20 % réservation / 15 % instantanée).
    const commissionAmount = periodRides.reduce((s: number, r: any) => s + rideCommission(cfg, r), 0);
    const driverEarnings   = Math.round(totalRevenue - commissionAmount);
    const netRevenue       = Math.round(totalRevenue); // pas de remboursements

    // Ventilation par catégorie
    const byCategory: Record<string, { rides: number; revenue: number }> = {};
    periodRides.forEach((r: any) => {
      const cat = r.vehicleCategory || r.vehicle_category || r.vehicleType || "Autre";
      if (!byCategory[cat]) byCategory[cat] = { rides: 0, revenue: 0 };
      byCategory[cat].rides++;
      byCategory[cat].revenue += r.totalPrice ?? r.finalPrice ?? r.estimatedPrice ?? 0;
    });

    const report = {
      id:               `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      period_start:     startDate,
      period_end:       endDate,
      total_revenue:    Math.round(totalRevenue),
      total_rides:      periodRides.length,
      commission_amount: commissionAmount,
      driver_earnings:  driverEarnings,
      refunds_amount:   0,
      net_revenue:      netRevenue,
      commission_rate:  Number(cfg.commissionRate ?? 15),
      reservation_commission_rate: Number(cfg.reservationCommissionRate ?? 20),
      by_category:      byCategory,
      status:           "pending",
      created_at:       new Date().toISOString(),
      generated_by:     "admin",
    };

    await kvSet(`financial_report:${report.id}`, report);
    console.log(`📊 Rapport financier généré: ${report.id} (${periodRides.length} courses, ${totalRevenue} CDF)`);
    return c.json({ success: true, report });
  } catch (error) {
    console.error("❌ Erreur /reports/generate:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── PUT /reports/finalize/:id — Finaliser un rapport ────────────────────────
app.put("/reports/finalize/:id", async (c) => {
  try {
    const id = c.req.param("id");
    const report = await kvGet(`financial_report:${id}`);
    if (!report) return c.json({ success: false, error: "Rapport introuvable" }, 404);
    const updated = { ...report, status: "finalized", finalized_at: new Date().toISOString() };
    await kvSet(`financial_report:${id}`, updated);
    return c.json({ success: true, report: updated });
  } catch (error) {
    console.error("❌ Erreur /reports/finalize:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── DELETE /reports/:id — Supprimer un rapport ───────────────────────────────
app.delete("/reports/:id", async (c) => {
  try {
    const id = c.req.param("id");
    await kvDel(`financial_report:${id}`);
    return c.json({ success: true });
  } catch (error) {
    console.error("❌ Erreur /reports/delete:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── GET /reports/summary — Stats en temps réel du mois courant ──────────────
app.get("/reports/summary", async (c) => {
  try {
    const [allRides, config] = await Promise.all([
      kvGetByPrefix("ride:"),
      kvGet(CONFIG_KEY),
    ]);

    const cfg = config || DEFAULT_SETTINGS;

    const now   = new Date();
    const month = now.getMonth();
    const year  = now.getFullYear();

    const monthRides = allRides.filter((r: any) => {
      const d = new Date(r.createdAt || r.created_at || 0);
      return d.getMonth() === month && d.getFullYear() === year &&
        (r.status === "completed" || r.status === "rated");
    });

    const totalRevenue    = monthRides.reduce((s: number, r: any) => s + rideRevenue(r), 0);
    const commissionAmount = monthRides.reduce((s: number, r: any) => s + rideCommission(cfg, r), 0);
    const driverEarnings  = Math.round(totalRevenue - commissionAmount);

    return c.json({
      success: true,
      summary: {
        totalRevenue:    Math.round(totalRevenue),
        commissionAmount,
        driverEarnings,
        netRevenue:      Math.round(totalRevenue),
        totalRides:      monthRides.length,
        commissionRate:  Number(cfg.commissionRate ?? 15),
        reservationCommissionRate: Number(cfg.reservationCommissionRate ?? 20),
        month:           now.toLocaleDateString("fr-FR", { month: "long", year: "numeric" }),
      },
    });
  } catch (error) {
    console.error("❌ Erreur /reports/summary:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── GET /revenue — Détail financier ──────────────────────────────────────────
app.get("/revenue", async (c) => {
  try {
    const rides = await kvGetByPrefix("ride:");
    const completedRides = rides.filter((r: any) => r.status === "completed" || r.status === "rated");

    // Group by day (last 30 days)
    const byDay: Record<string, { revenue: number; rides: number }> = {};
    const now = new Date();

    for (let i = 0; i < 30; i++) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const key = d.toISOString().slice(0, 10);
      byDay[key] = { revenue: 0, rides: 0 };
    }

    completedRides.forEach((r: any) => {
      const dateStr = (r.completedAt || r.createdAt || r.created_at || "").slice(0, 10);
      if (byDay[dateStr]) {
        const price = r.totalPrice || r.estimatedPrice || r.finalAmount || 0;
        byDay[dateStr].revenue += typeof price === "string" ? parseFloat(price) || 0 : price;
        byDay[dateStr].rides   += 1;
      }
    });

    // Group by category
    const byCategory: Record<string, { revenue: number; rides: number }> = {};
    completedRides.forEach((r: any) => {
      const cat = r.vehicleCategory || r.vehicleType || "unknown";
      if (!byCategory[cat]) byCategory[cat] = { revenue: 0, rides: 0 };
      const price = r.totalPrice || r.estimatedPrice || r.finalAmount || 0;
      byCategory[cat].revenue += typeof price === "string" ? parseFloat(price) || 0 : price;
      byCategory[cat].rides   += 1;
    });

    const totalRevenue = completedRides.reduce((sum: number, r: any) => {
      const price = r.totalPrice || r.estimatedPrice || r.finalAmount || 0;
      return sum + (typeof price === "string" ? parseFloat(price) || 0 : price);
    }, 0);

    // Get exchange rate from config
    const config = await kvGet("smartcabb_global_config");
    const exchangeRate = config?.exchangeRate || 2500;

    return c.json({
      success: true,
      revenue: {
        totalCDF:     Math.round(totalRevenue),
        totalUSD:     Math.round(totalRevenue / exchangeRate * 100) / 100,
        exchangeRate,
        byDay:        Object.entries(byDay)
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([date, data]) => ({ date, ...data })),
        byCategory,
        completedCount: completedRides.length,
      },
    });
  } catch (error) {
    console.error("❌ Erreur revenue:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /log-event — Journalisation des événements ──────────────────────────
app.post("/log-event", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const { type, data, actor } = body;

    if (!type) return c.json({ success: false, error: "type required" }, 400);

    const eventId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const event = {
      id: eventId,
      type,
      data: data || {},
      actor: actor || "system",
      timestamp: new Date().toISOString(),
    };

    await kvSet(`event:${event.timestamp.slice(0, 10)}:${eventId}`, event);
    console.log(`📝 Événement enregistré: ${type} (${eventId})`);

    return c.json({ success: true, event });
  } catch (error) {
    console.error("❌ Erreur log-event:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── Helper : extraire texte depuis pickup/destination (string ou objet) ───────
function extractPlace(p: any): string {
  if (!p) return "—";
  if (typeof p === "string") return p || "—";
  return p.name || p.address || p.formatted_address || p.label || "—";
}

// ─── Helper : extraire prix normalisé ─────────────────────────────────────────
function extractPrice(r: any): number {
  const raw = r.totalPrice ?? r.finalPrice ?? r.finalAmount ?? r.estimatedPrice ?? r.price ?? 0;
  return typeof raw === "string" ? parseFloat(raw) || 0 : Number(raw) || 0;
}

// ─── GET /live-feed — Flux d'événements temps réel ────────────────────────────
app.get("/live-feed", async (c) => {
  try {
    const limit  = Math.min(parseInt(c.req.query("limit") || "50"), 100);
    const days   = parseInt(c.req.query("days") || "7");
    const cutoff = Date.now() - days * 86400000;

    // ─── 1. Toutes les courses ───────────────────────────────────────────────
    const allRides = await kvGetByPrefix("ride:");
    const rideEvents = allRides
      .map((r: any) => {
        const ts = r.completedAt || r.cancelledAt || r.startedAt || r.acceptedAt || r.createdAt || r.created_at;
        let type = "ride_requested";
        if (r.status === "completed" || r.status === "rated") type = "ride_completed";
        else if (r.status === "cancelled") type = "ride_cancelled";
        else if (r.status === "started")   type = "ride_started";
        else if (r.status === "accepted")  type = "ride_accepted";
        return {
          id: `ride-${r.id || Math.random()}`,
          type,
          data: {
            rideId:        r.id,
            passengerName: r.passengerName  || r.passenger_name  || "Passager",
            driverName:    r.driverName     || r.driver_name     || null,
            pickup:        extractPlace(r.pickup || r.pickupLocation),
            destination:   extractPlace(r.destination || r.dropoffLocation),
            price:         extractPrice(r),
            category:      r.vehicleCategory || r.vehicle_category || r.vehicleType || "—",
            cancelledBy:   r.cancelledBy     || null,
            cancelReason:  r.cancellationReason || r.cancelReason || r.reason || null,
            duration:      r.duration || null,
            distance:      r.distance || null,
          },
          timestamp: ts || new Date().toISOString(),
          _ts: ts ? new Date(ts).getTime() : 0,
        };
      })
      .filter((e: any) => e._ts === 0 || e._ts >= cutoff)
      .sort((a: any, b: any) => b._ts - a._ts)
      .slice(0, limit);

    // ─── 2. Annulations dédiées (prefixe cancellation:) ─────────────────────
    const allCancellations = await kvGetByPrefix("cancellation:");
    const cancelEvents = allCancellations
      .map((c: any) => {
        const ts = c.cancelledAt || c.createdAt || c.created_at;
        return {
          id: `cancel-${c.id || Math.random()}`,
          type: "ride_cancelled",
          data: {
            rideId:        c.rideId,
            passengerName: c.passengerName || "Passager",
            driverName:    c.driverName    || null,
            pickup:        extractPlace(c.pickup),
            destination:   extractPlace(c.destination),
            price:         c.estimatedPrice || 0,
            category:      c.vehicleType   || c.vehicleCategory || "—",
            cancelledBy:   c.cancelledBy   || null,
            cancelReason:  c.reason        || null,
            hasPenalty:    c.hasPenalty    || false,
            penaltyAmount: c.penaltyAmount || 0,
          },
          timestamp: ts || new Date().toISOString(),
          _ts: ts ? new Date(ts).getTime() : 0,
        };
      })
      .filter((e: any) => e._ts === 0 || e._ts >= cutoff)
      .sort((a: any, b: any) => b._ts - a._ts)
      .slice(0, limit);

    // ─── 3. Événements logués ────────────────────────────────────────────────
    const loggedEvents: any[] = [];
    for (let i = 0; i < Math.min(days, 7); i++) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      const dayEvents = await kvGetByPrefix(`event:${d}:`);
      loggedEvents.push(...dayEvents);
    }
    const sortedLog = loggedEvents
      .filter((e: any) => e && e.timestamp)
      .sort((a: any, b: any) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);

    // ─── 4. Merger sans doublons ─────────────────────────────────────────────
    const cancelRideIds = new Set(cancelEvents.map((e: any) => e.data?.rideId).filter(Boolean));
    const filteredRideEvents = rideEvents.filter(
      (e: any) => !(e.type === "ride_cancelled" && cancelRideIds.has(e.data?.rideId))
    );

    const merged = [...cancelEvents, ...filteredRideEvents, ...sortedLog]
      .sort((a: any, b: any) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, limit);

    console.log(`📡 live-feed: ${rideEvents.length} rides, ${cancelEvents.length} annulations, ${sortedLog.length} logs → ${merged.length} total`);
    return c.json({ success: true, events: merged, count: merged.length });
  } catch (error) {
    console.error("❌ Erreur live-feed:", error);
    return c.json({ success: false, events: [], error: String(error) }, 500);
  }
});

// ─── GET /demand-stats — Zones et heures de forte demande ─────────────────────
app.get("/demand-stats", async (c) => {
  try {
    const days = Math.min(parseInt(c.req.query("days") || "30"), 90);
    const cutoff = Date.now() - days * 86400000;

    const allRides = await kvGetByPrefix("ride:");
    const zones = new Map<string, { label: string; count: number }>();
    const hourly = Array.from({ length: 24 }, () => 0);
    let total = 0;
    let completed = 0;
    let cancelled = 0;
    let active = 0;

    for (const r of allRides) {
      const tsRaw = r.createdAt || r.created_at;
      const ts = tsRaw ? new Date(tsRaw).getTime() : 0;
      if (!ts || ts < cutoff) continue;

      total++;
      const status = r.status || "unknown";
      if (status === "completed" || status === "rated") completed++;
      else if (status === "cancelled") cancelled++;
      else if (["searching", "accepted", "arrived", "in_progress", "started"].includes(status)) active++;

      const h = new Date(ts).getHours();
      hourly[h] = (hourly[h] || 0) + 1;

      const place = extractPlace(r.pickup || r.pickupLocation);
      if (place && place !== "—") {
        const key = place.trim().toLowerCase();
        if (!zones.has(key)) zones.set(key, { label: place.trim(), count: 0 });
        zones.get(key)!.count++;
      }
    }

    const topZones = [...zones.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
      .map((z, i) => ({ rank: i + 1, label: z.label, count: z.count }));

    let peakHour = -1;
    let peakCount = 0;
    for (let i = 0; i < 24; i++) {
      if (hourly[i] > peakCount) { peakCount = hourly[i]; peakHour = i; }
    }

    const hourlyList = hourly.map((count, hour) => ({ hour, count }));

    return c.json({
      success: true,
      days,
      total,
      completed,
      cancelled,
      active,
      topZones,
      hourly: hourlyList,
      peakHour: peakHour >= 0 ? { hour: peakHour, count: peakCount } : null,
    });
  } catch (error) {
    console.error("❌ Erreur demand-stats:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── GET /cancellations — Écran annulations admin ────────────────────────────
app.get("/cancellations", async (c) => {
  try {
    console.log("📋 [ADMIN/CANCELLATIONS] Chargement...");

    const [allCancellations, allRides] = await Promise.all([
      kvGetByPrefix("cancellation:"),
      kvGetByPrefix("ride:"),
    ]);

    const cancelledRides = allRides.filter((r: any) => r.status === "cancelled");
    const existingRideIds = new Set(allCancellations.map((c: any) => c.rideId).filter(Boolean));

    // Rides annulés sans enregistrement dédié
    const rideCancellations = cancelledRides
      .filter((r: any) => !existingRideIds.has(r.id))
      .map((r: any) => ({
        id: `ride-cancel-${r.id}`,
        rideId: r.id,
        cancelledAt: r.cancelledAt || r.updated_at || r.createdAt || new Date().toISOString(),
        cancelledBy: r.cancelledBy || "unknown",
        reason: r.cancellationReason || r.cancelReason || "Non spécifiée",
        pickup: extractPlace(r.pickup || r.pickupLocation),
        destination: extractPlace(r.destination || r.dropoffLocation),
        estimatedPrice: extractPrice(r),
        distance: r.distance || 0,
        vehicleType: r.vehicleCategory || r.vehicleType || "—",
        status: "cancelled",
        passengerId: r.passengerId || null,
        passengerName: r.passengerName || "Passager",
        passengerPhone: r.passengerPhone || "—",
        driverId: r.driverId || null,
        driverName: r.driverName || null,
        driverPhone: r.driverPhone || null,
        createdAt: r.createdAt || new Date().toISOString(),
        acceptedAt: r.acceptedAt || null,
        startedAt: r.startedAt || null,
        hasPenalty: false,
        penaltyAmount: 0,
      }));

    // Normaliser enregistrements dédiés
    const normalized = allCancellations.map((c: any) => ({
      id: c.id,
      rideId: c.rideId,
      cancelledAt: c.cancelledAt || new Date().toISOString(),
      cancelledBy: c.cancelledBy || "unknown",
      reason: c.reason || "Non spécifiée",
      pickup: extractPlace(c.pickup),
      destination: extractPlace(c.destination),
      estimatedPrice: c.estimatedPrice || 0,
      distance: c.distance || 0,
      vehicleType: c.vehicleType || "—",
      status: c.status || "cancelled",
      passengerId: c.passengerId || null,
      passengerName: c.passengerName || "Passager",
      passengerPhone: c.passengerPhone || "—",
      driverId: c.driverId || null,
      driverName: c.driverName || null,
      driverPhone: c.driverPhone || null,
      createdAt: c.createdAt || new Date().toISOString(),
      acceptedAt: c.acceptedAt || null,
      startedAt: c.startedAt || null,
      hasPenalty: c.hasPenalty || false,
      penaltyAmount: c.penaltyAmount || 0,
    }));

    const all = [...normalized, ...rideCancellations]
      .sort((a, b) => new Date(b.cancelledAt).getTime() - new Date(a.cancelledAt).getTime());

    const stats = {
      total:          all.length,
      byPassenger:    all.filter(c => c.cancelledBy === "passenger").length,
      byDriver:       all.filter(c => c.cancelledBy === "driver").length,
      withPenalty:    all.filter(c => c.hasPenalty).length,
      totalPenalties: all.reduce((s, c) => s + (c.penaltyAmount || 0), 0),
    };
    const byReason: Record<string, number> = {};
    all.forEach(c => { const r = c.reason || "Non spécifiée"; byReason[r] = (byReason[r] || 0) + 1; });

    console.log(`✅ [ADMIN/CANCELLATIONS] ${all.length} annulations`);
    return c.json({ success: true, cancellations: all, stats, byReason });
  } catch (error) {
    console.error("❌ Erreur /admin/cancellations:", error);
    return c.json({ success: false, cancellations: [], stats: { total:0, byPassenger:0, byDriver:0, withPenalty:0, totalPenalties:0 }, byReason: {}, error: String(error) }, 500);
  }
});

// ─── GET /users/all ───────────────────────────────────────────────────────────

app.get("/users/all", async (c) => {
  try {
    console.log("📋 Récupération de tous les utilisateurs...");
    const allProfiles = await kvGetByPrefix("profile:");

    if (!allProfiles || allProfiles.length === 0) {
      return c.json({ success: true, users: [], stats: { passengers: 0, drivers: 0, admins: 0, total: 0 } });
    }

    // ✅ FIX : Charger aussi les driver: KV pour avoir les vraies stats (note, courses, gains)
    const allDriversKV = await kvGetByPrefix("driver:");
    const driverMap = new Map<string, any>(
      allDriversKV.map((d: any) => [d.id || d.userId, d])
    );

    // Charger toutes les courses pour calculer les gains réels des conducteurs
    const allRides = await kvGetByPrefix("ride:");
    const completedRides = allRides.filter((r: any) => r.status === "completed" || r.status === "rated");
    // Indexer les gains par conducteur
    const earningsByDriver = new Map<string, number>();
    const tripsByDriver = new Map<string, number>();
    // Toutes courses du conducteur (comme l'historique de l'app driver)
    const allTripsByDriver = new Map<string, number>();
    for (const ride of completedRides) {
      const driverId = ride.driverId || ride.driver_id;
      if (driverId) {
        const amount = ride.totalPrice ?? ride.finalPrice ?? ride.finalAmount ?? ride.estimatedPrice ?? ride.price ?? 0;
        const num = typeof amount === "string" ? parseFloat(amount) || 0 : Number(amount) || 0;
        earningsByDriver.set(driverId, (earningsByDriver.get(driverId) || 0) + num);
        tripsByDriver.set(driverId, (tripsByDriver.get(driverId) || 0) + 1);
      }
    }
    for (const ride of allRides) {
      const driverId = ride.driverId || ride.driver_id;
      if (driverId) {
        allTripsByDriver.set(driverId, (allTripsByDriver.get(driverId) || 0) + 1);
      }
    }

    const formattedUsers = allProfiles.map((profile: any) => {
      // Pour les conducteurs, on fusionne avec le driver KV (vrai source des stats)
      const driverKV = profile.role === "driver" ? driverMap.get(profile.id) : null;

      // Calculer les gains réels à partir des courses complétées
      const computedEarnings = profile.role === "driver" ? (earningsByDriver.get(profile.id) || 0) : 0;
      const storedEarnings = driverKV?.total_earnings || driverKV?.totalEarnings || profile.total_earnings || 0;

      return {
        id: profile.id,
        role: profile.role === "passenger" ? "Passager"
            : profile.role === "driver" ? "Conducteur"
            : profile.role === "admin" ? "Administrateur"
            : "Inconnu",
        name: profile.full_name || profile.name || "Nom inconnu",
        phone: profile.phone || "Non renseigné",
        email: profile.email || "Non renseigné",
        password: profile.password || "••••••••",
        balance: profile.balance || 0,
        accountType: profile.account_type || (profile.role === "driver" ? "Postpayé" : "Standard"),
        vehicleCategory: profile.vehicle_category || profile.vehicleCategory
          || driverKV?.vehicle?.category || "-",
        vehiclePlate: profile.vehicle_plate || profile.vehiclePlate
          || driverKV?.vehicle?.license_plate || "-",
        vehicleModel: profile.vehicle_model || profile.vehicleModel
          || (driverKV?.vehicle ? `${driverKV.vehicle.make || ""} ${driverKV.vehicle.model || ""}`.trim() : "-"),
        status: profile.status || driverKV?.status || (profile.role === "driver" ? "pending" : "Actif"),
        rating: driverKV?.rating || profile.rating || 0,
        totalTrips: allTripsByDriver.get(profile.id) || tripsByDriver.get(profile.id) || driverKV?.total_rides || driverKV?.totalRides || profile.total_trips || profile.total_rides || 0,
        totalEarnings: computedEarnings > 0 ? computedEarnings : storedEarnings,
        createdAt: profile.created_at || new Date().toISOString(),
        lastLoginAt: profile.last_login_at || null,
      };
    });

    const stats = {
      passengers: formattedUsers.filter((u) => u.role === "Passager").length,
      drivers: formattedUsers.filter((u) => u.role === "Conducteur").length,
      admins: formattedUsers.filter((u) => u.role === "Administrateur").length,
      total: formattedUsers.length,
    };

    return c.json({ success: true, users: formattedUsers, stats });
  } catch (error) {
    console.error("❌ Erreur /admin/users/all:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /drivers/:driverId/approve ──────────────────────────────────────────

app.post("/drivers/:driverId/approve", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    console.log(`✅ Approbation du conducteur: ${driverId}`);

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    const updatedDriver = {
      ...driver,
      status: "approved",
      isApproved: true,
      is_approved: true,
      approved_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    await kvSet(`driver:${driverId}`, updatedDriver);

    const profile = await kvGet(`profile:${driverId}`);
    if (profile) {
      await kvSet(`profile:${driverId}`, {
        ...profile,
        status: "approved",
        isApproved: true,
        is_approved: true,
        approved_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
    }

    console.log(`✅ Conducteur approuvé: ${driver.full_name || driver.name}`);

    // ─── Log événement + notification FCM au conducteur ───────────────────
    try {
      const eventId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const today   = new Date().toISOString().slice(0, 10);
      await kvSet(`event:${today}:${eventId}`, {
        id: eventId, type: 'driver_approved',
        data: { driverId, name: driver.full_name || driver.name, phone: driver.phone },
        actor: 'admin', timestamp: new Date().toISOString(),
      });
      if (driver.fcmToken) {
        await sendFCMNotification(driver.fcmToken, {
          title: '✅ Compte approuvé !',
          body: 'Félicitations ! Votre compte SmartCabb a été approuvé. Vous pouvez maintenant vous mettre en ligne.',
          data: { type: 'account_approved' }
        });
      }
    } catch (_) {}

    return c.json({ success: true, message: "Conducteur approuvé avec succès", driver: updatedDriver });
  } catch (error) {
    console.error("❌ Erreur approbation conducteur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /drivers/:driverId/reject ────────────────────────────────────────��──

app.post("/drivers/:driverId/reject", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    const body = await c.req.json().catch(() => ({}));
    const reason = body.reason || "Candidature rejetée par l'administrateur";

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    const updatedDriver = {
      ...driver,
      status: "rejected",
      isApproved: false,
      is_approved: false,
      rejection_reason: reason,
      rejected_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    await kvSet(`driver:${driverId}`, updatedDriver);

    const profile = await kvGet(`profile:${driverId}`);
    if (profile) {
      await kvSet(`profile:${driverId}`, {
        ...profile,
        status: "rejected",
        isApproved: false,
        is_approved: false,
        updated_at: new Date().toISOString(),
      });
    }

    // ─── Log événement + notification FCM au conducteur ───────────────────
    try {
      const eventId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const today   = new Date().toISOString().slice(0, 10);
      await kvSet(`event:${today}:${eventId}`, {
        id: eventId, type: 'driver_rejected',
        data: { driverId, name: driver.full_name || driver.name, phone: driver.phone, reason },
        actor: 'admin', timestamp: new Date().toISOString(),
      });
      if (driver.fcmToken) {
        await sendFCMNotification(driver.fcmToken, {
          title: '❌ Candidature non retenue',
          body: `Votre candidature SmartCabb n'a pas été acceptée. Raison : ${reason}`,
          data: { type: 'account_rejected', reason }
        });
      }
    } catch (_) {}

    return c.json({ success: true, message: "Conducteur rejeté", driver: updatedDriver });
  } catch (error) {
    console.error("❌ Erreur rejet conducteur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── GET /drivers/pending ─────────────────────────────────────────────────────

app.get("/drivers/pending", async (c) => {
  try {
    console.log("📋 Récupération des conducteurs en attente...");
    const allDrivers = await kvGetByPrefix("driver:");
    const pendingDrivers = allDrivers.filter(
      (d: any) => d.status === "pending" || (!d.isApproved && d.status !== "rejected" && d.status !== "approved")
    );
    console.log(`✅ ${pendingDrivers.length} conducteur(s) en attente`);
    return c.json({ success: true, drivers: pendingDrivers, count: pendingDrivers.length });
  } catch (error) {
    console.error("❌ Erreur récupération conducteurs en attente:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /drivers/approve-all ───────────────────────────────────────────────

app.post("/drivers/approve-all", async (c) => {
  try {
    console.log("🚀 Approbation de TOUS les conducteurs en attente...");
    const allDrivers = await kvGetByPrefix("driver:");
    const pendingDrivers = allDrivers.filter(
      (d: any) => d.status === "pending" || !d.status || d.status === "inactive"
    );

    let approvedCount = 0;
    const approvedList = [];

    for (const driver of pendingDrivers) {
      try {
        const updatedDriver = {
          ...driver,
          status: "approved",
          isApproved: true,
          is_approved: true,
          approved_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        await kvSet(`driver:${driver.id}`, updatedDriver);

        const profile = await kvGet(`profile:${driver.id}`);
        if (profile) {
          await kvSet(`profile:${driver.id}`, {
            ...profile,
            status: "approved",
            isApproved: true,
            is_approved: true,
            approved_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          });
        }
        approvedCount++;
        approvedList.push({ id: driver.id, name: driver.full_name || driver.name, phone: driver.phone });
      } catch (err) {
        console.error(`❌ Erreur approbation ${driver.id}:`, err);
      }
    }

    return c.json({
      success: true,
      message: `${approvedCount} conducteur(s) approuvé(s)`,
      approved_count: approvedCount,
      approved_drivers: approvedList,
    });
  } catch (error) {
    console.error("❌ Erreur approbation massive:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── GET /drivers/diagnostic/:phone ──────────────────────────────────────────

app.get("/drivers/diagnostic/:phone", async (c) => {
  try {
    const phone = c.req.param("phone");
    const allDrivers = await kvGetByPrefix("driver:");
    const driver = allDrivers.find(
      (d: any) => d.phone === phone || d.phone === `+${phone}` || d.phone === phone.replace("+", "")
    );

    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé", searched_phone: phone }, 404);

    return c.json({
      success: true,
      driver,
      diagnostic: {
        id: driver.id,
        name: driver.full_name || driver.name,
        phone: driver.phone,
        status: driver.status,
        isApproved: driver.isApproved,
        is_available: driver.is_available,
        created_at: driver.created_at,
        approved_at: driver.approved_at,
        last_login: driver.last_login_at,
      },
    });
  } catch (error) {
    console.error("❌ Erreur diagnostic conducteur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── DELETE /passengers/:passengerId — Suppression d'un seul passager ─────────
// Sécurité : refuse si le passager a des courses effectuées (sauf force=true).
// Ne touche jamais aux profils miroirs des conducteurs (vérifié côté appelant).
app.delete("/passengers/:passengerId", async (c) => {
  try {
    const passengerId = c.req.param("passengerId");
    const body = await c.req.json().catch(() => ({}));
    const force = body.force === true;
    console.log(`🗑️ [ADMIN/DELETE-PASSENGER] ${passengerId} (force=${force})`);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const pass = await kvGet(`passenger:${passengerId}`);
    if (!pass) {
      return c.json({ success: false, error: "Passager introuvable" }, 404);
    }

    if (!force) {
      const rides = await kvGetByPrefix("ride:");
      const doneCount = rides.filter((r: any) =>
        (r.passengerId === passengerId || r.passenger_id === passengerId) &&
        (r.status === "completed" || r.status === "rated")
      ).length;
      if (doneCount > 0) {
        return c.json({ success: false, error: `Passager avec ${doneCount} course(s) effectuée(s) — utilisez force=true pour confirmer` }, 400);
      }
    }

    try { await supabase.auth.admin.deleteUser(passengerId); } catch (_) {}
    await kvDel(`passenger:${passengerId}`);
    await kvDel(`profile:${passengerId}`);
    await kvDel(`fcm_token_${passengerId}`);
    await kvDel(`fcm_user_${passengerId}`);

    console.log(`✅ Passager supprimé: ${passengerId}`);
    return c.json({ success: true, id: passengerId });
  } catch (error) {
    console.error("❌ [ADMIN/DELETE-PASSENGER] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── DELETE /drivers/:driverId — Suppression d'un seul conducteur ────────────
// Sécurité : refuse si le conducteur a des courses terminées (sauf force=true).
app.delete("/drivers/:driverId", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    const body = await c.req.json().catch(() => ({}));
    const force = body.force === true;
    console.log(`🗑️ [ADMIN/DELETE-DRIVER] ${driverId} (force=${force})`);

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const { data: row } = await supabase
      .from(KV_TABLE).select("value").eq("key", `driver:${driverId}`).maybeSingle();
    const driver = row?.value;
    if (!driver) {
      return c.json({ success: false, error: "Conducteur introuvable" }, 404);
    }

    if (!force) {
      const { data: rideRows } = await supabase
        .from(KV_TABLE).select("value").like("key", "ride:%");
      const doneCount = (rideRows || []).filter((r: any) =>
        (r.value?.driverId === driverId || r.value?.driver_id === driverId) &&
        (r.value?.status === "completed" || r.value?.status === "rated")
      ).length;
      if (doneCount > 0) {
        return c.json({ success: false, error: `Conducteur avec ${doneCount} course(s) terminée(s) — utilisez force=true pour confirmer` }, 400);
      }
    }

    try { await supabase.auth.admin.deleteUser(driverId); } catch (_) {}
    await supabase.from(KV_TABLE).delete().eq("key", `driver:${driverId}`);
    await supabase.from(KV_TABLE).delete().eq("key", `profile:${driverId}`);
    await supabase.from(KV_TABLE).delete().eq("key", `fcm_token_${driverId}`);
    await supabase.from(KV_TABLE).delete().eq("key", `fcm_user_${driverId}`);

    console.log(`✅ Driver supprimé: ${driver.full_name || driver.name || driverId}`);
    return c.json({ success: true, id: driverId });
  } catch (error) {
    console.error("❌ [ADMIN/DELETE-DRIVER] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── DELETE /delete-all-drivers — Suppression totale des conducteurs ──────────
app.delete("/delete-all-drivers", async (c) => {
  try {
    console.log("💥 [ADMIN/DELETE-ALL-DRIVERS] Suppression totale des conducteurs...");
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const { data: kvRows } = await supabase
      .from(KV_TABLE).select("key, value").like("key", "driver:%");
    const drivers = kvRows?.map((r: any) => r.value) ?? [];
    let deleted = 0;
    const errors: string[] = [];

    for (const driver of drivers) {
      try {
        const id = driver?.id;
        if (!id) continue;
        try { await supabase.auth.admin.deleteUser(id); } catch (_) {}
        await supabase.from(KV_TABLE).delete().eq("key", `driver:${id}`);
        await supabase.from(KV_TABLE).delete().eq("key", `profile:${id}`);
        deleted++;
        console.log(`✅ Driver supprimé: ${driver.full_name || id}`);
      } catch (err: any) {
        errors.push(`${driver?.id}: ${err.message}`);
      }
    }
    // Nettoyer aussi les FCM tokens orphelins
    await supabase.from(KV_TABLE).delete().like("key", "fcm_token:driver:%");

    return c.json({ success: true, count: deleted, errors, message: `${deleted} conducteur(s) supprimé(s)` });
  } catch (error) {
    console.error("❌ [ADMIN/DELETE-ALL-DRIVERS] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── DELETE /clean-invalid-drivers — Suppression des conducteurs invalides ────
app.delete("/clean-invalid-drivers", async (c) => {
  try {
    console.log("🧹 [ADMIN/CLEAN-INVALID] Nettoyage des conducteurs invalides...");
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const { data: kvRows } = await supabase
      .from(KV_TABLE).select("key, value").like("key", "driver:%");
    const drivers = kvRows?.map((r: any) => r.value) ?? [];
    let deleted = 0;

    for (const driver of drivers) {
      const isInvalid = !driver?.id
        || (!driver?.full_name && !driver?.name)
        || !driver?.email
        || (!driver?.vehicleCategory && !driver?.vehicle_category);
      if (!isInvalid) continue;
      try {
        if (driver?.id) {
          try { await supabase.auth.admin.deleteUser(driver.id); } catch (_) {}
          await supabase.from(KV_TABLE).delete().eq("key", `driver:${driver.id}`);
          await supabase.from(KV_TABLE).delete().eq("key", `profile:${driver.id}`);
        }
        deleted++;
      } catch (err: any) {
        console.error(`❌ Erreur clean ${driver?.id}:`, err.message);
      }
    }

    return c.json({ success: true, count: deleted, message: `${deleted} conducteur(s) invalide(s) supprimé(s)` });
  } catch (error) {
    console.error("❌ [ADMIN/CLEAN-INVALID] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /passengers/delete-all — Suppression totale des passagers ───────────
app.post("/passengers/delete-all", async (c) => {
  try {
    console.log("💥 [ADMIN/DELETE-ALL-PASSENGERS] Suppression totale des passagers...");
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    const { data: kvRows } = await supabase
      .from(KV_TABLE).select("key, value").like("key", "passenger:%");
    const passengers = kvRows?.map((r: any) => r.value) ?? [];
    let fromAuth = 0, fromKV = 0, rides = 0;
    const errors: any[] = [];

    for (const passenger of passengers) {
      try {
        const id = passenger?.id;
        if (!id) continue;
        try { await supabase.auth.admin.deleteUser(id); fromAuth++; } catch (_) {}
        await supabase.from(KV_TABLE).delete().eq("key", `passenger:${id}`);
        await supabase.from(KV_TABLE).delete().eq("key", `profile:${id}`);
        fromKV++;
      } catch (err: any) {
        errors.push({ id: passenger?.id, error: err.message });
      }
    }

    // Supprimer les courses
    const { data: rideRows } = await supabase.from(KV_TABLE).select("key").like("key", "ride:%");
    for (const row of rideRows ?? []) {
      await supabase.from(KV_TABLE).delete().eq("key", row.key);
      rides++;
    }

    return c.json({ success: true, deleted: { fromAuth, fromKV, rides }, errors, message: `${fromAuth} passager(s) supprimé(s)` });
  } catch (error) {
    console.error("❌ [ADMIN/DELETE-ALL-PASSENGERS] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /delete-all-users — RESET TOTAL (passagers + conducteurs, pas admin) ─
app.post("/delete-all-users", async (c) => {
  try {
    console.log("💥 [ADMIN/DELETE-ALL-USERS] RESET TOTAL...");
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
    );

    // Supprimer tous les comptes Auth non-admin
    const { data: { users: authUsers } } = await supabase.auth.admin.listUsers();
    let deletedAuth = 0;
    const errors: string[] = [];

    for (const user of authUsers ?? []) {
      if (user.user_metadata?.role === "admin") continue;
      try {
        await supabase.auth.admin.deleteUser(user.id);
        deletedAuth++;
      } catch (err: any) {
        errors.push(`${user.id}: ${err.message}`);
      }
    }

    // Vider toutes les clés KV sauf admin:*
    let deletedKV = 0;
    for (const prefix of ["driver:", "passenger:", "profile:", "ride:", "fcm_token:", "wallet_tx:"]) {
      const { data: rows } = await supabase.from(KV_TABLE).select("key").like("key", prefix + "%");
      for (const row of rows ?? []) {
        await supabase.from(KV_TABLE).delete().eq("key", row.key);
        deletedKV++;
      }
    }

    console.log(`✅ [ADMIN/DELETE-ALL-USERS] ${deletedAuth} comptes + ${deletedKV} KV supprimés`);
    return c.json({ success: true, deletedAuth, deletedKV, errors, message: `${deletedAuth} compte(s) + ${deletedKV} entrée(s) KV supprimés` });
  } catch (error) {
    console.error("❌ [ADMIN/DELETE-ALL-USERS] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── DELETE /rides/:rideId — Supprimer une course (nettoyage admin) ───────────
app.delete("/rides/:rideId", async (c) => {
  try {
    const rideId = c.req.param("rideId");
    if (!rideId) return c.json({ success: false, error: "ID course manquant" }, 400);

    const ride = await kvGet(`ride:${rideId}`);
    if (!ride) return c.json({ success: false, error: "Course non trouvée" }, 404);

    await kvDel(`ride:${rideId}`);
    await kvDel(`matching:${rideId}`);
    console.log(`🧹 [ADMIN/RIDES-DELETE] Course ${rideId} supprimée`);

    return c.json({ success: true, message: "Course supprimée" });
  } catch (error) {
    console.error("❌ [ADMIN/RIDES-DELETE] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── DELETE /drivers/:driverId — Supprimer un conducteur (nettoyage admin) ─────
app.delete("/drivers/:driverId", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    if (!driverId) return c.json({ success: false, error: "ID conducteur manquant" }, 400);

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) return c.json({ success: false, error: "Conducteur non trouvé" }, 404);

    await kvDel(`driver:${driverId}`);
    console.log(`🧹 [ADMIN/DRIVERS-DELETE] Conducteur ${driverId} supprimé`);

    return c.json({ success: true, message: "Conducteur supprimé" });
  } catch (error) {
    console.error("❌ [ADMIN/DRIVERS-DELETE] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /drivers/:driverId/set-online-status — Forcer en ligne / hors ligne ─
app.post("/drivers/:driverId/set-online-status", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    const { isOnline } = await c.req.json().catch(() => ({})) as { isOnline: boolean };

    console.log(`🔧 [ADMIN/SET-ONLINE-STATUS] ${driverId} → ${isOnline ? "EN LIGNE" : "HORS LIGNE"}`);

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) {
      return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
    }

    const now = new Date().toISOString();
    const updated = {
      ...driver,
      isOnline,
      is_online:     isOnline,
      is_available:  isOnline,
      available:     isOnline,
      lastOnlineChange: now,
      updated_at:    now,
      adminForcedStatus: isOnline ? "online" : "offline",
      adminForcedAt: now,
    };

    await kvSet(`driver:${driverId}`, updated);

    // Sync profil
    const profile = await kvGet(`profile:${driverId}`);
    if (profile) {
      await kvSet(`profile:${driverId}`, {
        ...profile,
        isOnline,
        is_online:    isOnline,
        is_available: isOnline,
        available:    isOnline,
        updated_at:   now,
      });
    }

    console.log(`✅ [ADMIN/SET-ONLINE-STATUS] Statut forcé : ${driverId} → ${isOnline ? "EN LIGNE" : "HORS LIGNE"}`);
    return c.json({
      success: true,
      isOnline,
      driver:  updated,
      message: isOnline ? "Conducteur forcé EN LIGNE" : "Conducteur forcé HORS LIGNE",
    });
  } catch (error) {
    console.error("❌ [ADMIN/SET-ONLINE-STATUS] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── GET /blocked-passengers — Liste des passagers bloqués ──────────────────
app.get("/blocked-passengers", async (c) => {
  try {
    const blocks = await kvGetByPrefix("passenger_block:");
    const now = Date.now();
    const active: any[] = [];
    for (const b of blocks) {
      if (b.blockedUntil && new Date(b.blockedUntil).getTime() < now) {
        await kvDel(`passenger_block:${b.passengerId}`);
        continue;
      }
      // Enrichir avec profil si dispo
      const profile = await kvGet(`profile:${b.passengerId}`);
      active.push({
        passengerId: b.passengerId,
        name: profile?.full_name || profile?.name || b.passengerId.slice(0, 8),
        phone: profile?.phone || "—",
        blockedAt: b.blockedAt,
        blockedUntil: b.blockedUntil,
        reason: b.reason,
        cancelCount: b.cancelCount || 3,
        remainingHours: Math.max(0, Math.ceil((new Date(b.blockedUntil).getTime() - now) / 3600000)),
      });
    }
    active.sort((a, b) => new Date(b.blockedAt).getTime() - new Date(a.blockedAt).getTime());
    return c.json({ success: true, blocked: active, count: active.length });
  } catch (error) {
    console.error("❌ Erreur blocked-passengers:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── POST /blocked-passengers/:id/unblock — Débloquer manuellement ──────────
app.post("/blocked-passengers/:id/unblock", async (c) => {
  try {
    const id = c.req.param("id");
    const block = await kvGet(`passenger_block:${id}`);
    if (!block) return c.json({ success: false, error: "Passager non bloqué" }, 404);
    await kvDel(`passenger_block:${id}`);
    // Log
    try {
      const eventId = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const today = new Date().toISOString().slice(0, 10);
      await kvSet(`event:${today}:${eventId}`, {
        id: eventId, type: "passenger_unblocked",
        data: { passengerId: id }, actor: "admin", timestamp: new Date().toISOString(),
      });
    } catch {}
    return c.json({ success: true, message: "Passager débloqué" });
  } catch (error) {
    console.error("❌ Erreur unblock:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── POST /cleanup-unknown-profiles — Supprimer les profils inconnus ─────
// Supprime les profils sans nom/email/téléphone ET sans aucune course.
// Protégé par le secret admin (header x-admin-secret).
app.post("/cleanup-unknown-profiles", async (c) => {
  try {
    if (!hasValidAdminSecret(c)) {
      return c.json({ success: false, error: "Non autorisé" }, 403);
    }

    const profiles = await kvGetByPrefix("profile:");
    const rides = await kvGetByPrefix("ride:");
    const activeIds = new Set<string>();
    for (const r of rides) {
      if (r.passengerId || r.passenger_id) activeIds.add(r.passengerId || r.passenger_id);
      if (r.driverId || r.driver_id) activeIds.add(r.driverId || r.driver_id);
    }

    const isBlank = (v: any) =>
      !v || (typeof v === "string" && (
        v.trim() === "" || v === "Nom inconnu" || v === "Non renseigné"
      ));

    const deleted: string[] = [];
    for (const p of profiles) {
      const id = p.id;
      if (!id) continue;
      const unknown =
        isBlank(p.full_name) && isBlank(p.name) &&
        isBlank(p.email) && isBlank(p.phone);
      if (!unknown) continue;
      if (activeIds.has(id)) continue; // sécurité : présent dans une course
      await kvDel(`profile:${id}`);
      await kvDel(`driver:${id}`);
      await kvDel(`passenger:${id}`);
      deleted.push(id);
    }

    console.log(`🧹 cleanup-unknown-profiles: ${deleted.length} supprimé(s)`);
    return c.json({ success: true, deleted, count: deleted.length });
  } catch (error) {
    console.error("�?O Erreur cleanup-unknown-profiles:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── POST /cleanup-stale-rides — Clôturer les courses bloquées en statut actif ─
// Annule (silencieusement, sans notifier) les courses accepted/enroute/arrived/
// in_progress/started plus vieilles que maxAgeHours. dryRun=true : liste sans toucher.
app.post("/cleanup-stale-rides", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({}));
    const maxAgeHours = Number(body.maxAgeHours) > 0 ? Number(body.maxAgeHours) : 6;
    const dryRun = body.dryRun === true;
    const ACTIVE = ["accepted", "enroute", "arrived", "in_progress", "started"];
    const threshold = Date.now() - maxAgeHours * 60 * 60 * 1000;

    const rides = await kvGetByPrefix("ride:");
    const stale = rides.filter((r: any) => {
      if (!r || !ACTIVE.includes(r.status)) return false;
      const ts = new Date(r.updatedAt || r.updated_at || r.createdAt || r.created_at || 0).getTime();
      if (!ts) return true; // sans date fiable → considérée bloquée
      return ts < threshold;
    });

    const cleaned: any[] = [];
    if (!dryRun) {
      for (const r of stale) {
        try {
          await kvSet(`ride:${r.id}`, {
            ...r,
            status: "cancelled",
            cancelledAt: new Date().toISOString(),
            cancelledBy: "admin",
            cancelReason: body.reason || "Nettoyage admin — course bloquée, jamais clôturée",
          });
          cleaned.push({ id: r.id, status: r.status });
        } catch (e) {
          console.error("❌ Erreur nettoyage course:", r.id, e);
        }
      }
    }

    console.log(`🧹 [CLEANUP-STALE-RIDES] ${dryRun ? "simulation" : "nettoyées"}: ${dryRun ? stale.length : cleaned.length}/${stale.length}`);
    return c.json({
      success: true,
      dryRun,
      maxAgeHours,
      staleCount: stale.length,
      cleanedCount: cleaned.length,
      stale: stale.map((r: any) => ({ id: r.id, status: r.status, createdAt: r.createdAt || r.created_at || null })),
    });
  } catch (error) {
    console.error("❌ Erreur cleanup-stale-rides:", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

// ─── Mobile Money (Ejpay) — visibilité admin ─────────────────────────────────

/** Liste les transactions Mobile Money (lecture seule, aucune donnée bancaire). */
app.get("/ejpay/orders", async (c) => {
  try {
    const status = (c.req.query("status") || "").toUpperCase();
    const limitRaw = Number(c.req.query("limit") || 200);
    const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 200, 1), 500);

    let orders = await listOrders(limit);
    if (status && status !== "ALL") {
      orders = orders.filter((o) => o.status === status);
    }

    const totals = orders.reduce(
      (acc: Record<string, number>, o) => {
        acc.count += 1;
        if (o.status === "SUCCESS") acc.successAmount += Number(o.amount) || 0;
        if (o.status === "PENDING") acc.pending += 1;
        if (o.status === "FAILED") acc.failed += 1;
        if (o.status === "REVIEW") acc.review += 1;
        return acc;
      },
      { count: 0, successAmount: 0, pending: 0, failed: 0, review: 0 },
    );

    return c.json({ success: true, orders, totals });
  } catch (error) {
    console.error("❌ [ADMIN/EJPAY/ORDERS]", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

/** Soldes marchand chez Ejpay (peut être vide tant que le compte n'est pas alimenté). */
app.get("/ejpay/wallets", async (c) => {
  const resp = await ejpayWallets();
  if (!resp.ok) {
    return c.json({ success: false, error: resp.error || "Soldes indisponibles" }, 502);
  }
  return c.json({ success: true, wallets: resp.data ?? [] });
});

/** Force une réconciliation avec Ejpay (utile si le callback a été perdu). */
app.post("/ejpay/orders/:orderId/refresh", async (c) => {
  try {
    const result = await reconcileOrder(c.req.param("orderId"));
    if (!result.order) {
      return c.json({ success: false, error: result.error || "Transaction introuvable" }, 404);
    }
    return c.json({
      success: true,
      orderId: result.order.orderId,
      status: result.order.status,
      settledAt: result.order.settledAt || null,
      reason: result.order.reason || null,
    });
  } catch (error) {
    console.error("❌ [ADMIN/EJPAY/REFRESH]", error);
    return c.json({ success: false, error: String(error) }, 500);
  }
});

export default app;
