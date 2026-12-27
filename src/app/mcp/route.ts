import { createHash, randomUUID } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { authenticateBearerToken } from "@/lib/auth";
import { createServerTimingHeader, logEvent } from "@/lib/logger";
import { createTwiggyMcpServer } from "@/lib/mcp/server";
import { applyRateLimitHeaders, checkRateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MCP_RATE_LIMIT = 120;
const MCP_RATE_WINDOW_MS = 60_000;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Authorization, Content-Type, Mcp-Session-Id, x-request-id",
  "Access-Control-Expose-Headers":
    "Mcp-Session-Id, x-request-id, Server-Timing, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After",
};

function getRequestId(req: Request): string {
  const existing = req.headers.get("x-request-id")?.trim();
  return existing && existing.length <= 128 ? existing : randomUUID();
}

function getTokenHashPrefix(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

function applyObservabilityHeaders(
  headers: Headers,
  requestId: string,
  authDurMs: number,
  totalDurMs: number,
): void {
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  headers.set("x-request-id", requestId);
  headers.set(
    "Server-Timing",
    createServerTimingHeader([
      { name: "auth", durMs: authDurMs },
      { name: "total", durMs: totalDurMs },
    ]),
  );
}

function withCorsAndObservability(
  res: Response,
  requestId: string,
  authDurMs: number,
  totalDurMs: number,
  extraHeaders?: Headers,
): Response {
  const headers = new Headers(res.headers);
  if (extraHeaders) {
    extraHeaders.forEach((value, key) => {
      headers.set(key, value);
    });
  }
  applyObservabilityHeaders(headers, requestId, authDurMs, totalDurMs);
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

function unauthorizedResponse(
  message: string,
  requestId: string,
  authDurMs: number,
  totalDurMs: number,
): Response {
  const headers = new Headers({
    "Content-Type": "application/json",
    "WWW-Authenticate": 'Bearer realm="twiggy-mcp"',
  });
  applyObservabilityHeaders(headers, requestId, authDurMs, totalDurMs);
  return new Response(
    JSON.stringify({
      error: {
        code: "UNAUTHORIZED",
        message,
      },
    }),
    {
      status: 401,
      headers,
    },
  );
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

async function handleMcpRequest(req: Request): Promise<Response> {
  const totalStart = performance.now();
  const requestId = getRequestId(req);
  const method = req.method;

  const token = extractBearerToken(req);
  if (!token) {
    const totalDurMs = performance.now() - totalStart;
    logEvent("warn", "mcp.auth_missing", { requestId, method, status: 401 });
    return unauthorizedResponse(
      "Missing or malformed Authorization: Bearer <token> header.",
      requestId,
      0,
      totalDurMs,
    );
  }

  const tokenHashPrefix = getTokenHashPrefix(token);
  const authStart = performance.now();
  const user = await authenticateBearerToken(token);
  const authDurMs = performance.now() - authStart;

  if (!user) {
    const totalDurMs = performance.now() - totalStart;
    logEvent("warn", "mcp.auth_invalid", {
      requestId,
      method,
      tokenHashPrefix,
      status: 401,
      authDurMs: Number(authDurMs.toFixed(1)),
    });
    return unauthorizedResponse(
      "Invalid, expired, or revoked Bearer token.",
      requestId,
      authDurMs,
      totalDurMs,
    );
  }

  const rateLimit = await checkRateLimit(
    `mcp:${tokenHashPrefix}`,
    MCP_RATE_LIMIT,
    MCP_RATE_WINDOW_MS,
  );
  const rateHeaders = new Headers();
  applyRateLimitHeaders(rateHeaders, rateLimit);

  if (!rateLimit.allowed) {
    const totalDurMs = performance.now() - totalStart;
    rateHeaders.set("Content-Type", "application/json");
    applyObservabilityHeaders(rateHeaders, requestId, authDurMs, totalDurMs);
    logEvent("warn", "mcp.rate_limited", {
      requestId,
      method,
      userId: user.id,
      tokenHashPrefix,
      status: 429,
      retryAfterSec: rateLimit.retryAfterSec,
    });
    return new Response(
      JSON.stringify({
        error: {
          code: "RATE_LIMITED",
          message: `MCP rate limit exceeded (${MCP_RATE_LIMIT} requests per minute). Retry after ${rateLimit.retryAfterSec}s.`,
        },
      }),
      {
        status: 429,
        headers: rateHeaders,
      },
    );
  }

  const server = createTwiggyMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  try {
    await server.connect(transport);
    const response = await transport.handleRequest(req);
    const totalDurMs = performance.now() - totalStart;
    logEvent("info", "mcp.request", {
      requestId,
      method,
      userId: user.id,
      tokenHashPrefix,
      status: response.status,
      authDurMs: Number(authDurMs.toFixed(1)),
      totalDurMs: Number(totalDurMs.toFixed(1)),
    });
    return withCorsAndObservability(
      response,
      requestId,
      authDurMs,
      totalDurMs,
      rateHeaders,
    );
  } catch (err) {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
    const totalDurMs = performance.now() - totalStart;
    logEvent("error", "mcp.request_error", {
      requestId,
      method,
      userId: user.id,
      tokenHashPrefix,
      status: 500,
      error: err,
    });
    rateHeaders.set("Content-Type", "application/json");
    applyObservabilityHeaders(rateHeaders, requestId, authDurMs, totalDurMs);
    return new Response(
      JSON.stringify({
        error: {
          code: "INTERNAL_ERROR",
          message:
            err instanceof Error
              ? err.message
              : "Failed to handle MCP request.",
        },
      }),
      {
        status: 500,
        headers: rateHeaders,
      },
    );
  }
}

export async function OPTIONS(req?: Request): Promise<Response> {
  const requestId = req ? getRequestId(req) : randomUUID();
  const headers = new Headers(CORS_HEADERS);
  headers.set("x-request-id", requestId);
  return new Response(null, {
    status: 204,
    headers,
  });
}

export async function POST(req: Request): Promise<Response> {
  return handleMcpRequest(req);
}

export async function GET(req: Request): Promise<Response> {
  return handleMcpRequest(req);
}

export async function DELETE(req: Request): Promise<Response> {
  return handleMcpRequest(req);
}
