import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const REQUEST_ID_HEADER = "x-request-id";

/**
 * Next.js 16 Proxy convention (replaces deprecated middleware.ts).
 * Propagates incoming x-request-id or generates a fresh UUID on every response.
 */
export function proxy(request: NextRequest) {
  const existing = request.headers.get(REQUEST_ID_HEADER)?.trim();
  const requestId =
    existing && existing.length <= 128 ? existing : crypto.randomUUID();

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(REQUEST_ID_HEADER, requestId);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
  response.headers.set(REQUEST_ID_HEADER, requestId);
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static assets and Next.js internals.
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
