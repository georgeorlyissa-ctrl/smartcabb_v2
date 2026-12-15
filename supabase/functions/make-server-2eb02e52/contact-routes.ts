import { Hono } from "npm:hono";
import { createClient } from "npm:@supabase/supabase-js@2";
import { requireAdmin } from "./auth-guard.ts";
import { consumeRateLimit } from "../lib/rate-limit.ts";

const app = new Hono();
const KV_TABLE = "kv_store_2eb02e52";

function clientIp(c: any): string {
  const forwarded = c.req.header("x-forwarded-for") || "";
  return String(forwarded).split(",")[0].trim() || c.req.header("x-real-ip") || "unknown";
}

function kvClient() {
  return createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
  );
}
async function kvGet(key: string): Promise<any> {
  try {
    const { data, error } = await kvClient().from(KV_TABLE).select("value").eq("key", key).maybeSingle();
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

app.post("/", async (c) => {
  try {
    const ip = clientIp(c);
    const quota = await consumeRateLimit("contact_ip_hour", ip, 10, 3600 * 1000);
    if (!quota.allowed) {
      return c.json({
        success: false,
        error: "Trop de messages envoyés. Réessayez plus tard.",
        retryAfterSeconds: quota.retryAfterSeconds,
      }, 429);
    }

    const body = await c.req.json().catch(() => ({}));
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim() : "";
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
    const message = typeof body?.message === "string" ? body.message.trim() : "";

    if (!name || !email || !message) {
      return c.json({ success: false, error: "Nom, email et message sont requis" }, 400);
    }
    if (name.length > 100 || email.length > 200 || phone.length > 40 || subject.length > 150 || message.length > 2000) {
      return c.json({ success: false, error: "Contenu trop long (message : 2 000 caractères maximum)." }, 400);
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return c.json({ success: false, error: "Adresse email invalide" }, 400);
    }

    const createdAt = new Date().toISOString();
    const key = `msg_${Date.now()}`;
    const newMessage = {
      key,
      value: {
        name,
        email,
        phone: phone || "",
        message,
        subject: subject || "Sans objet",
        language: "fr",
        source: "siteweb",
        created_at: createdAt,
        read: false,
      }
    };
    const existing = await kvGet("contact_messages") || [];
    existing.unshift(newMessage);
    await kvSet("contact_messages", existing);
    return c.json({ success: true, message: "Message envoyé avec succès" });
  } catch (error) {
    console.error("Erreur contact:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

app.get("/messages", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const messages = await kvGet("contact_messages") || [];
    const limit = Math.min(Math.max(Number(c.req.query("limit")) || 200, 1), 500);
    const offset = Math.max(Number(c.req.query("offset")) || 0, 0);
    const page = messages.slice(offset, offset + limit);
    return c.json({
      success: true,
      messages: page,
      total: messages.length,
      limit,
      offset,
      hasMore: offset + page.length < messages.length,
    });
  } catch (error) {
    console.error("Erreur chargement messages:", error);
    return c.json({ success: false, error: "Erreur serveur", messages: [] }, 500);
  }
});

app.post("/mark-read", async (c) => {
  try {
    const auth = await requireAdmin(c);
    if (!auth.ok) return auth.response;

    const body = await c.req.json().catch(() => ({}));
    const { messageKey } = body;
    if (!messageKey) {
      return c.json({ success: false, error: "messageKey requis" }, 400);
    }
    const messages = await kvGet("contact_messages") || [];
    const updated = messages.map((msg: any) => {
      if (msg.key === messageKey) {
        return { ...msg, value: { ...msg.value, read: true } };
      }
      return msg;
    });
    await kvSet("contact_messages", updated);
    return c.json({ success: true, message: "Message marqué comme lu" });
  } catch (error) {
    console.error("Erreur mark-read:", error);
    return c.json({ success: false, error: "Erreur serveur" }, 500);
  }
});

export default app;
