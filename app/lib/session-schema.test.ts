import { Prisma } from "@prisma/client";
import { Session } from "@shopify/shopify-app-react-router/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import { describe, expect, it, vi } from "vitest";

// The Prisma session adapter writes a fixed set of columns on every
// storeSession call. Prisma rejects any argument the generated client does not
// know ("Unknown argument"), even when its value is null, so a column missing
// from prisma/schema.prisma breaks every install and token exchange. This test
// runs the real adapter against a stub client and compares what it writes with
// the generated Session model, so an adapter upgrade that adds a column fails
// here instead of in production.

const SESSION_COLUMNS = new Set<string>(Object.values(Prisma.SessionScalarFieldEnum));

function stubClient() {
  const upsert = vi.fn(async () => ({}));
  const client = { session: { count: vi.fn(async () => 0), upsert } };

  return { client, upsert };
}

async function writtenRow(session: Session): Promise<Record<string, unknown>> {
  const { client, upsert } = stubClient();
  const storage = new PrismaSessionStorage(client as never);

  await storage.storeSession(session);

  expect(upsert).toHaveBeenCalledOnce();
  const [args] = upsert.mock.calls[0] as unknown as [{ create: Record<string, unknown> }];

  return args.create;
}

describe("Session model", () => {
  it("has a column for every field the adapter writes for an offline session", async () => {
    const row = await writtenRow(
      new Session({
        id: "offline_example-shop.myshopify.com",
        shop: "example-shop.myshopify.com",
        state: "state",
        isOnline: false,
        scope: "read_products,write_products",
        accessToken: "shpat_test",
      }),
    );

    const unknown = Object.keys(row).filter((column) => !SESSION_COLUMNS.has(column));

    expect(unknown).toEqual([]);
    expect(row).toHaveProperty("refreshToken", null);
    expect(row).toHaveProperty("refreshTokenExpires", null);
  });

  it("keeps the refresh token of an expiring offline token", async () => {
    const refreshTokenExpires = new Date("2026-12-31T00:00:00.000Z");
    const row = await writtenRow(
      new Session({
        id: "offline_example-shop.myshopify.com",
        shop: "example-shop.myshopify.com",
        state: "state",
        isOnline: false,
        accessToken: "shpat_test",
        refreshToken: "shprt_test",
        refreshTokenExpires,
      }),
    );

    expect(Object.keys(row).filter((column) => !SESSION_COLUMNS.has(column))).toEqual([]);
    expect(row.refreshToken).toBe("shprt_test");
    expect(row.refreshTokenExpires).toEqual(refreshTokenExpires);
  });
});
