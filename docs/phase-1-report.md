# Phase 1 report: foundation and accounts

Prepared 2026-12-11 · status: **independent review PASS on round 3; approved by the user 2026-12-11 ("Approve, start P2"), D-26 accepted as recommended.**

## 1. Starting state and approved scope

- **Starting state:** the folder held only `docs/phase-0-plan.md` and `docs/source/*` (Phase 0). No code, no git repository. Everything outside `docs/` is new in this phase; `docs/phase-0-plan.md` changed only in its section 8 checklist (review and approval recorded).
- **Approval:** user reply "Approve, start P1", which accepted the Phase 0 plan with the recommended defaults for D-01 to D-25.
- **Approved P1 scope** (plan section 6): repo and Next.js app; migrations for users, sessions, tokens, settings, audit, outbox and jobs only; PGlite test harness; injectable clock and job worker; dev mailbox; theme tokens and the three layout shells; register, verify, sign in, reset, sign out; role routing; server policy module; sign-in rate limit and session expiry.
- **Requirements:** FR-C1a–d, NFR-5a, NFR-5c (sign-in and session part), NFR-7 (framework), ACCESS-5 (policy), THEME-1 and THEME-4 (tokens).
- **Use cases:** UC-04, UC-05 (diagram: Visitor–Register Account; Customer/Staff/Admin–Sign In and Reset Password).
- **Tests:** TC-009, TC-010, TC-011 (row 3 checks the overview shell only), TC-012, TC-013 step 1, TC-014 (unblocked by approving D-10; sign-in and session parts; booking part is P4), PT-01 (route and policy part).

## 2. What was built

| Area | Files |
|---|---|
| Schema and migration (8 tables; `rate_limits` is beyond the plan's P1 table list but needed for the D-10 scope) | [src/db/schema.ts](../src/db/schema.ts), [drizzle/0000_p1_foundation.sql](../drizzle/0000_p1_foundation.sql) |
| DB access: PGlite when `DATABASE_URL` is unset, PostgreSQL otherwise; migrations run on open | [src/db/index.ts](../src/db/index.ts) |
| Injectable clock | [src/lib/clock.ts](../src/lib/clock.ts) |
| Argon2id hashing, password rule (D-15: ≥ 10 chars) | [src/lib/auth/password.ts](../src/lib/auth/password.ts) |
| Single-use, hashed, expiring tokens (verify 24 h, reset 1 h) | [src/lib/auth/tokens.ts](../src/lib/auth/tokens.ts) |
| Rate limits (D-10: 5 failures per account / 15 min → 15 min lock; 20 per IP / 15 min). Each attempt is counted atomically **before** the password check (one `INSERT … ON CONFLICT DO UPDATE … RETURNING`) | [src/lib/auth/rate-limit.ts](../src/lib/auth/rate-limit.ts) |
| Safe post-sign-in redirect (same-origin path only, kept inside the role's area) | [src/lib/safe-next.ts](../src/lib/safe-next.ts) |
| Client IP from `X-Forwarded-For` by trusted proxy hops (right-most entries) | [src/lib/client-ip.ts](../src/lib/client-ip.ts) |
| Server-action guard `protectedAction(area, fn)` | [src/lib/auth/with-access.ts](../src/lib/auth/with-access.ts), [src/server/protected-action.ts](../src/server/protected-action.ts) |
| Server sessions (D-10: 30 min idle, 7 days absolute; HTTP-only cookie, token hashed in DB) | [src/lib/auth/session.ts](../src/lib/auth/session.ts) |
| Access policy (areas × roles, 403 via `forbidden()`) | [src/lib/auth/policy.ts](../src/lib/auth/policy.ts), [src/server/web.ts](../src/server/web.ts) |
| Account service: register, verify, sign in, reset | [src/server/accounts.ts](../src/server/accounts.ts) |
| Server actions (entry points) | [app/actions/auth.ts](../app/actions/auth.ts) |
| Pages: register, verify, sign in, forgot, reset | [app/(public)/](../app/(public)/) |
| Dashboard shells: customer `/account`; admin `/admin` overview; staff `/admin/jobs`; dev mailbox `/admin/mailbox` | [app/account/](../app/account/), [app/admin/](../app/admin/), [src/components/DashShell.tsx](../src/components/DashShell.tsx) |
| 403 page | [app/forbidden.tsx](../app/forbidden.tsx) |
| Outbox and dev mailbox transport | [src/lib/notify/outbox.ts](../src/lib/notify/outbox.ts) |
| Job table and worker | [src/lib/jobs.ts](../src/lib/jobs.ts), [instrumentation.ts](../instrumentation.ts) |
| Theme tokens, typefaces (THEME-1, THEME-4) | [app/globals.css](../app/globals.css), [app/layout.tsx](../app/layout.tsx) |
| Test hooks (clock, mailbox, user rows, seed users, run jobs) — 404 unless `TEST_HOOKS=1` **and** embedded DB | [app/api/test/[hook]/route.ts](../app/api/test/[hook]/route.ts) |
| First admin account | [scripts/create-admin.ts](../scripts/create-admin.ts) |

## 3. Assumptions made in this phase

These don't change any requirement or pass/fail criterion; they fill gaps the sources leave open.

| ID | Assumption | Why |
|---|---|---|
| A-1 | An unverified account can't sign in; a correct password from an unverified account sends a new verification link. | FR-C1 requires verification but doesn't say what it gates. |
| A-2 | Name is optional at registration (profile is FR-C2, P3). | TC-009's data has email and password only. |
| ~~A-3~~ | Replaced by **decision D-26** (pending, section 7): the per-IP part of approved D-10 works only when `TRUSTED_PROXY_HOPS` is configured. | Review F-3: this weakens an approved decision, so it is the user's call. |
| A-4 | A password reset ends every existing session of that account. | Standard practice; no source covers it. |
| A-5 | The business name shows "Redline Detailing" until the owner sets it. It is editable in P2 (FR-A16). | A name is needed for emails and the header. |
| A-7 | Passwords are capped at 256 characters (on top of D-15's minimum of 10), so an extreme input can't tie up Argon2. | Review F-8 |
| A-8 | Account emails (verification, reset) are limited to 3 per address per 15 minutes; extra requests are silently dropped. Side effect (review R-3): anyone who knows an address can use up its 3 reset emails and delay that person's reset by up to 15 minutes. | Review F-6: stops inbox flooding |
| A-6 | The duplicate-email error says the account exists. TC-010 requires an error, which accepts this disclosure. The forgot-password form never reveals whether an email exists. | TC-010 step 1 |

## 4. Checks run (exact commands, results on 2026-12-11, after the review-round-1 fixes)

| Command | Result |
|---|---|
| `npm run typecheck` (tsc 7.0.2) | OK, no errors |
| `npm test` (Vitest, in-memory PGlite) | **8 files, 86 tests passed** |
| `npm run test:e2e` (Playwright, Chromium headless 160, production build on port 3100, fresh DB) | **11 passed**; three runs in a row after round 1, two in a row after round 2 |
| Probe: temporary `app/admin/zz-probe/page.tsx` without a guard and `app/actions/zz-probe.ts` with a plain exported action, then `npx vitest run tests/unit/pt01-static.test.ts` | Both flagged (2 failed); probes removed, 7/7 pass again |
| `PGLITE_DIR=.data/admin-check npm run create-admin -- owner@example.test "Long-Passw0rd-1" "Owner"` (before review) | "Admin account created" |

Failures met while building, and fixes:
1. Unit, 7-day session test: the loop stopped short of 7 days (test bug). It now tracks elapsed time.
2. Browser, `getByRole('alert')` also matched Next's route announcer. Selectors scoped to `.form-error`.
3. Browser, PT-01: **real defect.** The admin layout redirected anonymous visitors with `next=/admin` whatever the page. Fixed with `guardLayout()`.
4. Browser, TC-012 (full run only): the test typed before navigation finished. It now waits for the heading.
5. Unit (after the review fixes): the first test in each file hit Vitest's 10 s hook timeout while eight files opened databases in parallel. `hookTimeout` raised to 60 s.
6. Browser: `__dirname` is undefined in ESM; uses `import.meta.dirname`.

Probe after round 2: a temporary `app/account/zz-probe/page.tsx` whose only `requirePage` was in a comment, plus a `src/server/zz-probe.ts` with a plain `"use server"` export. Both were flagged; probes removed.

### Review round 2 findings and fixes

| Finding | Fix | Test evidence |
|---|---|---|
| R-1 HIGH dot segments still redirect off-site (`/a/..//evil.com` → `//evil.com`) | `.` and `..` segments refused in raw and decoded input; the normalised result is checked again (no `//` start, no control characters or backslash) | Unit: 7 dot-segment inputs rejected; a sweep of 2,197 generated paths never returns `//…` or another origin; `nextFor` falls back to home. Browser "Review F-1" adds `/a/..//evil.example` |
| R-2 LOW PT-01 sweep narrow | Searches `app/` and `src/`; comments stripped before matching | Probe above |
| R-3 INFO reset-email limit can delay a victim's reset | Recorded in A-8 for your approval | — |

### Review round 1 findings and fixes

| Finding | Fix | Test evidence |
|---|---|---|
| F-1 HIGH open redirect via `?next=` | `safeNext` rejects control characters, backslashes, encoded `//` or `\`, and other origins, and normalises the path. `nextFor` also keeps each role inside its own area | Unit `safe-next.test.ts` (16 hostile inputs, 4 good ones, role fallback); browser "Review F-1" (valid `next` returns to `/admin/jobs`; four hostile values stay on `localhost:3100`) |
| F-2 HIGH limit bypass under concurrency | The attempt is reserved atomically before the password check; lock set once the allowance is used | Unit: 20 parallel wrong passwords → ≤ 5 checked, rest `locked`, then the correct password is refused; 30 parallel from one IP → ≤ 20 checked |
| F-3 per-IP limit off by default and spoofable | Parses `X-Forwarded-For` from the right by `TRUSTED_PROXY_HOPS`; client-written entries are ignored. **Default-off is raised as D-26** for your decision | Unit `client-ip.test.ts` |
| F-4 PT-01 hand-listed | Unit test finds every `page.tsx` under `app/admin` and `app/account` and every `"use server"` file. Pages must call `requirePage` before data access; non-public actions must use `protectedAction`. The browser test's route list comes from disk and must match the expectation table | Unit `pt01-static.test.ts` (probe check above); browser "every protected route on disk has an expectation" |
| F-5 sign-out not proven server-side | — (code was right) | Browser "Review F-5": old cookie replayed after sign-out → sign-in required |
| F-6 email flooding | 3 account emails per address per 15 min (A-8) | Unit: 6 reset requests → 3 emails; +15 min → 4th sent; resends on unverified sign-in capped at 3 |
| F-7 live tokens in admin page | `/admin/mailbox` and its nav link exist only with the outbox transport; stored bodies have tokens redacted under any other transport | Unit `outbox.test.ts` |
| F-8 test gaps and accuracy | A-1 asserted (`code: "unverified"`, second email); schema comment corrected; A-7 cap recorded; `rate_limits` noted; verify page says "already verified" for a used link on a verified account | Unit TC-009 tests |

## 5. Traceability updates (Phase 1 rows)

"Verified" means a test that runs through the stated entry point passed. "Implemented" without "verified" means code exists but no test proves it in this phase.

| Row | Status | Evidence |
|---|---|---|
| FR-C1a register, verification email, verify link | Implemented, verified | Browser `accounts.spec.ts` "TC-009" through `/register` and `/verify`; unit `accounts.test.ts` TC-009 (also single-use and 24 h expiry) |
| FR-C1b duplicate/malformed refused | Implemented, verified | Browser "TC-010" (field error tied with `aria-describedby`, DB rows via hook); unit TC-010 incl. upper-case duplicate and D-15 |
| FR-C1c each role to its dashboard; wrong password refused | Implemented, verified | Browser "TC-011" (customer `/account`, staff `/admin/jobs` "My jobs", admin `/admin` "Overview"; wrong password → error, `/account` still needs sign-in); unit TC-011 |
| FR-C1d password reset | Implemented, verified | Browser "TC-012" via sign-in link → forgot → mailbox link → new password; unit TC-012 (sessions ended, unknown email sends nothing, 1 h expiry) |
| FR-C1e Google sign-in | Not built | Deferred ("optional") |
| NFR-5a hashed passwords | Implemented, verified | Browser "TC-013 step 1" reads the stored row (`$argon2id$v=19$`); unit TC-013 |
| NFR-5c sign-in limits, session expiry | Implemented, verified (sign-in, session); per-IP part depends on D-26 | Browser "TC-014" (5 failures → locked, correct password refused, open after 15 min; 29 min idle OK, then 31 min → sign-in); unit TC-014 (IP limit, reset of count, 7-day absolute, concurrent bursts) |
| NFR-5b HTTPS | Partly implemented | `Secure` cookie by default (`COOKIE_SECURE`); TLS and redirect are P10 |
| NFR-7 / ACCESS-5 server policy | Implemented, verified for P1 areas | Unit `policy.test.ts` (hand-written matrix); unit `pt01-static.test.ts` (every protected page and action file on disk); browser `access.spec.ts` (routes discovered from disk; anonymous → sign-in with correct `next`; wrong role → HTTP 403, no page heading); unit `test-hooks.test.ts` |
| Sign-out | Implemented, verified | Browser TC-011 (sign out after each row) and "Review F-5" (server session ended) |
| THEME-1 tokens, THEME-4 typefaces | Implemented, not verified | Tokens in `globals.css`; checks are P9 (TC-081, visual review) |
| Foundation (clock, jobs, mailbox) | Implemented, verified | Unit `jobs.test.ts`; mailbox used by browser TC-009 and TC-012 |

Supplied test status after P1: TC-009, 010, 011, 012, 013 s1 and 014 (sign-in/session) pass. TC-011 row 3 passes for the overview shell; the overview figures are checked in P5 (TC-052).

## 6. Known gaps carried forward

- No production email transport yet. `MAIL_TRANSPORT` other than `outbox` leaves messages pending. Needed before any deployment; planned for P10 alongside HTTPS.
- The provisional `--red-text` (#FF4D52) is not yet contrast-checked; that is P9 (THEME-3).

## 7. Decision needed from you

| ID | Issue | Effect until decided | Recommended |
|---|---|---|---|
| D-26 | Approved D-10 includes "20 sign-in attempts per IP per 15 minutes". The app can't learn a client's real address without a trusted reverse proxy, and forwarded headers sent straight to the app can be forged. | Per-IP limiting is **off** unless `TRUSTED_PROXY_HOPS` is set. The per-account limit (5 per 15 min) is always on. | Keep it off in local use. Make setting `TRUSTED_PROXY_HOPS=1` a required step of the HTTPS deployment in P10, checked there. |
