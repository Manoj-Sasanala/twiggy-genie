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
        ChatAPI["POST /api/chat (Streaming SSE)"]
        TurnGate["Agent Turn Gate (src/lib/agent/turn-gate.ts)"]
        REST["Commerce & Auth REST (/api/*)"]
        EvalTok["POST /api/eval/token"]
        MCP["Streamable HTTP MCP (/mcp)"]
    end

    subgraph Core["Shared Pure & Service Layer"]
        Auth["Auth & Bearer Tokens (src/lib/auth.ts)"]
        Commerce["Commerce Service (src/lib/commerce.ts)"]
        Guardrails["Guardrails (src/lib/guardrails.ts)"]
        Sanitize["Catalog Sanitizer (src/lib/sanitize.ts)"]
        ETA["ETA Math (src/lib/eta.ts)"]
        Lifecycle["Order Lifecycle (src/lib/order-lifecycle.ts)"]
    end

    DB[("Postgres (Neon / pg Pool)")]

    WebUI --> ChatAPI
    WebUI --> REST
    Eval --> EvalTok
    Eval --> ChatAPI
    Eval --> MCP
    ExtMCP --> MCP

    ChatAPI --> TurnGate
    TurnGate -->|"HTTP + Bearer Token"| MCP
    MCP --> Auth
    REST --> Auth
    EvalTok --> Auth

    MCP --> Commerce
    REST --> Commerce

    Commerce --> Guardrails
    Commerce --> Sanitize
    Commerce --> ETA
    Commerce --> Lifecycle
    Commerce --> DB
    Auth --> DB
```

### Key Architectural Choices

- **Stateless Streamable HTTP MCP (`sessionIdGenerator: undefined`):** Every `/mcp` request authenticates strictly via `Authorization: Bearer <token>` and constructs a fresh request-scoped server. No sticky in-memory session map is required, making serverless deployments resilient across cold starts and horizontal scaling.
- **Interactive SQL transactions via `pg` Pool:** `place_order` requires `SELECT ... FOR UPDATE` row locks on both `order_confirmations` and `carts` to prevent double-spend races and stale-cart checkouts.
- **Single source of truth for safety:** Both REST routes and MCP tools call `src/lib/commerce.ts`, which delegates to pure, unit-tested modules (`guardrails.ts`, `sanitize.ts`, `eta.ts`, `order-lifecycle.ts`). Safety rules are enforced in **code**, never only in LLM prompts.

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
- **SSE streaming (`GET /api/orders/:id/stream`):** Emits the current computed status immediately and checks the DB every 2s (up to 50s per connection; client `EventSource` auto-reconnects), appending any missing `order_events` rows lazily. Zero background workers or cron jobs are needed, and every request sees the exact same deterministic state.
