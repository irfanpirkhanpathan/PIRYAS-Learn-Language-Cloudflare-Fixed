import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ServerSecrets {
  signingKey: string;
  adminTokenSecret: string;
  userJwtSecret: string;
  refreshTokenSecret: string;
  fieldEncryptionKeyBuf: Buffer;
  previousFieldEncryptionKeyBuf: Buffer | null;
  source: 'env' | 'dev_keyring';
}

interface DevKeyringPayload {
  signingKey: string;
  adminTokenSecret: string;
  userJwtSecret: string;
  refreshTokenSecret: string;
  fieldEncryptionKey: string;
  createdAt: string;
}

const REQUIRED_PROD_ENV_KEYS = [
  'PAYMENT_SIGNING_SECRET',
  'ADMIN_TOKEN_SECRET',
  'USER_JWT_SECRET',
  'REFRESH_TOKEN_SECRET',
  'FIELD_ENCRYPTION_KEY',
] as const;

function randomHexKey(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export function deriveAesKeyBuffer(rawSecret: string): Buffer {
  return crypto.createHash('sha256').update(rawSecret).digest();
}

export function loadOrInitializeSecrets(dataDir: string): ServerSecrets {
  const isProduction =
    process.env.NODE_ENV === 'production' && process.env.PIRYAS_TEST_NO_LISTEN !== '1';

  const envSigning = (process.env.PAYMENT_SIGNING_SECRET || '').trim();
  const envAdmin = (process.env.ADMIN_TOKEN_SECRET || '').trim();
  const envUser = (process.env.USER_JWT_SECRET || '').trim();
  const envRefresh = (process.env.REFRESH_TOKEN_SECRET || '').trim();
  const envFieldEnc = (process.env.FIELD_ENCRYPTION_KEY || '').trim();
  const envFieldPrev = (process.env.FIELD_ENCRYPTION_KEY_PREVIOUS || '').trim();

  if (isProduction) {
    const missing = REQUIRED_PROD_ENV_KEYS.filter((k) => !(process.env[k] || '').trim());
    if (missing.length > 0) {
      throw new Error(
        `FATAL: Missing required production security environment variable(s): ${missing.join(', ')}. Refusing to start with volatile keys.`
      );
    }
    return {
      signingKey: envSigning,
      adminTokenSecret: envAdmin,
      userJwtSecret: envUser,
      refreshTokenSecret: envRefresh,
      fieldEncryptionKeyBuf: deriveAesKeyBuffer(envFieldEnc),
      previousFieldEncryptionKeyBuf: envFieldPrev ? deriveAesKeyBuffer(envFieldPrev) : null,
      source: 'env',
    };
  }

  // Non-production / test fallback: persist a stable keyring inside DATA_DIR
  // so encrypted vaults, JWT sessions, and SQLite ciphertexts survive restarts.
  fs.mkdirSync(dataDir, { recursive: true });
  const keyringPath = path.join(dataDir, '.piryas-dev-keyring');

  let keyring: DevKeyringPayload | null = null;
  if (fs.existsSync(keyringPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(keyringPath, 'utf8')) as Partial<DevKeyringPayload>;
      if (
        parsed.signingKey &&
        parsed.adminTokenSecret &&
        parsed.userJwtSecret &&
        parsed.refreshTokenSecret &&
        parsed.fieldEncryptionKey
      ) {
        keyring = parsed as DevKeyringPayload;
      }
    } catch {
      keyring = null;
    }
  }

  if (!keyring) {
    keyring = {
      signingKey: envSigning || randomHexKey(32),
      adminTokenSecret: envAdmin || randomHexKey(32),
      userJwtSecret: envUser || randomHexKey(32),
      refreshTokenSecret: envRefresh || randomHexKey(32),
      fieldEncryptionKey: envFieldEnc || randomHexKey(32),
      createdAt: new Date().toISOString(),
    };
    try {
      fs.writeFileSync(keyringPath, JSON.stringify(keyring, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
      });
    } catch {
      // Ignore write failures in strictly read-only containers
    }
  }

  const allEnvSet = Boolean(envSigning && envAdmin && envUser && envRefresh && envFieldEnc);
  return {
    signingKey: envSigning || keyring.signingKey,
    adminTokenSecret: envAdmin || keyring.adminTokenSecret,
    userJwtSecret: envUser || keyring.userJwtSecret,
    refreshTokenSecret: envRefresh || keyring.refreshTokenSecret,
    fieldEncryptionKeyBuf: deriveAesKeyBuffer(envFieldEnc || keyring.fieldEncryptionKey),
    previousFieldEncryptionKeyBuf: envFieldPrev ? deriveAesKeyBuffer(envFieldPrev) : null,
    source: allEnvSet ? 'env' : 'dev_keyring',
  };
}

export function encryptFieldWithKey(plaintext: string, keyBuf: Buffer): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptAttempt(ivHex: string, tagHex: string, ctHex: string, keyBuf: Buffer): string {
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    keyBuf,
    Buffer.from(ivHex, 'hex')
  );
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  const dec = Buffer.concat([
    decipher.update(Buffer.from(ctHex, 'hex')),
    decipher.final(),
  ]);
  return dec.toString('utf8');
}

export function decryptFieldWithRotation(
  payload: string,
  primaryKeyBuf: Buffer,
  previousKeyBuf?: Buffer | null
): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted payload envelope');
  }
  const [, ivHex, tagHex, ctHex] = parts;
  try {
    return decryptAttempt(ivHex, tagHex, ctHex, primaryKeyBuf);
  } catch (primaryErr) {
    if (previousKeyBuf) {
      return decryptAttempt(ivHex, tagHex, ctHex, previousKeyBuf);
    }
    throw primaryErr;
  }
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function constantTimeEqualHex(aHex: string, bHex: string): boolean {
  if (!aHex || !bHex || aHex.length !== bHex.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
  } catch {
    return false;
  }
}
