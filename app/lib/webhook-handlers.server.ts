import type { PrismaClient } from "@prisma/client";
import { json } from "@remix-run/node";

import { apiError, newRequestId } from "~/lib/errors";
import { logger as defaultLogger } from "~/lib/logger.server";
import { actionForTopic } from "~/lib/webhook-topics";

// Webhook processing, kept out of the route so every branch can be tested with
// a fake store instead of Prisma and the Shopify webhook authenticator. The
// route only authenticates the request and hands the verified event here.

/** The verified parts of a delivery, as returned by authenticate.webhook. */
export interface WebhookEvent {
  topic: string;
  shop: string;
  payload: unknown;
  webhookId?: string;
}

/** The writes the handlers need. Each one must be safe to repeat. */
export interface WebhookStore {
  deleteSessions(shop: string): Promise<void>;
  updateSessionScope(shop: string, scope: string): Promise<void>;
  /** Deletes every row kept for the shop, all or nothing. */
  deleteShopData(shop: string): Promise<void>;
}

type Log = Pick<typeof defaultLogger, "info" | "warn" | "error">;

export function prismaWebhookStore(db: PrismaClient): WebhookStore {
  return {
    async deleteSessions(shop) {
      await db.session.deleteMany({ where: { shop } });
    },
    async updateSessionScope(shop, scope) {
      await db.session.updateMany({ where: { shop }, data: { scope } });
    },
    async deleteShopData(shop) {
      // One transaction, so a failure halfway cannot leave settings deleted
      // and sessions behind; Shopify retries the delivery and it starts over.
      await db.$transaction([
        db.shopSetting.deleteMany({ where: { shop } }),
        db.session.deleteMany({ where: { shop } }),
      ]);
    },
  };
}

/**
 * Reads the new scope list from an app/scopes_update payload
 * (`{ previous: string[], current: string[] }`). Returns null when the
 * payload does not have that shape, so a malformed body is never written to
 * the session as "undefined" or crashes the handler on every retry.
 */
export function scopeFromPayload(payload: unknown): string | null {
  const current = isRecord(payload) ? payload.current : undefined;

  if (!Array.isArray(current) || !current.every((scope) => typeof scope === "string")) {
    return null;
  }

  return current
    .map((scope: string) => scope.trim())
    .filter((scope) => scope.length > 0)
    .join(",");
}

// The X-Shopify-Shop-Domain and X-Shopify-Topic headers are not covered by
// the HMAC, which signs the body only. Before a topic deletes a shop's data,
// check that the signed body names the same shop as the header, so a signed
// body replayed with edited headers cannot delete another shop's data.
const PAYLOAD_SHOP_FIELD: Partial<Record<ReturnType<typeof actionForTopic>, string>> = {
  "delete-sessions": "myshopify_domain",
  "delete-shop-data": "shop_domain",
};

export function payloadMatchesShop(action: string, payload: unknown, shop: string): boolean {
  const field = PAYLOAD_SHOP_FIELD[action as keyof typeof PAYLOAD_SHOP_FIELD];

  if (!field) {
    return true;
  }

  const value = isRecord(payload) ? payload[field] : undefined;

  return typeof value === "string" && value.trim().toLowerCase() === shop.trim().toLowerCase();
}

/**
 * Runs the action for one verified delivery and returns the response for
 * Shopify: 200 once handled (or deliberately ignored), 500 with the standard
 * error body when processing failed and Shopify should retry.
 */
export async function handleWebhook(
  event: WebhookEvent,
  store: WebhookStore,
  log: Log = defaultLogger,
  requestId: string = newRequestId(),
): Promise<Response> {
  const { topic, shop, payload, webhookId } = event;
  const context = { shop, topic, webhookId, requestId };
  const action = actionForTopic(topic);

  log.info("webhook received", context);

  if (!payloadMatchesShop(action, payload, shop)) {
    // Retrying cannot change a signed body, so acknowledge and do nothing.
    log.warn("webhook shop does not match its payload; ignored", context);

    return new Response(null, { status: 200 });
  }

  try {
    switch (action) {
      case "delete-sessions": {
        await store.deleteSessions(shop);
        log.info("deleted sessions after uninstall", context);
        break;
      }

      case "update-scope": {
        const scope = scopeFromPayload(payload);

        if (scope === null) {
          log.warn("scopes update without a current scope list; ignored", context);
          break;
        }

        await store.updateSessionScope(shop, scope);
        log.info("updated session scope", { ...context, scope });
        break;
      }

      case "acknowledge-data-request": {
        // The starter stores no customer data beyond the Session and
        // ShopSetting tables, so there is nothing to export.
        log.info("customer data request acknowledged", context);
        break;
      }

      case "acknowledge-customer-redact": {
        // No customer-linked data is stored by this starter.
        log.info("customer redact acknowledged", context);
        break;
      }

      case "delete-shop-data": {
        await store.deleteShopData(shop);
        log.info("deleted remaining shop data", context);
        break;
      }

      default: {
        log.warn("unhandled webhook topic acknowledged", context);
      }
    }

    return new Response(null, { status: 200 });
  } catch (error) {
    log.error("webhook processing failed", {
      ...context,
      error: error instanceof Error ? error.message : String(error),
    });

    return json(apiError("INTERNAL", "Webhook processing failed.", requestId), {
      status: 500,
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
