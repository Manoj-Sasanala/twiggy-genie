# Twiggy Genie — Production System Design & Hardening Plan

> **For agentic workers:** Execute task-by-task following the phases and checkpoints below. Every item preserves the Round 2 contract (`POST /api/eval/token`, `/mcp`, exact 8 tools, exact dataset IDs) with zero breaking changes. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the already-live Twiggy Genie app (`https://twiggy-genie-two-indol.vercel.app`) from a clean Round 2 build to a **production-hardened system** — fixing real auth/token leaks, serverless DB pooling, latency bottlenecks, distributed rate limiting, idempotency, security headers, observability, SSE efficiency, LLM resilience, and database hygiene — with **measurable before/after numbers** against the existing `baseline.md` eval report.

**Architecture Approach:** Targeted, right-sized system design upgrades grounded in audited gaps in the live repo — keeping our single Next.js 16 + Neon Postgres + Vercel architecture (no premature Kubernetes/Kafka/microservices) while introducing clean pluggable boundaries (`RateLimitStore`, `CatalogCache`, `Logger`, `ProviderFallback`) so scaling from 100 to 100,000 users is a config swap, not a rewrite.

**Spec & Baseline:**
- Live app: `https://twiggy-genie-two-indol.vercel.app` (MCP at `/mcp`, commit `541064a`)
- Current baseline (`evals/results/baseline.md`): **46/46 (100.0%)**, 0 violations, **3.35 avg tool calls**, **p50 7,847ms / p95 15,276ms**, **$0.09733 total** (`$0.002116`/intent); efficiency tail: `INT34` (14 tools, 19.7s), `INT20` (12 tools, 22.8s), `INT15` (10 tools, 15.3s), `INT31` (9 tools, 13.9s).
- Time window remaining: ~29 hours before Dec 27, 2026 11:59 PM IST (**estimated execution: ~5–7h**, leaving huge walkthrough/polish buffer!).

---

## Audited Gaps Found Directly in Current Code

| # | Area | Exact Location | Concrete Problem | Production Impact |
|---|------|----------------|------------------|-------------------|
| 1 | Session / Token Security | `src/app/api/chat/route.ts:144-147` | Every cookie-auth chat turn mints a **new 24h `genie-chat-turn` token** in `api_tokens` and **never revokes it** | Unbounded DB bloat (100K+ orphan tokens/day under load) + wider credential blast radius |
| 2 | Non-blocking Crypto | `src/lib/auth.ts:19,32` | Uses synchronous `crypto.scryptSync` | Blocks the Node.js event loop under concurrent logins/signups, stalling SSE & MCP streams |
| 3 | Token Lifecycle & CSRF | `src/lib/auth.ts`, `/profile` | No `lastUsedAt`, no token list/revoke API, no "Sign out all devices", no Origin check on cookie-mutating routes | Users cannot audit or kill leaked MCP tokens; missing CSRF defense-in-depth |
| 4 | Serverless DB Pool | `src/db/index.ts:32-34` | `globalThis.__twiggyPgPool` is only assigned when `NODE_ENV !== "production"`; `max: 10`, no timeouts/`statement_timeout` | High lambda fan-out can saturate Neon connections; `closeDbPool()` misses prod pool; slow queries hang lambdas |
| 5 | Latency & Redundant I/O | `src/lib/commerce.ts:165-197`, `src/app/api/chat/route.ts` | `searchRestaurants` loads **all ~500 dishes/city** from Postgres on every call; every MCP tool call re-queries `api_tokens JOIN users` | ~10–15 unnecessary DB queries per chat turn; live Vercel `INT01` took 24.3s vs 11.6s local |
| 6 | Agent Tool Efficiency | `src/lib/commerce.ts` (`searchRestaurants`) | Returns restaurants ranked without a flat cross-restaurant **dish hit list** | Tail cases `INT34` (14 calls), `INT20` (12), `INT15` (10), `INT31` (9) probe many menus sequentially |
| 7 | Rate Limiting & Abuse | `src/app/api/eval/token/route.ts:6-24` | In-memory `Map<string, number[]>` with **no eviction**; zero rate limits on `/api/auth/*`, `/api/chat`, `/mcp` | Per-lambda bypass on Vercel, unbounded RAM leak under spoofed IPs, LLM wallet-drain & brute-force exposure |
| 8 | Idempotency | `/api/cart/items`, `/api/orders`, `/api/auth/signup` | No `Idempotency-Key` header support; duplicate-email signup race not normalized cleanly | Flaky mobile 4G retries can double-increment cart quantities or fail abruptly |
| 9 | SSE Scalability | `src/app/api/orders/[id]/stream/route.ts:67` | Calls full `trackOrder()` (joins `orders` + `order_items` + `order_events`) every **2s** per open viewer; no `id:` / heartbeat / `Last-Event-ID` | ~50 DB queries/sec per 100 watching users; proxy timeouts drop idle connections |
| 10 | Security Headers & Observability | `next.config.ts`, API routes | Zero HTTP security headers (`HSTS`, `CSP`, `X-Frame-Options`, `nosniff`); no `/api/health`, no `x-request-id`, no `Server-Timing`, no structured JSON logs | Weak security posture; blind in production when diagnosing slow turns or DB hiccups |
| 11 | DB Indexes & Eval Hygiene | `src/db/schema.ts` | Missing composite indexes on `api_tokens`, `chat_messages`, `chat_threads`, `order_confirmations`, `guardrail_events`, `users(is_eval_user, created_at)`; no cleanup script for synthetic eval rows | Sequential scans as tables grow; Neon free-tier storage fills with test/eval rows |
| 12 | LLM Resilience & UX | `src/lib/agent/run-turn.ts` | No per-call timeout, retry with backoff, or automatic fallback provider; no optimistic cart steppers or ErrorBoundary | A single Meta `429` or slow completion fails the entire user turn harshly |

## What We Deliberately Do NOT Add (Right-Sized Engineering)

- **No Kubernetes / Kafka / Microservices split:** Unjustified operational overhead for a 120-restaurant, 3,000-dish commerce workload.
- **No mandatory paid Redis:** Use a clean `RateLimitStore` interface defaulting to Postgres / bounded-LRU (zero extra SaaS bills), with an optional Upstash Redis drop-in documented if QPS grows 100x.
- **No caching of safety-critical checkout state:** `preview_order` and `place_order` **always** bypass caches and read/lock Postgres directly inside `SELECT ... FOR UPDATE`.

---

## Global Constraints & Safety Guarantees

- **Zero contract breakage:** `POST /api/eval/token`, `/mcp`, exact 8 required tools, `R001`–`R120` / `D0001`–`D3000`, and all 40+6 eval assertions remain 100% compatible.
- **Never cache stale safety decisions:** Auth revocation immediately clears in-process cache; `place_order` and `preview_order` always hit Postgres live for user diet, allergens, `is_open`, and confirmation validity.
- **Strict secret redaction:** Structured logger strips `authorization`, `cookie`, `password`, `token`, `apiKey`, and email addresses before emitting JSON.

---

## Phase 1: Security, Auth & Database Foundations (~1.5h — Highest Impact)

### Task 1: Fix Token Leak, Async `scrypt`, Token Management & CSRF Defense

**Files:**
- Modify: `src/db/schema.ts` (add `scope`, `lastUsedAt` to `apiTokens`; add composite indexes for all 6 hot query paths)
- Modify: `src/lib/auth.ts`
- Modify: `src/app/api/chat/route.ts`
- Create: `src/app/api/profile/tokens/route.ts` (`GET` list active tokens, `DELETE` revoke single token or `all: true`)
- Create: `src/app/api/auth/logout-all/route.ts`
- Create: `src/lib/csrf.ts` (Origin/Referer check for cookie-authenticated state-changing `/api/*` routes; skips Bearer-auth `/mcp` and `/api/eval/token`)
- Test: `tests/unit/auth-and-csrf.test.ts`, extend `tests/integration/auth-and-isolation.test.ts`

**Changes:**
- [ ] Replace `crypto.scryptSync` with async `promisify(crypto.scrypt)` (`N=16384, r=8, p=1`, keeping `"scrypt:<salt>:<hash>"` format backwards compatible with existing hashes!).
- [ ] Add `scope` (`"web" | "mcp" | "internal" | "eval"`) and nullable `lastUsedAt` columns to `apiTokens`, plus **6 composite indexes**:
  - `api_tokens(user_id, revoked_at, expires_at)`
  - `chat_messages(thread_id, created_at)`
  - `chat_threads(user_id, updated_at)`
  - `order_confirmations(user_id, used_at, expires_at)`
  - `guardrail_events(created_at, code)`
  - `users(is_eval_user, created_at)`
- [ ] **Fix the token leak in `src/app/api/chat/route.ts`:** Mint internal turn token with `scope: "internal"` and **5-minute TTL**, and **always revoke it in `finally`** once `runGenieTurn` finishes (even on abort or error)!
- [ ] Add short-TTL (10s) bounded LRU token lookup cache (`max: 500`) inside `authenticateBearerToken`, bypassed when `{ fresh: true }` is requested (used by `preview_order`, `place_order`, `PATCH /api/profile`), and immediately invalidated on logout/revoke/profile update.
- [ ] Throttled async `lastUsedAt` update (only write if `> 60s` old so reads stay fast!).
- [ ] Add `GET /api/profile/tokens` (masked prefix only — never returns hash or plaintext), `DELETE /api/profile/tokens` (`{ tokenId }` or `{ all: true }`), and `POST /api/auth/logout-all`.
- [ ] Apply `assertSameOriginForCookieAuth(req)` on cookie-authenticated `POST/PATCH/DELETE /api/*` routes (no-op when `Authorization: Bearer` header is present).
- [ ] Push schema (`npx drizzle-kit push --force`), run tests, verify zero orphaned `internal` tokens after a chat turn!

**Expected Benefit:** Eliminates 100K+ orphan token growth, prevents event-loop blocking on concurrent logins, cuts redundant `api_tokens JOIN users` lookups by ~80% per multi-tool turn, enables instant token revocation & multi-device sign-out.

---

### Task 2: Serverless DB Pool Hardening & Health Check

**Files:**
- Modify: `src/db/index.ts`
- Create: `src/app/api/health/route.ts`
- Create: `scripts/cleanup-eval-data.ts` (adds `"db:cleanup": "tsx scripts/cleanup-eval-data.ts"`)

**Changes:**
- [ ] Fix `globalThis.__twiggyPgPool = pool` so it's cached in **both** dev and production!
- [ ] Tune pool for Vercel serverless + Neon pooler: `max: process.env.NODE_ENV === "production" ? 3 : 10`, `idleTimeoutMillis: 10_000`, `connectionTimeoutMillis: 5_000`, `statement_timeout: 8_000`, `allowExitOnIdle: true`.
- [ ] Add `GET /api/health` returning `{ status: "ok" | "degraded", db: { ok, latencyMs }, catalogCache: { warm, restaurants, dishes, hits, misses, ageMs }, uptimeSec, timestamp }` with HTTP `200`/`503` and `Cache-Control: no-store`.
- [ ] Create `scripts/cleanup-eval-data.ts` (supports `--dry-run` default and `--execute`) purging expired/revoked `api_tokens`, expired unused `order_confirmations`, expired `idempotency_keys`, and synthetic `is_eval_user = true` users older than 24h (cascades cleanly!).

**Expected Benefit:** Prevents Neon connection exhaustion under serverless concurrency spikes, gives instant readiness probing & cache visibility, keeps Neon free-tier clean forever.

---

### Task 3: Security Headers, Request IDs & Structured Logging

**Files:**
- Modify: `next.config.ts`
- Create: `src/lib/logger.ts`
- Create: `src/proxy.ts` *(verify Next.js 16 uses `proxy.ts` instead of `middleware.ts` before writing!)*

**Changes:**
- [ ] Add strict security headers in `next.config.ts`:
  - `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), geolocation=(), microphone=(self)` *(keeps Voice Ordering mic working!)*
  - `Content-Security-Policy` tuned cleanly for Next.js + Google Fonts + Neon/SSE same-origin (`connect-src 'self'`).
- [ ] Add `Cache-Control: no-store` on `/api/auth/*`, `/api/profile/*`, `/api/cart*`, `/api/orders*`, `/api/eval/token`.
- [ ] Add `src/lib/logger.ts` emitting single-line structured JSON (`ts`, `level`, `event`, `requestId`, `route`, `userId`, `latencyMs`, `dbMs`, `llmMs`, `tool`, `guardrailCode`, `errorCode`) with automatic key-based secret/PII redaction.
- [ ] Propagate `x-request-id` (reusing incoming UUID if valid, else `crypto.randomUUID()`) and `Server-Timing` (`db;dur=..., llm;dur=..., total;dur=...`) on key API routes (`/api/restaurants`, `/api/chat`, `/mcp`, `/api/orders`, `/api/health`).

**Expected Benefit:** Browser-grade OWASP header posture, correlated trace IDs across Vercel logs, pinpoint latency visibility (`db` vs `catalog` vs `llm` vs `mcp`).

### Checkpoint 1: Security & DB Foundation
- [ ] Schema pushed with all new columns + 6 composite indexes
- [ ] `npm test && npx tsc --noEmit && npm run build` PASS
- [ ] Security headers confirmed via `curl -I` and `/api/health` returns `200 OK`
- [ ] `scripts/cleanup-eval-data.ts --dry-run` prints exact orphan eval rows safely

---

## Phase 2: Latency, Scalability & Reliability (~2h — Measurable Eval Wins!)

### Task 4: In-Memory Versioned Catalog Cache + Cross-Restaurant Dish Search

**Files:**
- Create: `src/lib/catalog-cache.ts`
- Modify: `src/lib/commerce.ts` (`searchRestaurants`, `getMenu`, `addToCart` dish lookup)
- Modify: `src/lib/mcp/server.ts` (update `search_restaurants` description to highlight `top_matching_dishes`)
- Test: `tests/unit/catalog-cache.test.ts`

**Changes:**
- [ ] Build `getCatalog()` in `src/lib/catalog-cache.ts`: caches the 120 restaurants + 3,000 dishes (~1.5 MB RAM, indexed by `city`, `restaurantId`, and `dishId` Maps!) with **5-minute TTL**, single-flight promise coalescing (prevents thundering herd on cold start!), hit/miss counters, and explicit `invalidateCatalogCache()`.
- [ ] Keep **all dynamic safety & ETA calculations** computed fresh per user (`user.diet`, `user.allergens`, `user.lat/lng`, `isOpen`). *(Bonus note: `isOpen` can optionally refresh separately if mutable in future; right now it's seeded catalog state.)*
- [ ] Upgrade `searchRestaurants` output (backwards-compatible additive field!): add **`top_matching_dishes`** — flat top-8 compliant dishes across ALL matching open restaurants in the city, sorted by `(price/ETA/rating relevance)` with `{ dish_id, restaurant_id, restaurant_name, name, veg_type, jain_friendly, spice_level, price, eta_minutes, rating }`.
- [ ] Keep `placeOrder` and `previewOrder` reading **live from Postgres** inside `SELECT ... FOR UPDATE` (NEVER trusting cache for checkout!).

**Expected Benefit:**
- Drops `search_restaurants` / `get_menu` DB queries from **2 full queries (~100–250ms)** to **0 queries (<2ms warm)**.
- Directly crushes eval tail outliers (`INT34`: 14 → ~3–4 calls, `INT20`: 12 → ~3–4 calls, `INT15`: 10 → ~3–4 calls, `INT31`: 9 → ~3–4 calls) → lowers avg tool calls from **3.35 → ~2.1–2.5**, lowers p95 latency and token cost substantially!

---

### Task 5: Distributed Rate Limiting & API Idempotency

**Files:**
- Create: `src/db/schema.ts` additions (`rateLimitBuckets`, `idempotencyKeys`)
- Create: `src/lib/rate-limit.ts` (pluggable `RateLimitStore` interface: Postgres atomic `INSERT ... ON CONFLICT DO UPDATE` default + bounded-LRU local fallback if DB unreachable; returns `{ allowed, remaining, resetAt, retryAfterSec }`)
- Create: `src/lib/idempotency.ts` (`withIdempotency(userId, key, route, fn)` storing response status + JSON body with 24h TTL and unique `(user_id, key, route)` constraint)
- Modify: `src/app/api/eval/token/route.ts`, `src/app/api/auth/login/route.ts`, `src/app/api/auth/signup/route.ts`, `src/app/api/chat/route.ts`, `src/app/mcp/route.ts`, `src/app/api/cart/items/route.ts`, `src/app/api/orders/route.ts`
- Test: `tests/integration/rate-limit-and-idempotency.test.ts`

**Limits (generous for evals, strict against abuse):**
- `POST /api/auth/login`: `10 / min / IP`
- `POST /api/auth/signup`: `10 / min / IP` (plus clean `409 EMAIL_TAKEN` on unique race!)
- `POST /api/eval/token`: `60 / min / IP` (replaces leaking `Map`!)
- `POST /api/chat`: `25 / min / user` (LLM wallet protection!)
- `/mcp`: `120 / min / token` (prevents runaway agent loops!)
- Standard headers on responses: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, and `Retry-After` on `429`.

**Idempotency:**
- `POST /api/cart/items` and `POST /api/orders`: if client sends `Idempotency-Key` header, replay the exact stored response on retries (within 24h) instead of double-adding quantity or throwing confusing duplicates! Return `X-Idempotency-Replayed: true`.

**Expected Benefit:** Real multi-lambda rate limiting with zero memory leak and zero extra paid SaaS; safe mobile/network retries.

---

### Task 6: Adaptive, Lightweight SSE Order Tracking

**Files:**
- Modify: `src/app/api/orders/[id]/stream/route.ts`
- Modify: `src/lib/commerce.ts` (add lightweight `getOrderStatusSnapshot(user, orderId)` hitting **only** `orders` row + lazy transition check — no `order_items`/`order_events` join on idle ticks!)
- Modify: `src/components/LiveOrderTracker.tsx` (handle `event: order`, reconnect with `?lastEventId=...` / `Last-Event-ID`, show subtle connection indicator)

**Changes:**
- [ ] Emit proper SSE framing: `retry: 3000`, `id: ${status}:${eventCount}`, `event: order`, plus `: ping\n\n` heartbeat every 15s so CDN/proxies never kill idle streams.
- [ ] **Adaptive polling interval:** Poll at **2s** only within 6s of the next transition (`0s`, `20s`, `45s`, `90s`, `150s`), otherwise **5s** — and close immediately on `DELIVERED` / `CANCELLED`.
- [ ] Query only `orders` row on ticks; fetch full `trackOrder()` (with events/items) **only when `status` changes**.
- [ ] Honor `Last-Event-ID` header on reconnect so the client doesn't re-render duplicate frames.

**Expected Benefit:** Cuts steady-state SSE DB load by **~80%** per watching user while keeping transition latency snappy (≤2s).

---

### Task 7: LLM Timeout, Retry & Automatic Provider Fallback

**Files:**
- Modify: `src/lib/agent/provider.ts` (expose `getFallbackLanguageModel()` returning secondary provider only when its key is configured, e.g. `meta` → `gemini` or `groq` or `openrouter`)
- Modify: `src/lib/agent/run-turn.ts`
- Test: `tests/unit/resilience.test.ts`

**Changes:**
- [ ] Wrap LLM calls with `AbortSignal.timeout(25_000)` (so hung upstream calls fail cleanly inside Vercel's function budget instead of timing out the whole lambda at 60s!).
- [ ] Add **1 jittered retry** (400–900ms backoff) on transient `429` / `500` / `502` / `503` / network errors (only **before** any text/side-effect mutation was emitted — never blindly retry a turn that already called `add_to_cart` or `place_order`!).
- [ ] Automatic fallback to secondary configured provider (`getFallbackLanguageModel()`) on hard upstream failure before side effects, tagging `provider` / `modelId` / `fallbackUsed` in logs and `done` event.

**Expected Benefit:** Eliminates raw stream hangs & transient Meta API blips during live walkthroughs and evaluator runs.

### Checkpoint 2: Performance & Resilience Complete
- [ ] All unit + integration tests PASS against live Neon
- [ ] `npm run typecheck && npm run build` PASS
- [ ] Verify `/api/health` shows cache warming & DB latency

---

## Phase 3: Production UX, Token Console & Metrics (~1h)

### Task 8: Active MCP Token Manager, Optimistic Cart UI & System Diagnostics

**Files:**
- Create: `src/app/error.tsx`, `src/app/loading.tsx` (graceful App Router error/loading boundaries!)
- Create: `src/app/api/metrics/route.ts` (read-only non-PII JSON: guardrail blocks by code in last 24h, catalog cache stats, active eval user count, avg turn tool count/order count — protected by auth or safe aggregates only!)
- Modify: `src/app/profile/page.tsx` (add **Active Sessions & MCP Tokens** table with masked prefix, label, scope, `lastUsedAt`, expiry, **Revoke** button, and **Sign Out All Devices** button!)
- Modify: `src/components/CartPanel.tsx` (optimistic `+`/`-`/remove updates with instant UI feedback and automatic rollback on error!)
- Create: `src/app/status/page.tsx` (compact warm-editorial **System Health & Guardrails Console** showing live DB ping latency, catalog cache hit rate, guardrail blocks breakdown, and link to `/api/health` — killer walkthrough demo screen!)

**Expected Benefit:** Instant perceived responsiveness in cart edits, real session security UX (users can revoke leaked tokens themselves), and live system-design observability for the 20-minute walkthrough!

---

## Phase 4: Quantify Before/After & Deploy (~1h)

### Task 9: Load Probe, Post-Hardening 46-Case Eval & Documentation

**Files:**
- Create: `scripts/load-check.ts` (concurrent probe: 20× `/api/health`, 20× `/api/restaurants`, 10× `/mcp` `tools/list`, double-submit `Idempotency-Key` check, rate-limit `429` + `Retry-After` check, security header assertions)
- Update: `EVALS.md`, `README.md`, `ARCHITECTURE.md` (add `System Design & Scaling Notes` section with honest before/after table + Mermaid diagram showing cache, rate limiter, async auth, adaptive SSE, and fallback LLM!)
- Create: `evals/results/hardened.json`, `evals/results/hardened.md`

**Verification Steps:**
- [ ] Run `npx vitest run` (all unit + live-DB + rate-limit + idempotency + cache + resilience tests PASS).
- [ ] Run `npm run typecheck && npm run build` (0 errors).
- [ ] Push to `origin/main` (auto-deploys to Vercel `https://twiggy-genie-two-indol.vercel.app`).
- [ ] Run `scripts/load-check.ts` against **`https://twiggy-genie-two-indol.vercel.app`** — confirm security headers, `429` + `Retry-After`, idempotency replay, and p50/p95 `/api/restaurants` drop!
- [ ] Run **full 46-case eval (`--out hardened`)** comparing directly against `baseline.md`:
  - Task success: **46/46 (100.0%)** preserved (0 violations!)
  - Avg tool calls: target **3.35 → ≤2.6** (check `INT34`, `INT20`, `INT15`, `INT31`!)
  - p50 / p95 latency & total cost: record exact delta honestly!
- [ ] Run `npx tsx scripts/cleanup-eval-data.ts --execute` once to wipe accumulated test rows cleanly from Neon!
- [ ] Commit & push final docs/reports to `origin/main`.

---

## Expected Before vs. After Summary (To Measure & Verify Honestly)

| Dimension | Current Baseline (`541064a`) | Target After Hardening |
|---|---|---|
| Orphan tokens per 1,000 chat turns | **1,000 leaked 24h DB rows** | **0** (5m scoped + revoked in `finally`) |
| Password hashing | Sync `scryptSync` (blocks event loop) | Async `scrypt` (non-blocking) |
| Token revocation & session UX | No list/revoke UI, no logout-all | Full `/profile` token table + revoke + logout-all |
| Serverless DB pool | Uncached ref in prod, `max: 10`, no timeout | Properly cached `max: 3`, `statement_timeout: 8s` |
| `search_restaurants` DB cost | ~500 rows fetched per call | **0 DB queries** (5m TTL RAM cache, <2ms warm) |
| Auth DB lookup per 6-tool turn | ~7 `api_tokens JOIN users` queries | **1–2** (10s LRU cache; bypassed on checkout!) |
| Rate limiting | Leaking in-memory `Map`, `/api/eval/token` only | Postgres-backed atomic limiter on 5 routes + `429`/`Retry-After` |
| Mobile/network retry safety | No `Idempotency-Key` | `Idempotency-Key` replay on cart & orders |
| SSE tracking load / viewer | Full 3-table join every 2s, no heartbeat | Single-row adaptive 2s/5s poll + `Last-Event-ID` + heartbeat |
| HTTP security headers | None | `HSTS`, `CSP`, `X-Frame-Options`, `nosniff`, `Permissions-Policy` |
| Observability | `console.warn` only | Structured redacted JSON logs, `x-request-id`, `Server-Timing`, `/api/health`, `/status` |
| Eval tail (`INT34/20/15/31`) | 14 / 12 / 10 / 9 tool calls | Target ≤4–5 via flat `top_matching_dishes` |
| LLM fault tolerance | Raw failure on timeout/429 | 25s timeout, safe pre-mutation retry + optional provider fallback |

## Walkthrough Bonus Talking Points This Unlocks

1. **"How do you scale auth & MCP without breaking safety?"** → 10s bounded LRU auth cache + async `scrypt` + **explicit cache bypass** on `preview_order`/`place_order` + immediate invalidation on revoke/profile edit.
2. **"How did you cut latency & cost measurably?"** → Point straight at `baseline.md` vs `hardened.md` (`Server-Timing` + `catalog-cache.ts` + `top_matching_dishes` cutting `INT34`/`INT20`/`INT15` calls!).
3. **"Why Postgres-backed rate limiting & lazy adaptive SSE instead of Redis/WebSockets?"** → Right-sized trade-off on serverless Vercel + Neon free tier with clean interfaces (`RateLimitStore`) ready for Upstash Redis at 100x scale.
4. **"What real production bug did you find when auditing your own code?"** → Leaked 24h `genie-chat-turn` tokens in `src/app/api/chat/route.ts`, unbounded `ipHits` Map in `/api/eval/token`, and prod `globalThis.__twiggyPgPool` gap in `src/db/index.ts`!
