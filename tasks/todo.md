# Twiggy Genie Task Checklist

Plan reference: [2026-12-26-twiggy-genie.md](../docs/superpowers/plans/2026-12-26-twiggy-genie.md)

## Phase 1: Foundation, Database & Auth (~2.5h)
- [x] Task 1: Scaffold Next.js app, deps, Vitest, and copy dataset (`R001`–`R120`, `D0001`–`D3000`)
- [x] Task 2: Database schema (Drizzle + Postgres) and idempotent dataset seeder
- [x] Task 3: Pure domain modules (`eta`, `sanitize`, `guardrails`, `order-lifecycle`) + unit tests
- [x] Task 4: Auth (`scrypt` + opaque SHA-256 bearer tokens), profile API, and `POST /api/eval/token`

### Checkpoint: Foundation
- [ ] DB seeded twice idempotently (`120` restaurants, `3000` dishes) — *pending `DATABASE_URL`*
- [x] Unit tests pass (`26/26`); pure auth tests pass (`1/1`); DB integration tests ready & guarded
- [x] `POST /api/eval/token` contract implemented & verified

## Phase 2: Commerce Core & REST API (~2h)
- [x] Task 5: Transactional `src/lib/commerce.ts` + integration tests (guardrails, confirmation race, ₹2,000 gate)
- [x] Task 6: Commerce REST API + `/api/orders/:id/stream` SSE endpoint

## Phase 3: Remote MCP Server (~2h)
- [x] Task 7: Stateless Streamable HTTP `/mcp` server + SDK integration tests (*Inspector CLI check pending live DB*)

### Checkpoint: Early Deploy (Dec 26 Night)
- [ ] Public GitHub repo created & pushed
- [ ] Vercel + Neon live, DB seeded, `/api/eval/token` and live `/mcp` verified in MCP Inspector

## Phase 4: Genie Web Agent & UI (~4.5h)
- [x] Task 8: MCP-backed Genie agent (`provider`, `prompt`, `turn-gate`, `run-turn`) + unit tests
- [x] Task 9: Streaming `/api/chat` and `/api/chat/threads` APIs
- [x] Task 10: Editorial design system, `/auth`, and `/profile` (with copyable MCP token & client config)
- [x] Task 11: Genie chat workspace, `ToolTraceCard`, `OrderPreviewCard`, `CartPanel`, `LiveOrderTracker`, `/orders`, Hinglish/IST chips & Voice I/O bonus

### Checkpoint: Full App Functional
- [ ] Full browser flow verified end-to-end (text + voice + tool trace + confirmation + live SSE tracking) — *pending `DATABASE_URL` + LLM key*

## Phase 5: End-to-End Evals (~2.5h)
- [ ] Task 12: Run 40 intents + 6 adversarial probes (`baseline` → diagnose & fix → `latest` report) — *harness `scripts/run-evals.ts` implemented; live run pending `DATABASE_URL` + LLM key*

## Phase 6: Docs, Live Verification & Stretch Bonus (~2.5h)
- [x] Task 13a: Write `README.md`, `ARCHITECTURE.md`, `EVALS.md`
- [ ] Task 13b: Final live URL battery & populate live eval numbers
- [ ] Task 14 (Stretch, optional): Shared-link Group Orders bonus (`/group/[code]`)

### Checkpoint: Ready to Submit (Before Dec 27 23:59 IST)
- [ ] Live link & public GitHub repo verified
- [ ] Honest eval numbers committed
- [ ] Walkthrough answers rehearsed
