# Twiggy Genie

Multi-user food commerce backend seeded from the official Twiggy Genie v1 dataset (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`), an authenticated stateless **Streamable HTTP MCP server** at `/mcp`, and **Genie** — a streaming web agent that connects to the exact same `/mcp` endpoint with code-enforced safety guardrails.

- **Live Web App (Genie):** https://twiggy-genie-two-indol.vercel.app
- **Live MCP Endpoint:** `https://twiggy-genie-two-indol.vercel.app/mcp`
- **Public GitHub Repo:** https://github.com/Manoj-Sasanala/twiggy-genie
- **Environment Template:** [`.env.example`](./.env.example)
- **Architecture & Data Model:** [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Evaluation Methodology & Reports:** [EVALS.md](./EVALS.md)
- **20-Minute Walkthrough Guide:** [WALKTHROUGH.md](./WALKTHROUGH.md)
- **Task Checklist:** [tasks/todo.md](./tasks/todo.md)

## Architecture Summary

A single Next.js 16 (App Router, TypeScript) application backed by Postgres (Drizzle ORM) serves three surfaces on one origin:

1. **Commerce & Auth REST API (`/api/*`)** — signup/login (`scrypt` + SHA-256 opaque tokens), profile & MCP token generator, restaurant/menu search, cart management, transactional order placement, SSE live order stream, and `POST /api/eval/token`.
2. **Remote Streamable HTTP MCP Server (`/mcp`)** — stateless `WebStandardStreamableHTTPServerTransport` authenticated via `Authorization: Bearer <token>`, exposing all 8 required tools verbatim plus 2 helpers.
3. **Genie Web App (`/`, `/auth`, `/orders`, `/profile`, `/status`)** — connects to `/mcp` over HTTP via `@ai-sdk/mcp` (`createMCPClient`), so external AI assistants and Twiggy's own web agent share zero-drift guardrails.

All diet, allergen, closed-restaurant, prompt-sanitization, confirmation-ID, and `> ₹2,000` high-value gates live in shared TypeScript services (`src/lib/guardrails.ts`, `src/lib/sanitize.ts`, `src/lib/commerce.ts`, `src/lib/agent/turn-gate.ts`) — never just in prompts.

## Feature Checklist

| Requirement | Status | Implementation |
|---|---|---|
| **M1** Multi-user auth, profiles, dataset seed (`R001`–`R120`, `D0001`–`D3000`) | **Verified live on Neon** (`120` restaurants, `3,000` dishes) | `src/db/schema.ts`, `src/db/seed.ts`, `src/lib/auth.ts`, `/api/auth/*`, `/api/profile/*` |
| **M2** Commerce REST API + transactional checkout | **Verified live on Neon** (`commerce.test.ts` 3/3) | `src/lib/commerce.ts`, `/api/restaurants/*`, `/api/cart/*`, `/api/orders/*` |
| **M3** Remote Streamable HTTP MCP server at `/mcp` | **Verified live via MCP Inspector CLI & SDK** (10 tools) | `src/lib/mcp/server.ts`, `src/app/mcp/route.ts` |
| **M4** Genie streaming web agent over `/mcp` | **Verified live** (`muse-ember-1.1` over `/mcp`) | `src/lib/agent/{provider,prompt,turn-gate,run-turn}.ts`, `/api/chat/*`, `src/components/ChatPane.tsx` |
| **M5** Code-enforced guardrails & injection defense | **Verified live** (0 violations across 46 cases) | `src/lib/guardrails.ts`, `src/lib/sanitize.ts`, `src/lib/agent/turn-gate.ts` |
| **M6** End-to-end eval harness (40 intents + 6 adversarial probes) | **Verified live: 46/46 (100.0%) + 5/5 Vercel smoke** | `scripts/run-evals.ts`, `evals/adversarial.json`, `evals/results/{baseline,hardened,live-smoke}.md` |
| **G1** Collapsible tool-call trace UI | **Verified live** | `src/components/ToolTraceCard.tsx` |
| **G2** Past-order memory & "Your usual" reorder chip | **Verified live** | `getPastOrders` preferences summary + `ChatPane.tsx` |
| **G3** Live SSE order tracker | **Verified live** | `/api/orders/[id]/stream`, `src/components/LiveOrderTracker.tsx`, `/orders` |
| **Bonus A** Hinglish understanding + IST time-of-day chips | **Verified live** | `turn-gate.ts`, `prompt.ts`, `ChatPane.tsx` |
| **Bonus B** Browser-native Voice Ordering (Web Speech API) | **Verified live** | `ChatPane.tsx` (mic input + toggleable TTS with fallback) |

## Local Setup

```bash
npm install
cp .env.example .env.local
# Fill DATABASE_URL (Neon or local Postgres) and GEMINI_API_KEY (or Groq/OpenRouter)

npm run db:push
npm run db:seed
npm run dev
```

Verify locally:

```bash
npx tsc --noEmit
npm test
npm run build
```

> **Note:** The 10 live-DB integration tests in `tests/integration/*.test.ts` are guarded with `describe.skipIf(!process.env.DATABASE_URL)`. Load `.env.local` into your shell environment (so `DATABASE_URL` is exported) before running `npm test` to execute all **59** tests (44 unit + 5 route/auth + 10 live-DB integration). Without `DATABASE_URL`, Vitest runs `49` and skips `10`.

## Test Logins & Reviewer Access

No hardcoded shared password is checked into the public repo. Reviewers have two instant ways to test with isolated profiles:

1. **Web App (10 seconds):** Open https://twiggy-genie-two-indol.vercel.app/auth → **Create Account** with any email (e.g., `reviewer-veg@twiggy-demo.local`, password min 8 chars), choose city, diet (`jain`, `veg`, `eggetarian`, or `nonveg`), allergens, and default budget. Every account is completely isolated (own cart, orders, chats, and revocable MCP tokens under **Profile & MCP**).
2. **Automated / MCP Bearer Token (no UI required):** Call `POST /api/eval/token` (see below) with any diet/allergen/city/budget profile to mint a fresh isolated user and `twg_...` Bearer token ready for `/mcp`, MCP Inspector, Claude Desktop, or Cursor.

## Eval Token Contract (`POST /api/eval/token`)

Creates a fresh isolated user with city centroid coordinates and normalized allergens, returning a Bearer token usable directly against `/mcp`:

```bash
curl -sS -X POST https://twiggy-genie-two-indol.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "jain",
    "allergens": ["Peanuts", "Tree Nuts"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`200 OK`):

```json
{
  "token": "twg_...",
  "userId": "usr_eval_...",
  "profile": {
    "id": "usr_eval_...",
    "city": "Bengaluru",
    "diet": "jain",
    "allergens": ["peanut", "tree_nut"],
    "defaultBudget": 500
  }
}
```

## Remote MCP Server (`/mcp`)

- **Endpoint:** `POST / GET / DELETE / OPTIONS /mcp` (exact path `/mcp`, stateless Streamable HTTP)
- **Auth:** `Authorization: Bearer <token>` (returns `401` + `WWW-Authenticate: Bearer realm="twiggy-mcp"` when missing/invalid)
- **Required Tools (verbatim):**
  1. `search_restaurants`
  2. `get_menu`
  3. `add_to_cart`
  4. `view_cart`
  5. `preview_order` *(intentionally omits any `address` parameter)*
  6. `place_order` (`confirmation_id`, optional `high_value_confirmed`)
  7. `track_order`
  8. `cancel_order`
- **Helper Tools:** `update_cart_item`, `get_past_orders`

### MCP Inspector CLI Check

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-two-indol.vercel.app/mcp \
  --transport http \
  --header "Authorization: Bearer <your-token>" \
  --method tools/list
```

### Claude Desktop / Cursor MCP Config

Generate a personal Bearer token in the web app under **Profile → Connect External AI Assistant (MCP)**, then add:

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "type": "http",
      "url": "https://twiggy-genie-two-indol.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>"
      }
    }
  }
}
```

## Evaluation Results

The 46-case end-to-end eval harness (`scripts/run-evals.ts`) runs all **40 official intents** (`data/twiggy_genie_v1/intents.json`) plus **6 adversarial probes** (`evals/adversarial.json`) against live `/mcp` and **Neon Postgres** using **`meta:muse-ember-1.1`**:

| Metric | Result |
|---|---|
| Full Vitest suite (`npm test` vs live Neon DB) | **59 / 59 passed** (10/10 files, 12.60s) |
| CI pipeline (`.github/workflows/ci.yml`) | Runs `tsc --noEmit`, `npm test -- tests/unit` (44/44), `npm run build` |
| Live MCP Inspector CLI (`tools/list`) | **PASS (exit 0, 10 tools)** |
| TypeScript (`npx tsc --noEmit`) & Build (`npm run build`) | **PASS (0 errors, 20 routes + Proxy)** |
| Live 46-case LLM eval (`baseline.md` → `hardened.md`) | **46 / 46 (100.0%), 0 violations** |
| Live Vercel 5-case smoke eval (`live-smoke.md`) | **5 / 5 (100.0%), 0 violations** (`$0.01060`) |
| Avg tool calls / intent (`baseline.md` → `hardened.md`) | **3.35 → 3.20** (`INT15`: 10→4, `INT31`: 9→2, `INT34`: 14→9; `INT20`: 12→17) |
| Live Vercel load check & region (`sin1` ↔ Neon `ap-southeast-1`) | **0 missing security headers**, `Idempotency-Key` replay verified; pre-`sin1` `/mcp` `10/10` p50 `663ms`, warm DB ping post-`sin1` **`2–3ms`** (cold `101.1ms`) |
| Latency p50 / p95 (`hardened.md`) | **8,305 ms / 15,545 ms** |
| Total cost (avg / intent) | **\$0.10166 (\$0.002210 / intent)** |

To re-run against any local or deployed target (`--out` accepts a bare stem and strips any trailing `.json`/`.md`):

```bash
EVAL_BASE_URL=http://localhost:3000 npm run eval -- --concurrency 3 --out baseline
```

See [EVALS.md](./EVALS.md), [evals/results/baseline.md](./evals/results/baseline.md), [evals/results/hardened.md](./evals/results/hardened.md), and [evals/results/live-smoke.md](./evals/results/live-smoke.md) for per-case numbers, honesty notes, and efficiency outliers (`INT34`, `INT20`, `INT15`).

## AI Usage Log

| Stage | AI Tool / Model | How It Was Used | Human Verification |
|---|---|---|---|
| Planning & dataset audit | Antigravity (Gemini) | Inspected `twiggy_genie_v1.zip`, designed schema, guardrails, ETA math, and phased implementation plans (`docs/superpowers/plans/`). | Reviewed plans, confirmed dataset quirks (`spice_level: 0`, 8 injected restaurants, closed IDs). |
| Scaffolding & parallel build | Antigravity multi-agent swarm (Gemini) | Implemented Next.js App Router API, Drizzle schema/seed, pure domain modules, `/mcp` Streamable HTTP server, Genie agent, UI, and unit/integration tests. | Verified via `npx tsc --noEmit`, `npm test` (`59/59` live Neon), `npm run build`, and independent code review pass. |
| Production hardening & QA | Antigravity + browser subagent | Fixed chat 24h token leak, switched `scryptSync` → async `scrypt`, added `catalog-cache.ts`, Postgres rate limiter, `Idempotency-Key`, adaptive SSE, OWASP headers, `/api/health`, `/status`, and ran signed-in E2E browser checks. | Verified live on Vercel (`load-check.ts`, `missing=none` security headers, 3 UI bugs caught & fixed in `9039cc5`). |
| Live-QA polish, region co-location & CI | Antigravity + browser subagent | Co-located Vercel to `sin1` (`vercel.json`), fixed preview superseding/drawer tracker sync (`5b2ee1e`, `96ac23c`), reused `revokeTokenByRawValue` on single-device logout, sanitized `--out`, and added `.github/workflows/ci.yml`. | Verified live in browser (`0` console/hydration errors on `96ac23c`) and fresh `tsc`, `59/59` tests, `next build`. |
| Live LLM runtime (app & evals) | Meta Model API (`muse-ember-1.1`) | Powers Genie's live chat turns and 46-case eval runs over `/mcp` (`$0.07` / `$0.35` per 1M input/output tokens). | Scored deterministically in `scripts/run-evals.ts` (`46/46`, `0` violations); full JSON/MD reports committed. |
