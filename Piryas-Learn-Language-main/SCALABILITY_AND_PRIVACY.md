# PIRYAS — Google Sign-In, 100k Concurrency Architecture, Cost Budget & Privacy Report

## 1. Platform & Google Sign-In Architecture Status
- **Active Codebase Scope**: PIRYAS in this repository is a **Web / Offline-First PWA** (`React 19 + Vite 8 + TypeScript + Express + Firebase Web SDK`). There are **no Flutter or Android native project files** (`pubspec.yaml`, `lib/`, `android/`) in this workspace.
- **Firebase Project Provisioned**:
  - `projectId`: `effective-maker-z01dl`
  - `authDomain`: `effective-maker-z01dl.firebaseapp.com`
  - `firestoreDatabaseId`: `ai-studio-0ae85b4b-b093-4cd0-9093-a4beb2decceb`
- **Google Sign-In Domain Fix (`auth/unauthorized-domain`)**:
  - Updated `src/lib/firebase.ts` with `browserLocalPersistence`, explicit `email` / `profile` scopes, host allowlist inspection (`getAuthorizedDomainsChecklist()`), and actionable `formatFirebaseAuthError()` guidance.
  - Updated `src/App.tsx` and `src/components/ProfileHub.tsx` with loading spinners, double-click prevention, popup-blocked automatic fallback to `signInWithRedirect`, and full session clear on sign-out.
  - **Authorized Domains Checklist** (add in Firebase Console -> Authentication -> Settings -> Authorized domains):
    1. `ais-dev-rm77x5ukq3uwupiafgiffa-125136654477.asia-northeast1.run.app` (development workspace host)
    2. `ais-pre-rm77x5ukq3uwupiafgiffa-125136654477.asia-northeast1.run.app` (shared preview host)
    3. `localhost` and `127.0.0.1`
  - **External Android/Flutter Checklist (only if wrapped separately in Android/Flutter)**: Register package name + debug/release **SHA-1** and **SHA-256** fingerprints in Firebase Project Settings and bundle updated `google-services.json` (`android/app/google-services.json`).

---

## 2. Honest Concurrency Assessment & 100,000 Simultaneous Users Architecture

> **Honest Engineering Disclosure**: The running workspace executes on a single Node.js Express process backed by atomic JSON persistence (`data/piryas-admin-state.json`). It has **NOT** been load-tested against `100,000` concurrent users in production. Single-process JSON persistence saturates around a few hundred writes/sec and is **not** horizontally scalable without moving persistence to Redis + PostgreSQL/Cloud SQL.

### Current Bottlenecks Identified
1. **Single-File Atomic JSON State (`ADMIN_STATE_FILE`)**: Synchronous `writeFileSync` + `renameSync` serializes mutations inside one Node event loop and prevents multi-instance horizontal scaling.
2. **In-Memory Scheduler & SSE Fan-Out**: `setInterval` ticks and `adminSseClients` / `publicSseClients` are local to one container instance.
3. **Thundering Herd at Round Open (48h) & Close (12h)**: If 100,000 users poll `/api/tournaments/current` or submit simultaneously, uncached DB lookups and synchronous scoring spikes will saturate origin CPU.

### Target Production Architecture for 100,000 Concurrent Users
```
[Global Users (100k)]
       |
       v  (Static PWA + Offline Vocab + Jittered Client Polling)
[Cloudflare / Cloud CDN]  <-- Absorbs 90%+ static + GET /current micro-cache (2-5s TTL)
       |
       v
[Google Cloud Load Balancer -> Stateless Cloud Run / GKE Pods (Auto-scale 2 -> 60 pods)]
       |
       +---> [Redis (Memorystore / Upstash)]
       |        - Distributed sliding-window rate limits
       |        - Active round metadata cache (reduces DB reads by ~95%)
       |        - Idempotent lock keys for Diamond ledger & Payment tx
       |
       +---> [Cloud SQL PostgreSQL + PgBouncer Connection Pool]
       |        - Partitioned tables: tournament_rounds, tournament_entries,
       |          tournament_answers (batched JSONB/row upsert), diamond_ledger
       |
       +---> [Cloud Tasks / PubSub Worker Queue]
                - Asynchronous round close, 100k ranking sort & Diamond ledger fan-out
                - Pre-generated deterministic question bank (zero runtime Gemini cost!)
```

### Lowest-Cost Cloud Budget Breakdown (Estimated Monthly)
| Tier | Concurrent Users | Stack Choices for Lowest Cost | Est. Monthly Cost |
| :--- | :--- | :--- | :--- |
| **MVP / Early Stage** | `0 – 1,000` | Single Cloud Run service (scale-to-zero) + Cloudflare Free CDN + Supabase/Neon Free Postgres + Upstash Free Redis + Firebase Auth Spark (Free) | **$0 – $15 / mo** |
| **Growth Burst** | `10,000` | 3–6 Cloud Run instances (`2 vCPU / 1GB`) + Managed Postgres (small + PgBouncer) + Redis 1GB + Cloudflare Free | **$80 – $180 / mo** |
| **Target Peak Burst** | `50,000 – 100,000` | Cloud Run auto-scale (`25–60 pods` only during 12h tournament windows!) + PostgreSQL 8 vCPU + PgBouncer + Redis 5GB + CDN micro-caching (`s-maxage=3`) + Local-seeded question bank (`$0` LLM per user) | **$450 – $1,100 / mo** (mostly burst compute; idle 36h between 48h rounds scales back to near-zero) |

**Key Cost-Saving Design Choice Already Implemented**:
- All 30 personalized tournament questions are generated deterministically from the controlled curriculum bank (`src/data/tournamentBank.ts`) across all 15 languages instead of calling Gemini per participant — saving **~$100–$600 per 100k-user round** in LLM inference costs and eliminating external AI latency spikes.
- Ready-to-run parameterized `k6` load test script is located at `/load-tests/tournament-k6.js` supporting `K6_TIER=1k`, `10k`, `50k`, and `100k`.

---

## 3. Data Flow, Minimal Collection & Privacy Controls
| Feature | Data Sent / Processed | Retention & Privacy Guard |
| :--- | :--- | :--- |
| **Google Sign-In (Firebase Auth)** | OAuth ID token, `uid`, `emailVerified`, display name | `browserLocalPersistence`, popup -> redirect fallback, zero plaintext credentials stored. |
| **30-Question Tournament Engine** | `uid`, `knownLanguage`, `targetLanguage`, question IDs, answer text | `correctAnswer`, `acceptedAnswers`, and `explanation` stripped from API until round closes (`status === 'published'`). |
| **Anti-Cheating Telemetry** | Tab visibility count, paste event flag, server inter-answer timing (`ms`), HMAC-hashed IP prefix | Used strictly for integrity risk scoring (`0..100`) & Admin moderation review; raw IPs hashed with server `HMAC-SHA256`. |
| **Optional Camera Proctoring** | Local `navigator.mediaDevices.getUserMedia` + in-browser `FaceDetector` check | **Zero video, frames, or biometric data uploaded or stored.** Runs 100% locally in memory with visible active indicator & accessible camera-free mode. |
| **AI Permission Gateway (Gemini)** | Explicitly user-triggered tutor/TTS/STT/image text only when Admin enables gateway | **Default-deny** (`enabled: false`), inline email/phone/JWT PII redaction (`sanitizeTextForAi`), every call audited in Admin Panel. |
| **Paid ₹10 Entry & Cash Payouts** | Transaction ID + HMAC signature when `TOURNAMENT_LEGAL_CLEARANCE=APPROVED` | **Locked disabled by default** until legal/compliance sign-off; automatic refund if Admin cancels round. |
