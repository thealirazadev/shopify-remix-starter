import { describe, expect, it, vi } from "vitest";

import type { WebhookEvent, WebhookStore } from "./webhook-handlers.server";
import {
  handleWebhook,
  payloadMatchesShop,
  prismaWebhookStore,
  scopeFromPayload,
} from "./webhook-handlers.server";

const SHOP = "example-shop.myshopify.com";

function fakeStore(overrides: Partial<WebhookStore> = {}) {
  return {
    deleteSessions: vi.fn(async () => {}),
    updateSessionScope: vi.fn(async () => {}),
    deleteShopData: vi.fn(async () => {}),
    ...overrides,
  };
}

function fakeLog() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function event(topic: string, payload: unknown): WebhookEvent {
  return { topic, shop: SHOP, payload, webhookId: "wh_1" };
}

describe("handleWebhook", () => {
  it("deletes the shop's sessions on app/uninstalled", async () => {
    const store = fakeStore();
    const response = await handleWebhook(
      event("APP_UNINSTALLED", { myshopify_domain: SHOP }),
      store,
      fakeLog(),
    );

    expect(response.status).toBe(200);
    expect(store.deleteSessions).toHaveBeenCalledWith(SHOP);
  });

  it("writes the trimmed scope list on app/scopes_update", async () => {
    const store = fakeStore();
    const response = await handleWebhook(
      event("APP_SCOPES_UPDATE", {
        previous: ["read_products"],
        current: ["read_products", " write_products "],
      }),
      store,
      fakeLog(),
    );

    expect(response.status).toBe(200);
    expect(store.updateSessionScope).toHaveBeenCalledWith(SHOP, "read_products,write_products");
  });

  it("acknowledges a malformed scopes update without writing or failing", async () => {
    const store = fakeStore();
    const log = fakeLog();
    const response = await handleWebhook(
      event("APP_SCOPES_UPDATE", { current: "read_products" }),
      store,
      log,
    );

    expect(response.status).toBe(200);
    expect(store.updateSessionScope).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledOnce();
  });

  it("acknowledges the customer compliance topics without touching the store", async () => {
    const store = fakeStore();

    for (const topic of ["CUSTOMERS_DATA_REQUEST", "CUSTOMERS_REDACT"]) {
      const response = await handleWebhook(event(topic, { shop_domain: SHOP }), store, fakeLog());
      expect(response.status).toBe(200);
    }

    expect(store.deleteSessions).not.toHaveBeenCalled();
    expect(store.deleteShopData).not.toHaveBeenCalled();
  });

  it("deletes all shop data on shop/redact", async () => {
    const store = fakeStore();
    const response = await handleWebhook(
      event("SHOP_REDACT", { shop_id: 1, shop_domain: SHOP }),
      store,
      fakeLog(),
    );

    expect(response.status).toBe(200);
    expect(store.deleteShopData).toHaveBeenCalledWith(SHOP);
  });

  it("ignores a destructive topic whose signed payload names another shop", async () => {
    const store = fakeStore();
    const log = fakeLog();

    for (const [topic, payload] of [
      ["SHOP_REDACT", { shop_domain: "attacker.myshopify.com" }],
      ["SHOP_REDACT", { previous: [], current: [] }],
      ["APP_UNINSTALLED", { myshopify_domain: "attacker.myshopify.com" }],
    ] as const) {
      const response = await handleWebhook(event(topic, payload), store, log);
      expect(response.status).toBe(200);
    }

    expect(store.deleteShopData).not.toHaveBeenCalled();
    expect(store.deleteSessions).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledTimes(3);
  });

  it("acknowledges an unknown topic with a warning", async () => {
    const log = fakeLog();
    const response = await handleWebhook(event("ORDERS_CREATE", {}), fakeStore(), log);

    expect(response.status).toBe(200);
    expect(log.warn).toHaveBeenCalledWith(
      "unhandled webhook topic acknowledged",
      expect.objectContaining({ topic: "ORDERS_CREATE", webhookId: "wh_1" }),
    );
  });

  it("returns 500 with the standard error body so Shopify retries a failure", async () => {
    const store = fakeStore({
      deleteShopData: vi.fn(async () => {
        throw new Error("database is locked");
      }),
    });
    const log = fakeLog();
    const response = await handleWebhook(
      event("SHOP_REDACT", { shop_domain: SHOP }),
      store,
      log,
      "req_test",
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: { code: "INTERNAL", message: "Webhook processing failed.", requestId: "req_test" },
    });
    expect(log.error).toHaveBeenCalledWith(
      "webhook processing failed",
      expect.objectContaining({
        requestId: "req_test",
        webhookId: "wh_1",
        error: "database is locked",
      }),
    );
  });
});

describe("scopeFromPayload", () => {
  it("joins the current scopes", () => {
    expect(scopeFromPayload({ current: ["read_products", "write_products"] })).toBe(
      "read_products,write_products",
    );
    expect(scopeFromPayload({ current: [] })).toBe("");
  });

  it("returns null for anything but a list of strings", () => {
    for (const payload of [null, [], {}, { current: "read_products" }, { current: [1] }]) {
      expect(scopeFromPayload(payload)).toBeNull();
    }
  });
});

describe("payloadMatchesShop", () => {
  it("compares the payload shop to the header shop for destructive actions", () => {
    expect(payloadMatchesShop("delete-shop-data", { shop_domain: SHOP.toUpperCase() }, SHOP)).toBe(
      true,
    );
    expect(payloadMatchesShop("delete-shop-data", { shop_domain: "x.myshopify.com" }, SHOP)).toBe(
      false,
    );
    expect(payloadMatchesShop("delete-sessions", {}, SHOP)).toBe(false);
  });

  it("does not apply to actions whose payload carries no shop", () => {
    expect(payloadMatchesShop("update-scope", { current: [] }, SHOP)).toBe(true);
    expect(payloadMatchesShop("acknowledge-data-request", {}, SHOP)).toBe(true);
  });
});

describe("prismaWebhookStore", () => {
  it("deletes settings and sessions for shop/redact in one transaction", async () => {
    const settingDelete = { op: "shopSetting.deleteMany" };
    const sessionDelete = { op: "session.deleteMany" };
    const db = {
      shopSetting: { deleteMany: vi.fn(() => settingDelete) },
      session: { deleteMany: vi.fn(() => sessionDelete) },
      $transaction: vi.fn(async () => []),
    };

    await prismaWebhookStore(db as never).deleteShopData(SHOP);

    expect(db.shopSetting.deleteMany).toHaveBeenCalledWith({ where: { shop: SHOP } });
    expect(db.session.deleteMany).toHaveBeenCalledWith({ where: { shop: SHOP } });
    expect(db.$transaction).toHaveBeenCalledWith([settingDelete, sessionDelete]);
  });
});
