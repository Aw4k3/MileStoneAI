// supabase/functions/send-push-notification/index.ts
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import webpush from "npm:web-push@3.6.7";
import { createLogger } from "../_shared/core/errors.ts";
import { sanitizeInternalPath } from "../_shared/core/validation.ts";
import {
  buildCorsHeaders,
  handleEdgeError,
  jsonResponse,
  readJsonObjectWithLimit,
  requireAuthenticatedUser,
} from "../_shared/security.ts";

const logger = createLogger("send-push-notification");
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:support@milestonegen.vercel.app";

serve(async (req: Request) => {
  const corsHeaders = buildCorsHeaders(req);

  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405, corsHeaders);
  }

  if (!VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) {
    return jsonResponse({ error: "Push notification service is not fully configured." }, 500, corsHeaders);
  }

  try {
    const authCheck = await requireAuthenticatedUser(req, corsHeaders, 30);
    if ("errorResponse" in authCheck) {
      return authCheck.errorResponse;
    }

    const { userId, supabaseAdmin } = authCheck;
    const parsedBody = await readJsonObjectWithLimit(req, corsHeaders);
    if ("errorResponse" in parsedBody) {
      return parsedBody.errorResponse;
    }
    const body = parsedBody.data;

    const action = body?.action === "test" ? "test" : "dispatch";
    const eventType = String(body?.eventType || (action === "test" ? "test" : "milestone_completed")).slice(0, 64);
    const eventKey =
      action === "test"
        ? `test:${Date.now()}`
        : String(body?.eventKey || "").trim().slice(0, 200);

    if (!eventKey) {
      return jsonResponse({ error: "eventKey is required" }, 400, corsHeaders);
    }

    const title = String(body?.title || "Milestone AI").trim().slice(0, 100);
    const messageBody = String(
      body?.body || "You reached a new milestone on your learning blueprint."
    )
      .trim()
      .slice(0, 240);
    const targetUrl = sanitizeInternalPath(body?.targetUrl, "/dashboard");
    const payloadMeta =
      body?.payload && typeof body.payload === "object" ? body.payload : {};

    // Check user opt-in & category settings
    const { data: userSettings } = await supabaseAdmin
      .from("user_settings")
      .select("push_enabled, notification_preferences")
      .eq("user_id", userId)
      .maybeSingle();

    if (action !== "test") {
      if (!userSettings?.push_enabled) {
        return jsonResponse({ ok: true, skipped: true, reason: "push_disabled", delivered: 0 }, 200, corsHeaders);
      }
      const prefs = userSettings.notification_preferences || {};
      if (prefs[eventType] === false) {
        return jsonResponse({ ok: true, skipped: true, reason: "category_disabled", delivered: 0 }, 200, corsHeaders);
      }
    }

    // Deduplicate event atomically using UNIQUE (user_id, event_key)
    let eventId: string | null = null;
    if (action !== "test") {
      const { data: insertedEvent, error: insertError } = await supabaseAdmin
        .from("notification_events")
        .insert({
          user_id: userId,
          event_key: eventKey,
          event_type: eventType,
          title,
          body: messageBody,
          target_url: targetUrl,
          payload: payloadMeta,
          delivered_count: 0,
        })
        .select("id")
        .single();

      if (insertError) {
        if (insertError.code === "23505") {
          return jsonResponse({ ok: true, duplicate: true, delivered: 0 }, 200, corsHeaders);
        }
        throw insertError;
      }
      eventId = insertedEvent?.id || null;
    }

    // Load active push subscriptions for user
    const { data: subscriptions, error: subError } = await supabaseAdmin
      .from("push_subscriptions")
      .select("id, endpoint, p256dh, auth")
      .eq("user_id", userId);

    if (subError) throw subError;

    if (!subscriptions || subscriptions.length === 0) {
      return jsonResponse({ ok: true, delivered: 0, reason: "no_subscriptions" }, 200, corsHeaders);
    }

    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

    const notificationPayload = JSON.stringify({
      title,
      body: messageBody,
      url: targetUrl,
      tag: action === "test" ? `milestone-test-${Date.now()}` : eventKey,
      eventKey,
      icon: "/icons/pwa-192x192.png",
      badge: "/icons/badge-72x72.png",
    });

    const staleIds: string[] = [];
    let delivered = 0;
    let failed = 0;

    await Promise.all(
      subscriptions.map(async (sub: { id: string; endpoint: string; p256dh: string; auth: string }) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            notificationPayload,
            { TTL: 86400 }
          );
          delivered += 1;
        } catch (pushErr: any) {
          failed += 1;
          const statusCode = pushErr?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            staleIds.push(sub.id);
          } else {
            logger.warn("web_push_delivery_error", { statusCode, reason: pushErr?.message });
          }
        }
      })
    );

    if (staleIds.length > 0) {
      await supabaseAdmin.from("push_subscriptions").delete().in("id", staleIds);
    }

    if (eventId && delivered > 0) {
      await supabaseAdmin
        .from("notification_events")
        .update({ delivered_count: delivered })
        .eq("id", eventId);
    }

    return jsonResponse(
      {
        ok: true,
        delivered,
        failed,
        pruned: staleIds.length,
      },
      200,
      corsHeaders
    );
  } catch (err: unknown) {
    return handleEdgeError(err, logger, "send_push_notification_error", corsHeaders, "Internal server error");
  }
});
