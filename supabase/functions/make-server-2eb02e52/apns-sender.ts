/**
 * Envoi de notifications push iOS via APNs (Apple Push Notification service).
 *
 * Pourquoi ne pas passer par FCM pour iOS ?
 *  - @capacitor/push-notifications renvoie un token APNs sur iOS (hex 64),
 *    alors que l'API FCM attend un token FCM.
 *  - Ce module permet d'envoyer directement à APNs avec une clé .p8, sans
 *    embarquer le SDK Firebase côté iOS.
 *
 * Secrets Supabase Edge Functions requis :
 *  - APNS_KEY_ID      : Key ID de la clé .p8 (Apple Developer → Keys)
 *  - APNS_TEAM_ID     : Team ID Apple Developer
 *  - APNS_PRIVATE_KEY : contenu complet de la clé .p8 (avec BEGIN/END)
 *  - APNS_BUNDLE_ID   : bundle ID de l'app (défaut: com.smartcabb.app)
 *  - APNS_ENV         : "production" | "development" | "auto" (défaut: auto)
 *
 * En mode "auto", l'envoi essaie production puis sandbox si Apple renvoie
 * BadDeviceToken / DeviceTokenNotForTopic (utile pour les builds Xcode debug).
 */

import { create as createJWT } from "https://deno.land/x/djwt@v3.0.2/mod.ts";

export interface APNsNotificationPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface APNsSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

interface APNsConfig {
  keyId: string;
  teamId: string;
  privateKey: string;
  bundleId: string;
  env: "production" | "development" | "auto";
}

let cachedJWT: { token: string; expiresAt: number } | null = null;

function getApnsConfig(): APNsConfig | null {
  const keyId = (Deno.env.get("APNS_KEY_ID") || "").trim();
  const teamId = (Deno.env.get("APNS_TEAM_ID") || "").trim();
  const privateKey = Deno.env.get("APNS_PRIVATE_KEY") || "";
  const bundleId = (Deno.env.get("APNS_BUNDLE_ID") || "com.smartcabb.app").trim();
  const rawEnv = (Deno.env.get("APNS_ENV") || "auto").trim().toLowerCase();
  const env: APNsConfig["env"] =
    rawEnv === "production" || rawEnv === "development" ? rawEnv : "auto";

  if (!keyId || !teamId || !privateKey) return null;
  return { keyId, teamId, privateKey, bundleId, env };
}

export function isApnsConfigured(): boolean {
  return getApnsConfig() !== null;
}

/** Un token APNs est une chaîne hexadécimale de 64 caractères (32 octets). */
export function isApnsDeviceToken(token: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(String(token || "").trim());
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const pemContent = pem
    .replace(/\\n/g, "\n")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s/g, "");
  const binaryString = atob(pemContent);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i += 1) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getApnsJWT(config: APNsConfig): Promise<string> {
  const nowMs = Date.now();
  if (cachedJWT && nowMs < cachedJWT.expiresAt) return cachedJWT.token;

  const privateKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(config.privateKey),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );

  const iat = Math.floor(nowMs / 1000);
  const token = await createJWT(
    { alg: "ES256", typ: "JWT", kid: config.keyId },
    { iss: config.teamId, iat },
    privateKey,
  );

  // Apple refuse un JWT de plus d'1 h ; on rafraîchit toutes les 50 minutes.
  cachedJWT = { token, expiresAt: nowMs + 50 * 60 * 1000 };
  return token;
}

function apnsHosts(env: APNsConfig["env"]): string[] {
  if (env === "development") return ["https://api.sandbox.push.apple.com"];
  if (env === "production") return ["https://api.push.apple.com"];
  return ["https://api.push.apple.com", "https://api.sandbox.push.apple.com"];
}

function buildApnsPayload(notification: APNsNotificationPayload): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    aps: {
      alert: {
        title: notification.title,
        body: notification.body,
      },
      sound: "default",
      badge: 1,
      "content-available": 1,
    },
  };

  // Les données métier doivent être à la racine pour être dans userInfo
  // (notification.data côté @capacitor/push-notifications).
  for (const [key, value] of Object.entries(notification.data || {})) {
    if (key === "aps") continue;
    payload[key] = value === undefined || value === null ? "" : String(value);
  }

  return payload;
}

async function sendToHost(
  host: string,
  token: string,
  config: APNsConfig,
  jwt: string,
  payload: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; reason?: string; apnsId?: string }> {
  const response = await fetch(`${host}/3/device/${token}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": config.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(Date.now() / 1000) + 3600),
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let reason: string | undefined;
  if (text) {
    try {
      reason = JSON.parse(text)?.reason;
    } catch {
      reason = text.slice(0, 200);
    }
  }

  return {
    ok: response.ok,
    status: response.status,
    reason,
    apnsId: response.headers.get("apns-id") || undefined,
  };
}

export async function sendAPNsNotification(
  token: string,
  notification: APNsNotificationPayload,
): Promise<APNsSendResult> {
  try {
    const config = getApnsConfig();
    if (!config) {
      return {
        success: false,
        error: "APNs non configuré - vérifiez APNS_KEY_ID, APNS_TEAM_ID et APNS_PRIVATE_KEY",
      };
    }

    const jwt = await getApnsJWT(config);
    const payload = buildApnsPayload(notification);
    const hosts = apnsHosts(config.env);
    let lastResult: { ok: boolean; status: number; reason?: string; apnsId?: string } | null = null;

    for (const host of hosts) {
      const result = await sendToHost(host, token, config, jwt, payload);
      if (result.ok) {
        console.log(`✅ Notification APNs envoyée (${host.split("//")[1]}) :`, result.apnsId || "ok");
        return {
          success: true,
          messageId: result.apnsId ? `apns:${result.apnsId}` : "apns:ok",
        };
      }
      lastResult = result;

      const retryOnOtherEnv =
        config.env === "auto" &&
        result.status === 400 &&
        (result.reason === "BadDeviceToken" || result.reason === "DeviceTokenNotForTopic");
      if (!retryOnOtherEnv) break;
    }

    const detail = `HTTP ${lastResult?.status ?? "?"}${lastResult?.reason ? ` - ${lastResult.reason}` : ""}`;
    console.error("❌ Erreur APNs :", detail);
    return { success: false, error: `Erreur APNs : ${detail}` };
  } catch (error) {
    console.error("❌ Erreur lors de l'envoi APNs :", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Erreur inconnue",
    };
  }
}
