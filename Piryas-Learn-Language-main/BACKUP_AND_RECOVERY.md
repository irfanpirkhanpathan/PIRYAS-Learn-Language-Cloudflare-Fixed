# PIRYAS — Backup, Encryption & Crash Recovery Specification

## 1. Encryption-at-Rest & Key Derivation (`src/lib/cryptoVault.ts`)
- **Cipher**: `AES-256-GCM` (Web Crypto `SubtleCrypto`, authenticated encryption rejecting any modified ciphertext, tag, or IV).
- **KDF**: `PBKDF2` with `SHA-256`, `150,000` iterations, and a unique `16`-byte `crypto.getRandomValues()` salt per vault or backup file.
- **IV Hygiene**: Fresh `12`-byte (`96`-bit) CSPRNG IV generated on every encryption operation.
- **Key Extractability**: Derived `CryptoKey` objects are created with `extractable: false` whenever exporting raw key bytes is unnecessary.
- **Passphrase Policy**: Minimum `8` characters enforced before backup envelope encryption or local vault enrollment.

## 2. Encrypted Backup Envelope Format (`PIRYAS_BACKUP_V2`)
Backups are exported as `.piryas-backup.json` containing:
```json
{
  "magic": "PIRYAS_BACKUP_V2",
  "schemaVersion": 2,
  "alg": "AES-256-GCM",
  "kdf": "PBKDF2-SHA256",
  "iterations": 150000,
  "createdAt": "ISO-8601 timestamp",
  "salt": "base64 (16 bytes)",
  "iv": "base64 (12 bytes)",
  "ciphertext": "base64 (AES-GCM ciphertext + 128-bit auth tag)",
  "plaintextSha256": "hex SHA-256 of JSON snapshot",
  "envelopeSha256": "hex SHA-256 over canonical header + ciphertext"
}
```
Included snapshot stores (`PiryasExportSnapshot`):
- `profile` (`UserProfile` XP, streak, badges, language pair, subscription metadata)
- `progressMap` (`LanguageProgressData` per language)
- `receipts` (`PurchaseReceipt[]`, including HMAC signatures)
- `pendingQueue` (offline queued sync operations)
- `privacySettings` (`PrivacySettings`)
- `offlinePacksMeta` (downloaded pack metadata)

## 3. Atomic Writes, WAL & Crash Recovery (`src/lib/offlineDb.ts`)
1. **Write-Ahead Log (`wal_journal`)**:
   - Every `putKvAtomic()` mutation opens a single multi-store IndexedDB `readwrite` transaction covering `wal_journal`, `kv_state`, and `integrity_meta`.
   - Records operation metadata, timestamp, and `SHA-256` payload digest, marking status `committed` when transaction commits.
2. **Startup Integrity & Crash Recovery (`runCrashRecoveryAndIntegrityCheck()`)**:
   - Executes automatically on application boot in `src/App.tsx`.
   - Any `wal_journal` entry stuck in `pending` (interrupted tab close/crash) is cleanly transitioned to `rolled_back`.
   - Recomputes `SHA-256` over every key in `kv_state` and compares against `integrity_meta` using `constantTimeEqual()`.
   - Flags any mismatched keys in `tamperedKeys` and notifies the user via status alert + Security Center.
   - Automatically prunes `wal_journal` beyond the latest `100` entries to keep local storage bounded.
3. **Simulated Interrupted WAL Test**:
   - Available inside **Security → Privacy & Backup** via `simulateInterruptedWalTransactionTest()` to verify crash rollback behavior without damaging real learner records.

## 4. Dry-Run Verification & Restore Protocol
> **Rule**: Never assume a backup file is valid without decrypting and verifying checksums first.

1. **Dry-Run Verify (`dryRunVerifyBackup()`)**:
   - Validates `magic === 'PIRYAS_BACKUP_V2'` and `envelopeSha256`.
   - Derives the AES-256-GCM key from user passphrase + envelope salt in memory.
   - Decrypts ciphertext and validates `plaintextSha256` + `schemaVersion`.
   - Surfaces `exportedAt`, `languagesCount`, `totalXp`, and `receiptsCount` **without opening a write transaction on live IndexedDB stores**.
2. **Atomic Live Restore (`restoreFromEncryptedBackup()`)**:
   - Only after full in-memory verification passes does `putKvAtomic()` commit `profile`, `progressMap`, `receipts`, `pendingQueue`, and `privacySettings` in one atomic transaction.
3. **Confirmed Erasure (`wipeAllLocalDataSecurely()`)**:
   - Requires typing the exact confirmation phrase `DELETE MY DATA` in the UI before clearing all 6 user IndexedDB stores and locking the volatile session.
