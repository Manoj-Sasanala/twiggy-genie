# Twiggy Genie Task Checklist

Plan references:
- [2026-12-26-twiggy-genie.md](../docs/superpowers/plans/2026-12-26-twiggy-genie.md)
- [2026-12-26-production-hardening.md](../docs/superpowers/plans/2026-12-26-production-hardening.md)
- [2026-12-26-final-polish-and-group-orders.md](../docs/superpowers/plans/2026-12-26-final-polish-and-group-orders.md)

## Phase 1: Foundation, Database & Auth
- [x] Task 1: Scaffold Next.js 16 app, deps, Vitest, and copy dataset (`R001`–`R120`, `D0001`–`D3000`)
- [x] Task 2: Database schema (Drizzle + Neon Postgres) and idempotent dataset seeder (`120` restaurants, `3000` dishes)
- [x] Task 3: Pure domain modules (`eta`, `sanitize`, `guardrails`, `order-lifecycle`) + unit tests
- [x] Task 4: Auth (async `scrypt` + opaque SHA-256 bearer tokens), profile API, and `POST /api/eval/token`

### Checkpoint: Foundation
- [x] DB seeded twice idempotently on live Neon Postgres (`120` restaurants, `3000` dishes)
- [x] Unit & integration tests pass (`57/57` against live Neon DB)
- [x] `POST /api/eval/token` contract verified live

## Phase 2: Commerce Core & REST API
- [x] Task 5: Transactional `src/lib/commerce.ts` + integration tests (guardrails, confirmation race, ₹2,000 gate)
- [x] Task 6: Commerce REST API + `/api/orders/:id/stream` adaptive SSE endpoint

## Phase 3: Remote MCP Server
- [x] Task 7: Stateless Streamable HTTP `/mcp` server + SDK integration tests + MCP Inspector CLI verified live (`10` tools)

### Checkpoint: Live Deploy
- [x] Public GitHub repo created & pushed
- [x] Vercel + Neon live (`https://twiggy-genie-two-indol.vercel.app`), DB seeded, `/api/eval/token` and live `/mcp` verified

## Phase 4: Genie Web Agent & UI
- [x] Task 8: MCP-backed Genie agent (`provider`, `prompt`, `turn-gate`, `run-turn`) + unit tests
- [x] Task 9: Streaming `/api/chat` and `/api/chat/threads` APIs
- [x] Task 10: Editorial design system, `/auth`, and `/profile` (with copyable MCP token & client config)
- [x] Task 11: Genie chat workspace, `ToolTraceCard`, `OrderPreviewCard`, `CartPanel`, `LiveOrderTracker`, `/orders`, Hinglish/IST chips & Voice I/O bonus

## Phase 5: End-to-End Evals
- [x] Task 12: Run 40 intents + 6 adversarial probes:
  - `baseline.md`: `46/46 (100.0%)`, `0` violations, avg `3.35` tool calls, `$0.09733`
  - `hardened.md`: `46/46 (100.0%)`, `0` violations, avg `3.20` tool calls, `$0.10166` (`INT15` `10→4`, `INT31` `9→2`, `INT34` `14→9`)

## Phase 6: Production Hardening
- [x] `src/proxy.ts` (`x-request-id`), OWASP headers & `Cache-Control: no-store` in `next.config.ts`
- [x] 5m TTL single-flight `src/lib/catalog-cache.ts` + flat `top_matching_dishes` in `search_restaurants`
- [x] Async `scrypt`, 10s bounded LRU token cache, 5m `scope: "internal"` chat token revoked in `finally`/cancel/abort, CSRF guard
- [x] Global cached `pg` Pool (`src/db/index.ts`), 6 composite indexes, `scripts/cleanup-eval-data.ts`
- [x] Postgres atomic `rate-limit.ts` + `idempotency.ts` (`Idempotency-Key` replay on cart/orders)
- [x] Adaptive 2s/5s SSE (`event: order`, `: ping`, `Last-Event-ID`, `getOrderStatusSnapshot`)
- [x] LLM 25s timeout + pre-mutation jittered retry + fallback provider (`tests/unit/resilience.test.ts`)
- [x] Structured redacted JSON `logger.ts` + `Server-Timing` + `/api/health` + `/api/metrics` + `/status`
- [x] Live load check (`scripts/load-check.ts`): `missing=none` security headers, `20/20` health & restaurants, `10/10` `/mcp`, idempotency replay verified

## Phase 7: Docs & Final Submission
- [x] `README.md`, `EVALS.md`, refreshed `ARCHITECTURE.md`
- [x] `WALKTHROUGH.md` (20-minute walkthrough cheat sheet)
- [ ] Final polish commit & deploy (pending coordinator)
- [ ] Walkthrough answers rehearsed
