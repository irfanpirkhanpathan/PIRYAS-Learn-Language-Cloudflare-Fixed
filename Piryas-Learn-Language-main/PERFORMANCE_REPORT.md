# PIRYAS — Performance & Scalability Report

## 1. Local Performance Optimizations Implemented
- **IndexedDB Batched Writes**: `putKvAtomic()` batches multiple state keys, WAL journal entries, and SHA-256 integrity records inside a single IndexedDB `readwrite` transaction rather than issuing separate roundtrips per key.
- **Audio Cache-First Playback (`src/lib/audio.ts`)**: `speakNativePhrase()` checks IndexedDB `audio_cache` before requesting Cloud TTS (`/api/tts`), eliminating repeat network latency and enabling instant offline playback.
- **Bounded Journals & Memoized Curriculum**:
  - `wal_journal` automatically prunes entries beyond the latest `100` records.
  - Guided Paths (`100` nodes), CEFR Challenges (`500` items), and Daily Recommendations use `useMemo` selectors to keep renders crisp on budget devices.
- **Reduced Motion Compliance**: Respects `@media (prefers-reduced-motion: reduce)` and Motion `useReducedMotion()` so low-end GPUs do not drop frames.
- **Local AI Zero-Network Overhead**: `runOfflinePiryasCoach()`, `evaluatePronunciation()`, and `generateLocalExercise()` execute synchronously in local memory (<5ms typical) with zero external API latency when offline.

---

## 2. Single-Device Benchmark Instrumentation (`src/lib/perfBenchmark.ts`)
Built directly into **Security → Performance & Load**:
- Classifies hardware tier (`low-end` if `<=2` CPU cores or `<=2GB` memory, `mid-tier` if `<=4` cores or `<=4GB`, else `high-end`).
- Measures real device execution latency for:
  1. `idbWriteMs` & `idbReadMs`: `50` learning records written/read from IndexedDB.
  2. `aesEncryptMs` & `aesDecryptMs`: `100` learning records encrypted/decrypted via Web Crypto `AES-256-GCM`.
  3. `historyFilterMs`: Filtering & sorting `2,500` synthetic study records in memory.
  4. `storageQuotaMb` & `storageUsedMb` via `navigator.storage.estimate()`.
  5. `startupMs` via `performance.getEntriesByType('navigation')`.

> **Important**: Single-device browser measurements evaluate client hardware responsiveness ONLY. They do **not** validate concurrent multi-user server throughput.

---

## 3. Multi-User Server Load Testing Plan (`1,000` / `10,000` / `100,000` Concurrent Users)

> **Honest Status**: `NOT EXECUTED` in this single-node workspace. Multi-user cloud clusters, Redis rate-limiters, and external k6 load generators must be provisioned before any concurrency claim can be marked passed.

| Tier | Concurrent VUs | Target RPS | Latency SLO (p95) | Required Server Infrastructure | Execution Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Tier 1** | `1,000` active users | `250 RPS` (sync/AI bursts) | `< 200ms` | Single Cloud Run / Node instance (4 vCPU, 4GB RAM) + Firestore/Postgres | `not_tested` (requires staging load runner) |
| **Tier 2** | `10,000` active users | `2,500 RPS` | `< 250ms` | Horizontal autoscaling fleet (10+ pods) + CDN + Redis rate limiter + DB pool | `not_tested` (requires autoscaling cluster) |
| **Tier 3** | `100,000` active users | `25,000 RPS` | `< 300ms` | Multi-region Load Balancer + Edge CDN + sharded DB + async AI job queue | `not_tested` (requires distributed cloud infra) |

### Ready-to-Run `k6` Load Test Script (For External Staging Cluster)
```javascript
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '2m', target: 1000 },   // Tier 1 ramp
    { duration: '3m', target: 10000 },  // Tier 2 ramp
    { duration: '5m', target: 100000 }, // Tier 3 target (requires distributed k6-operator)
    { duration: '2m', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<300'],
  },
};

export default function () {
  const baseUrl = __ENV.PIRYAS_STAGING_URL || 'http://127.0.0.1:3000';
  const health = http.get(`${baseUrl}/api/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  const verifyPayload = JSON.stringify({
    transactionId: 'TX-LOAD-PROBE',
    uid: 'load-user',
    planId: 'ad_free',
    amountCents: 20000,
    receiptTimestamp: new Date().toISOString(),
    signature: 'invalid-probe',
  });
  const verify = http.post(`${baseUrl}/api/entitlements/verify`, verifyPayload, {
    headers: { 'Content-Type': 'application/json' },
  });
  check(verify, { 'verify 200': (r) => r.status === 200 });
  sleep(1);
}
```
