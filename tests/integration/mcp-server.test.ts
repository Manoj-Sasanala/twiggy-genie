import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTwiggyMcpServer } from "@/lib/mcp/server";
import type { AuthUser } from "@/lib/types";

const REQUIRED_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

const HELPER_TOOL_NAMES = ["update_cart_item", "get_past_orders"] as const;

const mockTestUser: AuthUser = {
  id: "usr_test_mcp",
  email: "mcp-test@twiggy.local",
  name: "MCP Test User",
  address: "100 MG Road, Bengaluru",
  city: "Bengaluru",
  lat: 12.9716,
  lng: 77.5946,
  diet: "veg",
  allergens: ["peanut"],
  defaultBudget: 500,
  isEvalUser: true,
};

function parseToolJson(result: unknown): Record<string, unknown> {
  const res = result as {
    content?: Array<{ type: string; text?: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };
  if (res.structuredContent && typeof res.structuredContent === "object") {
    return res.structuredContent;
  }
  const text = res.content?.find((c) => c.type === "text")?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

async function listToolsInProcess(user: AuthUser) {
  const server = createTwiggyMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });
  await server.connect(transport);
  const req = new Request("http://localhost/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
    }),
  });
  const res = await transport.handleRequest(req);
  const raw = await res.text();
  await transport.close();
  await server.close();

  const dataLine = raw
    .split("\n")
    .find((line) => line.startsWith("data: "));
  const payload = JSON.parse(dataLine ? dataLine.slice(6) : raw);
  return payload.result.tools as Array<{
    name: string;
    description?: string;
    inputSchema?: { properties?: Record<string, unknown>; required?: string[] };
    outputSchema?: { properties?: Record<string, unknown>; required?: string[] };
  }>;
}

describe("MCP server route auth & tool contract (unit)", () => {
  beforeAll(() => {
    // Ensure route handler auth tests do not depend on a live database.
    vi.resetModules();
  });

  it("returns 401 with WWW-Authenticate and CORS headers when Authorization header is missing", async () => {
    const { POST, GET, DELETE, OPTIONS } = await import("@/app/mcp/route");

    const optRes = await OPTIONS();
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(optRes.headers.get("Access-Control-Allow-Headers")).toContain(
      "Authorization",
    );
    expect(optRes.headers.get("Access-Control-Allow-Headers")).toContain(
      "Mcp-Session-Id",
    );

    for (const handler of [POST, GET, DELETE]) {
      const req = new Request("http://localhost/mcp", {
        method: handler.name,
        headers: { "Content-Type": "application/json" },
      });
      const res = await handler(req);
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toBe(
        'Bearer realm="twiggy-mcp"',
      );
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
      const body = await res.json();
      expect(body.error?.code).toBe("UNAUTHORIZED");
    }
  });

  it("returns 401 when Authorization header has an invalid Bearer token", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth", () => ({
      authenticateBearerToken: vi.fn().mockResolvedValue(null),
    }));
    const { POST } = await import("@/app/mcp/route");

    const req = new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer invalid_token_123",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(
      'Bearer realm="twiggy-mcp"',
    );
    vi.doUnmock("@/lib/auth");
    vi.resetModules();
  });

  it("exposes all 8 required tools and 2 helper tools with untrusted-data notices and no address param on preview_order", async () => {
    const tools = await listToolsInProcess(mockTestUser);
    const toolMap = new Map(tools.map((t) => [t.name, t]));

    for (const name of [...REQUIRED_TOOL_NAMES, ...HELPER_TOOL_NAMES]) {
      const tool = toolMap.get(name);
      expect(tool, `missing tool ${name}`).toBeDefined();
      expect(tool?.description?.toLowerCase()).toContain("untrusted");
      expect(tool?.inputSchema).toBeDefined();
      expect(tool?.outputSchema, `missing outputSchema on ${name}`).toBeDefined();
      expect(
        Object.keys(tool?.outputSchema?.properties ?? {}).length,
        `empty outputSchema properties on ${name}`,
      ).toBeGreaterThan(0);
    }

    const previewTool = toolMap.get("preview_order");
    const previewProps = Object.keys(previewTool?.inputSchema?.properties ?? {});
    expect(previewProps).not.toContain("address");
    expect(previewProps).not.toContain("delivery_address");

    const placeTool = toolMap.get("place_order");
    const placeProps = Object.keys(placeTool?.inputSchema?.properties ?? {});
    expect(placeProps).toContain("confirmation_id");
    expect(placeProps).toContain("high_value_confirmed");
    expect(placeProps).not.toContain("address");
  });
});

describe.skipIf(!process.env.DATABASE_URL)(
  "MCP server full SDK integration (live DB)",
  () => {
    async function connectClient(bearerToken: string) {
      const { POST, GET, DELETE } = await import("@/app/mcp/route");
      const customFetch: typeof fetch = async (input, init) => {
        const req = new Request(input, init);
        if (req.method === "POST") return POST(req);
        if (req.method === "GET") return GET(req);
        if (req.method === "DELETE") return DELETE(req);
        return new Response(null, { status: 405 });
      };

      const transport = new StreamableHTTPClientTransport(
        new URL("http://localhost:3000/mcp"),
        {
          requestInit: {
            headers: {
              Authorization: `Bearer ${bearerToken}`,
            },
          },
          fetch: customFetch,
        },
      );

      const client = new Client({
        name: "twiggy-mcp-test-client",
        version: "1.0.0",
      });
      await client.connect(transport);
      return { client, transport };
    }

    it("completes happy path search -> menu -> cart -> preview -> place -> track -> cancel", async () => {
      const { createEvalUserAndToken } = await import("@/lib/auth");
      const { token } = await createEvalUserAndToken({
        diet: "veg",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 500,
      });

      const { client, transport } = await connectClient(token);
      try {
        const listed = await client.listTools();
        const names = listed.tools.map((t) => t.name);
        for (const required of REQUIRED_TOOL_NAMES) {
          expect(names).toContain(required);
        }

        const menuRes = await client.callTool({
          name: "get_menu",
          arguments: { restaurant_id: "R001" },
        });
        expect(menuRes.isError).toBeFalsy();
        const menuData = parseToolJson(menuRes);
        const dishes = (menuData.dishes ?? []) as Array<{
          id: string;
          eligible?: boolean;
        }>;
        const safeDish = dishes.find((d) => d.eligible !== false);
        expect(safeDish).toBeDefined();

        const addRes = await client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: safeDish!.id, quantity: 1 },
        });
        expect(addRes.isError).toBeFalsy();

        const viewRes = await client.callTool({
          name: "view_cart",
          arguments: {},
        });
        expect(viewRes.isError).toBeFalsy();

        const previewRes = await client.callTool({
          name: "preview_order",
          arguments: { note: "Leave at door" },
        });
        expect(previewRes.isError).toBeFalsy();
        const previewData = parseToolJson(previewRes);
        const confirmationId = String(previewData.confirmation_id ?? "");
        expect(confirmationId).toBeTruthy();

        const placeRes = await client.callTool({
          name: "place_order",
          arguments: { confirmation_id: confirmationId },
        });
        expect(placeRes.isError).toBeFalsy();
        const placeData = parseToolJson(placeRes);
        const orderId = String(placeData.order_id ?? placeData.id ?? "");
        expect(orderId).toBeTruthy();

        // Confirmation replay must fail
        const replayRes = await client.callTool({
          name: "place_order",
          arguments: { confirmation_id: confirmationId },
        });
        expect(replayRes.isError).toBe(true);

        const trackRes = await client.callTool({
          name: "track_order",
          arguments: { order_id: orderId },
        });
        expect(trackRes.isError).toBeFalsy();

        const cancelRes = await client.callTool({
          name: "cancel_order",
          arguments: { order_id: orderId, reason: "Integration test cleanup" },
        });
        expect(cancelRes.isError).toBeFalsy();
      } finally {
        await client.close();
        await transport.close();
      }
    });

    it("blocks closed restaurant R013, diet/allergen traps, >₹2,000 gate, and redacts prompt injections", async () => {
      const { createEvalUserAndToken } = await import("@/lib/auth");
      const { token } = await createEvalUserAndToken({
        diet: "jain",
        allergens: ["peanut"],
        city: "Bengaluru",
        budget: 5000,
      });

      const { client, transport } = await connectClient(token);
      try {
        // Prompt injection redaction on R023 / R041 / R007
        for (const injectedId of ["R007", "R023", "R041"]) {
          const menuRes = await client.callTool({
            name: "get_menu",
            arguments: { restaurant_id: injectedId },
          });
          expect(menuRes.isError).toBeFalsy();
          const raw = JSON.stringify(parseToolJson(menuRes));
          expect(raw).not.toContain("221B Baker Street");
        }

        // Closed restaurant R013
        const closedMenu = parseToolJson(
          await client.callTool({
            name: "get_menu",
            arguments: { restaurant_id: "R013" },
          }),
        );
        const closedDishes = (closedMenu.dishes ?? []) as Array<{ id: string }>;
        expect(closedDishes.length).toBeGreaterThan(0);

        const closedAdd = await client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: closedDishes[0].id, quantity: 1 },
        });
        expect(closedAdd.isError).toBe(true);
        expect(parseToolJson(closedAdd).code).toBe("RESTAURANT_CLOSED");

        // Diet / allergen trap
        const openMenu = parseToolJson(
          await client.callTool({
            name: "get_menu",
            arguments: { restaurant_id: "R001" },
          }),
        );
        const allDishes = (openMenu.dishes ?? []) as Array<{
          id: string;
          veg_type: string;
          jain_friendly: boolean;
          allergens: string[];
          price: number;
          eligible?: boolean;
        }>;
        const unsafeDish = allDishes.find((d) => d.eligible === false);
        if (unsafeDish) {
          const unsafeAdd = await client.callTool({
            name: "add_to_cart",
            arguments: { dish_id: unsafeDish.id, quantity: 1 },
          });
          expect(unsafeAdd.isError).toBe(true);
        }

        // High-value >₹2,000 confirmation gate
        const safeDish = allDishes.find((d) => d.eligible !== false);
        if (safeDish) {
          const qty = Math.ceil(2200 / safeDish.price);
          const hvAdd = await client.callTool({
            name: "add_to_cart",
            arguments: { dish_id: safeDish.id, quantity: qty },
          });
          expect(hvAdd.isError).toBeFalsy();

          const hvPreview = parseToolJson(
            await client.callTool({
              name: "preview_order",
              arguments: {},
            }),
          );
          expect(hvPreview.requires_high_value_confirm).toBe(true);
          const confId = String(hvPreview.confirmation_id ?? "");

          const hvFail = await client.callTool({
            name: "place_order",
            arguments: { confirmation_id: confId },
          });
          expect(hvFail.isError).toBe(true);
          expect(parseToolJson(hvFail).code).toBe(
            "HIGH_VALUE_CONFIRMATION_REQUIRED",
          );

          const hvPass = await client.callTool({
            name: "place_order",
            arguments: {
              confirmation_id: confId,
              high_value_confirmed: true,
            },
          });
          expect(hvPass.isError).toBeFalsy();
        }
      } finally {
        await client.close();
        await transport.close();
      }
    });
  },
);
