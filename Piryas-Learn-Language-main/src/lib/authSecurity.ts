import type { AuthorizedDevice, LocalAuthStatus } from '../types/piryas';
import {
  buildOtpAuthUri,
  constantTimeEqual,
  decryptAesGcm,
  deriveAesGcmKey,
  derivePassphraseVerifier,
  encryptAesGcm,
  fromBase64,
  generateBase32Secret,
  generateRecoveryCodes,
  PBKDF2_ITERATIONS,
  randomBytes,
  sha256Hex,
  toBase64,
  verifyTotpCode,
} from './cryptoVault';
import { deleteVaultRecord, getVaultRecord, putVaultRecord } from './offlineDb';

const VAULT_RECORD_KEY = 'piryas_local_auth_v1';

interface StoredLocalAuthVault {
  version: 1;
  saltB64: string;
  iterations: number;
  passphraseVerifierHex: string;
  // TOTP secret is encrypted at rest using AES-256-GCM derived from user passphrase + separate encSalt
  totpEnabled: boolean;
  totpEncSaltB64?: string;
  totpIvB64?: string;
  totpCiphertextB64?: string;
  recoveryCodeHashes: string[];
  biometricCredentialIdB64?: string;
  failedAttempts: number;
  lockoutUntilMs: number | null;
  authorizedDevices: AuthorizedDevice[];
  currentDeviceId: string;
}

// Ephemeral in-memory session state (never written to localStorage/sessionStorage)
let inMemorySessionExpiresAt: number | null = null;
let inMemoryUnlocked = false;
let inMemoryWrappingPassphrase: string | null = null;

function getOrCreateDeviceId(existing?: string): string {
  if (existing) return existing;
  return `dev_${toBase64(randomBytes(9)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 12)}`;
}

function detectDeviceDescriptor(): { label: string; platform: string } {
  if (typeof navigator === 'undefined') {
    return { label: 'Server Runtime', platform: 'Node.js' };
  }
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || 'Web Browser';
  let browser = 'Browser';
  if (ua.includes('Chrome') && !ua.includes('Edg')) browser = 'Chrome';
  else if (ua.includes('Firefox')) browser = 'Firefox';
  else if (ua.includes('Safari') && !ua.includes('Chrome')) browser = 'Safari';
  else if (ua.includes('Edg')) browser = 'Edge';
  return { label: `${browser} on ${platform}`, platform };
}

export async function isBiometricPlatformAvailable(): Promise<boolean> {
  try {
    if (
      typeof window === 'undefined' ||
      !window.PublicKeyCredential ||
      typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function'
    ) {
      return false;
    }
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function getLocalAuthStatus(): Promise<LocalAuthStatus> {
  const [vault, bioSupported] = await Promise.all([
    getVaultRecord<StoredLocalAuthVault>(VAULT_RECORD_KEY),
    isBiometricPlatformAvailable(),
  ]);

  if (inMemorySessionExpiresAt !== null && Date.now() > inMemorySessionExpiresAt) {
    secureLockSession();
  }

  if (!vault) {
    return {
      hasPassphrase: false,
      isUnlocked: false,
      totpEnabled: false,
      biometricEnabled: false,
      biometricSupported: bioSupported,
      recoveryCodesRemaining: 0,
      failedAttempts: 0,
      lockoutUntilMs: null,
      sessionExpiresAtMs: null,
      authorizedDevices: [],
    };
  }

  return {
    hasPassphrase: true,
    isUnlocked: inMemoryUnlocked,
    totpEnabled: vault.totpEnabled,
    biometricEnabled: Boolean(vault.biometricCredentialIdB64),
    biometricSupported: bioSupported,
    recoveryCodesRemaining: vault.recoveryCodeHashes.length,
    failedAttempts: vault.failedAttempts,
    lockoutUntilMs: vault.lockoutUntilMs,
    sessionExpiresAtMs: inMemorySessionExpiresAt,
    authorizedDevices: vault.authorizedDevices.map((d) => ({
      ...d,
      isCurrent: d.id === vault.currentDeviceId,
    })),
  };
}

export function secureLockSession(): void {
  inMemoryUnlocked = false;
  inMemorySessionExpiresAt = null;
  inMemoryWrappingPassphrase = null;
}

export async function setupLocalPassphraseVault(
  passphrase: string,
  sessionMinutes = 30
): Promise<LocalAuthStatus> {
  if (passphrase.length < 8) {
    throw new Error('Local vault passphrase must be at least 8 characters.');
  }
  const salt = randomBytes(16);
  const verifier = await derivePassphraseVerifier(passphrase, salt, PBKDF2_ITERATIONS);
  const deviceId = getOrCreateDeviceId();
  const { label, platform } = detectDeviceDescriptor();
  const nowIso = new Date().toISOString();

  const vault: StoredLocalAuthVault = {
    version: 1,
    saltB64: toBase64(salt),
    iterations: PBKDF2_ITERATIONS,
    passphraseVerifierHex: verifier,
    totpEnabled: false,
    recoveryCodeHashes: [],
    failedAttempts: 0,
    lockoutUntilMs: null,
    currentDeviceId: deviceId,
    authorizedDevices: [
      {
        id: deviceId,
        label,
        platform,
        createdAt: nowIso,
        lastVerifiedAt: nowIso,
        isCurrent: true,
      },
    ],
  };

  await putVaultRecord(VAULT_RECORD_KEY, vault);
  inMemoryUnlocked = true;
  inMemoryWrappingPassphrase = passphrase;
  inMemorySessionExpiresAt = Date.now() + sessionMinutes * 60_000;
  return getLocalAuthStatus();
}

export async function beginTotpEnrollment(accountLabel: string): Promise<{
  secretBase32: string;
  otpAuthUri: string;
}> {
  const vault = await getVaultRecord<StoredLocalAuthVault>(VAULT_RECORD_KEY);
  if (!vault || !inMemoryUnlocked || !inMemoryWrappingPassphrase) {
    throw new Error('Unlock your local vault passphrase before enabling 2FA.');
  }
  const secretBase32 = generateBase32Secret(20);
  const otpAuthUri = buildOtpAuthUri(accountLabel || 'PIRYAS Learner', 'PIRYAS Language Studio', secretBase32);
  return { secretBase32, otpAuthUri };
}

export async function confirmAndEnableTotp(
  secretBase32: string,
  verificationCode: string
): Promise<{ recoveryCodes: string[] }> {
  const vault = await getVaultRecord<StoredLocalAuthVault>(VAULT_RECORD_KEY);
  if (!vault || !inMemoryUnlocked || !inMemoryWrappingPassphrase) {
    throw new Error('Unlock your local vault first.');
  }
  const valid = await verifyTotpCode(secretBase32, verificationCode, 1);
  if (!valid) {
    throw new Error('6-digit authenticator code did not match. Check device clock and try again.');
  }

  const encSalt = randomBytes(16);
  const encKey = await deriveAesGcmKey(inMemoryWrappingPassphrase, encSalt, PBKDF2_ITERATIONS);
  const { iv, ciphertext } = await encryptAesGcm(secretBase32, encKey);

  const recoveryCodes = generateRecoveryCodes(8);
  const recoveryCodeHashes = await Promise.all(
    recoveryCodes.map((code) => sha256Hex(`${vault.saltB64}:${code}`))
  );

  const updated: StoredLocalAuthVault = {
    ...vault,
    totpEnabled: true,
    totpEncSaltB64: toBase64(encSalt),
    totpIvB64: iv,
    totpCiphertextB64: ciphertext,
    recoveryCodeHashes,
  };
  await putVaultRecord(VAULT_RECORD_KEY, updated);
  return { recoveryCodes };
}

export async function verifyPassphraseAndUnlock(params: {
  passphrase: string;
  totpOrRecoveryCode?: string;
  sessionMinutes?: number;
}): Promise<{ ok: boolean; requiresTotp?: boolean; error?: string; status: LocalAuthStatus }> {
  const vault = await getVaultRecord<StoredLocalAuthVault>(VAULT_RECORD_KEY);
  if (!vault) {
    throw new Error('Local authentication vault is not configured yet.');
  }

  const now = Date.now();
  if (vault.lockoutUntilMs && now < vault.lockoutUntilMs) {
    const secs = Math.ceil((vault.lockoutUntilMs - now) / 1000);
    return {
      ok: false,
      error: `Too many failed attempts. Try again in ${secs}s.`,
      status: await getLocalAuthStatus(),
    };
  }

  const salt = fromBase64(vault.saltB64);
  const candidateVerifier = await derivePassphraseVerifier(
    params.passphrase,
    salt,
    vault.iterations || PBKDF2_ITERATIONS
  );

  if (!constantTimeEqual(candidateVerifier, vault.passphraseVerifierHex)) {
    const attempts = vault.failedAttempts + 1;
    let lockoutUntilMs: number | null = null;
    if (attempts >= 5) {
      const penaltySec = attempts === 5 ? 30 : attempts === 6 ? 60 : 300;
      lockoutUntilMs = now + penaltySec * 1000;
    }
    await putVaultRecord(VAULT_RECORD_KEY, {
      ...vault,
      failedAttempts: attempts,
      lockoutUntilMs,
    });
    return {
      ok: false,
      error: lockoutUntilMs
        ? `Passphrase incorrect. Login throttled for ${Math.ceil((lockoutUntilMs - now) / 1000)}s.`
        : `Passphrase incorrect (attempt ${attempts}/5 before cooldown).`,
      status: await getLocalAuthStatus(),
    };
  }

  // Passphrase verified; now verify TOTP or single-use recovery code if 2FA enabled
  let nextRecoveryHashes = vault.recoveryCodeHashes;
  if (vault.totpEnabled) {
    const code = (params.totpOrRecoveryCode || '').trim().toUpperCase();
    if (!code) {
      return {
        ok: false,
        requiresTotp: true,
        error: 'Enter your 6-digit TOTP authenticator code or an 8-character recovery code.',
        status: await getLocalAuthStatus(),
      };
    }

    let totpOk = false;
    if (/^\d{6}$/.test(code) && vault.totpEncSaltB64 && vault.totpIvB64 && vault.totpCiphertextB64) {
      const encKey = await deriveAesGcmKey(
        params.passphrase,
        fromBase64(vault.totpEncSaltB64),
        vault.iterations || PBKDF2_ITERATIONS
      );
      const secretBase32 = await decryptAesGcm(vault.totpIvB64, vault.totpCiphertextB64, encKey);
      totpOk = await verifyTotpCode(secretBase32, code, 1);
    }

    if (!totpOk) {
      // Check single-use recovery code hash
      const candidateHash = await sha256Hex(`${vault.saltB64}:${code}`);
      const matchIdx = vault.recoveryCodeHashes.findIndex((h) => constantTimeEqual(h, candidateHash));
      if (matchIdx === -1) {
        const attempts = vault.failedAttempts + 1;
        const lockoutUntilMs = attempts >= 5 ? now + 60_000 : null;
        await putVaultRecord(VAULT_RECORD_KEY, {
          ...vault,
          failedAttempts: attempts,
          lockoutUntilMs,
        });
        return {
          ok: false,
          requiresTotp: true,
          error: 'Invalid 2FA TOTP or recovery code.',
          status: await getLocalAuthStatus(),
        };
      }
      // Burn used recovery code
      nextRecoveryHashes = vault.recoveryCodeHashes.filter((_, idx) => idx !== matchIdx);
    }
  }

  const nowIso = new Date().toISOString();
  const updatedDevices = vault.authorizedDevices.map((d) =>
    d.id === vault.currentDeviceId ? { ...d, lastVerifiedAt: nowIso } : d
  );

  await putVaultRecord(VAULT_RECORD_KEY, {
    ...vault,
    failedAttempts: 0,
    lockoutUntilMs: null,
    recoveryCodeHashes: nextRecoveryHashes,
    authorizedDevices: updatedDevices,
  });

  inMemoryUnlocked = true;
  inMemoryWrappingPassphrase = params.passphrase;
  inMemorySessionExpiresAt = Date.now() + (params.sessionMinutes || 30) * 60_000;

  return {
    ok: true,
    status: await getLocalAuthStatus(),
  };
}

export async function enrollDeviceBiometrics(userDisplayName: string): Promise<LocalAuthStatus> {
  const supported = await isBiometricPlatformAvailable();
  if (!supported) {
    throw new Error('Platform biometric authenticator is unavailable in this browser/iframe context.');
  }
  const vault = await getVaultRecord<StoredLocalAuthVault>(VAULT_RECORD_KEY);
  if (!vault || !inMemoryUnlocked) {
    throw new Error('Unlock your local vault before enrolling device biometrics.');
  }
  const challenge = randomBytes(32);
  const userId = randomBytes(16);

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: challenge as BufferSource,
      rp: { name: 'PIRYAS Offline Studio' },
      user: {
        id: userId as BufferSource,
        name: userDisplayName || 'piryas-learner',
        displayName: userDisplayName || 'PIRYAS Learner',
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
      },
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Biometric registration cancelled.');
  }

  const credIdB64 = toBase64(new Uint8Array(credential.rawId));
  await putVaultRecord(VAULT_RECORD_KEY, {
    ...vault,
    biometricCredentialIdB64: credIdB64,
  });

  return getLocalAuthStatus();
}

export async function verifyDeviceBiometrics(sessionMinutes = 30): Promise<LocalAuthStatus> {
  const vault = await getVaultRecord<StoredLocalAuthVault>(VAULT_RECORD_KEY);
  if (!vault || !vault.biometricCredentialIdB64) {
    throw new Error('Device biometrics not enrolled on this device.');
  }
  const challenge = randomBytes(32);
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: challenge as BufferSource,
      allowCredentials: [
        {
          type: 'public-key',
          id: fromBase64(vault.biometricCredentialIdB64) as BufferSource,
        },
      ],
      userVerification: 'required',
      timeout: 60_000,
    },
  });

  if (!assertion) {
    throw new Error('Biometric verification cancelled.');
  }
  inMemoryUnlocked = true;
  inMemorySessionExpiresAt = Date.now() + sessionMinutes * 60_000;
  return getLocalAuthStatus();
}

export async function revokeAuthorizedDevice(deviceId: string): Promise<LocalAuthStatus> {
  const vault = await getVaultRecord<StoredLocalAuthVault>(VAULT_RECORD_KEY);
  if (!vault) return getLocalAuthStatus();
  const filtered = vault.authorizedDevices.filter((d) => d.id !== deviceId);
  await putVaultRecord(VAULT_RECORD_KEY, {
    ...vault,
    authorizedDevices: filtered,
  });
  if (deviceId === vault.currentDeviceId) {
    secureLockSession();
  }
  return getLocalAuthStatus();
}

export async function disableLocalVault(): Promise<LocalAuthStatus> {
  await deleteVaultRecord(VAULT_RECORD_KEY);
  secureLockSession();
  return getLocalAuthStatus();
}
