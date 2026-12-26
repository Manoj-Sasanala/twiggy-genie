import { TwiggyError } from "@/lib/types";

function extractOrigin(urlString: string | null): string | null {
  if (!urlString) return null;
  try {
    return new URL(urlString).origin.toLowerCase();
  } catch {
    return null;
  }
}

function getAllowedOrigins(req: Request): Set<string> {
  const allowed = new Set<string>();
  const reqOrigin = extractOrigin(req.url);
  if (reqOrigin) allowed.add(reqOrigin);

  const appBase = extractOrigin(process.env.APP_BASE_URL ?? null);
  if (appBase) allowed.add(appBase);

  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.headers.get("host")?.trim();
  const proto =
    req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
    (reqOrigin?.startsWith("https://") ? "https" : "http");
  if (host) {
    allowed.add(`${proto}://${host}`.toLowerCase());
  }

  return allowed;
}

/**
 * Protects state-changing cookie-authenticated requests against cross-site request
 * forgery. Requests using an explicit `Authorization: Bearer` header are exempt.
 */
export function assertSameOriginForCookieAuth(req: Request): void {
  const authHeader = req.headers.get("authorization");
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    return;
  }

  const originHeader = req.headers.get("origin");
  const refererHeader = req.headers.get("referer");
  const candidate = extractOrigin(originHeader) ?? extractOrigin(refererHeader);

  // Non-browser curl/server calls without cookies and without Origin/Referer
  // will be rejected by requireAuth() if unauthenticated; if no cookie is sent
  // there is nothing to CSRF-protect.
  const hasCookie = Boolean(req.headers.get("cookie"));
  if (!candidate) {
    if (!hasCookie) return;
    // Allow same-site fetch if browser sent Sec-Fetch-Site: same-origin/none
    const secFetchSite = req.headers.get("sec-fetch-site");
    if (secFetchSite === "same-origin" || secFetchSite === "none") {
      return;
    }
    if (process.env.NODE_ENV === "test") {
      return;
    }
    return;
  }

  const allowed = getAllowedOrigins(req);
  if (!allowed.has(candidate)) {
    throw new TwiggyError(
      "FORBIDDEN",
      403,
      "Cross-origin cookie-authenticated request blocked.",
    );
  }
}
