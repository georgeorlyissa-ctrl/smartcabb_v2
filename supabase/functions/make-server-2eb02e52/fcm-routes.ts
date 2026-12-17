import { Hono } from "npm:hono";
import { createClient } from "npm:@supabase/supabase-js@2";
import { sendFCMNotification, isFirebaseAdminConfigured } from './firebase-admin.ts';
import { isApnsConfigured } from './apns-sender.ts';
import { requireAdmin, requireUser, roleOf } from './auth-guard.ts';
import {
  isPlaceholderDriverRecord,
  loadDriversLite,
  readKvStrict,
  rebuildDriverRecord,
} from './driver-records.ts';

const app = new Hono();

// ─── Table KV & helpers inlinés ──────────────────────────────────────────────
const KV_TABLE = "kv_store_2eb02e52";
function kvClient() {
  return createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
}
async function kvGet(key: string): Promise<any> {
  try { const { data } = await kvClient().from(KV_TABLE).select("value").eq("key", key).maybeSingle(); return data?.value ?? null; } catch { return null; }
}
async function kvSet(key: string, value: any): Promise<void> {
  try { const { error } = await kvClient().from(KV_TABLE).upsert({ key, value }); if (error) throw new Error(error.message); } catch (e) { console.error("KV set error:", e); throw e; }
}
async function kvDel(key: string): Promise<void> {
  try { await kvClient().from(KV_TABLE).delete().eq("key", key); } catch (e) { console.error("KV del error:", e); }
}
async function kvGetByPrefix(prefix: string): Promise<any[]> {
  try { const { data } = await kvClient().from(KV_TABLE).select("key, value").like("key", prefix + "%"); return data?.map((d: any) => d.value) ?? []; } catch { return []; }
}

// Compatibilité avec l'ancien import kv.*
const kv = { get: kvGet, set: kvSet, del: kvDel, getByPrefix: kvGetByPrefix };

/**
 * 💾 Sauvegarder le token FCM d'un utilisateur
 * POST /fcm/save-token
 */
app.post("/save-token", async (c) => {
  try {
    const auth = await requireUser(c);
    if (!auth.ok) return auth.response;

    const { userId, token } = await c.req.json().catch(() => ({}));

    if (!userId || !token) {
      return c.json({ success: false, error: "userId et token requis" }, 400);
    }
    if (roleOf(auth.user) !== "admin" && String(auth.user.id) !== String(userId)) {
      return c.json({ success: false, error: "Accès non autorisé" }, 403);
    }

    console.log(`💾 Sauvegarde token FCM pour ${userId}:`, token.substring(0, 20) + '...');

    // Sauvegarder dans KV store
    await kv.set(`fcm_token_${userId}`, token);
    await kv.set(`fcm_user_${userId}`, {
      userId,
      token,
      updatedAt: new Date().toISOString(),
      platform: 'web'
    });

    console.log(`✅ Token FCM sauvegardé pour ${userId}`);

    return c.json({ 
      success: true, 
      message: 'Token FCM sauvegardé avec succès',
      userId 
    });
  } catch (error) {
    console.error("❌ Erreur sauvegarde token FCM:", error);
    return c.json({ 
      success: false, 
      error: error instanceof Error ? error.message : "Erreur serveur" 
    }, 500);
  }
});

/**
 * 💾 Enregistrer le token FCM d'un conducteur
 * POST /fcm/register-driver-token
 */
app.post("/register-driver-token", async (c) => {
  try {
    const auth = await requireUser(c);
    if (!auth.ok) return auth.response;

    const { driverId, fcmToken, platform, appVersion } = await c.req.json().catch(() => ({}));

    if (!driverId || !fcmToken) {
      return c.json({ success: false, error: "driverId et fcmToken requis" }, 400);
    }
    if (roleOf(auth.user) !== "admin" && String(auth.user.id) !== String(driverId)) {
      return c.json({ success: false, error: "Accès non autorisé" }, 403);
    }

    console.log(`🚗 Enregistrement token FCM pour conducteur ${driverId} (${platform || 'web'} ${appVersion || ''}):`, fcmToken.substring(0, 20) + '...');

    // Récupérer les données actuelles du driver.
    // Lecture STRICTE : une lecture en échec ne doit pas passer pour une fiche
    // absente. Avant, le code créait alors une coquille `status: 'pending'`
    // écrite PAR-DESSUS la vraie fiche → conducteur bloqué hors ligne (403
    // « compte non approuvé ») et recherche passager vide.
    const driverKey = `driver:${driverId}`;
    let driver: any;
    try {
      driver = await readKvStrict(driverKey);
    } catch (e) {
      console.error(`❌ [FCM] Lecture de ${driverKey} impossible:`, e);
      return c.json({ success: false, error: "Service momentanément indisponible", retry: true }, 503);
    }

    // Fiche absente ou réduite à une coquille : reconstruction depuis le
    // profil, Supabase Auth et l'historique des courses.
    if (!driver || isPlaceholderDriverRecord(driver)) {
      const rebuilt = await rebuildDriverRecord(driverId);
      if (rebuilt) driver = rebuilt;
    }

    if (!driver) {
      // Compte inconnu : on conserve le token mais on ne fabrique AUCUNE fiche.
      console.error(`❌ Conducteur ${driverId} non trouvé dans KV store (aucune fiche créée)`);
      await kv.set(`fcm_token_${driverId}`, fcmToken);
      return c.json({ success: false, error: "Conducteur non trouvé" }, 404);
    }

    // ── Normalisation du vehicleCategory (tous les formats possibles) ──────────
    const vehicleCategory =
      driver?.vehicleCategory ||
      driver?.vehicle_category ||
      driver?.vehicle_type ||
      driver?.vehicleType ||
      driver?.vehicle?.category ||
      driver?.vehicle?.type ||
      null;

    // ── Déterminer le vrai statut "en ligne" (gère ancien format status='online') ──
    const hadOldOnlineStatus = driver?.status === 'online';
    const hadOldOfflineStatus = driver?.status === 'offline';
    const isOldFormat = hadOldOnlineStatus || hadOldOfflineStatus;

    // Préserver l'état en ligne actuel ou déduire depuis l'ancien format
    const currentIsOnline = isOldFormat
      ? hadOldOnlineStatus
      : (driver?.isOnline === true || driver?.is_online === true);

    // Ne pas rendre "disponible" un chauffeur deja en course
    const activeRideId = driver?.activeRideId || driver?.active_ride_id ||
      driver?.currentRideId || driver?.current_ride_id || null;
    const currentIsAvailable = currentIsOnline && !activeRideId;

    // ── Normaliser le statut d'approbation ─────────────────────────────────────
    const approvalStatus = (
      driver?.status === 'approved' ||
      driver?.isApproved === true ||
      isOldFormat  // ancien format = approuvé implicitement
    ) ? 'approved' : (driver?.status || 'pending');

    const isApproved = approvalStatus === 'approved';

    const now = new Date().toISOString();

    // ── Construire le record normalisé ─────────────────────────────────────────
    const updatedDriver = {
      ...(driver || {}),
      id: driverId,
      // FCM
      fcmToken,
      fcmTokenUpdatedAt: now,
      // 🔎 Diagnostic : 'native' = token obtenu par le plugin Capacitor
      // (absent ou 'web' = ancien FCM navigateur, qui ne réveille pas l'APK).
      ...(platform ? { fcmPlatform: platform } : {}),
      ...(appVersion ? { fcmAppVersion: appVersion } : {}),
      // ✅ vehicleCategory normalisé dans tous les formats
      ...(vehicleCategory ? {
        vehicleCategory,
        vehicle_category: vehicleCategory,
        vehicle_type: vehicleCategory,
        vehicle: {
          ...(driver?.vehicle || {}),
          category: vehicleCategory,
        },
      } : {}),
      // ✅ Statut en ligne — booléens cohérents
      isOnline: currentIsOnline,
      is_online: currentIsOnline,
      is_available: currentIsAvailable,
      available: currentIsAvailable,
      ...(activeRideId ? { activeRideId } : {}),
      // ✅ Approbation normalisée ('online'/'offline' → 'approved')
      status: approvalStatus,
      isApproved,
      is_approved: isApproved,
      // Timestamp de connexion
      lastSeenAt: now,
      updated_at: now,
    };

    await kv.set(driverKey, updatedDriver);

    // ── 1 appareil = 1 chauffeur : retirer ce token des autres fiches ──────────
    // Sinon un meme telephone "possede" plusieurs chauffeurs et les
    // notifications partent vers la mauvaise personne.
    try {
      // Lecture allégée (id + token seulement) ; la fiche complète n'est relue
      // que pour les rares conducteurs qui partagent ce token.
      const drivers = await loadDriversLite();
      for (const other of drivers) {
        if (!other?.id || other.id === driverId) continue;
        if (other.fcmToken !== fcmToken) continue;
        const full = await kv.get(`driver:${other.id}`);
        if (!full) continue;
        await kv.set(`driver:${other.id}`, { ...full, fcmToken: null, fcmTokenUpdatedAt: null });
        console.log(`[FCM] Token partage retire du chauffeur ${other.id} (appartient a ${driverId})`);
      }
    } catch (e) {
      console.warn("[FCM] Nettoyage token partage echoue:", e);
    }

    // Sync profil si existant
    const profile = await kv.get(`profile:${driverId}`);
    if (profile) {
      await kv.set(`profile:${driverId}`, {
        ...profile,
        fcmToken,
        fcmTokenUpdatedAt: now,
        ...(vehicleCategory ? { vehicleCategory, vehicle_category: vehicleCategory } : {}),
        isOnline: currentIsOnline,
        is_online: currentIsOnline,
        is_available: currentIsAvailable,
        available: currentIsAvailable,
        status: approvalStatus,
        isApproved,
        lastSeenAt: now,
        updated_at: now,
      });
    }

    // Copie directe du token pour accès rapide
    await kv.set(`fcm_token_${driverId}`, fcmToken);

    console.log(`✅ Token FCM + normalisation pour conducteur ${driverId} | isOnline=${currentIsOnline} | vehicleCategory=${vehicleCategory} | status=${approvalStatus}`);

    return c.json({
      success: true,
      message: 'Token FCM enregistré avec succès',
      driverId,
      normalized: {
        vehicleCategory,
        isOnline: currentIsOnline,
        status: approvalStatus,
        isApproved,
      },
    });
  } catch (error) {
    console.error("❌ Erreur enregistrement token FCM conducteur:", error);
    return c.json({
      success: false,
      error: error instanceof Error ? error.message : "Erreur serveur"
    }, 500);
  }
});

/**
 * 💾 Enregistrer le token FCM d'un passager
 * POST /fcm/register-passenger-token
 */
app.post("/register-passenger-token", async (c) => {
  try {
    const auth = await requireUser(c);
    if (!auth.ok) return auth.response;

    const { passengerId, fcmToken, platform, appVersion } = await c.req.json().catch(() => ({}));

    if (!passengerId || !fcmToken) {
      return c.json({ success: false, error: "passengerId et fcmToken requis" }, 400);
    }
    if (roleOf(auth.user) !== "admin" && String(auth.user.id) !== String(passengerId)) {
      return c.json({ success: false, error: "Accès non autorisé" }, 403);
    }

    console.log(`🧑 Enregistrement token FCM pour passager ${passengerId}:`, fcmToken.substring(0, 20) + '...');

    // Récupérer les données actuelles du passager
    const passengerKey = `passenger:${passengerId}`;
    const passenger = await kv.get(passengerKey);
    
    if (!passenger) {
      console.error(`❌ Passager ${passengerId} non trouvé dans KV store`);
      // On sauvegarde quand même le token
    }

    // Mettre à jour les données du passager avec le token FCM
    const updatedPassenger = {
      ...(passenger || {}),
      id: passengerId,
      fcmToken,
      fcmTokenUpdatedAt: new Date().toISOString(),
      ...(platform ? { fcmPlatform: platform } : {}),
      ...(appVersion ? { fcmAppVersion: appVersion } : {}),
    };

    await kv.set(passengerKey, updatedPassenger);

    // Sauvegarder aussi une copie directe du token pour accès rapide
    await kv.set(`fcm_token_${passengerId}`, fcmToken);
    
    console.log(`✅ Token FCM enregistré pour passager ${passengerId}`);

    return c.json({ 
      success: true, 
      message: 'Token FCM enregistré avec succès',
      passengerId 
    });
  } catch (error) {
    console.error("❌ Erreur enregistrement token FCM passager:", error);
    return c.json({ 
      success: false, 
      error: error instanceof Error ? error.message : "Erreur serveur" 
    }, 500);
  }
});

/**
 * 📤 Récupérer le token FCM d'un utilisateur
 * GET /fcm/get-token/:userId
 */
app.get("/get-token/:userId", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const userId = c.req.param('userId');

    if (!userId) {
      return c.json({ success: false, error: "userId requis" }, 400);
    }

    const token = await kv.get(`fcm_token_${userId}`);

    if (!token) {
      return c.json({ success: false, error: "Token non trouvé" }, 404);
    }

    return c.json({ 
      success: true, 
      token,
      userId 
    });
  } catch (error) {
    console.error("❌ Erreur récupération token FCM:", error);
    return c.json({ 
      success: false, 
      error: error instanceof Error ? error.message : "Erreur serveur" 
    }, 500);
  }
});

/**
 * 🧪 Tester l'envoi d'une notification FCM
 * POST /fcm/test-notification
 */
app.post("/test-notification", async (c) => {
  try {
    const auth = await requireUser(c);
    if (!auth.ok) return auth.response;

    const { userId } = await c.req.json().catch(() => ({}));

    if (!userId) {
      return c.json({ success: false, error: "userId requis" }, 400);
    }
    if (roleOf(auth.user) !== "admin" && String(auth.user.id) !== String(userId)) {
      return c.json({ success: false, error: "Accès non autorisé" }, 403);
    }

    console.log(`🧪 Test notification FCM pour ${userId}`);

    // Vérifier la config Firebase
    if (!isFirebaseAdminConfigured()) {
      console.error('❌ Firebase Admin non configuré');
      return c.json({ 
        success: false, 
        error: 'Firebase non configuré - Vérifiez FIREBASE_PROJECT_ID et FIREBASE_SERVICE_ACCOUNT_JSON' 
      }, 403);
    }

    // Récupérer le token de l'utilisateur
    const token = await kv.get(`fcm_token_${userId}`);

    if (!token) {
      console.error(`❌ Token FCM non trouvé pour ${userId}`);
      return c.json({ 
        success: false, 
        error: 'Token FCM non trouvé pour cet utilisateur. Assurez-vous d\'avoir autorisé les notifications.' 
      }, 404);
    }

    console.log(`📱 Envoi notification test au token:`, token.substring(0, 20) + '...');

    // Envoyer la notification de test
    const result = await sendFCMNotification(token, {
      title: '🧪 Test SmartCabb',
      body: 'Vos notifications push fonctionnent correctement ! 🎉',
      data: {
        type: 'test',
        userId,
        timestamp: new Date().toISOString()
      }
    });

    if (result.success) {
      console.log(`✅ Notification test envoyée à ${userId}:`, result.messageId);
      return c.json({ 
        success: true, 
        message: 'Notification envoyée avec succès',
        messageId: result.messageId,
        userId 
      });
    } else {
      console.error(`❌ Échec envoi notification à ${userId}:`, result.error);
      return c.json({ 
        success: false, 
        error: result.error || 'Erreur inconnue lors de l\'envoi' 
      }, 500);
    }
  } catch (error) {
    console.error("❌ Erreur test notification FCM:", error);
    return c.json({ 
      success: false, 
      error: error instanceof Error ? error.message : "Erreur serveur" 
    }, 500);
  }
});

/**
 * 📨 Envoyer une notification personnalisée
 * POST /fcm/send
 */
app.post("/send", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const { userId, title, body, data } = await c.req.json().catch(() => ({}));

    if (!userId || !title || !body) {
      return c.json({ success: false, error: "userId, title et body requis" }, 400);
    }

    // Vérifier la config Firebase
    if (!isFirebaseAdminConfigured()) {
      return c.json({ 
        success: false, 
        error: 'Firebase non configuré' 
      }, 500);
    }

    // Récupérer le token
    const token = await kv.get(`fcm_token_${userId}`);

    if (!token) {
      return c.json({ 
        success: false, 
        error: 'Token FCM non trouvé' 
      }, 404);
    }

    // Envoyer la notification
    const result = await sendFCMNotification(token, {
      title,
      body,
      data: data || {}
    });

    if (result.success) {
      return c.json({ 
        success: true, 
        messageId: result.messageId 
      });
    } else {
      return c.json({ 
        success: false, 
        error: result.error 
      }, 500);
    }
  } catch (error) {
    console.error("❌ Erreur envoi notification FCM:", error);
    return c.json({ 
      success: false, 
      error: error instanceof Error ? error.message : "Erreur serveur" 
    }, 500);
  }
});

/**
 * 📨 Envoyer une notification avec token direct (pour tests)
 * POST /fcm/send-direct
 */
app.post("/send-direct", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const { token, title, body, data } = await c.req.json().catch(() => ({}));

    if (!token || !title || !body) {
      return c.json({ success: false, error: "token, title et body requis" }, 400);
    }

    console.log(`📤 Envoi notification direct au token:`, token.substring(0, 20) + '...');

    // Vérifier la config Firebase
    if (!isFirebaseAdminConfigured()) {
      console.error('❌ Firebase Admin non configuré');
      return c.json({ 
        success: false, 
        error: 'Firebase non configuré - Vérifiez FIREBASE_PROJECT_ID et FIREBASE_SERVICE_ACCOUNT_JSON' 
      }, 403);
    }

    // Envoyer la notification directement
    const result = await sendFCMNotification(token, {
      title,
      body,
      data: data || {}
    });

    if (result.success) {
      console.log(`✅ Notification envoyée avec succès:`, result.messageId);
      return c.json({ 
        success: true, 
        messageId: result.messageId,
        token: token.substring(0, 20) + '...'
      });
    } else {
      console.error(`❌ Échec envoi notification:`, result.error);
      return c.json({ 
        success: false, 
        error: result.error || 'Erreur inconnue lors de l\'envoi' 
      }, 500);
    }
  } catch (error) {
    console.error("❌ Erreur envoi notification direct FCM:", error);
    return c.json({ 
      success: false, 
      error: error instanceof Error ? error.message : "Erreur serveur" 
    }, 500);
  }
});

/**
 * 🔍 Diagnostic FCM serveur
 * GET /fcm/diagnostic
 */
// Ajouter cette route dans fcm-routes.ts (après /diagnostic)

app.get("/status", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const firebaseConfigured = isFirebaseAdminConfigured();
    const apnsConfigured = isApnsConfigured();
    const projectId = Deno.env.get('FIREBASE_PROJECT_ID');
    const hasServiceAccount = !!Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON');

    return c.json({
      success: true,
      status: firebaseConfigured || apnsConfigured ? 'ok' : 'misconfigured',
      firebaseConfigured,
      apnsConfigured,
      projectId: projectId || 'NON CONFIGURÉ',
      hasServiceAccount,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

/**
 * 📢 Diffusion admin vers les apps (bonus, news, infos)
 * POST /fcm/broadcast { title, message, target: 'drivers' | 'passengers' | 'all' }
 * Stocke en boîte de réception (KV notif:) + push FCM aux tokens connus.
 */
app.post("/broadcast", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const { title, message, target } = await c.req.json().catch(() => ({}));

    if (!title || !message) {
      return c.json({ success: false, error: "title et message requis" }, 400);
    }
    if (!['drivers', 'passengers', 'all'].includes(target)) {
      return c.json({ success: false, error: "target doit être drivers, passengers ou all" }, 400);
    }

    const now = new Date().toISOString();
    const notifId = `notif:${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    // 1. Stocker pour la boîte de réception des apps
    await kv.set(notifId, { id: notifId, title, message, target, createdAt: now });

    // 2. Collecter les tokens FCM de la cible
    const tokens: string[] = [];
    if (target === 'drivers' || target === 'all') {
      // Lecture allégée : seul le token FCM est utile (pas les photos base64).
      const drivers = await loadDriversLite();
      for (const d of drivers) {
        if (d?.fcmToken) tokens.push(d.fcmToken);
      }
    }
    if (target === 'passengers' || target === 'all') {
      const passengers = await kv.getByPrefix('passenger:');
      for (const p of passengers) {
        if (p?.fcmToken) tokens.push(p.fcmToken);
      }
    }
    const uniqueTokens = [...new Set(tokens)];

    // 3. Push FCM (best effort, sans bloquer)
    let sent = 0;
    let failed = 0;
    if (isFirebaseAdminConfigured() && uniqueTokens.length > 0) {
      const results = await Promise.allSettled(
        uniqueTokens.map((token) =>
          sendFCMNotification(token, {
            title: `SmartCabb — ${title}`,
            body: message,
            data: { type: 'admin_broadcast', notifId, target },
          })
        )
      );
      for (const r of results) {
        if (r.status === 'fulfilled' && (r.value as any)?.success) sent++;
        else failed++;
      }
    }

    // 4. Historique pour le panel admin
    await kv.set(`broadcast:${notifId}`, {
      id: notifId, title, message, target, createdAt: now,
      tokens: uniqueTokens.length, sent, failed,
    });

    console.log(`📢 Broadcast "${title}" → ${target} : ${sent} envoyés, ${failed} échecs (${uniqueTokens.length} tokens)`);
    return c.json({ success: true, id: notifId, tokens: uniqueTokens.length, sent, failed });
  } catch (error) {
    console.error("❌ Erreur broadcast:", error);
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

/**
 * 📥 Boîte de réception (apps driver/passager)
 * GET /fcm/inbox?target=drivers|passengers — 30 derniers jours
 */
app.get("/inbox", async (c) => {
  try {
    const target = c.req.query("target") || "all";
    const cutoff = Date.now() - 30 * 86400000;
    const all = await kv.getByPrefix("notif:");
    const list = all
      .filter((n: any) => n?.createdAt && new Date(n.createdAt).getTime() >= cutoff)
      .filter((n: any) => target === "all" || n.target === "all" || n.target === target)
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 50)
      .map((n: any) => ({ id: n.id, title: n.title, message: n.message, createdAt: n.createdAt }));
    return c.json({ success: true, notifications: list, count: list.length });
  } catch (error) {
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

/**
 * 📜 Historique des diffusions (panel admin)
 * GET /fcm/broadcasts
 */
app.get("/broadcasts", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const all = await kv.getByPrefix("broadcast:");
    const list = all
      .sort((a: any, b: any) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 50);
    return c.json({ success: true, broadcasts: list, count: list.length });
  } catch (error) {
    return c.json({ success: false, error: error instanceof Error ? error.message : "Erreur serveur" }, 500);
  }
});

export default app;
