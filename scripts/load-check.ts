/**
 * Production hardening probe & load check.
 *
 * Usage:
 *   TARGET_URL=http://localhost:3000 npx tsx scripts/load-check.ts
 *   TARGET_URL=https://twiggy-genie.vercel.app npx tsx scripts/load-check.ts
 */

const TARGET_URL = (process.env.TARGET_URL ?? "http://localhost:3000").replace(
  /\/+$/,
  "",
);

interface ProbeResult {
  status: number;
  latencyMs: number;
  headers: Headers;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[Math.max(0, idx)].toFixed(1));
}

async function timedFetch(path: string, init?: RequestInit): Promise<ProbeResult> {
  const start = performance.now();
  const res = await fetch(`${TARGET_URL}${path}`, init);
  await res.text().catch(() => "");
  return {
    status: res.status,
    latencyMs: Number((performance.now() - start).toFixed(1)),
    headers: res.headers,
  };
}

async function runBurst(
  label: string,
  count: number,
  fn: (index: number) => Promise<ProbeResult>,
) {
  const results = await Promise.all(Array.from({ length: count }, (_, i) => fn(i)));
  const statuses: Record<number, number> = {};
  const latencies: number[] = [];
  for (const r of results) {
    statuses[r.status] = (statuses[r.status] ?? 0) + 1;
    latencies.push(r.latencyMs);
  }
  console.log(
    `[${label}] n=${count} statuses=${JSON.stringify(statuses)} p50=${percentile(latencies, 50)}ms p95=${percentile(latencies, 95)}ms max=${percentile(latencies, 100)}ms`,
  );
  return results;
}

async function main() {
  console.log(`Running load check against ${TARGET_URL}`);

  // 1. 20x /api/health
  const healthResults = await runBurst("GET /api/health", 20, () =>
    timedFetch("/api/health"),
  );
  const sampleHeaders = healthResults[0]?.headers;
  const requiredHeaders = [
    "x-content-type-options",
    "x-frame-options",
    "referrer-policy",
    "strict-transport-security",
    "content-security-policy",
    "x-request-id",
  ];
  const missingHeaders = requiredHeaders.filter((h) => !sampleHeaders?.get(h));
  console.log(
    `[security-headers] missing=${missingHeaders.length === 0 ? "none" : missingHeaders.join(",")}`,
  );

  // 2. Mint eval token for authenticated probes
  const evalRes = await fetch(`${TARGET_URL}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    }),
  });
  if (!evalRes.ok) {
    throw new Error(`Failed to mint eval token: HTTP ${evalRes.status}`);
  }
  const { token } = (await evalRes.json()) as { token: string };
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // 3. 20x /api/restaurants
  await runBurst("GET /api/restaurants", 20, () =>
    timedFetch("/api/restaurants?city=Bengaluru&limit=5", {
      headers: { Authorization: `Bearer ${token}` },
    }),
  );

  // 4. 10x /mcp tools/list
  await runBurst("POST /mcp tools/list", 10, () =>
    timedFetch("/mcp", {
      method: "POST",
      headers: {
        ...authHeaders,
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    }),
  );

  // 5. Idempotency-Key replay check on POST /api/cart/items
  const idemKey = `load-check-${crypto.randomUUID()}`;
  const cartPayload = JSON.stringify({ dish_id: "D0618", quantity: 1 });
  const r1 = await timedFetch("/api/cart/items", {
    method: "POST",
    headers: { ...authHeaders, "Idempotency-Key": idemKey },
    body: cartPayload,
  });
  const r2 = await timedFetch("/api/cart/items", {
    method: "POST",
    headers: { ...authHeaders, "Idempotency-Key": idemKey },
    body: cartPayload,
  });
  const replayed = r2.headers.get("x-idempotency-replayed") === "true";
  console.log(
    `[idempotency] first=${r1.status} second=${r2.status} replayed=${replayed}`,
  );

  // 6. Rate-limit 429 + Retry-After check (optional aggressive probe on /api/auth/login)
  if (process.env.CHECK_RATE_LIMIT === "1") {
    const loginResults = await runBurst("POST /api/auth/login (rate limit)", 12, () =>
      timedFetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "nonexistent-probe@example.com",
          password: "wrong-password-123",
        }),
      }),
    );
    const got429 = loginResults.find((r) => r.status === 429);
    console.log(
      `[rate-limit] got429=${Boolean(got429)} retryAfter=${got429?.headers.get("retry-after") ?? "none"}`,
    );
  } else {
    console.log(
      "[rate-limit] skipped (set CHECK_RATE_LIMIT=1 to trigger 12x /api/auth/login probe)",
    );
  }
}

main().catch((err) => {
  console.error("load-check failed:", err);
  process.exit(1);
});
