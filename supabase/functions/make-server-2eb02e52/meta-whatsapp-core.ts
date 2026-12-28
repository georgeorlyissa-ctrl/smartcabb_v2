/**
 * 💬 META WHATSAPP CLOUD API — OTP (templates AUTHENTICATION) — SMARTCABB
 * ---------------------------------------------------------------------------
 * Client autonome pour l'envoi des codes OTP via WhatsApp Cloud API.
 *
 * Secrets Supabase (aucun secret en dur) :
 *   META_WHATSAPP_ACCESS_TOKEN        (token permanent System User — obligatoire)
 *   META_WHATSAPP_PHONE_NUMBER_ID     (Phone Number ID du numéro WhatsApp — obligatoire)
 *   META_WHATSAPP_APP_SECRET          (App Secret Meta — obligatoire pour le webhook)
 *   META_WHATSAPP_WEBHOOK_VERIFY_TOKEN (token de vérification webhook — obligatoire)
 *   META_WHATSAPP_TEMPLATE_NAME       (optionnel — défaut « smartcabb_otp »)
 *   META_WHATSAPP_TEMPLATE_LANG       (optionnel — défaut « fr »)
 *   META_WHATSAPP_TEMPLATE_HAS_BUTTON (optionnel — défaut « true », bouton Copier le code)
 *   META_WHATSAPP_API_VERSION         (optionnel — défaut « v27.0 »)
 *   META_WHATSAPP_API_BASE            (optionnel — défaut « https://graph.facebook.com »)
 *
 * Rappels Meta :
 *  - Les OTP doivent utiliser un template de catégorie AUTHENTICATION approuvé
 *    (bouton COPY_CODE ou ONE_TAP). Le code est passé 2 fois : body + bouton URL.
 *  - POST /{version}/{phone_number_id}/messages répond 200 avec messages[0].id
 *    (wamid…) ; les statuts réels arrivent ensuite par webhook (sent/delivered/
 *    read/failed), signés en HMAC-SHA256 dans X-Hub-Signature-256.
 *  - Le code OTP n'est jamais journalisé en clair.
 */

import { get as kvGet, set as kvSet } from "./kv-wrapper.ts";

// ─── Constantes ───────────────────────────────────────────────────────────────

const DEFAULT_API_VERSION = "v27.0";
const DEFAULT_API_BASE = "https://graph.facebook.com";
const DEFAULT_TEMPLATE_NAME = "smartcabb_otp";
const DEFAULT_TEMPLATE_LANG = "fr";
const SEND_TIMEOUT_MS = 8000;

const MESSAGE_KEY_PREFIX = "whatsapp_meta_msg:";
const STATUS_AUDIT_KEY_PREFIX = "whatsapp_meta_status:";

// ─── Configuration (jamais de valeur secrète exposée) ────────────────────────

function rawEnv(name: string): string {
  return Deno.env.get(name) || "";
}

function envTrim(name: string): string {
  return rawEnv(name).trim();
}

export function metaWhatsAppAccessToken(): string {
  return envTrim("META_WHATSAPP_ACCESS_TOKEN");
}

export function metaWhatsAppPhoneNumberId(): string {
  return envTrim("META_WHATSAPP_PHONE_NUMBER_ID");
}

export function metaWhatsAppAppSecret(): string {
  return envTrim("META_WHATSAPP_APP_SECRET");
}

export function metaWhatsAppWebhookVerifyToken(): string {
  return envTrim("META_WHATSAPP_WEBHOOK_VERIFY_TOKEN");
}

export function metaWhatsAppApiVersion(): string {
  return envTrim("META_WHATSAPP_API_VERSION") || DEFAULT_API_VERSION;
}

export function metaWhatsAppApiBase(): string {
  return (envTrim("META_WHATSAPP_API_BASE") || DEFAULT_API_BASE).replace(/\/+$/, "");
}

export function metaWhatsAppTemplateName(): string {
  return envTrim("META_WHATSAPP_TEMPLATE_NAME") || DEFAULT_TEMPLATE_NAME;
}

export function metaWhatsAppTemplateLang(): string {
  return envTrim("META_WHATSAPP_TEMPLATE_LANG") || DEFAULT_TEMPLATE_LANG;
}

/** Le template AUTHENTICATION possède-t-il un bouton (COPY_CODE / ONE_TAP) ? */
export function metaWhatsAppTemplateHasButton(): boolean {
  const raw = envTrim("META_WHATSAPP_TEMPLATE_HAS_BUTTON").toLowerCase();
  return !["0", "false", "no", "off", "non"].includes(raw);
}

/** Les 2 secrets d'envoi sont-ils présents ? */
export function metaWhatsAppConfigured(): boolean {
  return Boolean(metaWhatsAppAccessToken() && metaWhatsAppPhoneNumberId());
}

/**
 * Résumé non sensible de la configuration Meta (diagnostic admin).
 * Expose uniquement des booléens / longueurs / formats, jamais les valeurs.
 */
export function metaWhatsAppDiagnostics() {
  const accessTokenRaw = rawEnv("META_WHATSAPP_ACCESS_TOKEN");
  const phoneNumberIdRaw = rawEnv("META_WHATSAPP_PHONE_NUMBER_ID");
  const appSecretRaw = rawEnv("META_WHATSAPP_APP_SECRET");
  const verifyTokenRaw = rawEnv("META_WHATSAPP_WEBHOOK_VERIFY_TOKEN");
  const phoneNumberId = phoneNumberIdRaw.trim();

  return {
    configured: metaWhatsAppConfigured(),
    accessTokenPresent: Boolean(accessTokenRaw.trim()),
    accessTokenLength: accessTokenRaw.trim().length,
    accessTokenHasOuterWhitespace: accessTokenRaw !== accessTokenRaw.trim(),
    phoneNumberIdPresent: Boolean(phoneNumberId),
    phoneNumberIdLength: phoneNumberId.length,
    phoneNumberIdFormatValid: /^\d{5,25}$/.test(phoneNumberId),
    phoneNumberIdHasOuterWhitespace: phoneNumberIdRaw !== phoneNumberId,
    appSecretPresent: Boolean(appSecretRaw.trim()),
    appSecretLength: appSecretRaw.trim().length,
    appSecretHasOuterWhitespace: appSecretRaw !== appSecretRaw.trim(),
    webhookVerifyTokenPresent: Boolean(verifyTokenRaw.trim()),
    webhookVerifyTokenLength: verifyTokenRaw.trim().length,
    templateName: metaWhatsAppTemplateName(),
    templateLang: metaWhatsAppTemplateLang(),
    templateHasButton: metaWhatsAppTemplateHasButton(),
    apiVersion: metaWhatsAppApiVersion(),
    apiBase: metaWhatsAppApiBase(),
  };
}

// ─── Numéro au format Meta (chiffres internationaux sans +) ─────────────────

/**
 * Convertit un numéro vers le format attendu par Meta (ex. 243XXXXXXXXX).
 * Accepte : +243XXXXXXXXX, 243XXXXXXXXX, 00243XXXXXXXXX, 0XXXXXXXXX, XXXXXXXXX,
 * ainsi que les numéros internationaux déjà au format chiffres (8 à 15 chiffres).
 */
export function toMetaPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;

  let digits = String(phone).replace(/\D/g, "");
  if (!digits) return null;

  if (digits.startsWith("00")) digits = digits.slice(2);

  // Formats locaux RDC (mêmes règles que toMsisdn d'EJ SMS)
  if (/^0\d{9}$/.test(digits)) digits = `243${digits.slice(1)}`;
  else if (/^\d{9}$/.test(digits)) digits = `243${digits}`;

  return /^\d{8,15}$/.test(digits) ? digits : null;
}

// ─── Construction du payload template AUTHENTICATION ────────────────────────

export function buildMetaOtpPayload(to: string, code: string) {
  const components: Array<Record<string, unknown>> = [
    {
      type: "body",
      parameters: [{ type: "text", text: code }],
    },
  ];

  if (metaWhatsAppTemplateHasButton()) {
    // Meta attend sub_type « url » même pour un bouton COPY_CODE / ONE_TAP.
    components.push({
      type: "button",
      sub_type: "url",
      index: "0",
      parameters: [{ type: "text", text: code }],
    });
  }

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type: "template",
    template: {
      name: metaWhatsAppTemplateName(),
      language: { code: metaWhatsAppTemplateLang() },
      components,
    },
  };
}

// ─── Envoi d'un OTP ───────────────────────────────────────────────────────────

export interface MetaWhatsAppSendResult {
  ok: boolean;
  status?: number;
  messageId?: string;
  reference?: string;
  statut?: string;
  error?: string;
  errorCode?: number;
  errorSubcode?: number;
  fbtraceId?: string;
}

export async function sendMetaWhatsAppOtp(options: {
  to: string;
  code: string;
  purpose?: string;
}): Promise<MetaWhatsAppSendResult> {
  if (!metaWhatsAppConfigured()) {
    return {
      ok: false,
      error: "Meta WhatsApp non configuré (META_WHATSAPP_ACCESS_TOKEN / META_WHATSAPP_PHONE_NUMBER_ID)",
    };
  }

  const to = toMetaPhone(options.to);
  if (!to) {
    return { ok: false, error: `Numéro invalide pour WhatsApp : ${options.to}` };
  }

  const code = String(options.code ?? "").trim();
  if (!/^[A-Za-z0-9]{1,15}$/.test(code)) {
    return { ok: false, error: "Code OTP invalide (1 à 15 caractères alphanumériques)" };
  }

  const payload = buildMetaOtpPayload(to, code);
  const url = `${metaWhatsAppApiBase()}/${metaWhatsAppApiVersion()}/${metaWhatsAppPhoneNumberId()}/messages`;

  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${metaWhatsAppAccessToken()}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });

    const data = await resp.json().catch(() => null);

    if (!resp.ok || data?.error) {
      const err = data?.error || {};
      const errorCode = typeof err.code === "number" ? err.code : undefined;
      const errorSubcode = typeof err.error_subcode === "number" ? err.error_subcode : undefined;
      const fbtraceId = typeof err.fbtrace_id === "string" ? err.fbtrace_id : undefined;
      const details = err.error_data?.details ? String(err.error_data.details) : "";
      const message = String(err.message || `Erreur Meta WhatsApp (${resp.status})`);

      console.warn(
        "⚠️ [OTP/WHATSAPP] [Meta] Envoi refusé:",
        resp.status,
        errorCode ?? "",
        errorSubcode ?? "",
        message,
        details ? `— ${details}` : "",
        fbtraceId ? `(trace ${fbtraceId})` : "",
      );

      return {
        ok: false,
        status: resp.status,
        error: details ? `${message} (${details})` : message,
        errorCode,
        errorSubcode,
        fbtraceId,
      };
    }

    const msg = Array.isArray(data?.messages) ? data.messages[0] : null;
    const messageId = msg?.id ? String(msg.id) : undefined;
    const messageStatus = msg?.message_status ? String(msg.message_status) : "accepted";

    if (messageId) {
      const now = new Date().toISOString();
      await kvSet(`${MESSAGE_KEY_PREFIX}${messageId}`, {
        message_id: messageId,
        phone: `+${to}`,
        purpose: options.purpose || "unknown",
        provider: "meta",
        template: metaWhatsAppTemplateName(),
        template_lang: metaWhatsAppTemplateLang(),
        status: "ACCEPTED",
        message_status: messageStatus,
        created_at: now,
        updated_at: now,
        last_timestamp: 0,
      }).catch((e) =>
        console.warn(
          "⚠️ [OTP/WHATSAPP] [Meta] Enregistrement statut impossible:",
          e instanceof Error ? e.message : e,
        )
      );
    }

    console.log(
      "✅ [OTP/WHATSAPP] [Meta] Code envoyé →",
      `+${to}`,
      `(${options.purpose || "otp"})`,
      "id",
      messageId || "n/a",
      "statut",
      messageStatus,
    );

    return {
      ok: true,
      status: resp.status,
      messageId,
      reference: messageId,
      statut: messageStatus.toUpperCase(),
    };
  } catch (e) {
    const isTimeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    console.error(
      "❌ [OTP/WHATSAPP] [Meta] Exception:",
      isTimeout ? `timeout ${SEND_TIMEOUT_MS}ms` : (e instanceof Error ? e.message : e),
    );
    return {
      ok: false,
      error: isTimeout
        ? `Meta WhatsApp timeout (${SEND_TIMEOUT_MS}ms)`
        : "Impossible de joindre l'API Meta WhatsApp",
    };
  }
}

// ─── KV : statuts de livraison ────────────────────────────────────────────────

export async function getMetaWhatsAppMessageRecord(messageId: string): Promise<any | null> {
  return await kvGet<any>(`${MESSAGE_KEY_PREFIX}${messageId}`);
}

export async function setMetaWhatsAppMessageRecord(messageId: string, value: any): Promise<void> {
  await kvSet(`${MESSAGE_KEY_PREFIX}${messageId}`, value);
}

export async function setMetaWhatsAppStatusAudit(messageId: string, value: any): Promise<void> {
  await kvSet(`${STATUS_AUDIT_KEY_PREFIX}${messageId}`, value);
}

// ─── Webhook : vérification du verify_token et de la signature ───────────────

/** Comparaison en temps constant de deux chaînes (verify_token). */
export function metaWebhookTokenMatches(provided: string): boolean {
  const expected = metaWhatsAppWebhookVerifyToken();
  if (!expected || !provided) return false;
  if (expected.length !== provided.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) {
    diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
  }
  return diff === 0;
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Vérifie `X-Hub-Signature-256` : HMAC-SHA256 hexadécimal du corps BRUT,
 * calculé avec l'App Secret Meta. Comparaison en temps constant.
 */
export async function verifyMetaWhatsAppSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
): Promise<boolean> {
  const secret = metaWhatsAppAppSecret();
  if (!secret || !signatureHeader) return false;

  const provided = String(signatureHeader).trim().replace(/^sha256=/i, "").toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(provided)) return false;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const digest = await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(rawBody),
    );
    const expected = toHex(digest);
    if (expected.length !== provided.length) return false;

    let diff = 0;
    for (let i = 0; i < expected.length; i += 1) {
      diff |= expected.charCodeAt(i) ^ provided.charCodeAt(i);
    }
    return diff === 0;
  } catch (e) {
    console.error("❌ [WHATSAPP/WEBHOOK] Exception signature:", e instanceof Error ? e.message : e);
    return false;
  }
}
