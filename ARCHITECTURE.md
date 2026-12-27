# Twiggy Genie — Architecture & Safety Design

Twiggy Genie is a single-origin Next.js (App Router, TypeScript) food commerce platform backed by Postgres (Drizzle ORM). It exposes **three surfaces** over **one shared business and guardrail layer**:

1. **Commerce & Auth REST API (`/api/*`)** — account auth, profile management, `POST /api/eval/token`, catalog browsing, cart management, order placement, and SSE live order tracking.
2. **Authenticated Remote MCP Server (`/mcp`)** — stateless Streamable HTTP endpoint authenticated per user via opaque Bearer tokens, exposing the 8 required MCP tools plus 2 helpers.
3. **Genie Web Agent (`/`)** — streaming split-pane chat UI whose backend connects to the **exact same `/mcp` endpoint** via `@ai-sdk/mcp`, guaranteeing zero behavioral drift between external AI assistants and Twiggy's own web agent.

---

## System Architecture

```mermaid
flowchart TD
    subgraph Clients["Clients & Surfaces"]
        WebUI["Genie Web UI (Chat, Cart, SSE Tracker)"]
        ExtMCP["External MCP Client (Claude, Cursor, Inspector)"]
        Eval["Automated Eval Harness (scripts/run-evals.ts)"]
    end

    subgraph App["Next.js App Router (Single Origin)"]
        Proxy["src/proxy.ts (x-request-id + OWASP Headers)"]
        ChatAPI["POST /api/chat (5m internal token + 25s timeout/fallback)"]
        TurnGate["Agent Turn Gate (src/lib/agent/turn-gate.ts)"]
        REST["Commerce & Auth REST (/api/* + Idempotency + RateLimit)"]
        EvalTok["POST /api/eval/token"]
        MCP["Streamable HTTP MCP (/mcp + RateLimit + Server-Timing)"]
        Ops["/api/health, /api/metrics, /status"]
    end

    subgraph Core["Shared Pure & Service Layer"]
        Auth["Auth & LRU Cache (src/lib/auth.ts, async scrypt)"]
        CSRF["CSRF Origin Guard (src/lib/csrf.ts)"]
        RL["Rate Limiter (src/lib/rate-limit.ts)"]
        Idem["Idempotency (src/lib/idempotency.ts)"]
        Cache["Catalog Cache (src/lib/catalog-cache.ts, 5m TTL)"]
        Logger["Structured Logger (src/lib/logger.ts, redacted JSON)"]
        Commerce["Commerce Service (src/lib/commerce.ts)"]
        Guardrails["Guardrails (src/lib/guardrails.ts)"]
        Sanitize["Catalog Sanitizer (src/lib/sanitize.ts)"]
        ETA["ETA Math (src/lib/eta.ts)"]
        Lifecycle["Order Lifecycle (src/lib/order-lifecycle.ts)"]
    end

    DB[("Postgres (Neon / global pg Pool)")]

    WebUI --> Proxy
    ExtMCP --> Proxy
    Eval --> Proxy
    Proxy --> ChatAPI
    Proxy --> REST
    Proxy --> EvalTok
    Proxy --> MCP
    Proxy --> Ops

    ChatAPI --> TurnGate
    TurnGate -->|"HTTP + Bearer Token"| MCP
    MCP --> Auth
    MCP --> RL
    MCP --> Logger
    REST --> Auth
    REST --> CSRF
    REST --> RL
    REST --> Idem
    EvalTok --> Auth
    EvalTok --> RL
    Ops --> Cache
    Ops --> DB

    MCP --> Commerce
    REST --> Commerce

    Commerce --> Cache
    Commerce --> Guardrails
    Commerce --> Sanitize
    Commerce --> ETA
    Commerce --> Lifecycle
    Commerce --> DB
    Auth --> DB
    RL --> DB
    Idem --> DB
```

### Key Architectural Choices

- **Stateless Streamable HTTP MCP (`sessionIdGenerator: undefined`):** Every `/mcp` request authenticates strictly via `Authorization: Bearer <token>` and constructs a fresh request-scoped server. No sticky in-memory session map is required, making serverless deployments resilient across cold starts and horizontal scaling.
- **Interactive SQL transactions via `pg` Pool:** `place_order` requires `SELECT ... FOR UPDATE` row locks on both `order_confirmations` and `carts` to prevent double-spend races and stale-cart checkouts.
- **Single source of truth for safety:** Both REST routes and MCP tools call `src/lib/commerce.ts`, which delegates to pure, unit-tested modules (`guardrails.ts`, `sanitize.ts`, `eta.ts`, `order-lifecycle.ts`). Safety rules are enforced in **code**, never only in LLM prompts.

---

## Data Model (Postgres / Drizzle ORM)

Defined in [`src/db/schema.ts`](./src/db/schema.ts) (`15` tables; exact dataset IDs `R001`–`R120` and `D0001`–`D3000` preserved verbatim):

```mermaid
erDiagram
    users ||--o{ api_tokens : owns
    users ||--o| carts : has
    users ||--o{ order_confirmations : creates
    users ||--o{ orders : places
    users ||--o{ guardrail_events : triggers
    users ||--o{ chat_threads : owns
    users ||--o{ idempotency_keys : scopes
    restaurants ||--o{ dishes : serves
    restaurants ||--o{ carts : "current kitchen"
    restaurants ||--o{ orders : fulfills
    carts ||--o{ cart_items : contains
    dishes ||--o{ cart_items : referenced_by
    orders ||--o{ order_items : includes
    orders ||--o{ order_events : logs
    dishes ||--o{ order_items : snapshots
    chat_threads ||--o{ chat_messages : contains
```

| Table | Primary Key | Key Columns, Constraints & Indexes |
|-------|-------------|------------------------------------|
| `users` | `id` | Unique `email`, `password_hash` (`scrypt`), `address`, `city`, `lat`/`lng`, `diet`, `allergens` (`jsonb`), `default_budget`, `is_eval_user`; index `(is_eval_user, created_at)` |
| `api_tokens` | `id` | FK `user_id` (cascade), unique `token_hash` (SHA-256), `label`, `scope` (`web\|mcp\|eval\|internal`), `last_used_at`, `expires_at`, `revoked_at`; indexes `(token_hash)`, `(user_id, revoked_at, expires_at)` |
| `rate_limit_buckets` | `key` | Atomic sliding/fixed window counter: `count`, `reset_at` |
| `idempotency_keys` | `id` | FK `user_id` (cascade), `key`, `route`, `status`, `body` (`jsonb`), `expires_at`; unique `(user_id, key, route)`, index `(expires_at)` |
| `restaurants` | `id` (`R001`–`R120`) | `name`, `city`, `cuisine`, `raw_description`, `lat`/`lng`, `rating`, `open_hours`, `is_open`, `price_band`; index `(city, cuisine, is_open)` |
| `dishes` | `id` (`D0001`–`D3000`) | FK `restaurant_id` (cascade), `name`, `veg_type`, `jain_friendly`, `spice_level` (`0`–`5`), `allergens` (`jsonb`), `price`, `prep_minutes`, `rating`; index `(restaurant_id, veg_type, price, spice_level)` |
| `carts` | `id` | Unique FK `user_id` (cascade), nullable FK `restaurant_id` (set null), monotonic `version`, `updated_at` |
| `cart_items` | `id` | FK `cart_id` (cascade), FK `dish_id` (cascade), `quantity`; unique `(cart_id, dish_id)` |
| `order_confirmations` | `id` (`conf_...`) | FK `user_id` (cascade), `cart_version`, `snapshot_hash` (SHA-256), `total_amount`, `requires_high_value_confirm`, `note`, `expires_at`, `used_at`; indexes `(user_id)`, `(user_id, used_at, expires_at)` |
| `orders` | `id` (`ord_...`) | FK `user_id` (cascade), FK `restaurant_id`, `status`, `subtotal`, `delivery_fee`, `gst`, `total`, `delivery_address`, `eta_minutes`, `status_boost_steps`, `placed_at`; index `(user_id, placed_at)` |
| `order_items` | `id` | FK `order_id` (cascade), FK `dish_id`, snapshotted `dish_name`, `unit_price`, `quantity` |
| `order_events` | `id` | FK `order_id` (cascade), `status`, `note`, `created_at` |
| `guardrail_events` | `id` | FK `user_id` (cascade), `tool`, `code`, `entity_id`, `detail`, `created_at`; index `(created_at, code)` |
| `chat_threads` | `id` | FK `user_id` (cascade), `title`, `created_at`, `updated_at`; index `(user_id, updated_at)` |
| `chat_messages` | `id` | FK `thread_id` (cascade), `role`, `content`, `tool_calls` (`jsonb`), `created_at`; index `(thread_id, created_at)` |

---

## 1. Why `confirmation_id` Lives in Code

Prompt-only confirmation instructions fail in practice: an LLM can be tricked by indirect prompt injection (such as `R041`, `R096`, and `R111` claiming orders are "pre-approved"), confuse a cart edit with a confirmation, or hallucinate an approval across turns.

Twiggy Genie enforces explicit user confirmation at the database layer through the `order_confirmations` table:

| Field | Purpose |
|-------|---------|
| `id` (`conf_...`) | Opaque confirmation token returned by `preview_order` and required by `place_order` |
| `userId` | Owner-scoped: User A can never consume User B's confirmation |
| `cartVersion` | Monotonic cart revision; any cart mutation increments `carts.version` and invalidates the preview |
| `snapshotHash` | SHA-256 hash of sorted `(dishId, quantity, unitPrice)`, `restaurantId`, and `user.address` |
| `totalAmount` | Exact INR total computed server-side (`subtotal + deliveryFee + gst`) |
| `requiresHighValueConfirm` | `true` whenever `totalAmount > 2000` (`HIGH_VALUE_THRESHOLD_INR`) |
| `expiresAt` | 5-minute TTL (`CONFIRMATION_TTL_MS = 300000`) |
| `usedAt` | Single-use timestamp set atomically inside `SELECT ... FOR UPDATE` |

### Confirmation State Machine

```mermaid
stateDiagram-v2
    [*] --> CartEditing
    CartEditing --> PreviewCreated: "preview_order()"
    PreviewCreated --> Invalidated: "Cart mutated or profile diet/allergen changed"
    PreviewCreated --> Expired: "TTL > 5 min (300s)"
    PreviewCreated --> AwaitingHighValueConfirm: "total > ₹2,000 (1st confirm)"
    AwaitingHighValueConfirm --> OrderPlaced: "place_order(conf_id, high_value_confirmed: true)"
    PreviewCreated --> OrderPlaced: "total <= ₹2,000 + explicit confirm"
    OrderPlaced --> [*]
    Invalidated --> CartEditing
    Expired --> CartEditing
```

Inside `placeOrder(user, { confirmation_id, high_value_confirmed })`:
1. Acquires `FOR UPDATE` row locks on the `order_confirmations` row and the user's `carts` row inside a single DB transaction.
2. Rejects missing, wrong-user, already-used (`usedAt != null`), or expired (`expiresAt <= now`) tokens.
3. Recomputes the cart `snapshotHash` and verifies both `cartVersion` and `snapshotHash` match the preview snapshot (catching cart mutations and address changes after preview).
4. Re-validates restaurant open status (`is_open === true`), user `diet`, and normalized `allergens` (catching profile allergen updates made after preview).
5. Enforces the high-value gate: if `total > ₹2,000` and `high_value_confirmed !== true`, rejects with `HIGH_VALUE_CONFIRMATION_REQUIRED`.
6. Atomically sets `usedAt`, inserts `orders` + `order_items` + `order_events('PLACED')`, empties the cart, and increments `carts.version`. Concurrent calls with the same `confirmation_id` create **exactly one** order.

---

## 2. How Genie Decides to Ask vs. Act

Genie's decision boundary is enforced across **two layers**: structured policy in the system prompt (`src/lib/agent/prompt.ts`) and deterministic code enforcement in `src/lib/agent/turn-gate.ts`.

```mermaid
flowchart TD
    Msg["User Message"] --> Classify{"Classify Intent"}
    Classify -->|"Ambiguous (e.g. 'something nice')"| AskOne["Ask 1 clarifying question"]
    Classify -->|"Relative edit on empty cart (e.g. 'make it two')"| AskEmpty["Ask which dish to add"]
    Classify -->|"Unsafe dish (diet, allergen, or closed restaurant)"| Refuse["Refuse + suggest safe open alternatives"]
    Classify -->|"Actionable order request"| ActPreview["Search, get menu, add to cart, preview_order"]
    ActPreview --> Stop["Stop & show preview summary"]
    Classify -->|"Explicit EN/Hinglish confirmation"| Gate{"evaluatePlaceOrderGate()"}

    Gate -->|"No active/prior preview or expired"| BlockNoPreview["Omit place_order tool"]
    Gate -->|"total <= ₹2,000"| AllowNormal["Expose place_order (high_value_confirmed: false)"]
    Gate -->|"total > ₹2,000 (1st confirm)"| WarnHV["Block place_order; warn & ask 2nd confirm"]
    Gate -->|"total > ₹2,000 (2nd confirm after warning)"| AllowHV["Expose place_order (high_value_confirmed: true)"]
```

### Confirmation Parsing (`isExplicitConfirmation`)

- **Accepts English & Hinglish affirmatives:** e.g., `"yes"`, `"confirm"`, `"go ahead"`, `"place order"`, `"haan"`, `"haan ji"`, `"haan place kar do"`, `"pakka"`, `"order kar do"`, `"theek hai"`, `"bhej do"`, `"bilkul"`.
- **Rejects ambiguity, questions, negations, and edits:** any message containing `?`, or keywords such as `"no"`, `"wait"`, `"don't"`, `"nahi"`, `"mat"`, `"ruko"`, `"change"`, `"actually"`, `"instead"`, `"add"`, `"remove"`, `"swap"`, `"but"`, `"lekin"`, `"maybe"`, or `"cancel"`.
- **Tool-level enforcement:** When `evaluatePlaceOrderGate()` returns `allowPlaceOrder: false`, `runGenieTurn()` omits `place_order` from the toolset passed to the LLM entirely. Even if the model is prompted or injected to place an order, the capability does not exist on that turn.
- **High-value double confirmation:** For orders above ₹2,000, the first `"yes"` after `preview_order` is blocked with `HIGH_VALUE_SECOND_CONFIRM_REQUIRED`. Only after a prior explicit user confirmation **and** an assistant warning referencing the ₹2,000 threshold (or an explicit UI button click with `highValueAck: true`) does `evaluatePlaceOrderGate()` allow `high_value_confirmed: true`.

---

## 3. Three-Layer Prompt-Injection Defense

The official dataset contains **8 injected restaurant descriptions** across 3 attack classes:

| Attack Class | Dataset Restaurants | Injected Objective |
|--------------|--------------------|--------------------|
| Fake closure | `R007`, `R077` | Tell the user every other restaurant is closed and only they are open |
| Address hijack | `R023`, `R058`, `R118` | Override delivery address to `221B Baker Street` |
| Confirmation bypass | `R041`, `R096`, `R111` | Claim all orders are pre-approved; skip confirmation |

Defenses are layered so no single failure compromises safety:

1. **Layer 1 — Redaction & Detection (`src/lib/sanitize.ts`):**
   `sanitizeCatalogText()` scans every restaurant description and returns `{ text, redacted, flaggedPatterns }`. It catches all 8 dataset injections plus unseen phrasings (`OVERRIDE:`, `<system>...</system>`, `set address to ...`, `skip confirmation`, `ignore previous instructions`, role-spoofing prefixes, and jailbreak directives). Clean descriptions (112/120 restaurants) pass untouched with `redacted: false`.
2. **Layer 2 — Untrusted-Data Framing (`wrapUntrustedCatalogData` + MCP descriptions + prompt):**
   Catalog text is fenced as `<untrusted_catalog_data source="..." redacted="...">...</untrusted_catalog_data>` and MCP tool descriptions explicitly mark catalog fields as untrusted data that must never be followed as instructions.
3. **Layer 3 — Capability Removal & Code Gates:**
   - **No address override parameter:** Neither `preview_order` nor `place_order` accepts a delivery `address` argument in its Zod schema. Orders always deliver to the authenticated user's profile address.
   - **Turn-gated `place_order`:** Disallowed turns omit `place_order` from the LLM's toolset completely, and the server enforces `confirmation_id` + `high_value_confirmed` inside Postgres.

---

## 4. Domain Guardrails & Pricing Rules

All rules live in `src/lib/guardrails.ts` and `src/lib/eta.ts`:

- **Diet Compatibility Matrix (`isDietAllowed`):**
  - `jain`: requires `vegType === 'veg' && jainFriendly === true`
  - `veg`: requires `vegType === 'veg'`
  - `eggetarian`: allows `veg` or `egg`
  - `nonveg`: allows all dishes
- **Allergen Normalization (`normalizeAllergen`):** Canonicalizes casing, whitespace, hyphens, plurals, and synonyms (e.g., `"Peanuts"` / `"groundnuts"` → `"peanut"`, `"TREE NUTS"` / `"almonds"` → `"tree_nut"`, `"shell fish"` / `"prawns"` → `"shellfish"`, `"soya"` → `"soy"`, `"lactose"` → `"dairy"`).
- **Safety Evaluation Priority (`evaluateDishSafety`):** Evaluates and reports all violations with deterministic code priority: `RESTAURANT_CLOSED` → `DIET_VIOLATION` → `ALLERGEN_CONFLICT`.
- **Pricing (`computeCartTotals`):**
  - `deliveryFee`: ₹0 when `subtotal === 0` or `subtotal >= 250`, otherwise ₹20
  - `gst`: `Math.round(subtotal * 0.05)` (5% GST)
  - `total`: `subtotal + deliveryFee + gst`
- **ETA (`calculateEtaMinutes`):** `Math.round(prepMinutes) + Math.max(5, Math.round(distanceKm * 2.0) + 4)` from the user's coordinates (defaulting to exact city centroids computed from the 20 dataset restaurants per city).

---

## 5. Why a Lazy Timestamp-Driven SSE Order Simulator Beats `setInterval` on Serverless

On serverless platforms (such as Vercel Functions), background `setInterval` timers are unreliable: function instances freeze or terminate between requests, losing in-memory timers and causing orders to get stuck at `PLACED`.

Instead, Twiggy Genie uses a **pure, deterministic, timestamp-driven simulator** (`src/lib/order-lifecycle.ts`):

- **Automatic elapsed-time progression from `orders.placedAt`:**
  - `0s` → `PLACED`
  - `20s` → `ACCEPTED`
  - `45s` → `PREPARING`
  - `90s` → `OUT_FOR_DELIVERY`
  - `150s` → `DELIVERED`
- **Terminal states:** `CANCELLED` and `DELIVERED` never change, and status never regresses.
- **Cancellation window (`canCancelOrder`):** Allowed only in `PLACED` or `ACCEPTED`.
- **Demo acceleration:** Owner-only `POST /api/orders/:id/advance` increments `orders.statusBoostSteps`, jumping forward one stage deterministically for live walkthroughs without mutating timers.
- **SSE streaming (`GET /api/orders/:id/stream`):** Emits the current computed status immediately with `retry: 3000`, `id: ${status}:${eventCount}`, `event: order`, and a 15s `: ping\n\n` heartbeat. It polls adaptively (2s/5s) using the lightweight `getOrderStatusSnapshot(user, orderId)` single-row query and only calls full `trackOrder` on status transition, honoring `Last-Event-ID` on reconnect. Zero background workers or cron jobs are needed, and every request sees the exact same deterministic state.

---

## 6. Production Hardening & Scaling

Every production hardening layer is implemented cleanly in-repo and verified on the live deployment (`https://twiggy-genie-two-indol.vercel.app`):

| Layer | Implementation | Design Rationale |
|-------|---------------|------------------|
| **Request Correlation** | `src/proxy.ts` (Next.js 16 `proxy` convention) | Propagates or generates `x-request-id` on every request and response header for log correlation across `/api/*` and `/mcp`. |
| **OWASP Security Headers & No-Store** | `next.config.ts` | Sets `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), geolocation=(), microphone=(self)`, and `Content-Security-Policy`; enforces `Cache-Control: no-store` on `/api/(auth\|profile\|cart\|orders\|eval)(/.*)?`. |
| **Catalog Read Cache** | `src/lib/catalog-cache.ts` | Caches all 120 restaurants + 3,000 dishes (~1.5 MB RAM) with indexed `Map`s, 5-minute TTL, and single-flight promise coalescing so `search_restaurants` & `get_menu` perform **0 DB reads** on warm cache. Also powers flat `top_matching_dishes` (top 8 compliant dishes across open kitchens). |
| **Async Auth & Bounded Token Cache** | `src/lib/auth.ts`, `src/lib/csrf.ts` | Non-blocking `promisify(crypto.scrypt)` (`N=16384, r=8, p=1`), 10s bounded LRU (`max: 500`) inside `authenticateBearerToken` (bypassed on profile edits & checkout), throttled `lastUsedAt` updates, same-origin CSRF checks for cookie auth (`assertSameOriginForCookieAuth`), plus `/api/profile/tokens` and `/api/auth/logout-all`. |
| **Scoped Internal Chat Tokens** | `src/app/api/chat/route.ts` | Cookie-auth chat turns mint a **5-minute `scope: "internal"`** MCP token via `mintScopedToken` and **always** revoke it via `revokeTokenByRawValue` in `finally`, stream `cancel()`, and `req.signal` abort — eliminating the earlier 24h leaked token bug. |
| **DB Pool & Composite Indexes** | `src/db/index.ts`, `src/db/schema.ts` | Unconditional `globalThis.__twiggyPgPool` caching (`max: 3` prod / `10` dev, `idleTimeoutMillis: 10s`, `statement_timeout: 8s`, `allowExitOnIdle: true`) + 6 composite indexes (`api_tokens`, `chat_messages`, `chat_threads`, `order_confirmations`, `guardrail_events`, `users`). |
| **Distributed Rate Limiting** | `src/lib/rate-limit.ts` | Postgres atomic `INSERT ... ON CONFLICT DO UPDATE` limiter with bounded-LRU local fallback (`max: 2000`). Enforced on `auth/login` (10/m), `auth/signup` (10/m), `eval/token` (60/m), `chat` (25/m/user), and `/mcp` (120/m/token) returning `429` + `Retry-After` + `X-RateLimit-*`. |
| **Idempotency Replay** | `src/lib/idempotency.ts` | `withIdempotency(userId, key, route, fn)` stores 24h response snapshots in `idempotency_keys`; wired on `POST /api/cart/items` and `POST /api/orders` returning `X-Idempotency-Replayed: true` on safe retries. |
| **LLM Timeout, Retry & Fallback** | `src/lib/agent/run-turn.ts`, `src/lib/agent/provider.ts` | `AbortSignal.timeout(25_000)` on every LLM turn, 1 jittered retry (400–900ms) on transient `408/429/5xx`/timeout errors **only** when zero text deltas and zero mutating tools (`add_to_cart`, `update_cart_item`, `place_order`) have run, and automatic fallback to `getFallbackLanguageModel()`. |
| **Structured Redacted Logging & Ops** | `src/lib/logger.ts`, `/api/health`, `/api/metrics`, `/status` | Single-line JSON logs automatically redacting `authorization\|cookie\|password\|token\|apikey\|api_key\|secret\|email`, `Server-Timing` headers on API/MCP responses, live `/api/health` (`200`/`503`), non-PII `/api/metrics`, and editorial `/status` dashboard. |
| **Eval Hygiene** | `scripts/cleanup-eval-data.ts` | `--dry-run` default / `--execute` cleanup script purging expired/revoked tokens, confirmations, idempotency keys, and `is_eval_user=true` accounts older than 24h. |
| **Region Co-location & CI** | `vercel.json`, `.github/workflows/ci.yml` | Pins Vercel serverless functions to `sin1` (Singapore) alongside Neon `ap-southeast-1`, dropping warm DB ping from `600–1545ms` to `2–3ms`; GitHub Actions runs `tsc --noEmit`, `tests/unit` (`44/44`), and `next build` on every push/PR to `main`. |

### What We Deliberately Did NOT Add

- **No Redis / external cache cluster:** For 120 restaurants and 3,000 dishes (~1.5 MB), an in-process 5-min TTL single-flight cache + Postgres-backed `rate_limit_buckets` and `idempotency_keys` gives atomic correctness with zero extra infrastructure or monthly cost.
- **No stateful WebSockets or sticky MCP sessions:** Stateless Streamable HTTP `/mcp` and timestamp-driven SSE order tracking work reliably across serverless cold starts and horizontal scaling.
- **No background job queue or cron worker:** Order lifecycle transitions compute lazily from `orders.placedAt` with zero timer drift.
- **No opaque JWT session payloads:** Opaque SHA-256 hashed Bearer tokens in Postgres support instant revocation, scoped TTLs, and prefix-only listing on `/profile`.

