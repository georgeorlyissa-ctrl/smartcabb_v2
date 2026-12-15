/**
 * 📅 ROUTES RÉSERVATIONS - SMARTCABB
 * ⚠️ Fichier autonome : helpers KV inlinés (aucun import local sauf firebase-admin, phone-utils et ej-sms-core)
 *
 * POST /:id/notify-accept — Notifie le passager quand le conducteur accepte :
 *   1. Push app (FCM) avec les détails du chauffeur (sécurité)
 *   2. SMS via EJ SMS (EJSARL)
 *
 * Monté dans index.ts sous /make-server-2eb02e52/reservations
 * @version 2.0.0
 */

import { Hono } from "npm:hono";
import { createClient } from "npm:@supabase/supabase-js@2";
import { sendFCMNotification, isFirebaseAdminConfigured } from "./firebase-admin.ts";
import { normalizePhoneNumber } from "./phone-utils.ts";
import { sendEjSms } from "./ej-sms-core.ts";
import { requireAdmin, requireOwnerOrAdmin } from "./auth-guard.ts";
import { consumeRateLimit } from "../lib/rate-limit.ts";

const app = new Hono();

// ─── Clients & helpers ───────────────────────────────────────────────────────
function sbAdmin() {
  return createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  );
}

const KV_TABLE = "kv_store_2eb02e52";
async function kvGet(key: string): Promise<any> {
  try {
    const { data, error } = await sbAdmin().from(KV_TABLE).select("value").eq("key", key).maybeSingle();
    if (error) { console.error("KV get error:", key, error.message); return null; }
    return data?.value ?? null;
  } catch (e) { console.error("KV get exception:", e); return null; }
}
async function kvSet(key: string, value: any): Promise<void> {
  try {
    const { error } = await sbAdmin().from(KV_TABLE).upsert({ key, value });
    if (error) throw new Error(error.message);
  } catch (e) { console.error("KV set error:", key, e); throw e; }
}
async function kvDel(key: string): Promise<void> {
  try {
    const { error } = await sbAdmin().from(KV_TABLE).delete().eq("key", key);
    if (error) throw new Error(error.message);
  } catch (e) { console.error("KV del error:", key, e); throw e; }
}

// ─── Accusés persistés par utilisateur (cloche uniforme sur tous les appareils) ─
const USER_NOTIF_PREFIX = "user_notif:";
const FULL_CATEGORY_LABELS: Record<string, string> = {
  smart_standard: "SMARTCABB Standard",
  smart_confort: "SMARTCABB Confort",
  smart_plus: "SMARTCABB Familiale",
  smart_business: "SMARTCABB Business",
};

function fmtDateFR(dateStr: string): string {
  try {
    const d = new Date(`${dateStr}T12:00:00`);
    const s = new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long" }).format(d);
    return s.charAt(0).toUpperCase() + s.slice(1);
  } catch { return dateStr; }
}
function fmtTimeFR(timeStr: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(timeStr || "");
  if (!m) return timeStr;
  return `${parseInt(m[1], 10)}h${m[2]}`;
}

function confirmationMessage(ride: any): { title: string; message: string } {
  const cat = FULL_CATEGORY_LABELS[ride.category] || ride.category;
  const title = "🎉 Réservation confirmée !";
  const message =
    `Bonjour et merci d'avoir choisi SMARTCABB !\n\n` +
    `Votre réservation pour une course en catégorie ${cat} a bien été enregistrée avec succès.\n\n` +
    `📅 Date : ${fmtDateFR(ride.scheduled_date)}\n` +
    `🕗 Heure de prise en charge : ${fmtTimeFR(ride.scheduled_time)}\n` +
    `🚘 Catégorie : ${cat}\n\n` +
    `✅ Votre réservation est bien prise en compte. Nous vous invitons à être prêt(e) à l'heure convenue afin de faciliter votre prise en charge.\n\n` +
    `👨‍✈️ Informations du chauffeur : dans quelques instants, nous vous transmettrons les informations de votre chauffeur, notamment son nom, les détails du véhicule et les informations nécessaires pour le reconnaître facilement lors de votre prise en charge.\n\n` +
    `💙 Merci pour votre confiance et votre fidélité. Avec SMARTCABB, profitez d'un déplacement simple, confortable et sécurisé.\n\n` +
    `SMARTCABB — Ride Smart, Live Smart !`;
  return { title, message };
}

async function storeUserNotif(userId: string, title: string, message: string, kind: string, reservationId: string) {
  const notif = {
    id: `res_${kind}_${reservationId}`,
    title,
    message,
    createdAt: new Date().toISOString(),
    kind,
    reservationId,
  };
  await kvSet(`${USER_NOTIF_PREFIX}${userId}:${notif.id}`, notif);
  return notif;
}

async function getUserNotifs(userId: string) {
  try {
    const { data, error } = await sbAdmin()
      .from(KV_TABLE).select("key, value").like("key", `${USER_NOTIF_PREFIX}${userId}:%`)
      .order("key", { ascending: false }).limit(50);
    if (error) throw new Error(error.message);
    return (data || []).map((d: any) => d.value).filter(Boolean)
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  } catch (e) { console.error("User notifs:", e); return []; }
}

// ─── Notification par SMS via EJ SMS ─────────────────────────────────────────
async function sendSMS(phone: string, message: string): Promise<{ sent: boolean; reason?: string }> {
  try {
    const result = await sendEjSms({ to: phone, message });
    if (!result.ok) {
      console.error("❌ [RESERVATION/SMS] Erreur EJ SMS:", result.status, result.error, result.raw);
      return { sent: false, reason: result.error || `SMS erreur ${result.status || ""}`.trim() };
    }
    console.log("✅ [RESERVATION/SMS] Envoyé à", phone, "réf.", result.reference || "n/a");
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : "Erreur réseau SMS" };
  }
}

// ─── Labels catégories ───────────────────────────────────────────────────────
const CATEGORY_LABELS: Record<string, string> = {
  smart_standard: "Standard",
  smart_confort: "Confort",
  smart_plus: "Familiale",
  smart_business: "Business",
};

// ─── POST /:id/notify-accept ─────────────────────────────────────────────────
app.post("/:id/notify-accept", async (c) => {
  try {
    const id = c.req.param("id");

    // 1. Réservation (doit être acceptée par le conducteur)
    const { data: ride, error: rideErr } = await sbAdmin()
      .from("scheduled_rides")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (rideErr || !ride) {
      return c.json({ success: false, error: "Réservation introuvable" }, 404);
    }
    if (!ride.driver_id || ride.driver_status !== "accepted") {
      return c.json({ success: false, error: "Réservation non acceptée par un conducteur" }, 400);
    }

    // 🔒 Seul le conducteur assigné (ou un admin) peut déclencher la notification.
    const auth = await requireOwnerOrAdmin(c, ride.driver_id);
    if (!auth.ok) return auth.response;

    // 2. Conducteur (détails sécurité)
    const driver = await kvGet(`driver:${ride.driver_id}`);
    if (!driver) {
      return c.json({ success: false, error: "Conducteur introuvable" }, 404);
    }
    const vehicle = driver.vehicle || {};
    const driverName = driver.full_name || driver.name || "Votre chauffeur";
    const driverPhone = driver.phone || "";
    const carMake = vehicle.make || "";
    const carModel = vehicle.model || "";
    const carColor = vehicle.color || "";
    const carPlate = vehicle.license_plate || vehicle.plate || "";
    const category = CATEGORY_LABELS[ride.category] || CATEGORY_LABELS[vehicle.category] || ride.category;

    // 3. Passager (téléphone + push)
    const passenger = await kvGet(`passenger:${ride.user_id}`) || await kvGet(`profile:${ride.user_id}`);
    const rawPhone = passenger?.phone || passenger?.phoneNumber || null;
    const phone = rawPhone ? normalizePhoneNumber(rawPhone) : null;

    const dateStr = ride.scheduled_date || "";
    const timeStr = (ride.scheduled_time || "").slice(0, 5);
    const vehicleStr = [carColor, carMake, carModel].filter(Boolean).join(" ") || "Véhicule SmartCabb";

    const message =
      `SmartCabb : votre réservation du ${dateStr} à ${timeStr} est confirmée. ` +
      `Chauffeur : ${driverName}${driverPhone ? ` (${driverPhone})` : ""}. ` +
      `Véhicule : ${vehicleStr}, plaque ${carPlate || "à confirmer"}, catégorie ${category}. ` +
      `Trajet : ${ride.pickup_address} → ${ride.dropoff_address}. ` +
      `Vérifiez la plaque avant de monter. Bon voyage !`;

    const channels: Record<string, { sent: boolean; reason?: string }> = {};

    // 4a. Push app (toujours tenté en premier)
    if (isFirebaseAdminConfigured()) {
      const token = await kvGet(`fcm_token_${ride.user_id}`);
      if (token) {
        const r = await sendFCMNotification(token, {
          title: "✅ Chauffeur attribué",
          body: `${driverName} · ${vehicleStr} · ${carPlate}`,
          data: { type: "reservation_driver_accepted", reservationId: id },
        });
        channels.push = r.success ? { sent: true } : { sent: false, reason: r.error };
      } else {
        channels.push = { sent: false, reason: "App non connectée (token absent)" };
      }
    } else {
      channels.push = { sent: false, reason: "Push non configuré" };
    }

    // 4b. SMS via EJ SMS (échec gracieux : la réservation reste valide)
    if (phone) {
      channels.sms = await sendSMS(phone, message);
    } else {
      channels.sms = { sent: false, reason: "Numéro passager introuvable" };
    }

    console.log(`📅 [RESERVATIONS/NOTIFY-ACCEPT] ${id} →`, JSON.stringify(channels));

    // 5. Accusé persistant pour la cloche (uniforme sur tous les appareils)
    try {
      const vehicleStr = [carColor, carMake, carModel].filter(Boolean).join(" ") || "Véhicule SmartCabb";
      await storeUserNotif(
        ride.user_id,
        "👨‍✈️ Votre chauffeur est attribué",
        `Bonne nouvelle ! Votre chauffeur pour le ${fmtDateFR(ride.scheduled_date)} à ${fmtTimeFR(ride.scheduled_time)} est confirmé.\n\n` +
        `👨‍✈️ Chauffeur : ${driverName}${driverPhone ? ` (${driverPhone})` : ""}\n` +
        `🚘 Véhicule : ${vehicleStr}\n` +
        `🔢 Plaque : ${carPlate || "à confirmer"}\n` +
        `🚘 Catégorie : ${category}\n\n` +
        `Vérifiez la plaque avant de monter. Bon voyage avec SMARTCABB !`,
        "driver",
        id
      );
    } catch (e) { console.warn("Store driver notif:", e); }

    return c.json({ success: true, channels });
  } catch (error) {
    console.error("❌ [RESERVATIONS/NOTIFY-ACCEPT] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /:id/assign — Attribution manuelle par l'admin ─────────────────────
// Écriture service-role (contourne RLS) + push au conducteur.
// Body : { driverId, driverName }
app.post("/:id/assign", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const id = c.req.param("id");
    const { driverId, driverName } = await c.req.json().catch(() => ({}));
    if (!driverId) return c.json({ success: false, error: "driverId requis" }, 400);

    const { data: ride, error: rideErr } = await sbAdmin()
      .from("scheduled_rides").select("*").eq("id", id).maybeSingle();
    if (rideErr || !ride) {
      return c.json({ success: false, error: "Réservation introuvable" }, 404);
    }
    if (ride.status !== "scheduled" && ride.status !== "confirmed") {
      return c.json({ success: false, error: "Réservation déjà traitée ou annulée" }, 400);
    }

    const driver = await kvGet(`driver:${driverId}`);
    if (!driver) {
      return c.json({ success: false, error: "Conducteur introuvable" }, 404);
    }
    const name = driverName || driver.full_name || driver.name || "Conducteur";

    const { error: updErr } = await sbAdmin()
      .from("scheduled_rides")
      .update({
        driver_id: driverId,
        driver_name: name,
        driver_status: "proposed",
        assigned_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (updErr) throw new Error(updErr.message);

    // Push au conducteur (gracieux si indisponible)
    let push: { sent: boolean; reason?: string } = { sent: false, reason: "Push non configuré" };
    if (isFirebaseAdminConfigured()) {
      const token = await kvGet(`fcm_token_${driverId}`);
      if (token) {
        const r = await sendFCMNotification(token, {
          title: "Nouvelle réservation proposée 🚖",
          body: `Course le ${ride.scheduled_date} à ${(ride.scheduled_time || "").slice(0, 5)} : ${ride.pickup_address} → ${ride.dropoff_address}. Ouvrez l'app pour accepter.`,
          data: { type: "reservation_assigned", reservationId: id },
        });
        push = r.success ? { sent: true } : { sent: false, reason: r.error };
      } else {
        push = { sent: false, reason: "App conducteur non connectée (token absent)" };
      }
    }

    console.log(`📅 [RESERVATIONS/ASSIGN] ${id} → ${driverId} (push=${push.sent})`);

    // Accusé persistant pour la cloche conducteur (uniforme tous appareils)
    try {
      await storeUserNotif(
        driverId,
        "📅 Réservation proposée",
        `L'admin vous propose une course le ${fmtDateFR(ride.scheduled_date)} à ${fmtTimeFR(ride.scheduled_time)} : ${ride.pickup_address} → ${ride.dropoff_address}. Ouvrez Mes réservations pour accepter.`,
        "proposed",
        id
      );
    } catch (e) { console.warn("Store driver notif:", e); }

    return c.json({ success: true, push });
  } catch (error) {
    console.error("❌ [RESERVATIONS/ASSIGN] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── GET /admin/all — Liste admin (service-role, indépendant de la session) ───
app.get("/admin/all", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const status = c.req.query("status") || "all";
    const limit = Math.min(Math.max(Number(c.req.query("limit")) || 500, 1), 1000);
    const offset = Math.max(Number(c.req.query("offset")) || 0, 0);
    let q = sbAdmin()
      .from("scheduled_rides")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: true })
      .range(offset, offset + limit - 1);
    if (status !== "all") q = q.eq("status", status);
    const { data, error, count } = await q;
    if (error) throw new Error(error.message);
    return c.json({
      success: true,
      rides: data || [],
      total: count ?? (data || []).length,
      limit,
      offset,
      hasMore: (data || []).length === limit,
    });
  } catch (error) {
    console.error("❌ [RESERVATIONS/ADMIN-ALL] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /:id/admin-status — Annuler / traiter côté admin (service-role) ─────
app.post("/:id/admin-status", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const id = c.req.param("id");
    const { status } = await c.req.json().catch(() => ({}));
    if (status !== "cancelled" && status !== "completed") {
      return c.json({ success: false, error: "Statut invalide" }, 400);
    }

    // 🚫 Plus jamais de clôture « traitée » sans course : c'est ce bouton
    // (« Traiter ») qui a marqué la réservation de 12:00 comme traitée à
    // 11:55 sans créer de course, laissant le passager sans chauffeur.
    // La clôture légitime est faite par /process-scheduled ou
    // /admin-process-one, qui créent la course AVANT de passer en completed.
    if (status === "completed") {
      return c.json({
        success: false,
        error:
          "Une réservation ne peut pas être marquée « traitée » sans course. " +
          "Utilisez « Créer maintenant » (conducteur accepté) ou « Matching auto » : " +
          "la course sera créée puis la réservation clôturée automatiquement.",
      }, 409);
    }

    // Vérifier que la réservation existe (annulation uniquement à ce stade).
    const { data: ride, error: rideErr } = await sbAdmin()
      .from("scheduled_rides")
      .select("id,driver_id,driver_status")
      .eq("id", id)
      .maybeSingle();
    if (rideErr) throw new Error(rideErr.message);
    if (!ride) return c.json({ success: false, error: "Réservation introuvable" }, 404);

    const { error } = await sbAdmin()
      .from("scheduled_rides")
      .update({ status })
      .eq("id", id);
    if (error) throw new Error(error.message);
    console.log(`📅 [RESERVATIONS/ADMIN-STATUS] ${id} → ${status}`);
    return c.json({ success: true });
  } catch (error) {
    console.error("❌ [RESERVATIONS/ADMIN-STATUS] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /:id/reopen — Rouvrir une réservation clôturée sans course ──────────
// Cas réel : l'ancien bouton « Traiter » marquait la réservation « completed »
// sans créer de course (réservation de 12:00 du 20/11/2026). Ce bouton la remet
// en circulation ; le cron la traite dans les 5 minutes (pré-attribution si le
// conducteur a accepté et confirmé sa présence, sinon matching auto).
app.post("/:id/reopen", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const id = c.req.param("id");
    const { data: ride, error } = await sbAdmin()
      .from("scheduled_rides").select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!ride) return c.json({ success: false, error: "Réservation introuvable" }, 404);
    if (ride.status !== "completed") {
      return c.json({ success: false, error: "Seule une réservation clôturée peut être rouverte" }, 409);
    }

    // Heure locale Kinshasa (UTC+1) : on refuse de rouvrir une date passée.
    const offsetMin = parseInt(Deno.env.get("BUSINESS_UTC_OFFSET_MINUTES") || "60");
    const todayKin = new Date(Date.now() + offsetMin * 60000).toISOString().slice(0, 10);
    const rideDate = String(ride.scheduled_date || "").slice(0, 10);
    if (rideDate && rideDate < todayKin) {
      return c.json({
        success: false,
        error: `Réservation du ${rideDate} : trop ancienne pour être rouverte. Créez une nouvelle réservation.`,
      }, 409);
    }

    // Anti-doublon : on refuse seulement si la course liée est encore ACTIVE.
    // Si elle a été annulée (auto_expired, annulation chauffeur/passager…),
    // on autorise la réouverture et on supprime l'index pour permettre la
    // création d'une nouvelle course.
    const indexedRideId = await kvGet(`scheduled_ride:${id}`);
    if (indexedRideId) {
      const linkedRide = await kvGet(`ride:${indexedRideId}`);
      const linkedStatus = linkedRide?.status;
      if (linkedRide && linkedStatus !== "cancelled") {
        return c.json({
          success: false,
          error: "Une course est déjà active pour cette réservation — aucune action nécessaire.",
        }, 409);
      }
      await kvDel(`scheduled_ride:${id}`);
    }

    const nextStatus = ride.deposit_received ? "confirmed" : "scheduled";
    const { error: updErr } = await sbAdmin()
      .from("scheduled_rides")
      .update({ status: nextStatus, reminder_sent_at: null })
      .eq("id", id);
    if (updErr) throw new Error(updErr.message);

    console.log(`♻️ [RESERVATIONS/REOPEN] ${id} → ${nextStatus} (${rideDate} ${ride.scheduled_time})`);
    return c.json({
      success: true,
      status: nextStatus,
      message: "Réservation rouverte. La course sera créée automatiquement dans les 5 minutes ; vous pouvez aussi cliquer « Créer maintenant ».",
    });
  } catch (error) {
    console.error("❌ [RESERVATIONS/REOPEN] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── GET /driver/:driverId — Réservations attribuées (service-role) ──────────
// ?history=1 → tout l'historique (tous statuts, plus récentes d'abord)
app.get("/driver/:driverId", async (c) => {
  try {
    const driverId = c.req.param("driverId");
    const auth = await requireOwnerOrAdmin(c, driverId);
    if (!auth.ok) return auth.response;

    const history = c.req.query("history") === "1";
    let q = sbAdmin().from("scheduled_rides").select("*").eq("driver_id", driverId);
    if (history) {
      q = q.order("scheduled_date", { ascending: false }).order("scheduled_time", { ascending: false }).limit(100);
    } else {
      q = q
        .in("status", ["scheduled", "confirmed"])
        .in("driver_status", ["proposed", "accepted"])
        .order("scheduled_date", { ascending: true })
        .order("scheduled_time", { ascending: true });
    }
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return c.json({ success: true, rides: data || [] });
  } catch (error) {
    console.error("❌ [RESERVATIONS/DRIVER] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── POST /:id/driver-status — Accepter / refuser (vérifie l'attribution) ─────
app.post("/:id/driver-status", async (c) => {
  try {
    const id = c.req.param("id");
    const { driverId, status } = await c.req.json().catch(() => ({}));
    if (!driverId || (status !== "accepted" && status !== "declined")) {
      return c.json({ success: false, error: "Paramètres invalides" }, 400);
    }
    const { data: ride, error: rideErr } = await sbAdmin()
      .from("scheduled_rides").select("id,driver_id,driver_status").eq("id", id).maybeSingle();
    if (rideErr || !ride) {
      return c.json({ success: false, error: "Réservation introuvable" }, 404);
    }
    // 🔒 Seul le conducteur assigné (ou un admin) peut répondre.
    const auth = await requireOwnerOrAdmin(c, ride.driver_id);
    if (!auth.ok) return auth.response;
    if (ride.driver_id !== driverId) {
      return c.json({ success: false, error: "Cette course ne vous est pas attribuée" }, 403);
    }
    if (ride.driver_status !== "proposed") {
      return c.json({ success: false, error: "Réservation déjà traitée" }, 400);
    }
    const { error: updErr } = await sbAdmin()
      .from("scheduled_rides").update({ driver_status: status }).eq("id", id);
    if (updErr) throw new Error(updErr.message);
    console.log(`📅 [RESERVATIONS/DRIVER-STATUS] ${id} → ${status} par ${driverId}`);
    return c.json({ success: true });
  } catch (error) {
    console.error("❌ [RESERVATIONS/DRIVER-STATUS] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /:id/presence — Le conducteur confirme sa présence ──────────────────
app.post("/:id/presence", async (c) => {
  try {
    const id = c.req.param("id");
    const { driverId } = await c.req.json().catch(() => ({}));
    if (!driverId) return c.json({ success: false, error: "driverId requis" }, 400);

    const { data: ride, error } = await sbAdmin()
      .from("scheduled_rides").select("id,driver_id,driver_status,status").eq("id", id).maybeSingle();
    if (error || !ride) {
      return c.json({ success: false, error: "Réservation introuvable" }, 404);
    }
    // 🔒 Seul le conducteur assigné (ou un admin) peut confirmer sa présence.
    const auth = await requireOwnerOrAdmin(c, ride.driver_id);
    if (!auth.ok) return auth.response;
    if (ride.driver_id !== driverId) {
      return c.json({ success: false, error: "Cette course ne vous est pas attribuée" }, 403);
    }
    if (ride.driver_status !== "proposed" && ride.driver_status !== "accepted") {
      return c.json({ success: false, error: "Réservation déjà traitée" }, 400);
    }

    const { error: updErr } = await sbAdmin()
      .from("scheduled_rides")
      .update({ presence_confirmed: true, presence_confirmed_at: new Date().toISOString() })
      .eq("id", id);
    if (updErr) throw new Error(updErr.message);

    console.log(`✅ [RESERVATIONS/PRESENCE] ${id} — présence confirmée par ${driverId}`);
    return c.json({ success: true });
  } catch (error) {
    console.error("❌ [RESERVATIONS/PRESENCE] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /:id/confirm-deposit — L'admin confirme la réception de l'acompte ───
// C'est SEULEMENT après cette confirmation que le passager reçoit
// la notification « réservation prise en compte » (push + cloche).
// Body : { method?: 'cash' | 'mobile_money' | 'card' | 'wallet' }
app.post("/:id/confirm-deposit", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const id = c.req.param("id");
    const { method } = await c.req.json().catch(() => ({}));

    const { data: ride, error } = await sbAdmin()
      .from("scheduled_rides").select("*").eq("id", id).maybeSingle();
    if (error || !ride) {
      return c.json({ success: false, error: "Réservation introuvable" }, 404);
    }
    if (ride.status !== "scheduled" && ride.status !== "confirmed") {
      return c.json({ success: false, error: "Réservation déjà traitée ou annulée" }, 400);
    }
    if (!ride.estimated_price || ride.estimated_price <= 0) {
      return c.json({ success: false, error: "Aucun acompte requis (sur devis)" }, 400);
    }
    if (ride.deposit_received) {
      return c.json({ success: false, error: "Acompte déjà confirmé" }, 400);
    }

    const { error: updErr } = await sbAdmin()
      .from("scheduled_rides")
      .update({
        deposit_received: true,
        deposit_method: method || ride.deposit_method || "cash",
        deposit_received_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (updErr) throw new Error(updErr.message);

    // Notification « prise en compte » : push + cloche persistante
    const { title, message } = confirmationMessage(ride);
    let pushSent = false;
    if (isFirebaseAdminConfigured()) {
      const token = await kvGet(`fcm_token_${ride.user_id}`);
      if (token) {
        const r = await sendFCMNotification(token, {
          title,
          body: `Votre réservation du ${fmtDateFR(ride.scheduled_date)} à ${fmtTimeFR(ride.scheduled_time)} est confirmée. Acompte reçu.`,
          data: { type: "reservation_confirmed", reservationId: id },
        });
        pushSent = !!r.success;
      }
    }
    let notification = null;
    try {
      notification = await storeUserNotif(ride.user_id, title, message, "created", id);
    } catch (e) { console.warn("Store confirmation notif:", e); }

    console.log(`💰 [RESERVATIONS/CONFIRM-DEPOSIT] ${id} — acompte confirmé (push=${pushSent})`);
    return c.json({ success: true, pushSent, notification });
  } catch (error) {
    console.error("❌ [RESERVATIONS/CONFIRM-DEPOSIT] Erreur:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

// ─── POST /notify-created — Accusé de confirmation après enregistrement réel ─
// À appeler UNIQUEMENT après insertion réussie en base (le message affirme
// que la réservation est enregistrée). Persiste l'accusé pour la cloche.
app.post("/notify-created", async (c) => {
  try {
    const { rideId } = await c.req.json().catch(() => ({}));
    if (!rideId) return c.json({ success: false, error: "rideId requis" }, 400);

    const { data: ride, error } = await sbAdmin()
      .from("scheduled_rides").select("*").eq("id", rideId).maybeSingle();
    if (error || !ride) {
      return c.json({ success: false, error: "Réservation introuvable — non enregistrée" }, 404);
    }

    // 🔒 Accusé de réservation : propriétaire ou admin uniquement.
    const auth = await requireOwnerOrAdmin(c, ride.user_id);
    if (!auth.ok) return auth.response;

    const quota = await consumeRateLimit("reservation_notify_hour", String(auth.user.id), 20, 3600 * 1000);
    if (!quota.allowed) {
      return c.json({ success: false, error: "Trop de notifications de réservation. Réessayez plus tard." }, 429);
    }

    const { title, message } = confirmationMessage(ride);
    const notif = await storeUserNotif(ride.user_id, title, message, "created", rideId);
    console.log(`📅 [RESERVATIONS/NOTIFY-CREATED] ${rideId} → accusé persisté`);
    return c.json({ success: true, notification: notif });
  } catch (error) {
    console.error("❌ [RESERVATIONS/NOTIFY-CREATED] Erreur:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── GET /mine/:userId — Accusés du passager (cloche uniforme) ───────────────
app.get("/mine/:userId", async (c) => {
  try {
    const userId = c.req.param("userId");
    const auth = await requireOwnerOrAdmin(c, userId);
    if (!auth.ok) return auth.response;

    const notifications = await getUserNotifs(userId);
    const limit = Math.min(Math.max(Number(c.req.query("limit")) || 100, 1), 500);
    const offset = Math.max(Number(c.req.query("offset")) || 0, 0);
    const page = notifications.slice(offset, offset + limit);
    return c.json({
      success: true,
      notifications: page,
      total: notifications.length,
      limit,
      offset,
      hasMore: offset + page.length < notifications.length,
    });
  } catch (error) {
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

export default app;
