# PIRYAS — Verification & Test Report

**Test Date**: `2026-11-26`  
**Environment**: Single-node Node.js v22 + Vite 8 + Express 4 (`PIRYAS_TEST_NO_LISTEN=1`)

---

## 1. Firestore Security Rules & Static Validation
- `npx eslint DRAFT_firestore.rules` (copied to `/firestore.rules` and deployed via `fax.DeployRules`): **Exit `0`** (`0` errors, `0` warnings).
- TypeScript check (`npm run lint`) and Vite production build (`npm run build`): verified in final co-executed `compile_applet` + `lint_applet` run.

---

## 2. Automated Functional, Curriculum & Security API Verification (`npx tsx`)

All executed assertions passed (`exit code 0`):

1. **Curriculum & 117 Checkpoints Integrity**:
   - `15` supported languages × `100` Guided Paths (`1,500` paths total, `30,000` questions total): every path contains `10` new words, `20` questions with non-empty prompts & answers, and `4` options on `mcq`/`hear` steps.
   - `50` CEFR phases (`500` visual challenge items) generated cleanly.
   - `createInitial117Checkpoints()` verified exact count `117`, all initialized strictly as `not_tested`.
2. **Admin Auth, 2FA, Intrusion Probes & Audit Log (`server.ts`)**:
   - Unauthenticated `GET /api/admin/overview` → `401`.
   - Unauthorized email `POST /api/admin/bootstrap` → `403`.
   - Authorized first-run bootstrap (`irfanpathan18102006@gmail.com`) → `201` + `pre2faToken` + TOTP secret.
   - Pre-2FA token accessing `/api/admin/overview` → `401` (2FA bypass blocked).
   - Valid RFC 6238 TOTP code on `/api/admin/verify-2fa` → `200` + `adminToken`.
   - `POST /api/admin/security-pentest` → `11/11` probes safe (`allSafe: true`).
   - `POST /api/admin/logout` followed by token reuse → `401` (server-side revocation verified).
   - Immutable `adminAuditLogs` populated for bootstrap, 2FA, pentest, gateway toggle, and logout.
3. **Default-Deny AI Gateway & PII Redaction**:
   - Locked by default: `POST /api/ai-tutor` and `POST /api/ai-image-analyze` both return `403` (`AI_GATEWAY_LOCKED`).
   - After Admin unlocks `/api/admin/ai-gateway`, `aiAccessLogs` confirmed `>=2` PII fields (email + phone) redacted before egress.
   - `GET /api/health` verified `Permissions-Policy` includes `microphone=(self)` and `camera=(self)`.
4. **Payment Idempotency & 48h Tournament Compliance Lock**:
   - `POST /api/payments/process` with repeated `Idempotency-Key` returned `idempotentReplay: true` with identical `transactionId`.
   - `POST /api/tournaments/enter` with `paidConsent: true` rejected with `403` (paid ₹10 entry & cash payouts locked disabled).
   - Free round flow (`enter` → `start` with answers stripped → `submit`) returned `100%` accuracy, `+10` Diamonds, Top-3 ranking, and `409` blocking duplicate attempts.

---

## 3. Items Explicitly Not Tested / Requiring External Infrastructure
- **1,000 / 10,000 / 100,000 Simultaneous User Load Tests** (`CHK-090`, `CHK-091`, `CHK-092`): **Not executed** in this single-node workspace; capacity claims for `100,000` concurrent users require distributed cloud load testing (`PERFORMANCE_REPORT.md`).
- **Native Mobile Binaries (SQLCipher, Play Integrity, App Attest, Certificate Pinning)** (`CHK-023`, `CHK-099`, `CHK-101`): **Not tested** (web/PWA codebase only).
- **External DAST / Red-Teaming / Legal & SOC2 Review** (`CHK-048`, `CHK-058`, `CHK-068`, `CHK-117`): **Not tested** pending staging deployment and independent review.
- **Google Sign-In Live OAuth Browser Flow & Hardware Mic Hardware Capture**: Requires interactive browser verification with user Google account and physical microphone hardware.
