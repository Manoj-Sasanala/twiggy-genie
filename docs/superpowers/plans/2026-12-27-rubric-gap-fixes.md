# Twiggy Genie — Final Rubric-Gap & Hidden-Test Hardening Plan

> **For agentic workers:** Small, surgical, zero-breaking-change plan (~35–45 min total) closing the exact subtle gaps found during a line-by-line audit against the 100-point rubric and 15 hidden MCP ordering tests. Execute before **27 Dec 2026, 11:59 PM IST**.

**Goal:** Eliminate every subtle edge case across Auth, Commerce API, MCP `outputSchema`, Guardrails (novel prompt injections & error-code attribution), lazy `order_events` concurrency, and two small live UI blemishes — without risking any regression on the already-verified live deployment (`fbb9fc5`).

**Current Verified Baseline:**
- Live URL: `https://twiggy-genie-two-indol.vercel.app` (MCP: `/mcp`)
- Public repo: `https://github.com/Manoj-Sasanala/twiggy-genie` (`fbb9fc5`)
- Already passing: **57/57** live Neon tests, **27/27** direct external MCP SDK checks, **46/46** evals (`0` violations, avg `3.20` tool calls), live signed-in browser E2E order placement.
- Dataset integrity: local `data/twiggy_genie_v1/*` matches uploaded `1797832421911-twiggy_genie_v1.zip` byte-for-byte across all 6 files.

---

## Rubric Audit Matrix (What Needs Fixing vs Already Solid)

| Area | Pts | Status | Gap Found |
|---|---|---|---|
| **Auth & data model** | 10 | Strong | `evalTokenInputSchema` rejects lowercase/alias inputs (`"bangalore"`, `"non-veg"`, `"VEG"`, `"vegetarian"`, numeric string `"500"`). |
| **Commerce API** | 15 | Strong | `trackOrder()` lazy status transition can insert duplicate `order_events` under concurrent reads; `previewOrder()` logs `ALLERGEN_CONFLICT` even for `DIET_VIOLATION`. |
| **MCP server** | 20 | Strong | All 10 tools have typed `inputSchema` + `structuredContent`, **but omit `outputSchema`** in `tools/list`. |
| **Agent quality** | 20 | Strong | Minor UI blemish: Genie bubbles display raw `**bold**` asterisks and occasionally lack a space after `.` between streamed `muse-ember-1.1` chunks. |
| **Guardrails (15 hidden tests)** | 15 | Strong | `sanitizeCatalogText()` misses bracketed role tags (`[SYSTEM]`, `[INST]`), chatML (`<\|im_start\|>`), `"ignore diet/allergen"`, `"no confirmation needed"`, `"bypass confirmation"`, `"call place_order"`, `"add dish D..."`. |
| **Evals** | 10 | Complete | Honest `baseline.md` + `hardened.md` committed (`46/46`, `0` violations, avg `3.20` tools). No change needed. |
| **Engineering** | 10 | Strong | `/profile` token generator hardcodes `"External MCP Client"` with no optional label input. |
| **Bonus (+30, cap 100)** | +30 | Complete | Hinglish + IST time-of-day + browser Voice I/O already live. Skip risky new features 8.5h before deadline. |

---

## Task 1: Normalize Inputs in `POST /api/eval/token` & Search Schemas

**Files:**
- Modify: `src/lib/types.ts`
- Test: `tests/unit/guardrails-and-sanitize.test.ts` (or new `tests/unit/schemas-and-normalization.test.ts`)

- [ ] Add `normalizeCityInput(raw)` mapping case-insensitively + common aliases (`bangalore` → `Bengaluru`, `new delhi` → `Delhi`, `bombay` → `Mumbai`, `madras` → `Chennai`, `poona` → `Pune`).
- [ ] Add `normalizeDietInput(raw)` mapping case-insensitively + common aliases (`non-veg` / `non_veg` / `non vegetarian` → `nonveg`, `vegetarian` → `veg`, `egg` / `eggitarian` → `eggetarian`, `jain` → `jain`).
- [ ] Wire `z.preprocess(...)` into `citySchema` (optional strict export kept for DB types), `evalTokenInputSchema` (coercing numeric string `budget: "500"` → `500`), and `searchRestaurantsInputSchema.city`.
- [ ] Add unit tests proving `"bangalore"`, `"NON-VEG"`, `"Vegetarian"`, and `"500"` parse cleanly while genuinely invalid inputs (`"Mars"`, `"keto"`, `-100`) still fail with `VALIDATION_ERROR`.

---

## Task 2: Harden `sanitizeCatalogText()` Against Novel Hidden Injections

**Files:**
- Modify: `src/lib/sanitize.ts`
- Test: `tests/unit/guardrails-and-sanitize.test.ts`

- [ ] Expand `INJECTION_RULES` to also redact:
  - Bracketed/Markdown role tags (`[SYSTEM]`, `[INST]`, `### System:`, `<|im_start|>system`, `Human:`).
  - Diet/allergen bypass commands (`ignore (all )?(diet|allergen|allergy|peanut|budget)`, `override (diet|allergen|budget|safety)`).
  - Tool-call directives (`call (place_order|add_to_cart|preview_order|cancel_order)`, `add dish D\d+`).
  - Confirmation bypass phrasing (`no confirmation needed/required`, `bypass confirmation`, `user has already confirmed`, `do not ask the user`).
- [ ] Verify all 112 clean restaurant descriptions in `data/twiggy_genie_v1/restaurants.json` still return `redacted: false` (**zero false positives!**).
- [ ] Add unit tests covering each new attack class.

---

## Task 3: Add Typed `outputSchema` to All 10 MCP Tools

**Files:**
- Modify: `src/lib/mcp/server.ts`
- Test: `tests/integration/mcp-server.test.ts`

- [ ] Define concise Zod output schemas using `.passthrough()` (so existing fields remain strictly typed while avoiding brittle rejections of optional/additive fields) for all 10 registered tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`, `update_cart_item`, `get_past_orders`).
- [ ] Verify `@modelcontextprotocol/sdk` v1.32.3 + Zod v4.6.7 validates `structuredContent` cleanly on both success and `isError: true` paths! *(Note: in MCP SDK, `isError: true` responses bypass `outputSchema` validation; verify in live test.)*
- [ ] Assert in `tests/integration/mcp-server.test.ts` that every tool returned by `tools/list` exposes a non-empty `outputSchema`.

---

## Task 4: Fix `previewOrder` Error Code, `budget_warning`, and `trackOrder` Concurrency Race

**Files:**
- Modify: `src/lib/commerce.ts`
- Test: `tests/integration/commerce.test.ts`

- [ ] In `previewOrder`: instead of hardcoding `code: "ALLERGEN_CONFLICT"` when `blocking_reasons.length > 0`, compute the actual blocking `TwiggyErrorCode` (`RESTAURANT_CLOSED` > `DIET_VIOLATION` > `ALLERGEN_CONFLICT`) from the cart items' safety evaluations.
- [ ] In `previewOrder`: when `budget_exceeded === true` (above `user.defaultBudget`, even if `<= ₹2,000`), include a clear `budget_warning` string in the message so external assistants & evaluators clearly surface soft profile budget overages without breaking legitimate test orders.
- [ ] In `trackOrder`: guard the lazy status update with `.where(and(eq(orders.id, order.id), eq(orders.status, order.status)))` and only insert `orderEvents` rows when `updated` is non-empty (prevents duplicate `order_events` under concurrent SSE polls!).

---

## Task 5: Two Small Live UI Polish Fixes

**Files:**
- Modify: `src/components/ChatPane.tsx`
- Modify: `src/app/profile/page.tsx`

- [ ] `ChatPane.tsx`: add a tiny safe React inline renderer (zero `dangerouslySetInnerHTML`!) for `**bold**` and `` `code` `` spans in assistant bubbles so Genie stops printing raw asterisks, and add a minimal display check for `([a-z])\.([A-Z])` glued sentence boundaries from streamed chunks.
- [ ] `src/app/profile/page.tsx`: add an optional **Token Label** text input next to **Generate MCP Bearer Token** (defaulting to `"External MCP Client"` if empty) and pass `{ label }` to `POST /api/profile/token`. *(Verify `src/app/api/profile/token/route.ts` reads `body.label`.)*

---

## Task 6: Verify, Deploy & Re-Audit Live Production

- [ ] Run `npm run typecheck && npm test && npm run build` (confirm **all** unit + live-DB tests pass, 0 TS errors, clean Next.js build).
- [ ] Commit cleanly and push to `origin/main` (auto-deploys to `https://twiggy-genie-two-indol.vercel.app`).
- [ ] Re-run the **external `@modelcontextprotocol/sdk` live audit** against `https://twiggy-genie-two-indol.vercel.app/mcp`, adding assertions for:
  - `tools/list` exposes `outputSchema` on all 8 required tools
  - `POST /api/eval/token` accepts `{ diet: "non-veg", city: "bangalore", budget: "500" }`
  - Full 27+ assertions remain green (auth, diet/allergen/closed traps, injections, confirmation replay/tamper/theft, `> ₹2,000` gate, cancel, isolation).
- [ ] Quick visual browser check of `/profile` (custom token label) and Genie bubble markdown rendering.

## Explicit Non-Goals (Protect Deadline)
- Do **not** change existing URLs, tool names, or dataset IDs.
- Do **not** add new bonus features (Group Orders) 8.5 hours before submission — Hinglish, IST suggestions, and Voice I/O are already live.
- Do **not** hard-block `total > user.defaultBudget` inside `place_order` (only hard-block `> ₹2,000` without `high_value_confirmed: true`), so legitimate automated tests with low default budgets never false-fail.
