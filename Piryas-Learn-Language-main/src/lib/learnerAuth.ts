import type { LanguageProgressData, SubscriptionPlanId } from '../types/piryas';

const ANON_UID_STORAGE_KEY = 'piryas_anon_uid_v1';
const ANON_HAS_PW_STORAGE_KEY = 'piryas_anon_has_pw_v1';
const LEARNER_EMAIL_STORAGE_KEY = 'piryas_learner_email_v1';
const LEARNER_PROVIDER_STORAGE_KEY = 'piryas_learner_provider_v1';

export type ServerLanguageProgressMap = Record<
  string,
  Pick<LanguageProgressData, 'langCode' | 'xp' | 'masteredCards' | 'completedGrammar' | 'updatedAt'>
>;

export interface ServerUserStatus {
  uid: string;
  displayName?: string;
  email?: string;
  authProvider?: 'anonymous' | 'gmail' | 'clerk';
  emailVerified?: boolean;
  twoFaConfirmed?: boolean;
  clerkUserId?: string;
  isBlocked: boolean;
  blockedReason?: string | null;
  isVerified: boolean;
  subscriptionPlan: SubscriptionPlanId;
  subscriptionStatus: 'inactive' | 'active';
  subscriptionStartsAtIso?: string;
  subscriptionExpiresAtIso?: string;
  renewalStatus?: 'active' | 'expired' | 'cancelled' | 'lifetime' | 'none';
  unlimitedHints: boolean;
  aiCoachUnlocked: boolean;
  grantedByAdmin?: boolean;
  xp?: number;
  streak?: number;
  gems?: number;
  dailyGoal?: number;
  activeLanguage?: string;
  knownLanguage?: string;
  activeFrameId?: string;
  unlockedFrames?: string[];
  earnedBadges?: string[];
  freeHintsRemaining?: number;
  age?: number | null;
  ageVerified?: boolean;
  ageBlocked?: boolean;
}

interface AuthResponseBody {
  ok?: boolean;
  uid?: string;
  email?: string;
  displayName?: string;
  authProvider?: 'anonymous' | 'gmail' | 'clerk';
  clerkUserId?: string | null;
  hasPassword?: boolean;
  remainingRecoveryCodes?: number;
  recoveryCodes?: string[];
  accessToken?: string;
  expiresAtMs?: number;
  userStatus?: ServerUserStatus | null;
  languageProgress?: ServerLanguageProgressMap;
  requires2fa?: boolean;
  deliveryChannel?: 'email' | 'totp';
  maskedEmail?: string;
  pre2faToken?: string;
  totpProvisioningUri?: string | null;
  expiresInSeconds?: number;
  resendCooldownSeconds?: number;
  retryAfterSec?: number;
  age?: number | null;
  ageVerified?: boolean;
  ageBlocked?: boolean;
  error?: string;
}

export interface GmailAuthChallengeResult {
  ok: boolean;
  requires2fa?: boolean;
  deliveryChannel?: 'email' | 'totp';
  maskedEmail?: string;
  pre2faToken?: string;
  totpProvisioningUri?: string | null;
  expiresInSeconds?: number;
  resendCooldownSeconds?: number;
  session?: LearnerSessionState | null;
  recoveryCodes?: string[];
  error?: string;
}

// Strictly in-memory bearer token & expiry (NEVER persisted to localStorage/sessionStorage)
let memoryAccessToken: string | null = null;
let memoryExpiresAtMs = 0;
let cachedHasPassword = false;
let cachedRecoveryRemaining = 0;
let cachedEmail = '';
let cachedDisplayName = '';
let cachedAuthProvider: 'anonymous' | 'gmail' | 'clerk' = 'anonymous';
let cachedUserStatus: ServerUserStatus | null = null;
let cachedLanguageProgress: ServerLanguageProgressMap | null = null;
let inflightSessionPromise: Promise<LearnerSessionState | null> | null = null;
let cachedPublicConfigPromise: Promise<PublicAuthConfig> | null = null;
let clerkSignOutCallback: (() => Promise<void>) | null = null;

export interface PublicAuthConfig {
  ok: boolean;
  clerkPublishableKey: string;
  clerkFrontendApi: string | null;
  clerkConfigured: boolean;
  clerkServerSyncEnabled: boolean;
  email2faActive: boolean;
}

export function registerClerkSignOutHandler(handler: (() => Promise<void>) | null): void {
  clerkSignOutCallback = handler;
}

export async function fetchPublicAuthConfig(): Promise<PublicAuthConfig> {
  const buildEnvKey =
    (typeof import.meta !== 'undefined' &&
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_CLERK_PUBLISHABLE_KEY) ||
    '';

  if (cachedPublicConfigPromise) return cachedPublicConfigPromise;
  cachedPublicConfigPromise = (async () => {
    try {
      const resp = await fetch('/api/auth/public-config', {
        method: 'GET',
        headers: { 'X-Requested-With': 'piryas-spa' },
      });
      if (resp.ok) {
        const data = (await resp.json()) as Partial<PublicAuthConfig>;
        const pk = (data.clerkPublishableKey || buildEnvKey || '').trim();
        return {
          ok: true,
          clerkPublishableKey: pk,
          clerkFrontendApi: data.clerkFrontendApi ?? null,
          clerkConfigured: Boolean(pk && data.clerkConfigured),
          clerkServerSyncEnabled: Boolean(data.clerkServerSyncEnabled),
          email2faActive: Boolean(data.email2faActive),
        };
      }
    } catch {
      // ignore transient offline fetch
    }
    return {
      ok: false,
      clerkPublishableKey: buildEnvKey.trim(),
      clerkFrontendApi: null,
      clerkConfigured: false,
      clerkServerSyncEnabled: false,
      email2faActive: false,
    };
  })();
  return cachedPublicConfigPromise;
}

export interface LearnerSessionState {
  uid: string;
  email: string;
  displayName: string;
  authProvider: 'anonymous' | 'gmail' | 'clerk';
  accessToken: string | null;
  hasPassword: boolean;
  remainingRecoveryCodes: number;
  userStatus: ServerUserStatus | null;
  languageProgress?: ServerLanguageProgressMap;
  requiresSignIn: boolean;
}

function generateUuidV4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getOrCreateLocalAnonUid(): string {
  try {
    const existing = window.localStorage.getItem(ANON_UID_STORAGE_KEY);
    if (existing && UUID_V4_RE.test(existing)) {
      return existing;
    }
    const fresh = generateUuidV4();
    window.localStorage.setItem(ANON_UID_STORAGE_KEY, fresh);
    window.localStorage.setItem(ANON_HAS_PW_STORAGE_KEY, '0');
    return fresh;
  } catch {
    return generateUuidV4();
  }
}

export function setStoredAnonUid(uid: string, hasPassword: boolean): void {
  try {
    if (UUID_V4_RE.test(uid)) {
      window.localStorage.setItem(ANON_UID_STORAGE_KEY, uid);
    }
    window.localStorage.setItem(ANON_HAS_PW_STORAGE_KEY, hasPassword ? '1' : '0');
  } catch {
    // ignore storage errors
  }
  cachedHasPassword = hasPassword;
}

function setStoredIdentityMeta(email: string, provider: 'anonymous' | 'gmail' | 'clerk'): void {
  cachedEmail = email;
  cachedAuthProvider = provider;
  try {
    if (email) {
      window.localStorage.setItem(LEARNER_EMAIL_STORAGE_KEY, email);
    } else {
      window.localStorage.removeItem(LEARNER_EMAIL_STORAGE_KEY);
    }
    window.localStorage.setItem(LEARNER_PROVIDER_STORAGE_KEY, provider);
  } catch {
    // ignore storage errors
  }
}

function getStoredEmail(): string {
  if (cachedEmail) return cachedEmail;
  try {
    return window.localStorage.getItem(LEARNER_EMAIL_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function getStoredProvider(): 'anonymous' | 'gmail' | 'clerk' {
  if (cachedAuthProvider !== 'anonymous') return cachedAuthProvider;
  try {
    const val = window.localStorage.getItem(LEARNER_PROVIDER_STORAGE_KEY);
    if (val === 'gmail' || val === 'clerk') return val;
  } catch {
    // ignore
  }
  return 'anonymous';
}

export function getStoredHasPasswordFlag(): boolean {
  try {
    return window.localStorage.getItem(ANON_HAS_PW_STORAGE_KEY) === '1';
  } catch {
    return cachedHasPassword;
  }
}

export function getInMemoryAccessToken(): string | null {
  if (!memoryAccessToken || Date.now() >= memoryExpiresAtMs - 10_000) {
    return null;
  }
  return memoryAccessToken;
}

export function getLearnerAuthSnapshot(): LearnerSessionState {
  const uid = getOrCreateLocalAnonUid();
  const hasPassword = cachedHasPassword || getStoredHasPasswordFlag();
  return {
    uid,
    email: cachedUserStatus?.email || getStoredEmail(),
    displayName: cachedDisplayName || cachedUserStatus?.displayName || '',
    authProvider: cachedUserStatus?.authProvider || getStoredProvider(),
    accessToken: getInMemoryAccessToken(),
    hasPassword,
    remainingRecoveryCodes: cachedRecoveryRemaining,
    userStatus: cachedUserStatus,
    languageProgress: cachedLanguageProgress || undefined,
    requiresSignIn: !getInMemoryAccessToken(),
  };
}

function applyAuthResponse(data: AuthResponseBody): LearnerSessionState | null {
  if (!data.uid || !data.accessToken) return null;
  memoryAccessToken = data.accessToken;
  memoryExpiresAtMs = data.expiresAtMs || Date.now() + 14 * 60_000;
  cachedHasPassword = Boolean(data.hasPassword);
  if (typeof data.remainingRecoveryCodes === 'number') {
    cachedRecoveryRemaining = data.remainingRecoveryCodes;
  }
  if (data.userStatus !== undefined) {
    cachedUserStatus = data.userStatus || null;
  }
  if (data.languageProgress !== undefined) {
    cachedLanguageProgress = data.languageProgress || null;
  }
  const resolvedEmail = data.email ?? data.userStatus?.email ?? '';
  const resolvedProvider = data.authProvider || data.userStatus?.authProvider || 'anonymous';
  const resolvedName = data.displayName || data.userStatus?.displayName || '';
  if (resolvedName) {
    cachedDisplayName = resolvedName;
  }
  setStoredIdentityMeta(resolvedEmail, resolvedProvider);
  setStoredAnonUid(data.uid, cachedHasPassword);
  return getLearnerAuthSnapshot();
}

export async function refreshLearnerSession(): Promise<LearnerSessionState | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }
  try {
    const resp = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'piryas-spa',
      },
      body: JSON.stringify({}),
    });
    if (!resp.ok) {
      memoryAccessToken = null;
      memoryExpiresAtMs = 0;
      return null;
    }
    const data = (await resp.json()) as AuthResponseBody;
    return applyAuthResponse(data);
  } catch {
    return null;
  }
}

/**
 * Restores an existing verified Gmail or Clerk session via HttpOnly rotating refresh cookie.
 * Anonymous guest fallback is permanently disabled — unauthenticated users must pass the Starting Gate.
 */
export async function restoreExistingGmailSession(): Promise<LearnerSessionState | null> {
  const existingToken = getInMemoryAccessToken();
  if (existingToken) {
    const snap = getLearnerAuthSnapshot();
    if ((snap.authProvider === 'gmail' || snap.authProvider === 'clerk') && snap.email) {
      return snap;
    }
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const snap = getLearnerAuthSnapshot();
    if ((snap.authProvider === 'gmail' || snap.authProvider === 'clerk') && snap.email) {
      return snap;
    }
    return null;
  }
  if (inflightSessionPromise) {
    return inflightSessionPromise;
  }

  inflightSessionPromise = (async () => {
    try {
      const refreshed = await refreshLearnerSession();
      if (
        refreshed &&
        (refreshed.authProvider === 'gmail' || refreshed.authProvider === 'clerk') &&
        Boolean(refreshed.email)
      ) {
        return refreshed;
      }
      memoryAccessToken = null;
      memoryExpiresAtMs = 0;
      return null;
    } catch {
      return null;
    } finally {
      inflightSessionPromise = null;
    }
  })();

  return inflightSessionPromise;
}

export async function ensureLearnerSession(_hints?: {
  displayName?: string;
  activeLanguage?: string;
  knownLanguage?: string;
}): Promise<LearnerSessionState | null> {
  return restoreExistingGmailSession();
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  if (!headers.has('X-Requested-With')) {
    headers.set('X-Requested-With', 'piryas-spa');
  }

  const callerProvidedAuth = headers.has('Authorization');
  if (!callerProvidedAuth) {
    if (!getInMemoryAccessToken()) {
      await restoreExistingGmailSession();
    }
    const token = getInMemoryAccessToken();
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
  }

  const firstResp = await fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });

  if (firstResp.status === 401 && !callerProvidedAuth) {
    memoryAccessToken = null;
    memoryExpiresAtMs = 0;
    const renewed = await refreshLearnerSession();
    if (renewed?.accessToken) {
      headers.set('Authorization', `Bearer ${renewed.accessToken}`);
      return fetch(input, {
        ...init,
        headers,
        credentials: 'include',
      });
    }
  }

  return firstResp;
}

export async function fetchLearnerMe(): Promise<LearnerSessionState | null> {
  const resp = await apiFetch('/api/auth/me', { method: 'GET' });
  if (!resp.ok) return null;
  const data = (await resp.json()) as AuthResponseBody;
  if (data.uid) {
    cachedHasPassword = Boolean(data.hasPassword);
    if (typeof data.remainingRecoveryCodes === 'number') {
      cachedRecoveryRemaining = data.remainingRecoveryCodes;
    }
    if (data.userStatus !== undefined) {
      cachedUserStatus = data.userStatus || null;
    }
    if (data.languageProgress !== undefined) {
      cachedLanguageProgress = data.languageProgress || null;
    }
    const resolvedEmail = data.email ?? data.userStatus?.email ?? '';
    const resolvedProvider = data.authProvider || data.userStatus?.authProvider || 'anonymous';
    if (data.displayName || data.userStatus?.displayName) {
      cachedDisplayName = data.displayName || data.userStatus?.displayName || '';
    }
    setStoredIdentityMeta(resolvedEmail, resolvedProvider);
    setStoredAnonUid(data.uid, cachedHasPassword);
  }
  return getLearnerAuthSnapshot();
}

export async function setAccountPassword(
  newPassword: string,
  currentPassword?: string
): Promise<{ ok: boolean; recoveryCodes?: string[]; error?: string }> {
  const resp = await apiFetch('/api/auth/set-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newPassword, currentPassword }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return { ok: false, error: data.error || 'Could not set account password.' };
  }
  applyAuthResponse(data);
  if (Array.isArray(data.recoveryCodes)) {
    cachedRecoveryRemaining = data.recoveryCodes.length;
  }
  return { ok: true, recoveryCodes: data.recoveryCodes || [] };
}

export async function changeAccountPassword(
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  const resp = await apiFetch('/api/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword, newPassword }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return { ok: false, error: data.error || 'Could not update password.' };
  }
  applyAuthResponse(data);
  return { ok: true };
}

export async function loginWithUidPassword(
  uid: string,
  password: string
): Promise<{ ok: boolean; session?: LearnerSessionState | null; error?: string }> {
  const resp = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'piryas-spa',
    },
    body: JSON.stringify({ uid: uid.trim(), password }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return { ok: false, error: data.error || 'Invalid account ID or password.' };
  }
  const session = applyAuthResponse(data);
  return { ok: true, session };
}

export async function registerWithGmail(params: {
  gmail: string;
  password: string;
  displayName?: string;
  activeLanguage?: string;
  knownLanguage?: string;
}): Promise<GmailAuthChallengeResult> {
  const resp = await fetch('/api/auth/register-gmail', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'piryas-spa',
    },
    body: JSON.stringify({
      gmail: params.gmail.trim().toLowerCase(),
      password: params.password,
      displayName: params.displayName?.trim(),
      clientUid: getOrCreateLocalAnonUid(),
      activeLanguage: params.activeLanguage,
      knownLanguage: params.knownLanguage,
    }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return { ok: false, error: data.error || 'Could not register Gmail account.' };
  }
  if (data.requires2fa && data.pre2faToken) {
    return {
      ok: true,
      requires2fa: true,
      deliveryChannel: data.deliveryChannel || 'email',
      maskedEmail: data.maskedEmail,
      pre2faToken: data.pre2faToken,
      totpProvisioningUri: data.totpProvisioningUri ?? null,
      expiresInSeconds: data.expiresInSeconds ?? 300,
      resendCooldownSeconds: data.resendCooldownSeconds ?? 60,
    };
  }
  const session = applyAuthResponse(data);
  if (Array.isArray(data.recoveryCodes)) {
    cachedRecoveryRemaining = data.recoveryCodes.length;
  }
  return { ok: true, session, recoveryCodes: data.recoveryCodes || [] };
}

export async function loginWithGmail(
  gmail: string,
  password: string
): Promise<GmailAuthChallengeResult> {
  const resp = await fetch('/api/auth/login-gmail', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'piryas-spa',
    },
    body: JSON.stringify({
      gmail: gmail.trim().toLowerCase(),
      password,
    }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return { ok: false, error: data.error || 'Invalid Gmail address or password.' };
  }
  if (data.requires2fa && data.pre2faToken) {
    return {
      ok: true,
      requires2fa: true,
      deliveryChannel: data.deliveryChannel || 'email',
      maskedEmail: data.maskedEmail,
      pre2faToken: data.pre2faToken,
      totpProvisioningUri: data.totpProvisioningUri ?? null,
      expiresInSeconds: data.expiresInSeconds ?? 300,
      resendCooldownSeconds: data.resendCooldownSeconds ?? 60,
    };
  }
  const session = applyAuthResponse(data);
  return { ok: true, session };
}

export async function verifyLearner2fa(
  pre2faToken: string,
  code: string
): Promise<{
  ok: boolean;
  session?: LearnerSessionState | null;
  recoveryCodes?: string[];
  error?: string;
}> {
  const resp = await fetch('/api/auth/verify-2fa', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'piryas-spa',
    },
    body: JSON.stringify({ pre2faToken, code: code.trim() }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return { ok: false, error: data.error || 'Invalid 2FA verification code.' };
  }
  const session = applyAuthResponse(data);
  if (Array.isArray(data.recoveryCodes)) {
    cachedRecoveryRemaining = data.recoveryCodes.length;
  }
  return { ok: true, session, recoveryCodes: data.recoveryCodes || [] };
}

export async function resendLearner2fa(pre2faToken: string): Promise<{
  ok: boolean;
  maskedEmail?: string;
  resendCooldownSeconds?: number;
  retryAfterSec?: number;
  error?: string;
}> {
  const resp = await fetch('/api/auth/resend-2fa', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'piryas-spa',
    },
    body: JSON.stringify({ pre2faToken }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return {
      ok: false,
      retryAfterSec: data.retryAfterSec,
      error: data.error || 'Could not resend 2FA code.',
    };
  }
  return {
    ok: true,
    maskedEmail: data.maskedEmail,
    resendCooldownSeconds: data.resendCooldownSeconds ?? 60,
  };
}

export async function exchangeClerkSession(
  clerkUserId: string,
  sessionToken?: string | null
): Promise<{ ok: boolean; session?: LearnerSessionState | null; error?: string }> {
  const resp = await fetch('/api/auth/clerk-exchange', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'piryas-spa',
    },
    body: JSON.stringify({
      clerkUserId,
      ...(sessionToken ? { sessionToken } : {}),
    }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return { ok: false, error: data.error || 'Clerk sign-in verification failed.' };
  }
  const session = applyAuthResponse(data);
  return { ok: true, session };
}

export async function recoverAccountWithCode(
  uid: string,
  recoveryCode: string,
  newPassword: string
): Promise<{ ok: boolean; remainingRecoveryCodes?: number; error?: string }> {
  const resp = await fetch('/api/auth/recover', {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'piryas-spa',
    },
    body: JSON.stringify({
      uid: uid.trim(),
      recoveryCode: recoveryCode.trim().toUpperCase(),
      newPassword,
    }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (!resp.ok) {
    return { ok: false, error: data.error || 'Account recovery failed.' };
  }
  applyAuthResponse(data);
  return { ok: true, remainingRecoveryCodes: data.remainingRecoveryCodes };
}

export async function submitLearnerAge(age: number): Promise<{
  ok: boolean;
  age?: number;
  ageVerified?: boolean;
  ageBlocked?: boolean;
  error?: string;
}> {
  const resp = await apiFetch('/api/auth/verify-age', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ age }),
  });
  const data = (await resp.json()) as AuthResponseBody;
  if (data.userStatus !== undefined) {
    cachedUserStatus = data.userStatus || null;
  }
  if (!resp.ok) {
    return {
      ok: false,
      age: data.age ?? age,
      ageVerified: Boolean(data.ageVerified),
      ageBlocked: Boolean(data.ageBlocked),
      error: data.error || 'Age verification rejected.',
    };
  }
  return {
    ok: true,
    age: data.age ?? age,
    ageVerified: Boolean(data.ageVerified),
    ageBlocked: Boolean(data.ageBlocked),
  };
}

export async function logoutLearnerSession(allDevices = false): Promise<void> {
  try {
    if (allDevices) {
      await apiFetch('/api/auth/logout-all', { method: 'POST' });
    } else {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'X-Requested-With': 'piryas-spa',
          ...(memoryAccessToken ? { Authorization: `Bearer ${memoryAccessToken}` } : {}),
        },
      });
    }
  } catch {
    // clear local memory state regardless
  } finally {
    if (clerkSignOutCallback) {
      try {
        await clerkSignOutCallback();
      } catch {
        // ignore Clerk SDK signOut cleanup error
      }
    }
    memoryAccessToken = null;
    memoryExpiresAtMs = 0;
    cachedDisplayName = '';
    cachedUserStatus = null;
    cachedLanguageProgress = null;
    setStoredIdentityMeta('', 'anonymous');
  }
}
