import type { DeviceBenchmarkResult } from '../types/piryas';
import {
  decryptAesGcm,
  deriveAesGcmKey,
  encryptAesGcm,
  randomBytes,
} from './cryptoVault';

export async function runSingleDeviceBenchmark(): Promise<DeviceBenchmarkResult> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const hardwareConcurrency = nav?.hardwareConcurrency || 2;
  const deviceMemoryGb =
    nav && 'deviceMemory' in nav
      ? (nav as unknown as { deviceMemory?: number }).deviceMemory ?? null
      : null;

  let deviceTier: 'High-End' | 'Mid-Range' | 'Low-End' = 'Mid-Range';
  if (hardwareConcurrency >= 8 && (deviceMemoryGb === null || deviceMemoryGb >= 8)) {
    deviceTier = 'High-End';
  } else if (hardwareConcurrency <= 2 || (deviceMemoryGb !== null && deviceMemoryGb <= 2)) {
    deviceTier = 'Low-End';
  }

  // 1. Measure AES-256-GCM encryption & decryption throughput on 100 learning records
  const samplePayload = JSON.stringify({
    records: Array.from({ length: 100 }, (_, idx) => ({
      id: `vocab_${idx}`,
      xp: idx * 10,
      masteredAt: '2026-11-25T08:00:00Z',
    })),
  });
  const salt = randomBytes(16);
  const key = await deriveAesGcmKey('bench-passphrase-2026', salt, 10_000);

  const encStart = performance.now();
  const { iv, ciphertext } = await encryptAesGcm(samplePayload, key);
  const aesEncryptMs = Number((performance.now() - encStart).toFixed(2));

  const decStart = performance.now();
  await decryptAesGcm(iv, ciphertext, key);
  const aesDecryptMs = Number((performance.now() - decStart).toFixed(2));

  // 2. Measure IndexedDB 50-record transactional write + read latency
  const idbDbName = 'piryas_perf_probe';
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(idbDbName, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('probe')) {
        req.result.createObjectStore('probe', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const writeStart = performance.now();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('probe', 'readwrite');
    const store = tx.objectStore('probe');
    for (let i = 0; i < 50; i++) {
      store.put({ id: `item_${i}`, xp: i * 15, lang: 'de' });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  const idbWriteMs = Number((performance.now() - writeStart).toFixed(2));

  const readStart = performance.now();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('probe', 'readonly');
    const req = tx.objectStore('probe').getAll();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
  const idbReadMs = Number((performance.now() - readStart).toFixed(2));
  db.close();
  indexedDB.deleteDatabase(idbDbName);

  // 3. Measure large learning history (2,500 records) filter/sort CPU latency
  const largeHistory = Array.from({ length: 2500 }, (_, i) => ({
    id: `hist_${i}`,
    lang: i % 2 === 0 ? 'de' : 'ja',
    xp: (i * 7) % 100,
    ts: Date.now() - i * 60_000,
  }));
  const histStart = performance.now();
  const filtered = largeHistory.filter((r) => r.lang === 'de' && r.xp >= 50);
  filtered.sort((a, b) => b.ts - a.ts);
  const historyFilterMs = Number((performance.now() - histStart).toFixed(2));

  // 4. Storage quota estimate
  let storageQuotaMb: number | null = null;
  let storageUsedMb: number | null = null;
  if (nav?.storage && typeof nav.storage.estimate === 'function') {
    try {
      const est = await nav.storage.estimate();
      if (typeof est.quota === 'number') {
        storageQuotaMb = Number((est.quota / (1024 * 1024)).toFixed(1));
      }
      if (typeof est.usage === 'number') {
        storageUsedMb = Number((est.usage / (1024 * 1024)).toFixed(2));
      }
    } catch {
      // ignore
    }
  }

  // 5. Startup navigation timing if available
  let startupMs = 0;
  try {
    const navEntries = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
    if (navEntries.length > 0 && navEntries[0].domContentLoadedEventEnd > 0) {
      startupMs = Number(navEntries[0].domContentLoadedEventEnd.toFixed(1));
    } else {
      startupMs = Number(performance.now().toFixed(1));
    }
  } catch {
    startupMs = Number(performance.now().toFixed(1));
  }

  return {
    deviceTier,
    hardwareConcurrency,
    deviceMemoryGb,
    idbWriteMs,
    idbReadMs,
    aesEncryptMs,
    aesDecryptMs,
    historyFilterMs,
    startupMs,
    storageQuotaMb,
    storageUsedMb,
    measuredAt: new Date().toISOString(),
  };
}

export interface ServerLoadScenarioSpec {
  concurrentUsers: 1000 | 10000 | 100000;
  targetRps: number;
  p95BudgetMs: number;
  architectureRequirement: string;
  status: 'not_executed_requires_external_infra';
}

export const SERVER_LOAD_SCENARIOS: ServerLoadScenarioSpec[] = [
  {
    concurrentUsers: 1000,
    targetRps: 250,
    p95BudgetMs: 200,
    architectureRequirement: 'Single stateless Node/Express cluster (4 vCPU) + Redis rate limiter + Firestore read cache',
    status: 'not_executed_requires_external_infra',
  },
  {
    concurrentUsers: 10000,
    targetRps: 2500,
    p95BudgetMs: 250,
    architectureRequirement: 'Horizontally autoscaled Cloud Run instances (10–25 pods) + CDN static edge + distributed Redis',
    status: 'not_executed_requires_external_infra',
  },
  {
    concurrentUsers: 100000,
    targetRps: 25000,
    p95BudgetMs: 300,
    architectureRequirement: 'Multi-region load balancer + edge CDN for 95% local-first static assets + sharded Firestore/Cloud SQL + queued async AI workers',
    status: 'not_executed_requires_external_infra',
  },
];
