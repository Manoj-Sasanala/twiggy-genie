# Twiggy Genie — Final Submission Polish, Walkthrough & Group Orders Plan

> **For agentic workers:** Execute Tasks 1–4 first (must-have live polish & walkthrough readiness, ~35–45 min). Treat Task 5 (Group Orders `/group/[code]`) as an additive bonus slice (~90–120 min) — ship Tasks 1–4 before starting Task 5 so submission readiness is never at risk. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish final live signed-in verification, clean synthetic Neon data, rotate the exposed Meta API key, refresh `ARCHITECTURE.md` to reflect production hardening, create a crisp `WALKTHROUGH.md` cheat sheet for the 20-minute walkthrough (50% of score), and optionally add the **Shared-Link Group Orders (`/group/[code]`)** bonus feature.

**Live Baseline:**
- Web App: `https://twiggy-genie-two-indol.vercel.app` (MCP: `/mcp`, Health: `/api/health`, Status: `/status`)
- Public GitHub Repo: `https://github.com/Manoj-Sasanala/twiggy-genie` (`main`, commit `563bf2b`)
- Verified: **57/57** live Neon tests, **46/46 (100.0%)** evals (`0` violations), live `load-check.ts` (`missing=none` security headers, `Idempotency-Key` replay `true`).
- Deadline: **27 Dec 2026, 11:59 PM IST**.

---

## Global Constraints

- **Zero contract breakage:** Preserve `POST /api/eval/token`, `/mcp`, exact 8 required MCP tools, and dataset IDs `R001`–`R120` / `D0001`–`D3000`.
- **No secrets in git or chat:** API key rotation is done strictly by the user in Meta & Vercel dashboards and local `.env.local`.
- **Zero safety bypass in Group Orders:** Checkout always flows through the host's authenticated `previewOrder` → `confirmation_id` → `> ₹2,000` double-confirmation gate.

---

## Task 1: Live Signed-In End-to-End Verification (Est. 10 min)

**Owner:** Browser subagent (`flash`) + `scripts/load-check.ts`

**Files:** None modified (verification only — fix any real UI/runtime bug discovered!).

- [ ] **Step 1:** Open `https://twiggy-genie-two-indol.vercel.app/auth` in the browser and create a throwaway test account (`diet: veg`, `allergens: ["peanut"]`, `city: Bengaluru`, `budget: 500`).
- [ ] **Step 2:** On `/` (Genie Chat), send `"bhai spicy veg kuch order kar do 300 ke andar, no peanut"`. Verify:
  - Streaming response renders cleanly with **collapsible G1 `ToolTraceCard`** steps (`search_restaurants`, `add_to_cart`, `preview_order`).
  - `OrderPreviewCard` renders with subtotal/delivery/GST/total, ETA, expiry countdown, and **does NOT auto-place the order**.
  - Live `CartPanel` updates automatically in the right pane; test `+`/`-` optimistic stepper and verify rollback/sync works.
- [ ] **Step 3:** Click **Confirm & Place Order** on `OrderPreviewCard` (or send `"haan place kar do"`). Verify `LiveOrderTracker` connects over SSE (`Live` green indicator), click **Advance Status (Demo)** to step through `PLACED → ACCEPTED → PREPARING`, and verify order persists on `/orders`.
- [ ] **Step 4:** Visit `/profile`: click to generate a personal MCP Bearer token (confirm masked token table shows `scope`, `lastUsedAt`, `expiry`), then **Revoke** that token and verify it disappears.
- [ ] **Step 5:** Visit `/status`: confirm DB ping `ok`, catalog cache stats (`warm`, `hitRate`, `ageMs`), guardrail event counts, and zero console/hydration errors.
- [ ] **Step 6:** Optionally run `CHECK_RATE_LIMIT=1 TARGET_URL=https://twiggy-genie-two-indol.vercel.app npx tsx scripts/load-check.ts` against a test account/IP to verify `429` + `Retry-After` fires on `/api/auth/login` (note: wait 60s before logging in from the same IP afterward!).

**Acceptance Criteria:**
- Zero console errors, zero hydration mismatches, zero broken 500 responses across `/`, `/auth`, `/orders`, `/profile`, `/status`.

---

## Task 2: Database Cleanup of Synthetic Eval Rows (Est. 5 min)

**Owner:** CLI (agent-executable using `.env.local` without printing secrets)

**Files:** `scripts/cleanup-eval-data.ts` (already exists — dry-run default, `--execute` to delete).

- [ ] **Step 1:** Run dry-run preview against live Neon:
  `Get-Content .env.local | ForEach-Object { if ($_ -match '^([A-Z_]+)=(.*)$') { [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2].Trim('"'), 'Process') } }; npm run db:cleanup`
- [ ] **Step 2:** Verify counts printed (`expiredTokens`, `expiredConfirmations`, `expiredIdempotency`, `expiredRateLimits`, `staleEvalUsersOlderThan24h`). Confirm zero real user accounts can be affected (query strictly checks `eq(users.isEvalUser, true)`).
- [ ] **Step 3:** Run execute mode: `npm run db:cleanup -- --execute`.
- [ ] **Step 4:** Confirm `GET https://twiggy-genie-two-indol.vercel.app/api/health` returns `200 OK` and `GET /api/metrics` shows healthy clean counts (note: `eval_users` created `<24h` ago will clear automatically on future runs, or pass `--all-eval` if we want zero leftover eval rows after submission).

**Acceptance Criteria:**
- Expired tokens, confirmations, idempotency keys, and rate-limit buckets are purged; `120` restaurants and `3,000` dishes remain untouched.

---

## Task 3: Rotate Exposed `META_API_KEY` (Est. 5 min — **Manual User Step**)

**Owner:** User (external dashboards — agent never accesses user credentials).

- [ ] **Step 1:** Open Meta Developer / Model API dashboard and generate a new API key; **revoke** the old key that was pasted into chat.
- [ ] **Step 2:** Update `META_API_KEY` in:
  1. Vercel → Project `twiggy-genie` → **Settings → Environment Variables → Production** (replace value, click **Save**).
  2. Local `e:\AccioJob\.env.local` (line 9).
- [ ] **Step 3:** Vercel → **Deployments** → **`⋯` → Redeploy** on the latest deployment.
- [ ] **Step 4:** Verify live chat works end-to-end with one quick prompt on `https://twiggy-genie-two-indol.vercel.app` (and confirm `POST /api/eval/token` + `live-smoke` pass).

**Acceptance Criteria:**
- Old key returns `401` on `https://api.meta.ai/v1/models`; new key serves live Genie turns cleanly on Vercel.

---

## Task 4: Refresh `ARCHITECTURE.md` & Add `WALKTHROUGH.md` (Est. 20 min)

**Owner:** Agent

**Files:**
- Modify: `ARCHITECTURE.md` (update Mermaid diagram & add **Production Hardening & Scaling** section)
- Create: `WALKTHROUGH.md` (concise 20-minute walkthrough guide mapped to the 50% walkthrough rubric!)
- Modify: `tasks/todo.md` (check off completed live & hardening milestones)

- [ ] **Step 1:** Update `ARCHITECTURE.md` Mermaid diagram and prose to include every shipped hardening component:
  - `src/proxy.ts` (`x-request-id`) + OWASP headers in `next.config.ts`
  - 5m TTL single-flight `src/lib/catalog-cache.ts` (`0` DB reads warm; bypassed on checkout!)
  - Async `scrypt` + 10s bounded LRU auth cache (`authDurMs: 0.1ms`; `{ fresh: true }` on checkout/profile)
  - 5m `scope: "internal"` chat token revoked in `finally` / cancel / abort
  - `src/lib/rate-limit.ts` (Postgres atomic upsert + bounded LRU fallback) & `src/lib/idempotency.ts` (`Idempotency-Key` replay)
  - Adaptive 2s/5s SSE (`getOrderStatusSnapshot`, `event: order`, `id`, 15s `: ping`, `Last-Event-ID`)
  - LLM `25s` timeout + pre-mutation jittered retry + secondary provider fallback (`src/lib/agent/run-turn.ts`)
  - Redacted JSON `src/lib/logger.ts` + `Server-Timing` + `/api/health`, `/api/metrics`, `/status`
  - Right-sized trade-offs ("What we intentionally skipped": Kubernetes, Kafka, mandatory paid Redis).
- [ ] **Step 2:** Create `WALKTHROUGH.md` structured strictly for a 20-minute live AI walkthrough (50% of score!):
  1. **60-second system pitch & live demo script** (Genie Hinglish prompt → tool trace → `OrderPreviewCard` → confirm → SSE advance → `/status` → MCP Inspector command).
  2. **Q1: Why `confirmation_id` lives in code** (cite `order_confirmations`, `src/lib/commerce.ts` `FOR UPDATE`, `snapshotHash`, `cartVersion`, 5m TTL, `HIGH_VALUE_THRESHOLD_INR = 2000`, `R041`/`R096`/`R111` traps).
  3. **Q2: How Genie decides to ask vs act** (cite `src/lib/agent/prompt.ts` rubric + `src/lib/agent/turn-gate.ts` EN/Hinglish check omitting `place_order` when locked).
  4. **Q3: Eval outlier & measurable change** (cite `baseline.md` vs `hardened.md`: `top_matching_dishes` + `catalog-cache.ts` cutting `INT15` `10→4`, `INT31` `9→2`, `INT34` `14→9`, avg `3.35→3.20`, honest variance note on `INT20` `12→17`).
  5. **Q4: Real production bugs caught in self-audit** (leaked 24h `genie-chat-turn` tokens, unbounded `ipHits` `Map`, sync `scryptSync`, uncached prod `pg` Pool).
  6. **Q5: Prompt-injection 3-layer defense** (sanitizer catching all 8 dataset + novel patterns, `<untrusted_catalog_data>` framing, capability removal — no `address` arg in `preview_order` + turn-gated `place_order`).
- [ ] **Step 3:** Commit & push (`docs: refresh ARCHITECTURE.md and add 20-minute WALKTHROUGH.md guide`).

**Acceptance Criteria:**
- Every Mermaid diagram parses cleanly; every file path & metric cited in `WALKTHROUGH.md` matches the committed repo exactly.

---

## Task 5 (Optional Bonus C): Shared-Link Group Orders (`/group/[code]`) (Est. 90–120 min)

> **Only start after Tasks 1–4 are verified and committed!** Adds a third high-demo-value bonus feature (alongside Hinglish/IST and Voice I/O) without touching `/mcp` or existing checkout invariants.

**Files:**
- Modify: `src/db/schema.ts` (add `groupOrders` & `groupOrderItems` tables)
- Modify: `scripts/cleanup-eval-data.ts` (purge expired `groupOrders` older than 24h)
- Create: `src/lib/group-orders.ts` (domain service reusing `evaluateDishSafety`, `getCatalog`, `computeCartTotals`)
- Create: `src/app/api/groups/route.ts` (`POST` host creates group locked to one open restaurant)
- Create: `src/app/api/groups/[code]/route.ts` (`GET` public summary by code; `DELETE` host closes group)
- Create: `src/app/api/groups/[code]/items/route.ts` (`POST` friend adds/updates item with name/diet/allergens; `DELETE` remove item — rate-limited `20/min/IP`!)
- Create: `src/app/api/groups/[code]/checkout/route.ts` (`POST` host-only: atomically loads group items into host's cart, validates host safety & flags cross-member allergen conflicts unless `acknowledgeGroupAllergens: true`, returns `previewOrder` confirmation!)
- Create: `src/app/group/[code]/page.tsx` (warm editorial shareable room: menu filtered by participant's diet/allergens, live 4s polling roster, group allergen warning banner, **Copy Invite Link** button, host **Send to Checkout Preview** button!)
- Modify: `src/components/Navbar.tsx` (add compact `Groups` link or button inside `/orders` / `/`)
- Modify: `src/app/groups/page.tsx` (host lobby: pick any open restaurant in user's city → create group → redirect to `/group/[code]`)
- Test: `tests/integration/group-orders.test.ts`

**Schema:**
- `groupOrders`: `id` PK (`grp_...`), `code` unique 8-char base32, `hostUserId` FK → `users.id` (cascade), `restaurantId` FK → `restaurants.id`, `title`, `status` (`"OPEN" | "LOCKED" | "CHECKED_OUT" | "CANCELLED"`), `expiresAt` (`+24h`), `createdAt`.
- `groupOrderItems`: `id` PK (`gri_...`), `groupId` FK → `groupOrders.id` (cascade), `participantName`, `participantDiet`, `participantAllergens` jsonb `string[]`, `dishId` FK → `dishes.id`, `quantity` (1–15), `createdAt`.

**Safety Invariants:**
- Closed restaurants (`is_open: false`) cannot create a group order (`RESTAURANT_CLOSED`).
- Every participant item passes `evaluateDishSafety(participantProfile, restaurant, dish)` before insert (logs to `guardrailEvents` under `hostUserId` on block!).
- Host checkout **does NOT auto-place the order** — it loads items into the host's cart and calls `previewOrder`, returning `confirmation_id` (and warning if any friend's dish contains an allergen from the host's profile, plus enforcing the `> ₹2,000` double-confirmation gate!).

**Verification:**
- [ ] Push updated schema (`npx drizzle-kit push --force`).
- [ ] Run `tests/integration/group-orders.test.ts` (closed restaurant rejected, participant peanut trap blocked, cross-member allergen conflict surfaced on checkout, host-only checkout enforcement, `previewOrder` returns valid `confirmation_id` without auto-placing).
- [ ] Two-tab browser check on live Vercel URL: Tab 1 (host creates group in Bengaluru, copies link) → Tab 2 (friend enters name + `jain` + `peanut`, sees only safe dishes, adds item) → Tab 1 sees friend's item, clicks **Send to Checkout Preview**, verifies `OrderPreviewCard` + `> ₹2,000` guard if triggered!
- [ ] Run `npm run typecheck && npm test && npm run build`, update `README.md` bonus list, commit & push!

---

## Final Readiness Checkpoint (Before Dec 27, 11:59 PM IST)

- [ ] Task 1: Live signed-in E2E browser check passed on `https://twiggy-genie-two-indol.vercel.app`
- [ ] Task 2: `npm run db:cleanup -- --execute` ran cleanly on Neon
- [ ] Task 3: `META_API_KEY` rotated by user & redeployed on Vercel
- [ ] Task 4: `ARCHITECTURE.md` refreshed + `WALKTHROUGH.md` committed & rehearsed
- [ ] Task 5 *(optional bonus)*: `/group/[code]` verified across two tabs & live on Vercel
- [ ] Final check: `git status` clean, zero secrets committed, `https://github.com/Manoj-Sasanala/twiggy-genie` public & up to date
