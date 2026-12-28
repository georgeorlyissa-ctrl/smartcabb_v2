/**
 * 💬 ROUTES WHATSAPP CLOUD API — SMARTCABB
 * GET  /whatsapp/webhook — vérification Meta (hub.mode / hub.verify_token / hub.challenge)
 * POST /whatsapp/webhook — statuts de livraison (signature X-Hub-Signature-256)
 * GET  /whatsapp/config  — diagnostic fournisseur OTP WhatsApp (app/admin)
 * @version 1.0.0
 */

import { Hono } from "npm:hono";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  getMetaWhatsAppMessageRecord,
  metaWebhookTokenMatches,
  metaWhatsAppAppSecret,
  metaWhatsAppConfigured,
  metaWhatsAppDiagnostics,
  metaWhatsAppPhoneNumberId,
  metaWhatsAppWebhookVerifyToken,
  setMetaWhatsAppMessageRecord,
  setMetaWhatsAppStatusAudit,
  verifyMetaWhatsAppSignature,
} from "./meta-whatsapp-core.ts";
import { ejSmsConfigured, ejSmsDiagnostics } from "./ej-sms-core.ts";
import { whatsAppOtpProviderMode } from "./otp-core.ts";

const app = new Hono();

// ─── Garde d'authentification (comme /sms/config) ────────────────────────────

function serviceClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  );
}

function bearerToken(c: any): string {
  const header = c.req.header("Authorization") || c.req.header("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(String(header).trim());
  return match ? match[1].trim() : "";
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function requireAppOrUser(
  c: any,
): Promise<{ ok: true; isAdmin: boolean } | { ok: false; response: Response }> {
  const token = bearerToken(c);
  if (!token) {
    return { ok: false, response: c.json({ success: false, error: "Authentification requise" }, 401) };
  }
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (anon && safeEqual(token, anon)) return { ok: true, isAdmin: false };

  try {
    const { data, error } = await serviceClient().auth.getUser(token);
    if (error || !data?.user) {
      return { ok: false, response: c.json({ success: false, error: "Session invalide ou expirée" }, 401) };
    }
    const role = data.user.user_metadata?.role || data.user.app_metadata?.role || "passenger";
    return { ok: true, isAdmin: role === "admin" };
  } catch (e) {
    console.error("❌ [WHATSAPP/CONFIG] Erreur vérification jeton:", e instanceof Error ? e.message : e);
    return { ok: false, response: c.json({ success: false, error: "Session invalide ou expirée" }, 401) };
  }
}

// ─── GET /webhook — vérification Meta ────────────────────────────────────────

app.get("/webhook", (c) => {
  const mode = c.req.query("hub.mode") || "";
  const token = c.req.query("hub.verify_token") || "";
  const challenge = c.req.query("hub.challenge") || "";

  if (mode === "subscribe" && metaWebhookTokenMatches(token)) {
    if (!challenge) {
      return c.json({ success: false, error: "hub.challenge manquant" }, 400);
    }
    return c.text(challenge, 200);
  }

  console.warn("⚠️ [WHATSAPP/WEBHOOK] Vérification refusée (mode ou verify_token invalide)");
  return c.json({ success: false, error: "Vérification refusée" }, 403);
});

// ─── POST /webhook — statuts de livraison ────────────────────────────────────

function normalizeMetaStatus(raw: unknown): string {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "sent") return "SENT";
  if (value === "delivered") return "DELIVERED";
  if (value === "read") return "READ";
  if (value === "failed") return "FAILED";
  if (value === "deleted") return "DELETED";
  if (value === "warning") return "WARNING";
  return value ? value.toUpperCase() : "UNKNOWN";
}

function sanitizeErrors(errors: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(errors)) return [];
  return errors.map((entry: any) => ({
    code: entry?.code ?? null,
    title: entry?.title ?? null,
    message: entry?.message ?? null,
    details: entry?.error_data?.details ?? null,
  }));
}

app.post("/webhook", async (c) => {
  let rawBody = "";

  try {
    // ⚠️ Le HMAC se calcule sur le corps BRUT, avant toute re-sérialisation JSON.
    rawBody = await c.req.text();

    const signature =
      c.req.header("X-Hub-Signature-256") ||
      c.req.header("x-hub-signature-256") ||
      null;

    if (!metaWhatsAppAppSecret()) {
      console.warn("⚠️ [WHATSAPP/WEBHOOK] META_WHATSAPP_APP_SECRET absent : webhook refusé");
      return c.json({ success: false, error: "Webhook non configuré" }, 401);
    }

    const valid = await verifyMetaWhatsAppSignature(rawBody, signature);
    if (!valid) {
      console.warn("⚠️ [WHATSAPP/WEBHOOK] Signature X-Hub-Signature-256 invalide");
      return c.json({ success: false, error: "Signature invalide" }, 401);
    }

    let payload: any = null;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return c.json({ success: false, error: "JSON invalide" }, 400);
    }

    if (String(payload?.object || "") !== "whatsapp_business_account") {
      return c.json({ success: true, processed: 0 });
    }

    const configuredPhoneId = metaWhatsAppPhoneNumberId();
    const entries = Array.isArray(payload?.entry) ? payload.entry : [];
    let processed = 0;

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      for (const change of changes) {
        if (change?.field !== "messages") continue;
        const value = change?.value || {};
        const metadataPhoneId = String(value?.metadata?.phone_number_id || "");
        if (configuredPhoneId && metadataPhoneId && metadataPhoneId !== configuredPhoneId) {
          continue;
        }

        if (Array.isArray(value?.messages) && value.messages.length > 0) {
          // Canal OTP sortant uniquement : on ne journalise jamais le contenu entrant.
          console.log(
            `ℹ️ [WHATSAPP/WEBHOOK] ${value.messages.length} message(s) entrant(s) ignoré(s)`,
          );
        }

        const statuses = Array.isArray(value?.statuses) ? value.statuses : [];
        for (const st of statuses) {
          const messageId = String(st?.id || "");
          if (!messageId) continue;

          const status = normalizeMetaStatus(st?.status);
          const timestamp = Number(st?.timestamp) || 0;
          const recipientId = st?.recipient_id ? String(st.recipient_id) : "";
          const errors = sanitizeErrors(st?.errors);
          const now = new Date().toISOString();

          const existing = await getMetaWhatsAppMessageRecord(messageId).catch(() => null);

          if (existing) {
            const previousTs = Number(existing.last_timestamp) || 0;
            // Les webhooks peuvent arriver dans le désordre ou être réessayés.
            if (timestamp && previousTs && timestamp < previousTs) {
              continue;
            }

            const updated: Record<string, any> = {
              ...existing,
              status,
              recipient_id: recipientId || existing.recipient_id || null,
              last_timestamp: timestamp || previousTs,
              updated_at: now,
              dlr: {
                status: String(st?.status || ""),
                timestamp,
                recipient_id: recipientId,
                errors,
              },
            };
            if (status === "DELIVERED" && !existing.delivered_at) updated.delivered_at = now;
            if (status === "READ" && !existing.read_at) updated.read_at = now;
            if (status === "FAILED") {
              updated.failed_at = existing.failed_at || now;
              updated.last_error = errors[0] || null;
            }

            await setMetaWhatsAppMessageRecord(messageId, updated).catch((e) =>
              console.error(
                "❌ [WHATSAPP/WEBHOOK] Mise à jour statut:",
                e instanceof Error ? e.message : e,
              )
            );
          } else {
            // Statut reçu sans enregistrement local (ex. message antérieur) : trace d'audit.
            await setMetaWhatsAppStatusAudit(messageId, {
              message_id: messageId,
              status,
              recipient_id: recipientId,
              timestamp,
              errors,
              received_at: now,
            }).catch((e) =>
              console.error(
                "❌ [WHATSAPP/WEBHOOK] Écriture audit:",
                e instanceof Error ? e.message : e,
              )
            );
          }

          processed += 1;
          const err0 = errors[0];
          if (status === "FAILED") {
            console.warn(
              `⚠️ [WHATSAPP/WEBHOOK] failed → ${messageId} (${recipientId || "n/a"})`,
              err0?.code ?? "",
              err0?.title ?? "",
              err0?.details ?? "",
            );
          } else {
            console.log(`✅ [WHATSAPP/WEBHOOK] ${status.toLowerCase()} → ${messageId} (${recipientId || "n/a"})`);
          }
        }
      }
    }

    // Réponse 200 rapide (< 10 s), sinon Meta réessaie pendant 36 h.
    return c.json({ success: true, processed });
  } catch (error) {
    console.error("❌ [WHATSAPP/WEBHOOK] Erreur:", error instanceof Error ? error.message : error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

// ─── GET /config — diagnostic fournisseur OTP WhatsApp ───────────────────────

app.get("/config", async (c) => {
  try {
    const auth = await requireAppOrUser(c);
    if (!auth.ok) return auth.response;

    const mode = whatsAppOtpProviderMode();
    const metaConfigured = metaWhatsAppConfigured();
    const ejsmsConfigured = ejSmsConfigured();
    const disabled = ["disabled", "none", "off", "false", "0"].includes(mode);
    const activeProvider = disabled
      ? null
      : mode === "meta"
        ? (metaConfigured ? "meta" : null)
        : mode === "ejsms"
          ? (ejsmsConfigured ? "ejsms" : null)
          : (metaConfigured ? "meta" : (ejsmsConfigured ? "ejsms" : null));

    const payload: Record<string, any> = {
      provider: activeProvider || "disabled",
      mode,
      whatsappConfigured: Boolean(activeProvider),
      metaConfigured,
      ejsmsConfigured,
      webhookConfigured: Boolean(metaWhatsAppAppSecret() && metaWhatsAppWebhookVerifyToken()),
    };

    // Détail de configuration réservé aux administrateurs (jamais de secret).
    if (auth.isAdmin) {
      payload.diagnostics = {
        meta: metaWhatsAppDiagnostics(),
        ejsms: ejSmsDiagnostics(),
      };
    }

    return c.json(payload);
  } catch (error) {
    console.error("❌ [WHATSAPP/CONFIG] Erreur:", error instanceof Error ? error.message : error);
    return c.json({
      provider: "disabled",
      whatsappConfigured: false,
      metaConfigured: metaWhatsAppConfigured(),
      ejsmsConfigured: ejSmsConfigured(),
    }, 200);
  }
});

export default app;
