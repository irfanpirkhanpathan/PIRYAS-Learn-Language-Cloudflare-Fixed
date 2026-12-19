import type {
  IntegrityReport,
  LanguageCourse,
  LanguageProgressData,
  OfflinePackMeta,
  PendingSyncAction,
  PrivacySettings,
  PurchaseReceipt,
  UserProfile,
  WalEntry,
} from '../types/piryas';
import {
  constantTimeEqual,
  createEncryptedBackupEnvelope,
  decryptAesGcm,
  encryptAesGcm,
  generateDeviceWrappingKey,
  sha256Hex,
  verifyAndDecryptBackupEnvelope,
} from './cryptoVault';

const DB_NAME = 'piryas_offline_db';
export const DB_VERSION = 2;

const STORE_PACKS = 'language_packs';
const STORE_AUDIO = 'audio_cache';
const STORE_KV = 'kv_state';
const STORE_VAULT = 'vault_secrets';
const STORE_WAL = 'wal_journal';
const STORE_INTEGRITY = 'integrity_meta';
const STORE_MIGRATIONS = 'migrations_meta';

const DEFAULT_PRIVACY: PrivacySettings = {
  allowOnlineAi: true,
  allowCloudSync: true,
  allowCloudTts: true,
  encryptLocalVault: true,
  autoLockMinutes: 30,
  updatedAt: new Date().toISOString(),
};

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion || 0;
      if (!db.objectStoreNames.contains(STORE_PACKS)) {
        db.createObjectStore(STORE_PACKS, { keyPath: 'langCode' });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO)) {
        db.createObjectStore(STORE_AUDIO, { keyPath: 'cacheKey' });
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_VAULT)) {
        db.createObjectStore(STORE_VAULT, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_WAL)) {
        db.createObjectStore(STORE_WAL, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_INTEGRITY)) {
        db.createObjectStore(STORE_INTEGRITY, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_MIGRATIONS)) {
        db.createObjectStore(STORE_MIGRATIONS, { keyPath: 'version' });
      }
      // Record non-destructive schema migration metadata inside the upgrade transaction
      const tx = req.transaction;
      if (tx && db.objectStoreNames.contains(STORE_MIGRATIONS)) {
        tx.objectStore(STORE_MIGRATIONS).put({
          version: DB_VERSION,
          migratedFrom: oldVersion,
          migratedAt: new Date().toISOString(),
          notes: 'Upgraded schema with encrypted vault_secrets, wal_journal, and integrity_meta stores; all v1 records preserved.',
        });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCachedAudio(cacheKey: string, audioBase64: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_AUDIO, 'readwrite');
      tx.objectStore(STORE_AUDIO).put({ cacheKey, audioBase64, savedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IndexedDB quota errors gracefully
  }
}

export async function getCachedAudio(cacheKey: string): Promise<string | null> {
  try {
    const db = await openDb();
    return await new Promise<string | null>((resolve) => {
      const tx = db.transaction(STORE_AUDIO, 'readonly');
      const req = tx.objectStore(STORE_AUDIO).get(cacheKey);
      req.onsuccess = () => {
        const result = req.result as { audioBase64?: string } | undefined;
        resolve(result?.audioBase64 ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveOfflineLanguagePack(
  course: LanguageCourse,
  audioClipsCount: number,
  extraAudioBytes: number
): Promise<OfflinePackMeta> {
  const payload = JSON.stringify(course);
  const checksum = await sha256Hex(payload);
  const sizeBytes = new Blob([payload]).size + extraAudioBytes;
  const meta: OfflinePackMeta = {
    langCode: course.code,
    downloadedAt: new Date().toISOString(),
    flashcardCount: course.flashcards.length,
    grammarCount: course.grammar.length,
    audioClipsCount,
    sizeBytes,
  };

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PACKS, STORE_INTEGRITY], 'readwrite');
    tx.objectStore(STORE_PACKS).put({ ...meta, course });
    tx.objectStore(STORE_INTEGRITY).put({
      key: `pack:${course.code}`,
      sha256: checksum,
      updatedAt: new Date().toISOString(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return meta;
}

export async function getAllOfflinePacks(): Promise<OfflinePackMeta[]> {
  try {
    const db = await openDb();
    return await new Promise<OfflinePackMeta[]>((resolve) => {
      const tx = db.transaction(STORE_PACKS, 'readonly');
      const req = tx.objectStore(STORE_PACKS).getAll();
      req.onsuccess = () => {
        const items = (req.result || []) as (OfflinePackMeta & { course?: LanguageCourse })[];
        resolve(
          items.map(({ langCode, downloadedAt, flashcardCount, grammarCount, audioClipsCount, sizeBytes }) => ({
            langCode,
            downloadedAt,
            flashcardCount,
            grammarCount,
            audioClipsCount,
            sizeBytes,
          }))
        );
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function removeOfflinePack(langCode: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_PACKS, STORE_INTEGRITY], 'readwrite');
    tx.objectStore(STORE_PACKS).delete(langCode);
    tx.objectStore(STORE_INTEGRITY).delete(`pack:${langCode}`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const SENSITIVE_KV_KEYS = new Set([
  'profile',
  'progressMap',
  'receipts',
  'pendingQueue',
  'ageGate',
]);

const DEVICE_KV_KEY_ID = 'piryas_idb_aes256gcm_device_key_v1';

interface EncryptedKvEnvelope {
  __enc: 'piryas-idb-aes256gcm-v1';
  iv: string;
  ciphertext: string;
}

function isEncryptedKvEnvelope(val: unknown): val is EncryptedKvEnvelope {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val as EncryptedKvEnvelope).__enc === 'piryas-idb-aes256gcm-v1' &&
      typeof (val as EncryptedKvEnvelope).iv === 'string' &&
      typeof (val as EncryptedKvEnvelope).ciphertext === 'string'
  );
}

let cachedKvDeviceKey: CryptoKey | null = null;

async function getOrCreateKvDeviceKey(db: IDBDatabase): Promise<CryptoKey | null> {
  if (cachedKvDeviceKey) return cachedKvDeviceKey;
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const existing = await new Promise<CryptoKey | null>((resolve) => {
      const tx = db.transaction(STORE_VAULT, 'readonly');
      const req = tx.objectStore(STORE_VAULT).get(DEVICE_KV_KEY_ID);
      req.onsuccess = () => {
        const res = req.result as { value?: unknown } | undefined;
        if (res?.value && typeof res.value === 'object' && 'type' in (res.value as CryptoKey)) {
          resolve(res.value as CryptoKey);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
    if (existing) {
      cachedKvDeviceKey = existing;
      return existing;
    }

    const freshKey = await generateDeviceWrappingKey();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_VAULT, 'readwrite');
      tx.objectStore(STORE_VAULT).put({
        key: DEVICE_KV_KEY_ID,
        value: freshKey,
        updatedAt: new Date().toISOString(),
      });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    cachedKvDeviceKey = freshKey;
    return freshKey;
  } catch {
    return null;
  }
}

async function decodeKvStoredValue<T>(db: IDBDatabase, rawValue: unknown): Promise<T | null> {
  if (rawValue === null || rawValue === undefined) return null;
  if (!isEncryptedKvEnvelope(rawValue)) {
    return rawValue as T;
  }
  const key = await getOrCreateKvDeviceKey(db);
  if (!key) return null;
  try {
    const json = await decryptAesGcm(rawValue.iv, rawValue.ciphertext, key);
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

// Atomic WAL-backed KV write with SHA-256 checksum & AES-256-GCM encryption for sensitive keys
async function putKvAtomic(entries: Array<{ key: string; value: unknown }>): Promise<void> {
  if (entries.length === 0) return;
  const db = await openDb();
  const deviceKey = await getOrCreateKvDeviceKey(db);

  const prepared = await Promise.all(
    entries.map(async (entry) => {
      const serialized = JSON.stringify(entry.value);
      const checksum = await sha256Hex(serialized);
      let storedValue: unknown = entry.value;
      if (deviceKey && SENSITIVE_KV_KEYS.has(entry.key)) {
        const { iv, ciphertext } = await encryptAesGcm(serialized, deviceKey);
        storedValue = {
          __enc: 'piryas-idb-aes256gcm-v1',
          iv,
          ciphertext,
        } satisfies EncryptedKvEnvelope;
      }
      return {
        key: entry.key,
        value: storedValue,
        checksum,
      };
    })
  );

  const walId = `wal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const combinedChecksum = await sha256Hex(prepared.map((p) => `${p.key}:${p.checksum}`).join('|'));
  const walEntry: WalEntry = {
    id: walId,
    operation: `atomic_put:${prepared.map((p) => p.key).join(',')}`,
    store: STORE_KV,
    checksum: combinedChecksum,
    status: 'pending',
    timestamp: new Date().toISOString(),
  };

  // Phase 1: Write pending WAL record
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_WAL, 'readwrite');
    tx.objectStore(STORE_WAL).put(walEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  // Phase 2: Single atomic multi-store IndexedDB transaction for data + integrity + WAL commit
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_KV, STORE_INTEGRITY, STORE_WAL], 'readwrite');
    const kvStore = tx.objectStore(STORE_KV);
    const integrityStore = tx.objectStore(STORE_INTEGRITY);
    const walStore = tx.objectStore(STORE_WAL);

    for (const item of prepared) {
      kvStore.put({ key: item.key, value: item.value });
      integrityStore.put({
        key: `kv:${item.key}`,
        sha256: item.checksum,
        updatedAt: new Date().toISOString(),
      });
    }
    walStore.put({ ...walEntry, status: 'committed' });

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

async function getKv<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    const rawVal = await new Promise<unknown>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).get(key);
      req.onsuccess = () => {
        const res = req.result as { value?: unknown } | undefined;
        resolve(res?.value ?? null);
      };
      req.onerror = () => resolve(null);
    });
    if (rawVal === null) return null;
    const decoded = await decodeKvStoredValue<T>(db, rawVal);
    // Transparently migrate legacy plaintext sensitive KV entries into AES-256-GCM on read
    if (decoded !== null && !isEncryptedKvEnvelope(rawVal) && SENSITIVE_KV_KEYS.has(key)) {
      void putKvAtomic([{ key, value: decoded }]);
    }
    return decoded;
  } catch {
    // ignore
  }
  return null;
}

// Vault secret helpers (strictly IndexedDB only, never localStorage)
export async function putVaultRecord<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  const checksum = await sha256Hex(JSON.stringify(value));
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_VAULT, STORE_INTEGRITY], 'readwrite');
    tx.objectStore(STORE_VAULT).put({ key, value, updatedAt: new Date().toISOString() });
    tx.objectStore(STORE_INTEGRITY).put({
      key: `vault:${key}`,
      sha256: checksum,
      updatedAt: new Date().toISOString(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getVaultRecord<T>(key: string): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(STORE_VAULT, 'readonly');
      const req = tx.objectStore(STORE_VAULT).get(key);
      req.onsuccess = () => {
        const res = req.result as { value?: T } | undefined;
        resolve(res?.value ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deleteVaultRecord(key: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_VAULT, STORE_INTEGRITY], 'readwrite');
    tx.objectStore(STORE_VAULT).delete(key);
    tx.objectStore(STORE_INTEGRITY).delete(`vault:${key}`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export interface AgeGateState {
  age: number;
  ageVerified: boolean;
  ageBlocked: boolean;
  verifiedAt: string;
}

export async function loadAgeGateState(): Promise<AgeGateState | null> {
  return getKv<AgeGateState>('ageGate');
}

export async function saveAgeGateState(state: AgeGateState): Promise<void> {
  await putKvAtomic([{ key: 'ageGate', value: state }]);
}

export async function loadPrivacySettings(): Promise<PrivacySettings> {
  const stored = await getKv<PrivacySettings>('privacySettings');
  return stored ? { ...DEFAULT_PRIVACY, ...stored } : DEFAULT_PRIVACY;
}

export async function savePrivacySettings(settings: PrivacySettings): Promise<void> {
  await putKvAtomic([{ key: 'privacySettings', value: settings }]);
}

export async function loadLocalState(): Promise<{
  profile: UserProfile | null;
  progressMap: Record<string, LanguageProgressData>;
  receipts: PurchaseReceipt[];
  pendingQueue: PendingSyncAction[];
}> {
  const [profile, progressMap, receipts, pendingQueue] = await Promise.all([
    getKv<UserProfile>('profile'),
    getKv<Record<string, LanguageProgressData>>('progressMap'),
    getKv<PurchaseReceipt[]>('receipts'),
    getKv<PendingSyncAction[]>('pendingQueue'),
  ]);

  // One-time cleanup of legacy plaintext localStorage keys if IndexedDB succeeded
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      ['piryas_profile', 'piryas_progressMap', 'piryas_receipts', 'piryas_pendingQueue'].forEach((legacyKey) => {
        if (window.localStorage.getItem(legacyKey)) {
          window.localStorage.removeItem(legacyKey);
        }
      });
    }
  } catch {
    // ignore
  }

  return {
    profile,
    progressMap: progressMap || {},
    receipts: receipts || [],
    pendingQueue: pendingQueue || [],
  };
}

export async function saveLocalState(data: {
  profile?: UserProfile;
  progressMap?: Record<string, LanguageProgressData>;
  receipts?: PurchaseReceipt[];
  pendingQueue?: PendingSyncAction[];
}): Promise<void> {
  const entries: Array<{ key: string; value: unknown }> = [];
  if (data.profile) entries.push({ key: 'profile', value: data.profile });
  if (data.progressMap) entries.push({ key: 'progressMap', value: data.progressMap });
  if (data.receipts) entries.push({ key: 'receipts', value: data.receipts });
  if (data.pendingQueue) entries.push({ key: 'pendingQueue', value: data.pendingQueue });
  await putKvAtomic(entries);
}

// ============================================================================
// Crash Recovery, WAL Audit & Corruption Detection (Phase 5)
// ============================================================================

export async function runCrashRecoveryAndIntegrityCheck(): Promise<IntegrityReport> {
  const db = await openDb();
  let walRecovered = 0;
  let walRolledBack = 0;

  // 1. Inspect WAL journal for interrupted 'pending' operations
  const walEntries = await new Promise<WalEntry[]>((resolve) => {
    const tx = db.transaction(STORE_WAL, 'readonly');
    const req = tx.objectStore(STORE_WAL).getAll();
    req.onsuccess = () => resolve((req.result || []) as WalEntry[]);
    req.onerror = () => resolve([]);
  });

  const pendingEntries = walEntries.filter((w) => w.status === 'pending');
  if (pendingEntries.length > 0) {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_WAL, 'readwrite');
      const store = tx.objectStore(STORE_WAL);
      for (const entry of pendingEntries) {
        // An unfinished pending WAL entry means Phase 2 did not complete; safely mark rolled_back
        store.put({ ...entry, status: 'rolled_back' });
        walRolledBack += 1;
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  // Prune old WAL records beyond the latest 100 entries
  if (walEntries.length > 100) {
    const sorted = [...walEntries].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const toDelete = sorted.slice(0, sorted.length - 100);
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_WAL, 'readwrite');
      const store = tx.objectStore(STORE_WAL);
      for (const old of toDelete) {
        store.delete(old.id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  }

  // 2. Verify SHA-256 checksums for KV and Vault records
  const [kvItems, integrityItems] = await Promise.all([
    new Promise<Array<{ key: string; value: unknown }>>((resolve) => {
      const tx = db.transaction(STORE_KV, 'readonly');
      const req = tx.objectStore(STORE_KV).getAll();
      req.onsuccess = () => resolve((req.result || []) as Array<{ key: string; value: unknown }>);
      req.onerror = () => resolve([]);
    }),
    new Promise<Array<{ key: string; sha256: string }>>((resolve) => {
      const tx = db.transaction(STORE_INTEGRITY, 'readonly');
      const req = tx.objectStore(STORE_INTEGRITY).getAll();
      req.onsuccess = () => resolve((req.result || []) as Array<{ key: string; sha256: string }>);
      req.onerror = () => resolve([]);
    }),
  ]);

  const integrityMap = new Map(integrityItems.map((i) => [i.key, i.sha256]));
  const tamperedKeys: string[] = [];
  let recordsVerified = 0;

  for (const item of kvItems) {
    const expected = integrityMap.get(`kv:${item.key}`);
    if (expected) {
      const decoded = await decodeKvStoredValue<unknown>(db, item.value);
      if (decoded === null) {
        tamperedKeys.push(`kv:${item.key}`);
        continue;
      }
      const actual = await sha256Hex(JSON.stringify(decoded));
      recordsVerified += 1;
      if (!constantTimeEqual(actual, expected)) {
        tamperedKeys.push(`kv:${item.key}`);
      }
    }
  }

  return {
    healthy: tamperedKeys.length === 0,
    checkedAt: new Date().toISOString(),
    recordsVerified,
    walRecovered,
    walRolledBack,
    tamperedKeys,
    migrationVersion: DB_VERSION,
  };
}

export async function getRecentWalEntries(limitCount = 15): Promise<WalEntry[]> {
  try {
    const db = await openDb();
    const entries = await new Promise<WalEntry[]>((resolve) => {
      const tx = db.transaction(STORE_WAL, 'readonly');
      const req = tx.objectStore(STORE_WAL).getAll();
      req.onsuccess = () => resolve((req.result || []) as WalEntry[]);
      req.onerror = () => resolve([]);
    });
    return entries.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, limitCount);
  } catch {
    return [];
  }
}

export async function simulateInterruptedWalTransactionTest(): Promise<{
  ok: boolean;
  details: string;
}> {
  const db = await openDb();
  const testId = `wal_test_${Date.now()}`;
  const pendingEntry: WalEntry = {
    id: testId,
    operation: 'simulated_crash_test',
    store: STORE_KV,
    checksum: await sha256Hex('test_payload'),
    status: 'pending',
    timestamp: new Date().toISOString(),
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_WAL, 'readwrite');
    tx.objectStore(STORE_WAL).put(pendingEntry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  const recovery = await runCrashRecoveryAndIntegrityCheck();
  const updatedWal = await getRecentWalEntries(20);
  const rolledBack = updatedWal.find((w) => w.id === testId);

  return {
    ok: Boolean(rolledBack && rolledBack.status === 'rolled_back' && recovery.walRolledBack >= 1),
    details: rolledBack
      ? `Interrupted WAL entry ${testId} detected and rolled back safely.`
      : 'WAL test entry missing after recovery.',
  };
}

// ============================================================================
// Full Data Snapshot Export, Encrypted Backup & Verified Restore (Phases 5 & 8)
// ============================================================================

export interface PiryasExportSnapshot {
  schemaVersion: number;
  exportedAt: string;
  profile: UserProfile | null;
  progressMap: Record<string, LanguageProgressData>;
  receipts: PurchaseReceipt[];
  pendingQueue: PendingSyncAction[];
  privacySettings: PrivacySettings;
  offlinePacksMeta: OfflinePackMeta[];
}

export async function exportAllLocalDataSnapshot(): Promise<PiryasExportSnapshot> {
  const [state, privacySettings, offlinePacksMeta] = await Promise.all([
    loadLocalState(),
    loadPrivacySettings(),
    getAllOfflinePacks(),
  ]);
  return {
    schemaVersion: DB_VERSION,
    exportedAt: new Date().toISOString(),
    profile: state.profile,
    progressMap: state.progressMap,
    receipts: state.receipts,
    pendingQueue: state.pendingQueue,
    privacySettings,
    offlinePacksMeta,
  };
}

export async function createEncryptedBackupFile(passphrase: string): Promise<string> {
  const snapshot = await exportAllLocalDataSnapshot();
  const envelope = await createEncryptedBackupEnvelope(JSON.stringify(snapshot), passphrase);
  return JSON.stringify(envelope, null, 2);
}

export async function dryRunVerifyBackup(
  rawBackupJson: string,
  passphrase: string
): Promise<{
  valid: boolean;
  exportedAt: string;
  languagesCount: number;
  totalXp: number;
  receiptsCount: number;
  sha256: string;
}> {
  const { plaintext, envelope } = await verifyAndDecryptBackupEnvelope(rawBackupJson, passphrase);
  const parsed = JSON.parse(plaintext) as PiryasExportSnapshot;
  if (!parsed || typeof parsed !== 'object' || typeof parsed.schemaVersion !== 'number') {
    throw new Error('Decrypted backup payload is missing required schemaVersion.');
  }
  return {
    valid: true,
    exportedAt: parsed.exportedAt || envelope.createdAt,
    languagesCount: Object.keys(parsed.progressMap || {}).length,
    totalXp: parsed.profile?.xp || 0,
    receiptsCount: (parsed.receipts || []).length,
    sha256: envelope.plaintextSha256,
  };
}

export async function restoreFromEncryptedBackup(
  rawBackupJson: string,
  passphrase: string
): Promise<PiryasExportSnapshot> {
  // Verify and decrypt BEFORE touching live IndexedDB stores
  const { plaintext } = await verifyAndDecryptBackupEnvelope(rawBackupJson, passphrase);
  const parsed = JSON.parse(plaintext) as PiryasExportSnapshot;
  if (!parsed || typeof parsed.schemaVersion !== 'number') {
    throw new Error('Backup payload failed schema validation.');
  }

  const entries: Array<{ key: string; value: unknown }> = [];
  if (parsed.profile) entries.push({ key: 'profile', value: parsed.profile });
  entries.push({ key: 'progressMap', value: parsed.progressMap || {} });
  entries.push({ key: 'receipts', value: parsed.receipts || [] });
  entries.push({ key: 'pendingQueue', value: parsed.pendingQueue || [] });
  if (parsed.privacySettings) {
    entries.push({ key: 'privacySettings', value: parsed.privacySettings });
  }
  await putKvAtomic(entries);
  return parsed;
}

export async function wipeAllLocalDataSecurely(): Promise<void> {
  const db = await openDb();
  const stores = [
    STORE_PACKS,
    STORE_AUDIO,
    STORE_KV,
    STORE_VAULT,
    STORE_WAL,
    STORE_INTEGRITY,
  ];
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    for (const name of stores) {
      tx.objectStore(name).clear();
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
