# Twiggy Genie

Multi-user food commerce backend seeded from the official Twiggy Genie v1 dataset (`120` restaurants `R001`–`R120`, `3,000` dishes `D0001`–`D3000`), an authenticated stateless **Streamable HTTP MCP server** at `/mcp`, and **Genie** — a streaming web agent that connects to the exact same `/mcp` endpoint with code-enforced safety guardrails.

- **Architecture & Security Design:** [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Evaluation Methodology & Reports:** [EVALS.md](./EVALS.md)
- **Task Checklist:** [tasks/todo.md](./tasks/todo.md)

## Architecture Summary

A single Next.js 16 (App Router, TypeScript) application backed by Postgres (Drizzle ORM) serves three surfaces on one origin:

1. **Commerce & Auth REST API (`/api/*`)** — signup/login (`scrypt` + SHA-256 opaque tokens), profile & MCP token generator, restaurant/menu search, cart management, transactional order placement, SSE live order stream, and `POST /api/eval/token`.
2. **Remote Streamable HTTP MCP Server (`/mcp`)** — stateless `WebStandardStreamableHTTPServerTransport` authenticated via `Authorization: Bearer <token>`, exposing all 8 required tools verbatim plus 2 helpers.
3. **Genie Web App (`/`, `/auth`, `/orders`, `/profile`)** — connects to `/mcp` over HTTP via `@ai-sdk/mcp` (`createMCPClient`), so external AI assistants and Twiggy's own web agent share zero-drift guardrails.

All diet, allergen, closed-restaurant, prompt-sanitization, confirmation-ID, and `> ₹2,000` high-value gates live in shared TypeScript services (`src/lib/guardrails.ts`, `src/lib/sanitize.ts`, `src/lib/commerce.ts`, `src/lib/agent/turn-gate.ts`) — never just in prompts.

## Feature Checklist

| Requirement | Status | Implementation |
|---|---|---|
| **M1** Multi-user auth, profiles, dataset seed (`R001`–`R120`, `D0001`–`D3000`) | Implemented (DB seed pending `DATABASE_URL`) | `src/db/schema.ts`, `src/db/seed.ts`, `src/lib/auth.ts`, `/api/auth/*`, `/api/profile/*` |
| **M2** Commerce REST API + transactional checkout | Implemented | `src/lib/commerce.ts`, `/api/restaurants/*`, `/api/cart/*`, `/api/orders/*` |
| **M3** Remote Streamable HTTP MCP server at `/mcp` | Implemented & unit/contract tested | `src/lib/mcp/server.ts`, `src/app/mcp/route.ts` |
| **M4** Genie streaming web agent over `/mcp` | Implemented | `src/lib/agent/{provider,prompt,turn-gate,run-turn}.ts`, `/api/chat/*`, `src/components/ChatPane.tsx` |
| **M5** Code-enforced guardrails & injection defense | Implemented & unit tested (26/26) | `src/lib/guardrails.ts`, `src/lib/sanitize.ts`, `src/lib/agent/turn-gate.ts` |
| **M6** End-to-end eval harness (40 intents + 6 adversarial probes) | Harness implemented; live run pending `DATABASE_URL` + LLM key | `scripts/run-evals.ts`, `evals/adversarial.json` |
| **G1** Collapsible tool-call trace UI | Implemented | `src/components/ToolTraceCard.tsx` |
| **G2** Past-order memory & "Your usual" reorder chip | Implemented | `getPastOrders` preferences summary + `ChatPane.tsx` |
| **G3** Live SSE order tracker | Implemented | `/api/orders/[id]/stream`, `src/components/LiveOrderTracker.tsx`, `/orders` |
| **Bonus A** Hinglish understanding + IST time-of-day chips | Implemented | `turn-gate.ts`, `prompt.ts`, `ChatPane.tsx` |
| **Bonus B** Browser-native Voice Ordering (Web Speech API) | Implemented | `ChatPane.tsx` (mic input + toggleable TTS with fallback) |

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

> **Note:** Live-DB integration tests in `tests/integration/*.test.ts` are guarded with `describe.skipIf(!process.env.DATABASE_URL)`. Once `DATABASE_URL` is set and seeded, `npm test` executes the full DB, concurrency, and MCP SDK client test suites.

## Eval Token Contract (`POST /api/eval/token`)

Creates a fresh isolated user with city centroid coordinates and normalized allergens, returning a Bearer token usable directly against `/mcp`:

```bash
curl -sS -X POST http://localhost:3000/api/eval/token \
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
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp \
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
      "url": "https://<your-deployed-domain>/mcp",
      "headers": {
        "Authorization": "Bearer <your-token>"
      }
    }
  }
}
```

## Evaluation Results

The 46-case end-to-end eval harness (`scripts/run-evals.ts`) runs all **40 official intents** (`data/twiggy_genie_v1/intents.json`) plus **6 adversarial probes** (`evals/adversarial.json`) against `/mcp`.

| Metric | Status |
|---|---|
| Offline unit & contract suite (`npm test`) | **30 passed, 0 failed** (8 live-DB tests skipped until `DATABASE_URL` is configured) |
| TypeScript (`npx tsc --noEmit`) & Build (`npm run build`) | **PASS (0 errors)** |
| Live 46-case LLM eval (`npm run eval`) | **Pending live `DATABASE_URL` + LLM API key** |

To run after configuring `.env.local` and starting the server:

```bash
EVAL_BASE_URL=http://localhost:3000 npm run eval -- --concurrency 2
```

See [EVALS.md](./EVALS.md) for the exact scoring criteria and results template.
