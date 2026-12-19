# PIRYAS — Phase 1 Technical Audit & Remediation Report

## 1. Original Repository Audit (`https://github.com/irfanpirkhanpathan/PIRYAS-Learn-Languages.git`)

### Existing Architecture & Preserved Capabilities
- **Frontend Stack**: React 19 + TypeScript + Vite + Tailwind CSS v4 + Lucide React + Motion.
- **Learning Curriculum (Preserved 100%)**:
  - 15 target/known languages (`en`, `de`, `es`, `fr`, `ja`, `ko`, `zh`, `ar`, `hi`, `pt`, `it`, `ru`, `tr`, `nl`, `id`).
  - 100 Guided Paths (`src/data/guidedPaths.ts`) with Mystery Boxes, Hearts + 1h recovery timer, Hints (`10` free + unlimited pass).
  - 500 CEFR Challenges (`50` phases × `10` questions across `A1`–`C2`), Flashcards, and Grammar drills (`src/data/cefrChallenges.ts`, `src/components/ChallengesHub.tsx`).
  - XP Duels, Leaderboard, Voice-to-Text Lobby/Direct Chat, Refer & Earn (`PIRYAS-*` codes), Light/Dark themes.
- **Backend & Integrations**:
  - Express (`server.ts`) on port `3000` wrapping Vite middleware in dev (`tsx server.ts`) and serving static assets in production (`node server.ts`).
  - Gemini API (`@google/genai`) server-side proxy routes: `/api/tts`, `/api/transcribe`, `/api/ai-tutor`.
  - Firebase Auth (Google Sign-In) + Firestore (`users`, `leaderboard`, `duels`, `chatMessages`, `users/{uid}/languageProgress`, `users/{uid}/purchases`) with `persistentMultipleTabManager()`.
  - Firestore Security Rules (`firestore.rules`) with owner isolation, `emailVerified()`, immutable purchases, and bounded XP/keys validation.
  - INR Subscription Plans (`₹20` Hints, `₹200` Ad-Free/AI Coach/Offline, `₹849` Pro, `₹6,699` Annual, `₹16,799` Lifetime) handled in `PaymentGatewayModal.tsx` and `/api/payments/process`.

---

## 2. Security, Offline & AI Gaps Identified in Baseline & Remediated

| Area | Baseline Finding | Remediation Implemented |
| :--- | :--- | :--- |
| **Web Storage Hygiene** | `offlineDb.ts` fell back to `localStorage.setItem` (`piryas_profile`, `piryas_receipts`, `piryas_progress`, `piryas_pending_sync`) on IndexedDB errors. | Upgraded to **IndexedDB v2** (`DB_VERSION = 2`) only for structured/sensitive learning state; added automatic purge of legacy `localStorage` keys in `loadLocalState()`. |
| **Encryption & Key Management** | No client-side AES-256 encryption at rest or PBKDF2 passphrase derivation for sensitive secrets or backups. | Added `src/lib/cryptoVault.ts`: native Web Crypto `AES-256-GCM` (unique 96-bit CSPRNG IVs, `extractable: false`), `PBKDF2-SHA256` (`150,000` iterations), and `PIRYAS_BACKUP_V2` encrypted backup envelope. |
| **Auth & 2FA** | Only Google Firebase Auth existed; no local device lock, TOTP 2FA, recovery codes, lockout throttling, or device revocation. | Added `src/lib/authSecurity.ts` & UI inside `SecurityAuditDashboard.tsx`: PBKDF2 local vault passphrase, RFC 6238 HMAC-SHA1 6-digit TOTP with QR code, 8 single-use SHA-256 hashed recovery codes, exponential lockout (`5+` failures), WebAuthn biometric probe/enrollment, and device registry. |
| **Database Protection & WAL** | IndexedDB writes had no Write-Ahead Log (WAL), SHA-256 checksums, or crash-recovery audit. | Implemented atomic multi-store `putKvAtomic()` across `kv_state`, `wal_journal`, and `integrity_meta` with SHA-256 checksums, non-destructive v1→v2 migration (`migrations_meta`), and startup `runCrashRecoveryAndIntegrityCheck()`. |
| **AI Coach Availability & Honesty** | Original `AICommunicationCoach` was buried under `ChallengesHub`, required paid Plus + online Gemini for any reply, and had no offline engine. | Built **Piryas AI Coach** (`src/components/PiryasAICoach.tsx` + `src/lib/piryasAiEngine.ts`) as a highlighted top-level feature working **100% offline** across CEFR `A1`–`C2` (5 modes + Daily Recommendations + local memory + on-device pronunciation scoring), with optional **Cloud Gemini AI (Online)** clearly badged. |
| **API Hardening & Headers** | Express lacked security headers middleware, global rate limiting, and receipt signature verification. | Hardened `server.ts` with `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `/api` sliding-window rate limiter (`120 req/60s`), `100kb` JSON body limit (`4mb` scoped to `/api/transcribe`), and `POST /api/entitlements/verify` using HMAC-SHA256 `timingSafeEqual`. |
| **Privacy Controls** | No JSON data inspector, encrypted backup/restore UI, granular online opt-out toggles, or confirmed local data wipe. | Added Privacy & Backup Center inside `SecurityAuditDashboard.tsx` gating Online AI (`allowOnlineAi`), Cloud Sync (`allowCloudSync`), and Cloud TTS (`allowCloudTts` via `audio.ts`). |
| **Subscription Trust Model** | Subscription status relied primarily on local/Firestore fields without visible trust-boundary verification. | Updated `SubscriptionHub.tsx` and `PaymentGatewayModal.tsx` to store HMAC signatures and clearly distinguish **Local Cache Entitlement**, **Server-Verified Subscription (HMAC)**, and **Admin-Granted Access**. |
| **Zero-Trust AI Gateway & Image Privacy** | External AI routes lacked a default-deny server switch and centralized PII redaction logs; no image-analysis lab existed. | Added default-deny Admin AI Permission Gateway (`enabled: false`, `403 AI_GATEWAY_LOCKED`), regex PII/token sanitization, `/api/ai-image-analyze` (transient in-memory images <=2.5MB), and `ImageLearningHub.tsx` with 5 offline scenes. |
| **Payment Idempotency & 48h Tournament** | Payment retries lacked `Idempotency-Key` deduplication; Razorpay webhook lacked HMAC verification; tournament needed compliance lock. | Added `Idempotency-Key` dedup (`server.ts`, `PaymentGatewayModal.tsx`), Razorpay HMAC-SHA256 webhook verification, server-timed 48h Tournament with Top-3 + `+10` Diamonds, and locked paid ₹10 entry/cash payouts disabled (`paidEntryEnabled: false`, `cashPayoutsEnabled: false`). |

---

## 3. Honest Disclosure & Scope Boundaries
- This application is **not** claimed to be "100% hack-proof".
- **100,000 simultaneous active users** is an **architectural target** documented in `ARCHITECTURE.md` and `PERFORMANCE_REPORT.md` — it has **not** been executed because multi-node cloud infrastructure and distributed load generators are outside this single-node workspace.
- Untested external infrastructure, native mobile (SQLCipher / Play Integrity / App Attest), and third-party audit items remain explicitly marked **`not_tested`** in both the live **117 Security Checkpoints** dashboard and `117_CHECKPOINTS.md`.
- Paid ₹10 tournament entry & real-money cash payouts remain **locked disabled** until legal and payment-provider compliance clearance is completed.

