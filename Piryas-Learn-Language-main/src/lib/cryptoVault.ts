// Cryptographic primitives for PIRYAS Offline-First Vault & 2FA
// Uses native Web Crypto API (AES-256-GCM, PBKDF2-SHA256, HMAC-SHA1 TOTP, SHA-256).

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export const PBKDF2_ITERATIONS = 150_000;

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function randomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  crypto.getRandomValues(buf);
  return buf;
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(input));
  return toHex(new Uint8Array(digest));
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function importPbkdf2Key(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    TEXT_ENCODER.encode(secret),
    { name: 'PBKDF2' },
    false,
    ['deriveKey', 'deriveBits']
  );
}

export async function deriveAesGcmKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS,
  extractable = false
): Promise<CryptoKey> {
  const baseKey = await importPbkdf2Key(passphrase);
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt']
  );
}

export async function derivePassphraseVerifier(
  passphrase: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS
): Promise<string> {
  const baseKey = await importPbkdf2Key(passphrase);
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256
  );
  return toHex(new Uint8Array(bits));
}

export async function generateDeviceWrappingKey(): Promise<CryptoKey> {
  return crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptAesGcm(
  plaintext: string,
  key: CryptoKey
): Promise<{ iv: string; ciphertext: string }> {
  const iv = randomBytes(12);
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    TEXT_ENCODER.encode(plaintext)
  );
  return {
    iv: toBase64(iv),
    ciphertext: toBase64(new Uint8Array(encrypted)),
  };
}

export async function decryptAesGcm(
  ivB64: string,
  ciphertextB64: string,
  key: CryptoKey
): Promise<string> {
  const iv = fromBase64(ivB64);
  const ciphertext = fromBase64(ciphertextB64);
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    ciphertext as BufferSource
  );
  return TEXT_DECODER.decode(decrypted);
}

export interface EncryptedBackupEnvelope {
  magic: 'PIRYAS_BACKUP_V2';
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  plaintextSha256: string;
  envelopeSha256: string;
  createdAt: string;
}

export async function createEncryptedBackupEnvelope(
  plaintextJson: string,
  passphrase: string
): Promise<EncryptedBackupEnvelope> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error('Backup passphrase must be at least 8 characters.');
  }
  const salt = randomBytes(16);
  const key = await deriveAesGcmKey(passphrase, salt, PBKDF2_ITERATIONS);
  const { iv, ciphertext } = await encryptAesGcm(plaintextJson, key);
  const plaintextSha256 = await sha256Hex(plaintextJson);
  const createdAt = new Date().toISOString();
  const envelopeSha256 = await sha256Hex(
    `PIRYAS_BACKUP_V2:${toBase64(salt)}:${iv}:${ciphertext}:${plaintextSha256}:${createdAt}`
  );
  return {
    magic: 'PIRYAS_BACKUP_V2',
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: toBase64(salt),
    iv,
    ciphertext,
    plaintextSha256,
    envelopeSha256,
    createdAt,
  };
}

export async function verifyAndDecryptBackupEnvelope(
  rawJson: string,
  passphrase: string
): Promise<{ plaintext: string; envelope: EncryptedBackupEnvelope }> {
  let envelope: EncryptedBackupEnvelope;
  try {
    envelope = JSON.parse(rawJson) as EncryptedBackupEnvelope;
  } catch {
    throw new Error('Backup file is not valid JSON.');
  }
  if (
    !envelope ||
    envelope.magic !== 'PIRYAS_BACKUP_V2' ||
    envelope.alg !== 'AES-256-GCM' ||
    !envelope.salt ||
    !envelope.iv ||
    !envelope.ciphertext
  ) {
    throw new Error('Unrecognized or unsupported PIRYAS backup format.');
  }

  const expectedEnvelopeHash = await sha256Hex(
    `PIRYAS_BACKUP_V2:${envelope.salt}:${envelope.iv}:${envelope.ciphertext}:${envelope.plaintextSha256}:${envelope.createdAt}`
  );
  if (!constantTimeEqual(expectedEnvelopeHash, envelope.envelopeSha256)) {
    throw new Error('Backup envelope integrity check failed (file tampered or corrupted).');
  }

  const salt = fromBase64(envelope.salt);
  const key = await deriveAesGcmKey(
    passphrase,
    salt,
    envelope.iterations || PBKDF2_ITERATIONS
  );

  let plaintext: string;
  try {
    plaintext = await decryptAesGcm(envelope.iv, envelope.ciphertext, key);
  } catch {
    throw new Error('Incorrect backup passphrase or corrupted ciphertext.');
  }

  const actualPlainHash = await sha256Hex(plaintext);
  if (!constantTimeEqual(actualPlainHash, envelope.plaintextSha256)) {
    throw new Error('Decrypted payload checksum mismatch. Restore aborted safely.');
  }

  return { plaintext, envelope };
}

// ============================================================================
// RFC 6238 TOTP (HMAC-SHA1, 30s period, 6 digits) & Recovery Codes
// ============================================================================

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateBase32Secret(byteCount = 20): string {
  const bytes = randomBytes(byteCount);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function decodeBase32(input: string): Uint8Array {
  const clean = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export async function generateTotpCode(
  secretBase32: string,
  timestampMs = Date.now(),
  periodSeconds = 30
): Promise<string> {
  const keyBytes = decodeBase32(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / periodSeconds);
  const counterBuf = new Uint8Array(8);
  let tmp = counter;
  for (let i = 7; i >= 0; i--) {
    counterBuf[i] = tmp & 0xff;
    tmp = Math.floor(tmp / 256);
  }
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, counterBuf));
  const offset = sig[sig.length - 1] & 0x0f;
  const binary =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  const otp = binary % 1_000_000;
  return String(otp).padStart(6, '0');
}

export async function verifyTotpCode(
  secretBase32: string,
  candidateCode: string,
  windowSteps = 1,
  timestampMs = Date.now()
): Promise<boolean> {
  const clean = candidateCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  for (let offset = -windowSteps; offset <= windowSteps; offset++) {
    const expected = await generateTotpCode(secretBase32, timestampMs + offset * 30_000);
    if (constantTimeEqual(clean, expected)) {
      return true;
    }
  }
  return false;
}

export function buildOtpAuthUri(accountName: string, issuer: string, secretBase32: string): string {
  const safeIssuer = encodeURIComponent(issuer);
  const safeAccount = encodeURIComponent(accountName);
  return `otpauth://totp/${safeIssuer}:${safeAccount}?secret=${secretBase32}&issuer=${safeIssuer}&algorithm=SHA1&digits=6&period=30`;
}

export function generateRecoveryCodes(count = 8): string[] {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const bytes = randomBytes(8);
    let part1 = '';
    let part2 = '';
    for (let j = 0; j < 4; j++) {
      part1 += chars[bytes[j] % chars.length];
      part2 += chars[bytes[j + 4] % chars.length];
    }
    codes.push(`${part1}-${part2}`);
  }
  return codes;
}
