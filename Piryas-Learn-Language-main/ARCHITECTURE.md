# PIRYAS — Enterprise Offline-First Architecture

## 1. System Topology

```
+-------------------------------------------------------------------+
|                   Browser / PWA Client (Offline-First)            |
|                                                                   |
|  [React 19 UI] -> [Piryas AI Coach (Local A1-C2 Engine + Speech)] |
|       |                   |                                       |
|       v                   v                                       |
|  [authSecurity.ts]   [offlineDb.ts (IndexedDB v2 + WAL + SHA256)] |
|       |                   |                                       |
|       +---------> [cryptoVault.ts: Web Crypto AES-256-GCM]        |
+-------------------------------------------------------------------+
          | (Optional Online Sync / AI / Verification)
          v
+-------------------------------------------------------------------+
|              Express Server (server.ts, Port 3000)                |
|  - Security Headers + Sliding-Window Rate Limiter (/api/*)        |
|  - /api/ai-tutor (Gemini 2.5 Flash CEFR Enhancement)              |
|  - /api/tts & /api/transcribe (Scoped Gemini Audio Proxy)         |
|  - /api/payments/process + /api/entitlements/verify (HMAC-SHA256) |
+-------------------------------------------------------------------+
          |
          v
+-------------------------------------------------------------------+
|         Firebase Cloud (Optional / Gated by allowCloudSync)       |
|  - Google Auth (emailVerified enforced in firestore.rules)        |
|  - Firestore (users, languageProgress, immutable purchases)       |
+-------------------------------------------------------------------+
```

## 2. Offline-First Storage Architecture (`src/lib/offlineDb.ts`)
- **IndexedDB v2 Stores**:
  - `language_packs`: Full downloaded course snapshots with SHA-256 digests (`pack:<langCode>`).
  - `audio_cache`: Cached synthesized WAV audio keyed by `langCode:speed:text`.
  - `kv_state`: Learner `profile`, `progressMap`, `receipts`, `pendingQueue`, and `privacySettings`.
  - `vault_secrets`: Local Vault Auth metadata (PBKDF2 salt/verifier, AES-GCM encrypted TOTP seed, SHA-256 hashed recovery codes, WebAuthn credentials, authorized devices).
  - `wal_journal`: Bounded (max `100` recent entries) Write-Ahead Log recording `pending` → `committed` / `rolled_back`.
  - `integrity_meta`: SHA-256 checksums for every `kv_state` and `language_packs` record.
  - `migrations_meta`: Non-destructive schema upgrade audit log (`v1` → `v2`).
- **No Sensitive Web Storage**: Legacy `piryas_*` data keys in `localStorage` are automatically purged during `loadLocalState()`. Only non-sensitive UI theme flag (`piryas_theme`) remains in `localStorage`.

## 3. Authentication Trust Boundaries (`src/lib/authSecurity.ts`)
| Mechanism | Scope | Storage & Protection |
| :--- | :--- | :--- |
| **Local Device Vault Lock** | Protects device-local access to backups, keys & local session | `PBKDF2-SHA256` (`150,000` iterations, 16-byte CSPRNG salt). Volatile JS memory session expiry (`autoLockMinutes`), cleared on `secureLockSession()`. |
| **Device TOTP 2FA** | Local device verification & authenticator enrollment | RFC 6238 6-digit HMAC-SHA1, encrypted at rest under passphrase-derived `AES-256-GCM` key; 8 single-use salted SHA-256 recovery codes. |
| **Platform Biometrics** | Device-local WebAuthn `PublicKeyCredential` | Probes hardware authenticator cleanly; stores credential ID reference in `vault_secrets`. |
| **Global Cloud Identity** | Cross-device cloud sync, duels, leaderboard, chat | Firebase Google Auth (`email_verified == true` enforced by `firestore.rules`). |

> **Honest Scope Note**: Global server-enforced multi-device TOTP/MFA requires enabling Firebase Identity Platform MFA or a dedicated session backend when deploying multi-node cloud authentication.

## 4. AI Engine Split (`src/lib/piryasAiEngine.ts` + `server.ts`)
- **Local Offline Engine (`engineSource: 'local_offline'`)**:
  - Runs 100% on-device with zero network requirement across **all 15 languages** and **CEFR `A1`–`C2`**.
  - Tracks mastered vocabulary & completed grammar from IndexedDB `progressMap`, adapts CEFR level automatically, generates exercises, scores pronunciation via Levenshtein + token breakdown (`evaluatePronunciation`), provides grammar explanations, and computes Daily Smart Recommendations (`buildDailyRecommendations`).
- **Optional Cloud Gemini Enhancement (`engineSource: 'cloud_gemini'`)**:
  - Activated **only** when: device is online, offline simulation is off, user has Plus/Ad-Free entitlement, and `privacySettings.allowOnlineAi === true`.
  - Every UI turn explicitly displays `"Local Offline Engine"` or `"Cloud Gemini AI (Online)"`.

## 5. Entitlement & Subscription Trust Model
1. **Local Cache Entitlement**: Cached subscription state in IndexedDB enabling offline study continuation. Treated strictly as a local cache, not standalone billing proof.
2. **Server-Verified Subscription**: Receipts signed by Express `/api/payments/process` using `HMAC-SHA256` (`RECEIPT_SIGNING_SECRET`) and verified via constant-time `POST /api/entitlements/verify`.
3. **Admin-Granted Access**: Reserved architectural tier requiring server-verified Firebase Admin custom claims and immutable `admin_audit_log` writes (client-side elevation is blocked by `firestore.rules`).

## 6. Target Scalability Blueprint (100,000 Registered / Simultaneous Active Users)
Because learning state, lessons, vocabulary, flashcards, grammar, audio cache, and Local AI Coach execute **on-device**, ~85–90% of daily learner interactions generate **zero backend QPS**.
To support **100,000 simultaneous online active users** for sync, chat, and optional Cloud AI:
1. **Edge CDN & PWA Caching**: Serve static bundle + language assets via global CDN + Workbox service worker (`0` origin hits for static loads).
2. **Stateless Multi-Region Express / Cloud Run Fleet**: Horizontal autoscaling containers behind Global HTTPS Load Balancer with Redis-backed sliding-window rate limiting (`express-rate-limit` + Redis store).
3. **Sharded Cloud Database & Async Sync**: Partition user documents by `uid` (Firestore / Cloud SQL read replicas + PgBouncer connection pooling) and debounce offline queue syncs with jitter (`10%–30%`) on network reconnect.
4. **AI Quota & Queue Isolation**: Route Cloud Gemini calls through an async rate-limited worker tier with per-user token budgets and automatic fallback to Local Offline Engine during traffic spikes.
