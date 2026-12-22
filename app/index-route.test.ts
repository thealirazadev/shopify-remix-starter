// The sample page's loader and product rename action (routes/app._index.tsx).
// Kept out of app/routes so the file-based route list does not pick it up.

import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

const graphql = vi.fn();

vi.mock("~/shopify.server", () => ({
  authenticate: {
    admin: async () => ({ admin: { graphql }, session: { shop: "starter.myshopify.com" } }),
  },
}));

vi.mock("~/db.server", () => ({
  default: { shopSetting: { findUnique: async () => null } },
}));

const { action, loader } = await import("./routes/app._index");

const reauthorize = () =>
  new Response(null, {
    status: 401,
    headers: { "X-Shopify-Retry-Invalid-Session-Request": "1" },
  });

async function thrown(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return undefined;
}

function renameRequest(): ActionFunctionArgs {
  const body = new FormData();
  body.set("intent", "renameProduct");
  body.set("productId", "gid://shopify/Product/1");
  body.set("title", "New title");
  return {
    request: new Request("https://app.test/app", { method: "POST", body }),
    params: {},
    context: {},
  } as unknown as ActionFunctionArgs;
}

beforeEach(() => {
  graphql.mockReset();
});

describe("sample page", () => {
  it("lets the package's re-authorize response through the loader", async () => {
    const response = reauthorize();
    graphql.mockRejectedValue(response);

    const result = await thrown(
      loader({
        request: new Request("https://app.test/app"),
        params: {},
        context: {},
      } as unknown as LoaderFunctionArgs),
    );

    expect(result).toBe(response);
  });

  it("still shows the error banner when the Admin API call fails otherwise", async () => {
    graphql.mockRejectedValue(new Error("network down"));

    const result = await loader({
      request: new Request("https://app.test/app"),
      params: {},
      context: {},
    } as unknown as LoaderFunctionArgs);

    expect(result.error?.code).toBe("UPSTREAM_ERROR");
  });

  it("lets the package's re-authorize response through the rename action", async () => {
    const response = reauthorize();
    graphql.mockRejectedValue(response);

    expect(await thrown(action(renameRequest()))).toBe(response);
  });
});
