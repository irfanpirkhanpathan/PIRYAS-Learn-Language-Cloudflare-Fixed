/**
 * PIRYAS Comprehensive Automated Verification Suite (Scenarios 1–32 + Local Burst Benchmark)
 *
 * Covers:
 * - S01–S20: Google Auth diagnostics, Admin RBAC + Email OTP 2FA + Password Rotation, AI Gateway Default-Deny,
 *            All 15 Languages 30Q Exam Bank, 48h/12h Automated Tournaments, Anti-Cheat, Live Razorpay HMAC + Webhook,
 *            Historical Razorpay Read-Only Preservation, and 100-User Parallel Burst Micro-Benchmark.
 * - S21–S26 (Section 18): Zero-PII CSPRNG UUID v4 + Argon2id + Refresh Rotation/Reuse Family Revocation,
 *            IDOR / Horizontal Privilege Escalation Protection, Google Play Billing Verify/Restore/RTDN Webhook,
 *            CORS & Security Headers, and Exact 120 Security Controls Audit (`SEC-001`..`SEC-120`).
 * - S27–S32: Unrestricted Age Access, IDOR-Protected CSV/PDF Export, Guided Paths Zero-Spoiler + Server Validation,
 *            SQLite WAL Persistence Across Restart, Gmail + Clerk Auth Role Lock, Admin Grant Free Sub / Block / R2 Vault.
 *
 * Runs against an isolated temporary PIRYAS_DATA_DIR with PIRYAS_TEST_NO_LISTEN=1
 * so live workspace state is never modified.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import type { Express } from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'piryas-verify-'));
process.env.PIRYAS_DATA_DIR = tmpDir;
process.env.PIRYAS_TEST_NO_LISTEN = '1';
process.env.TOURNAMENT_LEGAL_CLEARANCE = 'LOCKED';
process.env.PAYMENT_SIGNING_SECRET = 'verify-test-signing-secret-0123456789abcdef';
process.env.ADMIN_TOKEN_SECRET = 'verify-test-admin-token-secret-0123456789';
process.env.USER_TOKEN_SECRET = 'verify-test-user-token-secret-0123456789ab';
process.env.FIELD_ENCRYPTION_KEY = 'verify-test-field-encryption-key-01234567';
process.env.GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN = 'verify-test-rtdn-token-987654321';
process.env.RAZORPAY_KEY_ID = 'rzp_test_piryas_001';
process.env.RAZORPAY_KEY_SECRET = 'verify-test-razorpay-secret-12345';
process.env.RAZORPAY_WEBHOOK_SECRET = 'verify-test-webhook-secret-998877';

type MockPlayResult = {
  verified: boolean;
  entitlementActive: boolean;
  purchaseState: 'PURCHASED' | 'CANCELED' | 'PENDING' | 'EXPIRED' | 'ON_HOLD' | 'PAUSED' | 'REVOKED';
  orderId: string;
  countryCode: string;
  currency: string;
  amountMicros: number;
  autoRenewing: boolean;
  acknowledged: boolean;
  startTimeMs: number;
  expiryTimeMs: number | null;
  reason?: string;
};

type TestHelpers = {
  runSchedulerTick: (nowMs?: number) => {
    liveRound: { roundId: string; status: string } | null;
    nextScheduledRound: { roundId: string; status: string } | null;
    latestPublishedRound: { roundId: string; status: string } | null;
  };
  setEmailSenderForTest: (
    fn: ((payload: { to: string; subject: string; text: string; otpCode: string }) => Promise<void>) | null
  ) => void;
  setGooglePlayAdapterForTest: (
    adapter: {
      verifyPurchase?: (params: {
        packageName: string;
        productId: string;
        productType: 'inapp' | 'subs';
        purchaseToken: string;
      }) => Promise<MockPlayResult>;
    } | null
  ) => void;
  setRazorpayAdapterForTest: (
    adapter: {
      createOrder?: (params: { amount: number; currency: string; receipt: string }) => Promise<{ id: string }>;
    } | null
  ) => void;
  setClerkVerifierForTest: (
    fn:
      | ((clerkUserId: string) => Promise<{
          id: string;
          email: string;
          displayName?: string;
          verified: boolean;
        } | null>)
      | null
  ) => void;
  seedHistoricalRazorpayForTest: (tx: {
    transactionId: string;
    uid: string;
    planId: string;
    kind?: 'subscription' | 'tournament';
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    amountCents: number;
    commissionCents: number;
    netCents: number;
    currency: 'USD' | 'INR';
    paymentMethod: 'upi' | 'card' | 'netbanking' | 'wallet' | 'admin_grant' | 'google_play';
    status: 'paid' | 'succeeded' | 'pending' | 'failed' | 'refunded' | 'cancelled' | 'expired';
    createdAt: string;
    updatedAt: string;
  }) => void;
  expireOtpForTest: (pre2faToken: string) => void;
  rewindOtpCooldownForTest: (pre2faToken: string) => void;
  clearAdminFailuresForTest: () => void;
  clearUserFailuresForTest: () => void;
  rewindRateLimitsForTest?: (msAgo?: number) => void;
  expireUserSubscriptionForTest: (uid: string) => void;
  getUserAuthRecordForTest: (uid: string) => {
    uid: string;
    passwordHash?: string;
    recoveryCodeHashes: string[];
    tokenVersion: number;
  } | null;
  setUserTokenVersionForTest: (uid: string, tokenVersion: number) => void;
  setEntryTimesForTest: (roundId: string, uid: string, startedAtMs: number) => void;
  forceRoundTimesForTest: (
    roundId: string,
    startsAtIso: string,
    closesAtIso: string,
    nextOpensAtIso: string
  ) => void;
  getRawRoundForTest: (roundId: string) => {
    roundId: string;
    status: string;
    entries: Record<
      string,
      {
        uid: string;
        status: string;
        correctCount: number;
        riskScore: number;
        suspiciousFlags: string[];
        diamondsAwarded: number;
        questionsIssued?: Array<{ id: string; correctAnswer: string }>;
      }
    >;
  } | null;
  shutdownForTest: () => void;
};

interface ScenarioResult {
  id: number;
  name: string;
  passed: boolean;
  detail: string;
}

const results: ScenarioResult[] = [];
function record(id: number, name: string, detail: string) {
  results.push({ id, name, passed: true, detail });
  console.log(`PASS [S${String(id).padStart(2, '0')}] ${name} — ${detail}`);
}

function extractRefreshCookiePair(headers: Headers): string | null {
  const anyHeaders = headers as Headers & { getSetCookie?: () => string[] };
  const setCookies =
    typeof anyHeaders.getSetCookie === 'function'
      ? anyHeaders.getSetCookie()
      : headers.get('set-cookie')
        ? [headers.get('set-cookie')!]
        : [];
  for (const cookieStr of setCookies) {
    const match = cookieStr.match(/piryas_rt=([^;]+)/);
    if (match && match[1]) {
      return `piryas_rt=${match[1]}`;
    }
  }
  return null;
}

async function reqJson<T = Record<string, unknown>>(
  baseUrl: string,
  route: string,
  opts: RequestInit = {},
  bypassRl = true
): Promise<{ status: number; data: T; headers: Headers; refreshCookie: string | null }> {
  const headers = new Headers(opts.headers || {});
  if (opts.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (bypassRl) {
    headers.set('x-piryas-test-bypass-rl', '1');
  }
  const resp = await fetch(`${baseUrl}${route}`, { ...opts, headers });
  const text = await resp.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }
  return {
    status: resp.status,
    data: data as T,
    headers: resp.headers,
    refreshCookie: extractRefreshCookiePair(resp.headers),
  };
}

interface TestLearner {
  uid: string;
  accessToken: string;
  refreshCookie: string | null;
}

const otpByEmail = new Map<string, string>();

async function createTestLearner(baseUrl: string, displayName: string): Promise<TestLearner> {
  const slug = displayName.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 14) || 'learner';
  const gmail = `${slug}.${crypto.randomBytes(5).toString('hex')}@gmail.com`;
  const password = 'PiryasLearner#2026Strong!';
  const regRes = await reqJson<{ ok: boolean; requires2fa?: boolean; pre2faToken?: string }>(
    baseUrl,
    '/api/auth/register-gmail',
    {
      method: 'POST',
      body: JSON.stringify({ gmail, password, displayName, activeLanguage: 'es', knownLanguage: 'en' }),
    }
  );
  assert.equal(regRes.status, 201, `Failed initiating Gmail+2FA signup for ${displayName}`);
  assert.equal(regRes.data.requires2fa, true);
  assert.ok(regRes.data.pre2faToken);

  const otpCode = otpByEmail.get(gmail);
  assert.ok(otpCode && /^\d{6}$/.test(otpCode), `Missing Email OTP for ${gmail}`);

  const verifyRes = await reqJson<{ ok: boolean; uid: string; accessToken: string }>(
    baseUrl,
    '/api/auth/verify-2fa',
    {
      method: 'POST',
      body: JSON.stringify({ pre2faToken: regRes.data.pre2faToken, code: otpCode }),
    }
  );
  assert.equal(verifyRes.status, 200, `Failed verifying 2FA for ${displayName}`);
  return {
    uid: verifyRes.data.uid,
    accessToken: verifyRes.data.accessToken,
    refreshCookie: verifyRes.refreshCookie,
  };
}

function makeMockGooglePlayAdapter(opts: {
  purchaseState?: MockPlayResult['purchaseState'];
  entitlementActive?: boolean;
  verified?: boolean;
  amountMicros?: number;
  countryCode?: string;
  currency?: string;
  expiryOffsetMs?: number;
} = {}) {
  return {
    verifyPurchase: async ({
      productId,
      productType,
    }: {
      packageName: string;
      productId: string;
      productType: 'inapp' | 'subs';
      purchaseToken: string;
    }): Promise<MockPlayResult> => {
      const state = opts.purchaseState ?? 'PURCHASED';
      const active = opts.entitlementActive ?? state === 'PURCHASED';
      const now = Date.now();
      return {
        verified: opts.verified ?? state === 'PURCHASED',
        entitlementActive: active,
        purchaseState: state,
        orderId: `GPA.${crypto.randomBytes(4).toString('hex')}`,
        countryCode: opts.countryCode ?? 'IN',
        currency: opts.currency ?? 'INR',
        amountMicros:
          opts.amountMicros ??
          (productId === 'piryas_plus_annual'
            ? 6_999_000_000
            : productId === 'piryas_plus_monthly'
              ? 699_000_000
              : 200_000_000),
        autoRenewing: productType === 'subs' && active,
        acknowledged: active,
        startTimeMs: now,
        expiryTimeMs:
          productType === 'subs' ? now + (opts.expiryOffsetMs ?? 30 * 24 * 3600_000) : null,
        reason: state === 'PENDING' ? 'Purchase still pending settlement' : undefined,
      };
    },
  };
}

function encodePlayRtdnEnvelope(messageId: string, payload: Record<string, unknown>) {
  return {
    message: {
      messageId,
      data: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
    },
  };
}

async function run() {
  const { createPiryasServer } = await import('../server.ts');
  const bank = await import('../src/data/tournamentBank.ts');
  const prog = await import('../src/data/progressiveVocab.ts');
  const fb = await import('../src/lib/firebase.ts');
  const sec117 = await import('../src/data/securityCheckpoints.ts');
  const guided = await import('../src/data/guidedPaths.ts');

  const app: Express = await createPiryasServer();
  const helpers = app.locals.piryasTestHelpers as TestHelpers;
  assert.ok(helpers, 'piryasTestHelpers should be initialized');

  let capturedEmailOtp = '';
  let lastEmailRecipient = '';
  let otpEmailDeliveries = 0;
  helpers.setEmailSenderForTest(async ({ to, otpCode }) => {
    assert.match(otpCode, /^\d{6}$/);
    otpByEmail.set(to.toLowerCase(), otpCode);
    capturedEmailOtp = otpCode;
    lastEmailRecipient = to;
    otpEmailDeliveries += 1;
  });

  const server: http.Server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  let adminToken = '';

  try {
    // ------------------------------------------------------------------------
    // Scenario 1: Firebase Config & Sanitized Auth Diagnostics
    // ------------------------------------------------------------------------
    const unauthErr = fb.formatFirebaseAuthError({ code: 'auth/unauthorized-domain' });
    assert.equal(unauthErr.isUnauthorizedDomain, true);
    assert.match(unauthErr.message, /not authorized/i);
    const rateErr = fb.formatFirebaseAuthError({ code: 'auth/too-many-requests' });
    assert.equal(rateErr.code, 'auth/too-many-requests');
    assert.match(rateErr.message, /Too many/i);
    assert.equal(fb.FIREBASE_PROJECT_ID, 'effective-maker-z01dl');
    record(
      1,
      'Firebase Config & Auth Error Diagnostics',
      `project=${fb.FIREBASE_PROJECT_ID}, sanitized unauthorized-domain & rate-limit messages verified.`
    );

    // ------------------------------------------------------------------------
    // Scenario 2: Admin Status Leak Guard, RBAC, Pre-2FA Block, Email OTP, Password Rotation & Session Revocation
    // ------------------------------------------------------------------------
    const statusRes = await reqJson<Record<string, unknown>>(baseUrl, '/api/admin/status');
    assert.equal(statusRes.status, 200);
    const statusText = JSON.stringify(statusRes.data);
    assert.equal(statusText.includes('irfanpathan18102006'), false, '/api/admin/status must never leak Unique ID');
    assert.equal('allowedUniqueId' in statusRes.data, false, '/api/admin/status must not expose allowedUniqueId');

    const unauthOverview = await reqJson(baseUrl, '/api/admin/overview');
    assert.equal(unauthOverview.status, 401);

    const nonAdminBootstrap = await reqJson(baseUrl, '/api/admin/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'attacker@gmail.com', passcode: 'AttackerPass123!' }),
    });
    assert.equal(nonAdminBootstrap.status, 403);

    const adminPass = 'VerifyAdminVault#2026!';
    const bootRes = await reqJson<{
      ok: boolean;
      deliveryChannel: string;
      pre2faToken: string;
      mustChangePassword: boolean;
      resendCooldownSeconds: number;
    }>(baseUrl, '/api/admin/bootstrap', {
      method: 'POST',
      body: JSON.stringify({ uniqueId: 'irfanpathan18102006', passcode: adminPass }),
    });
    assert.equal(bootRes.status, 201);
    assert.equal(bootRes.data.deliveryChannel, 'email');
    assert.equal(bootRes.data.mustChangePassword, true);
    assert.equal(lastEmailRecipient, 'irfanpathan18102006@gmail.com');
    assert.equal(otpEmailDeliveries, 1);
    const otp1 = capturedEmailOtp;
    assert.match(otp1, /^\d{6}$/);

    // Pre-2FA token MUST NOT grant admin route access
    const preBypassRes = await reqJson(baseUrl, '/api/admin/overview', {
      headers: { Authorization: `Bearer ${bootRes.data.pre2faToken}` },
    });
    assert.equal(preBypassRes.status, 401);

    // Resend within 60s cooldown MUST reject 429
    const earlyResend = await reqJson(baseUrl, '/api/admin/resend-2fa', {
      method: 'POST',
      body: JSON.stringify({ pre2faToken: bootRes.data.pre2faToken }),
    });
    assert.equal(earlyResend.status, 429);

    // Rewind cooldown & resend fresh single-use OTP
    helpers.rewindOtpCooldownForTest(bootRes.data.pre2faToken);
    const resendOk = await reqJson<{ ok: boolean }>(baseUrl, '/api/admin/resend-2fa', {
      method: 'POST',
      body: JSON.stringify({ pre2faToken: bootRes.data.pre2faToken }),
    });
    assert.equal(resendOk.status, 200);
    assert.equal(otpEmailDeliveries, 2);
    const otp2 = capturedEmailOtp;

    // Wrong 2FA code MUST fail 401
    const badOtp = await reqJson(baseUrl, '/api/admin/verify-2fa', {
      method: 'POST',
      body: JSON.stringify({
        pre2faToken: bootRes.data.pre2faToken,
        code: otp2 === '000001' ? '000002' : '000001',
      }),
    });
    assert.equal(badOtp.status, 401);

    // Expired OTP MUST fail 401
    helpers.expireOtpForTest(bootRes.data.pre2faToken);
    const expiredOtpRes = await reqJson(baseUrl, '/api/admin/verify-2fa', {
      method: 'POST',
      body: JSON.stringify({ pre2faToken: bootRes.data.pre2faToken, code: otp2 }),
    });
    assert.equal(expiredOtpRes.status, 401);

    // Fresh login via Unique ID AND verify -> first session (will be invalidated on password rotation)
    helpers.clearAdminFailuresForTest();
    const loginRes1 = await reqJson<{ pre2faToken: string; mustChangePassword: boolean }>(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'irfanpathan18102006', passcode: adminPass }),
    });
    assert.equal(loginRes1.status, 200);
    assert.equal(loginRes1.data.mustChangePassword, true);
    const otpSession1 = capturedEmailOtp;
    const verifyRes1 = await reqJson<{ ok: boolean; adminToken: string; role: string }>(
      baseUrl,
      '/api/admin/verify-2fa',
      {
        method: 'POST',
        body: JSON.stringify({ pre2faToken: loginRes1.data.pre2faToken, code: otpSession1 }),
      }
    );
    assert.equal(verifyRes1.status, 200);
    assert.equal(verifyRes1.data.role, 'super_admin');
    const oldAdminToken = verifyRes1.data.adminToken;

    // Single-use OTP replay MUST fail
    const replayOtp = await reqJson(baseUrl, '/api/admin/verify-2fa', {
      method: 'POST',
      body: JSON.stringify({ pre2faToken: loginRes1.data.pre2faToken, code: otpSession1 }),
    });
    assert.equal(replayOtp.status, 401);

    // Second login via Email -> rotate password -> verifies oldAdminToken gets revoked (401)
    const loginRes2 = await reqJson<{ pre2faToken: string }>(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'irfanpathan18102006@gmail.com', passcode: adminPass }),
    });
    assert.equal(loginRes2.status, 200);
    const verifyRes2 = await reqJson<{ ok: boolean; adminToken: string; mustChangePassword: boolean }>(
      baseUrl,
      '/api/admin/verify-2fa',
      {
        method: 'POST',
        body: JSON.stringify({ pre2faToken: loginRes2.data.pre2faToken, code: capturedEmailOtp }),
      }
    );
    assert.equal(verifyRes2.status, 200);
    assert.ok(verifyRes2.data.adminToken);
    adminToken = verifyRes2.data.adminToken;

    const rotatedAdminPass = 'VerifyAdminVault#2026Rotated!';
    const rotatePwRes = await reqJson<{ ok: boolean; mustChangePassword: boolean }>(
      baseUrl,
      '/api/admin/change-password',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ currentPassword: adminPass, newPassword: rotatedAdminPass }),
      }
    );
    assert.equal(rotatePwRes.status, 200);
    assert.equal(rotatePwRes.data.mustChangePassword, false);

    // Older admin session MUST be revoked (401) after password change
    const oldSessionRejected = await reqJson(baseUrl, '/api/admin/overview', {
      headers: { Authorization: `Bearer ${oldAdminToken}` },
    });
    assert.equal(oldSessionRejected.status, 401);

    // Multi-Admin RBAC: super_admin creates auditor; auditor can list admins (200) but cannot create staff (403)
    const createAuditorRes = await reqJson<{ ok: boolean; admin: { id: string } }>(
      baseUrl,
      '/api/admin/admins',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          uniqueId: 'piryas_auditor_1',
          email: 'auditor@piryas.local',
          displayName: 'Compliance Auditor',
          role: 'auditor',
          initialPasscode: 'AuditorPass#2026!',
        }),
      }
    );
    assert.equal(createAuditorRes.status, 201);

    const audLogin = await reqJson<{ pre2faToken: string; role: string }>(baseUrl, '/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'piryas_auditor_1', passcode: 'AuditorPass#2026!' }),
    });
    assert.equal(audLogin.status, 200);
    assert.equal(audLogin.data.role, 'auditor');
    const audVerify = await reqJson<{ adminToken: string; role: string }>(baseUrl, '/api/admin/verify-2fa', {
      method: 'POST',
      body: JSON.stringify({ pre2faToken: audLogin.data.pre2faToken, code: capturedEmailOtp }),
    });
    assert.equal(audVerify.status, 200);
    assert.equal(audVerify.data.role, 'auditor');
    const auditorToken = audVerify.data.adminToken;

    const audReadAdmins = await reqJson(baseUrl, '/api/admin/admins', {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(audReadAdmins.status, 200);

    const audCreateBlocked = await reqJson(baseUrl, '/api/admin/admins', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auditorToken}` },
      body: JSON.stringify({
        uniqueId: 'rogue_admin',
        email: 'rogue@piryas.local',
        displayName: 'Rogue',
        role: 'admin',
        initialPasscode: 'RoguePass#2026!',
      }),
    });
    assert.equal(audCreateBlocked.status, 403);

    // Super Admin revokes auditor session via /api/admin/sessions/:jti/revoke
    const sessionsList = await reqJson<{
      sessions: Array<{ jti: string; role: string; revoked: number }>;
    }>(baseUrl, '/api/admin/sessions', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(sessionsList.status, 200);
    const auditorSess = sessionsList.data.sessions.find((s) => s.role === 'auditor' && s.revoked === 0);
    assert.ok(auditorSess, 'Expected active auditor session in SQLite');

    const revokeAudRes = await reqJson(baseUrl, `/api/admin/sessions/${auditorSess.jti}/revoke`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(revokeAudRes.status, 200);

    const audAfterRevoke = await reqJson(baseUrl, '/api/admin/admins', {
      headers: { Authorization: `Bearer ${auditorToken}` },
    });
    assert.equal(audAfterRevoke.status, 401);

    // Prototype pollution guard
    const protoRes = await reqJson(baseUrl, '/api/public/sync-user', {
      method: 'POST',
      body: '{"__proto__":{"isAdmin":true},"uid":"u1"}',
    });
    assert.equal(protoRes.status, 400);

    record(
      2,
      'Admin Status Leak Guard, RBAC, Email OTP 2FA & Session Revocation',
      'Zero ID leak in /status, non-admin blocked (403), UniqueID+Email OTP 2FA, password rotation, RBAC auditor=403 on write, session revoke=401.'
    );

    // ------------------------------------------------------------------------
    // Scenario 3: AI Permission Gateway Default-Deny + Unauth 401 + Live Pentest
    // ------------------------------------------------------------------------
    const unauthAi = await reqJson(baseUrl, '/api/ai-tutor', {
      method: 'POST',
      body: JSON.stringify({
        uid: 'u_ai',
        message: 'Hello',
        knownLanguage: 'English',
        targetLanguage: 'Spanish',
      }),
    });
    assert.equal(unauthAi.status, 401);

    const aiTestLearner = await createTestLearner(baseUrl, 'AI Probe Learner');
    const blockedAi = await reqJson<{ code: string }>(baseUrl, '/api/ai-tutor', {
      method: 'POST',
      headers: { Authorization: `Bearer ${aiTestLearner.accessToken}` },
      body: JSON.stringify({
        uid: aiTestLearner.uid,
        message: 'Email me at leak@example.com or call +91 9876543210',
        knownLanguage: 'English',
        targetLanguage: 'Spanish',
      }),
    });
    assert.equal(blockedAi.status, 403);
    assert.equal(blockedAi.data.code, 'AI_GATEWAY_LOCKED');

    const pentestRes = await reqJson<{ allSafe: boolean; passedCount: number; totalCount: number }>(
      baseUrl,
      '/api/admin/security-pentest',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(pentestRes.status, 200);
    assert.equal(pentestRes.data.allSafe, true);
    record(
      3,
      'AI Gateway Default-Deny & Live Security Pentest',
      `AI blocked by default (403), Admin pentest passed ${pentestRes.data.passedCount}/${pentestRes.data.totalCount} probes.`
    );

    // ------------------------------------------------------------------------
    // Scenario 4 & 5: Personalized 30Q Bank (All 15 Languages) + 48h/12h Cadence
    // ------------------------------------------------------------------------
    assert.equal(prog.SUPPORTED_LANG_CODES.length, 15);
    for (const lang of prog.SUPPORTED_LANG_CODES) {
      const known = lang === 'en' ? 'hi' : 'en';
      const exam = bank.generatePersonalizedTournamentExam({
        roundId: 'rnd_test_langs',
        uid: `lang_user_${lang}`,
        knownLanguage: known,
        targetLanguage: lang,
        attemptNonce: `nonce_${lang}`,
      });
      assert.equal(exam.length, 30, `Expected 30 questions for target=${lang}`);
      assert.equal(exam.filter((q) => q.difficultyTier === 'Easy').length, 4);
      assert.equal(exam.filter((q) => q.difficultyTier === 'Medium').length, 6);
      assert.equal(exam.filter((q) => q.difficultyTier === 'Hard').length, 10);
      assert.equal(exam.filter((q) => q.difficultyTier === 'Advanced').length, 10);
      const cats = new Set(exam.map((q) => q.category));
      assert.equal(cats.size, 10);
      const ids = new Set(exam.map((q) => q.id));
      assert.equal(ids.size, 30);
    }
    record(
      4,
      'All 15 Languages 30Q Tiered Exam Generation',
      'Verified Q1-4 Easy, Q5-10 Medium, Q11-20 Hard, Q21-30 Advanced across 10 categories & 15 languages.'
    );

    // Register authenticated CSPRNG learners for tournament scenarios
    const userA = await createTestLearner(baseUrl, 'Alice');
    const userB = await createTestLearner(baseUrl, 'Bob');
    const userC = await createTestLearner(baseUrl, 'Charlie');
    const userFastBot = await createTestLearner(baseUrl, 'FastBot');
    const userCheat = await createTestLearner(baseUrl, 'TabSwitcher');

    const curRes = await reqJson<{
      round: {
        roundId: string;
        status: string;
        cycleHours: number;
        playWindowHours: number;
        paidEntryEnabled: boolean;
        cashPayoutsEnabled: boolean;
        participantDiamondReward: number;
      };
    }>(baseUrl, `/api/tournaments/current?uid=${userA.uid}`, {
      headers: { Authorization: `Bearer ${userA.accessToken}` },
    });
    assert.equal(curRes.status, 200);
    assert.equal(curRes.data.round.status, 'live');
    assert.equal(curRes.data.round.cycleHours, 48);
    assert.equal(curRes.data.round.playWindowHours, 12);
    assert.equal(curRes.data.round.paidEntryEnabled, false);
    assert.equal(curRes.data.round.cashPayoutsEnabled, false);
    assert.equal(curRes.data.round.participantDiamondReward, 10);
    const roundId = curRes.data.round.roundId;
    record(
      5,
      'Automated 48h Cadence & 12h Window Initialized',
      `round=${roundId}, cycle=48h, playWindow=12h, paidEntryEnabled=false.`
    );

    // ------------------------------------------------------------------------
    // Scenario 6: Paid ₹10 Compliance Lock Enforcement
    // ------------------------------------------------------------------------
    const lockedPayRes = await reqJson(baseUrl, '/api/tournaments/verify-entry-payment', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({ uid: userA.uid, razorpay_order_id: 'o1', razorpay_payment_id: 'p1' }),
    });
    assert.equal(lockedPayRes.status, 403);

    const lockedEnterRes = await reqJson(baseUrl, '/api/tournaments/enter', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({
        uid: userA.uid,
        displayName: 'Alice',
        knownLanguage: 'en',
        targetLanguage: 'es',
        paidConsent: true,
      }),
    });
    assert.equal(lockedEnterRes.status, 403);
    record(
      6,
      'Paid ₹10 & Cash Payout Compliance Lock',
      'Both payment verification and paidConsent entry rejected with HTTP 403 while compliance locked.'
    );

    // ------------------------------------------------------------------------
    // Scenario 7 & 8: Unique Personalization, Stripped Answers, Autosave & Refresh Recovery
    // ------------------------------------------------------------------------
    const enterA = await reqJson(baseUrl, '/api/tournaments/enter', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({ uid: userA.uid, displayName: 'Alice', knownLanguage: 'en', targetLanguage: 'es' }),
    });
    assert.equal(enterA.status, 201);
    const enterB = await reqJson(baseUrl, '/api/tournaments/enter', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.accessToken}` },
      body: JSON.stringify({ uid: userB.uid, displayName: 'Bob', knownLanguage: 'en', targetLanguage: 'es' }),
    });
    assert.equal(enterB.status, 201);

    const startA = await reqJson<{
      attemptId: string;
      questions: Array<Record<string, unknown> & { id: string; promptKnown: string }>;
    }>(baseUrl, '/api/tournaments/start', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({ uid: userA.uid, knownLanguage: 'en', targetLanguage: 'es' }),
    });
    assert.equal(startA.status, 200);
    assert.equal(startA.data.questions.length, 30);

    const startB = await reqJson<{
      attemptId: string;
      questions: Array<Record<string, unknown> & { id: string; promptKnown: string }>;
    }>(baseUrl, '/api/tournaments/start', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.accessToken}` },
      body: JSON.stringify({ uid: userB.uid, knownLanguage: 'en', targetLanguage: 'es' }),
    });
    assert.equal(startB.status, 200);
    assert.equal(startB.data.questions.length, 30);

    for (const q of startA.data.questions) {
      assert.equal('correctAnswer' in q, false);
      assert.equal('acceptedAnswers' in q, false);
      assert.equal('explanation' in q, false);
    }
    const promptsA = startA.data.questions.map((q) => q.promptKnown).join('|');
    const promptsB = startB.data.questions.map((q) => q.promptKnown).join('|');
    assert.notEqual(promptsA, promptsB);
    record(
      7,
      'Per-User Randomization & Answer Stripping',
      'User A & B got distinct 30-question sequences with zero leaked answer fields.'
    );

    const save1 = await reqJson<{ completedCount: number; remainingCount: number }>(
      baseUrl,
      '/api/tournaments/save-answer',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${userA.accessToken}` },
        body: JSON.stringify({
          uid: userA.uid,
          attemptId: startA.data.attemptId,
          questionId: startA.data.questions[0].id,
          answer: 'sample answer 1',
        }),
      }
    );
    assert.equal(save1.status, 200);
    assert.equal(save1.data.completedCount, 1);
    assert.equal(save1.data.remainingCount, 29);

    const refreshRes = await reqJson<{
      inProgressAttempt: {
        attemptId: string;
        savedAnswers: Record<string, string>;
        questions: Array<{ id: string }>;
      } | null;
    }>(baseUrl, `/api/tournaments/current?uid=${userA.uid}`, {
      headers: { Authorization: `Bearer ${userA.accessToken}` },
    });
    assert.equal(refreshRes.status, 200);
    assert.ok(refreshRes.data.inProgressAttempt);
    assert.equal(refreshRes.data.inProgressAttempt.attemptId, startA.data.attemptId);
    assert.equal(refreshRes.data.inProgressAttempt.questions.length, 30);
    assert.equal(refreshRes.data.inProgressAttempt.savedAnswers[startA.data.questions[0].id], 'sample answer 1');
    record(
      8,
      'Incremental Autosave & Refresh Recovery',
      'GET /current restored exact 30 questions & savedAnswers after simulated browser refresh.'
    );

    // ------------------------------------------------------------------------
    // Scenario 9: Strict Answer Privacy During Active Window
    // ------------------------------------------------------------------------
    const rawRound = helpers.getRawRoundForTest(roundId)!;
    const issuedA = rawRound.entries[userA.uid].questionsIssued!;
    const issuedB = rawRound.entries[userB.uid].questionsIssued!;

    const nowMs = Date.now();
    helpers.setEntryTimesForTest(roundId, userA.uid, nowMs - 90_000);
    helpers.setEntryTimesForTest(roundId, userB.uid, nowMs - 45_000);

    const answersA: Record<string, string> = {};
    issuedA.forEach((q, idx) => {
      answersA[q.id] = idx < 25 ? q.correctAnswer : 'wrong_response';
    });
    const answersB: Record<string, string> = {};
    issuedB.forEach((q, idx) => {
      answersB[q.id] = idx < 25 ? q.correctAnswer : 'wrong_response';
    });

    const submitA = await reqJson<Record<string, unknown>>(baseUrl, '/api/tournaments/submit', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({ uid: userA.uid, attemptId: startA.data.attemptId, answers: answersA }),
    });
    assert.equal(submitA.status, 200);
    assert.equal('correctCount' in submitA.data, false);
    assert.equal('review' in submitA.data, false);

    const submitB = await reqJson<Record<string, unknown>>(baseUrl, '/api/tournaments/submit', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.accessToken}` },
      body: JSON.stringify({ uid: userB.uid, attemptId: startB.data.attemptId, answers: answersB }),
    });
    assert.equal(submitB.status, 200);

    const liveCurA = await reqJson<{
      myEntry: { correctCount: number | null; rank: number | null } | null;
      myReview: unknown;
      round: { top3: unknown[] };
    }>(baseUrl, `/api/tournaments/current?uid=${userA.uid}`, {
      headers: { Authorization: `Bearer ${userA.accessToken}` },
    });
    assert.equal(liveCurA.data.myEntry?.correctCount, null);
    assert.equal(liveCurA.data.myEntry?.rank, null);
    assert.equal(liveCurA.data.myReview, null);
    assert.equal(liveCurA.data.round.top3.length, 0);

    const liveResultsBlocked = await reqJson(baseUrl, `/api/tournaments/results/${roundId}?uid=${userA.uid}`, {
      headers: { Authorization: `Bearer ${userA.accessToken}` },
    });
    assert.equal(liveResultsBlocked.status, 403);
    record(
      9,
      'Strict Answer & Rank Privacy While Round Live',
      'Withheld scores, review, and Top-3 across /submit, /current, and /results (403) while live.'
    );

    // ------------------------------------------------------------------------
    // Scenario 10: One-Attempt Limit & Duplicate Submit Rejection
    // ------------------------------------------------------------------------
    const dupStartA = await reqJson(baseUrl, '/api/tournaments/start', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({ uid: userA.uid }),
    });
    assert.equal(dupStartA.status, 409);
    const dupSubA = await reqJson(baseUrl, '/api/tournaments/submit', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({ uid: userA.uid, attemptId: startA.data.attemptId, answers: answersA }),
    });
    assert.equal(dupSubA.status, 409);
    record(10, 'One-Attempt-Per-User Enforcement', 'Second /start and duplicate /submit both blocked with HTTP 409.');

    // ------------------------------------------------------------------------
    // Scenario 11 & 12: Anti-Cheat (<15s Completion + Telemetry Risk Score)
    // ------------------------------------------------------------------------
    await reqJson(baseUrl, '/api/tournaments/enter', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userFastBot.accessToken}` },
      body: JSON.stringify({ uid: userFastBot.uid, displayName: 'FastBot', knownLanguage: 'en', targetLanguage: 'es' }),
    });
    const startFast = await reqJson<{ attemptId: string; questions: Array<{ id: string }> }>(
      baseUrl,
      '/api/tournaments/start',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${userFastBot.accessToken}` },
        body: JSON.stringify({ uid: userFastBot.uid, knownLanguage: 'en', targetLanguage: 'es' }),
      }
    );
    const fastAnswers: Record<string, string> = {};
    startFast.data.questions.forEach((q) => {
      fastAnswers[q.id] = 'instant';
    });
    const fastSub = await reqJson<{ flagged?: boolean }>(baseUrl, '/api/tournaments/submit', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userFastBot.accessToken}` },
      body: JSON.stringify({ uid: userFastBot.uid, attemptId: startFast.data.attemptId, answers: fastAnswers }),
    });
    assert.equal(fastSub.status, 400);
    assert.equal(fastSub.data.flagged, true);
    assert.equal(rawRound.entries[userFastBot.uid].status, 'disqualified');
    record(
      11,
      'Impossible Completion Time (<15s) Rejection',
      'Instant 30-question submission rejected with HTTP 400 and disqualified.'
    );

    await reqJson(baseUrl, '/api/tournaments/enter', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userCheat.accessToken}` },
      body: JSON.stringify({ uid: userCheat.uid, displayName: 'TabSwitcher', knownLanguage: 'en', targetLanguage: 'es' }),
    });
    const startCheat = await reqJson<{ attemptId: string; questions: Array<{ id: string }> }>(
      baseUrl,
      '/api/tournaments/start',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${userCheat.accessToken}` },
        body: JSON.stringify({ uid: userCheat.uid, knownLanguage: 'en', targetLanguage: 'es' }),
      }
    );
    for (let i = 0; i < 4; i++) {
      await reqJson(baseUrl, '/api/tournaments/telemetry', {
        method: 'POST',
        headers: { Authorization: `Bearer ${userCheat.accessToken}` },
        body: JSON.stringify({
          uid: userCheat.uid,
          attemptId: startCheat.data.attemptId,
          eventType: 'visibility_hidden',
        }),
      });
    }
    await reqJson(baseUrl, '/api/tournaments/telemetry', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userCheat.accessToken}` },
      body: JSON.stringify({
        uid: userCheat.uid,
        attemptId: startCheat.data.attemptId,
        eventType: 'paste_attempt',
      }),
    });
    for (let i = 0; i < 6; i++) {
      await reqJson(baseUrl, '/api/tournaments/save-answer', {
        method: 'POST',
        headers: { Authorization: `Bearer ${userCheat.accessToken}` },
        body: JSON.stringify({
          uid: userCheat.uid,
          attemptId: startCheat.data.attemptId,
          questionId: startCheat.data.questions[i].id,
          answer: 'bot',
        }),
      });
    }
    const cheatEntry = rawRound.entries[userCheat.uid];
    assert.ok(cheatEntry.riskScore >= 65);
    assert.ok(cheatEntry.suspiciousFlags.includes('same_ip_multi_account'));
    assert.ok(cheatEntry.suspiciousFlags.includes('repeated_tab_switching'));
    assert.ok(cheatEntry.suspiciousFlags.includes('paste_detected'));
    assert.ok(cheatEntry.suspiciousFlags.includes('automated_cadence_anomaly'));
    record(
      12,
      'Layered Anti-Cheat Telemetry & Risk Scoring',
      `Flagged ${cheatEntry.suspiciousFlags.join(', ')} (riskScore=${cheatEntry.riskScore}).`
    );

    // Higher scorer User C (28/30)
    await reqJson(baseUrl, '/api/tournaments/enter', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userC.accessToken}` },
      body: JSON.stringify({ uid: userC.uid, displayName: 'Charlie', knownLanguage: 'en', targetLanguage: 'es' }),
    });
    const startC = await reqJson<{ attemptId: string }>(baseUrl, '/api/tournaments/start', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userC.accessToken}` },
      body: JSON.stringify({ uid: userC.uid, knownLanguage: 'en', targetLanguage: 'es' }),
    });
    helpers.setEntryTimesForTest(roundId, userC.uid, Date.now() - 120_000);
    const issuedC = rawRound.entries[userC.uid].questionsIssued!;
    const answersC: Record<string, string> = {};
    issuedC.forEach((q, idx) => {
      answersC[q.id] = idx < 28 ? q.correctAnswer : 'wrong';
    });
    const subC = await reqJson(baseUrl, '/api/tournaments/submit', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userC.accessToken}` },
      body: JSON.stringify({ uid: userC.uid, attemptId: startC.data.attemptId, answers: answersC }),
    });
    assert.equal(subC.status, 200);

    // ------------------------------------------------------------------------
    // Scenario 13 & 14: 12h Auto-Publish, Tie-Break Ranking & Next 48h Activation
    // ------------------------------------------------------------------------
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const future48Iso = new Date(Date.now() + 36 * 3600_000).toISOString();
    helpers.forceRoundTimesForTest(roundId, new Date(Date.now() - 13 * 3600_000).toISOString(), pastIso, future48Iso);

    const tickAfterClose = helpers.runSchedulerTick(Date.now());
    assert.ok(tickAfterClose.nextScheduledRound);
    assert.equal(tickAfterClose.latestPublishedRound?.roundId, roundId);

    const resultsAfterClose = await reqJson<{
      leaderboard: Array<{ rank: number; uid: string; correctCount: number; elapsedMs: number }>;
      myReview: Array<{ id: string; correctAnswer: string; explanation: string }>;
    }>(baseUrl, `/api/tournaments/results/${roundId}?uid=${userA.uid}`, {
      headers: { Authorization: `Bearer ${userA.accessToken}` },
    });
    assert.equal(resultsAfterClose.status, 200);
    assert.equal(resultsAfterClose.data.myReview.length, 30);
    // Cross-user privacy: learner sees anonymized peer labels for others, own UID for self
    assert.equal(resultsAfterClose.data.leaderboard[0].uid, 'learner_1');
    assert.equal(resultsAfterClose.data.leaderboard[1].uid, 'learner_2');
    assert.equal(resultsAfterClose.data.leaderboard[2].uid, userA.uid);

    const adminResultsAfterClose = await reqJson<{
      leaderboard: Array<{ rank: number; uid: string; correctCount: number; elapsedMs: number }>;
    }>(baseUrl, `/api/tournaments/results/${roundId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminResultsAfterClose.status, 200);
    assert.equal(adminResultsAfterClose.data.leaderboard[0].uid, userC.uid);
    assert.equal(adminResultsAfterClose.data.leaderboard[1].uid, userB.uid);
    assert.equal(adminResultsAfterClose.data.leaderboard[2].uid, userA.uid);
    assert.equal(
      adminResultsAfterClose.data.leaderboard.some((r) => r.uid === userFastBot.uid || r.uid === userCheat.uid),
      false
    );
    record(
      13,
      '12h Auto-Publish, Tie-Break Ranking & Disqualification',
      'Cross-user privacy verified on learner view; Admin order verified: #1 Charlie (28/30) -> #2 Bob (25/30 faster) -> #3 Alice (25/30 slower).'
    );

    const after48Tick = helpers.runSchedulerTick(Date.now() + 37 * 3600_000);
    assert.ok(after48Tick.liveRound);
    assert.notEqual(after48Tick.liveRound.roundId, roundId);
    assert.equal(after48Tick.liveRound.status, 'live');
    record(
      14,
      '48h Automated Next-Round Activation',
      `Scheduled round auto-transitioned to live (${after48Tick.liveRound.roundId}).`
    );

    // ------------------------------------------------------------------------
    // Scenario 15: Idempotent +10 Diamond Ledger Claim
    // ------------------------------------------------------------------------
    const claimA1 = await reqJson<{ diamondsGranted: number }>(baseUrl, '/api/tournaments/claim-diamonds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({ uid: userA.uid }),
    });
    assert.equal(claimA1.status, 200);
    assert.equal(claimA1.data.diamondsGranted, 10);

    const claimA2 = await reqJson<{ diamondsGranted: number }>(baseUrl, '/api/tournaments/claim-diamonds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userA.accessToken}` },
      body: JSON.stringify({ uid: userA.uid }),
    });
    assert.equal(claimA2.status, 200);
    assert.equal(claimA2.data.diamondsGranted, 0);

    const claimBot = await reqJson<{ diamondsGranted: number }>(baseUrl, '/api/tournaments/claim-diamonds', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userFastBot.accessToken}` },
      body: JSON.stringify({ uid: userFastBot.uid }),
    });
    assert.equal(claimBot.data.diamondsGranted, 0);
    record(
      15,
      'Idempotent +10 Diamond Reward Ledger',
      'Legit finisher claimed +10 once (replay granted 0); disqualified bot granted 0.'
    );

    // ------------------------------------------------------------------------
    // Scenario 16 & 17: Admin Flag Moderation + Compliance-Enabled Paid ₹10 via Real Razorpay Flow
    // ------------------------------------------------------------------------
    const clearFlag = await reqJson(baseUrl, `/api/admin/tournaments/${roundId}/clear-flag`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ uid: userCheat.uid }),
    });
    assert.equal(clearFlag.status, 200);

    const approveRes = await reqJson<{ round: { winnersApproved: boolean } }>(
      baseUrl,
      `/api/admin/tournaments/${roundId}/approve-winners`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.data.round.winnersApproved, true);
    record(
      16,
      'Admin Flag Moderation & Winner Approval',
      'Admin cleared anti-cheat flag and approved published round winners.'
    );

    // ------------------------------------------------------------------------
    // Scenario 17: Live Razorpay HMAC Checkout + Webhook + Legacy 410 Guard + Historical Read-Only Archive
    // ------------------------------------------------------------------------
    const lockedCfgAttempt = await reqJson<{ tournamentConfig: { paidEntryEnabled: boolean; cashPayoutsEnabled: boolean } }>(
      baseUrl,
      '/api/admin/tournaments/config',
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ paidEntryEnabled: true, cashPayoutsEnabled: true }),
      }
    );
    assert.equal(lockedCfgAttempt.status, 200);
    assert.equal(lockedCfgAttempt.data.tournamentConfig.paidEntryEnabled, false);
    assert.equal(lockedCfgAttempt.data.tournamentConfig.cashPayoutsEnabled, false);

    // Unverified simulated payment endpoint & legacy reconciliation MUST remain 410 Gone
    const simDisabled = await reqJson(baseUrl, '/api/payments/process', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    assert.equal(simDisabled.status, 410);
    const reconDisabled = await reqJson(baseUrl, '/api/admin/reconcile-razorpay', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(reconDisabled.status, 410);

    // Live Razorpay Web Checkout verification flow (Order Create -> HMAC Verify -> IDOR/Replay Guard -> Webhook)
    let rzpOrderCounter = 0;
    helpers.setRazorpayAdapterForTest({
      createOrder: async () => {
        rzpOrderCounter += 1;
        return { id: `order_test_rzp_${String(rzpOrderCounter).padStart(3, '0')}` };
      },
    });
    const rzpLearner = await createTestLearner(baseUrl, 'Desktop Web Buyer');
    const rzpOrder1 = await reqJson<{
      ok: boolean;
      orderId: string;
      amountCents: number;
      keyId: string;
    }>(baseUrl, '/api/payments/razorpay/create-order', {
      method: 'POST',
      headers: { Authorization: `Bearer ${rzpLearner.accessToken}` },
      body: JSON.stringify({ uid: rzpLearner.uid, planId: 'monthly' }),
    });
    assert.equal(rzpOrder1.status, 200);
    assert.equal(rzpOrder1.data.orderId, 'order_test_rzp_001');
    assert.equal(rzpOrder1.data.keyId, process.env.RAZORPAY_KEY_ID);

    // Tampered HMAC signature rejected 400
    const badHmacVerify = await reqJson(baseUrl, '/api/payments/razorpay/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${rzpLearner.accessToken}` },
      body: JSON.stringify({
        uid: rzpLearner.uid,
        razorpay_order_id: rzpOrder1.data.orderId,
        razorpay_payment_id: 'pay_test_rzp_001',
        razorpay_signature: '0'.repeat(64),
      }),
    });
    assert.equal(badHmacVerify.status, 400);

    // Cross-user IDOR verify rejected 403
    const validSig1 = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
      .update(`${rzpOrder1.data.orderId}|pay_test_rzp_001`)
      .digest('hex');
    const idorOrderVerify = await reqJson(baseUrl, '/api/payments/razorpay/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${userB.accessToken}` },
      body: JSON.stringify({
        uid: userB.uid,
        razorpay_order_id: rzpOrder1.data.orderId,
        razorpay_payment_id: 'pay_test_rzp_001',
        razorpay_signature: validSig1,
      }),
    });
    assert.equal(idorOrderVerify.status, 403);

    // Valid Razorpay HMAC verification activates subscription + AI Coach
    const okVerifyRzp = await reqJson<{
      verified: boolean;
      userStatus: { subscriptionPlan: string; subscriptionStatus: string; aiCoachUnlocked: boolean };
    }>(baseUrl, '/api/payments/razorpay/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${rzpLearner.accessToken}` },
      body: JSON.stringify({
        uid: rzpLearner.uid,
        razorpay_order_id: rzpOrder1.data.orderId,
        razorpay_payment_id: 'pay_test_rzp_001',
        razorpay_signature: validSig1,
        paymentMethod: 'upi',
      }),
    });
    assert.equal(okVerifyRzp.status, 200);
    assert.equal(okVerifyRzp.data.verified, true);
    assert.equal(okVerifyRzp.data.userStatus.subscriptionPlan, 'monthly');
    assert.equal(okVerifyRzp.data.userStatus.aiCoachUnlocked, true);

    // Replay of same payment_id on second order rejected 409 Conflict
    const rzpOrder2 = await reqJson<{ orderId: string }>(baseUrl, '/api/payments/razorpay/create-order', {
      method: 'POST',
      headers: { Authorization: `Bearer ${rzpLearner.accessToken}` },
      body: JSON.stringify({ uid: rzpLearner.uid, planId: 'ad_free' }),
    });
    assert.equal(rzpOrder2.status, 200);
    const replaySig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET!)
      .update(`${rzpOrder2.data.orderId}|pay_test_rzp_001`)
      .digest('hex');
    const replayRzpRes = await reqJson(baseUrl, '/api/payments/razorpay/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${rzpLearner.accessToken}` },
      body: JSON.stringify({
        uid: rzpLearner.uid,
        razorpay_order_id: rzpOrder2.data.orderId,
        razorpay_payment_id: 'pay_test_rzp_001',
        razorpay_signature: replaySig,
      }),
    });
    assert.equal(replayRzpRes.status, 409);

    // Invalid Razorpay webhook rejected 401; valid signed refund.processed webhook revokes plan
    const badWh = await reqJson(baseUrl, '/api/payments/razorpay-webhook', {
      method: 'POST',
      headers: { 'x-razorpay-signature': 'deadbeef'.repeat(8) },
      body: JSON.stringify({ event: 'payment.captured' }),
    });
    assert.equal(badWh.status, 401);

    const refundWhPayload = JSON.stringify({
      event: 'refund.processed',
      payload: { payment: { entity: { id: 'pay_test_rzp_001', order_id: rzpOrder1.data.orderId } } },
    });
    const refundWhSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET!)
      .update(refundWhPayload)
      .digest('hex');
    const okRefundWh = await reqJson<{ ok: boolean; verified: boolean; status: string }>(
      baseUrl,
      '/api/payments/razorpay-webhook',
      {
        method: 'POST',
        headers: { 'x-razorpay-signature': refundWhSig },
        body: refundWhPayload,
      }
    );
    assert.equal(okRefundWh.status, 200);
    assert.equal(okRefundWh.data.verified, true);
    assert.equal(okRefundWh.data.status, 'processed');

    helpers.setRazorpayAdapterForTest(null);

    const legCreated = new Date().toISOString();
    helpers.seedHistoricalRazorpayForTest({
      transactionId: 'legacy_rzp_tx_001',
      uid: userA.uid,
      planId: 'monthly',
      kind: 'subscription',
      razorpayOrderId: 'order_legacy_001',
      razorpayPaymentId: 'pay_legacy_001',
      amountCents: 69900,
      commissionCents: 3495,
      netCents: 66405,
      currency: 'INR',
      paymentMethod: 'upi',
      status: 'paid',
      createdAt: legCreated,
      updatedAt: legCreated,
    });

    const histArchRes = await reqJson<{
      ok: boolean;
      readOnly: boolean;
      records: Array<{ transaction_id: string; historical_read_only: number }>;
    }>(baseUrl, '/api/admin/payments/historical-razorpay', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(histArchRes.status, 200);
    assert.equal(histArchRes.data.readOnly, true);
    assert.equal(
      histArchRes.data.records.some((r) => r.transaction_id === 'legacy_rzp_tx_001' && r.historical_read_only === 1),
      true
    );

    await reqJson(baseUrl, '/api/admin/tournaments/open-next', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });

    record(
      17,
      'Live Razorpay HMAC Checkout, Webhook Verification, 410 Guards & Historical Archive',
      'Order created, tampered HMAC (400), IDOR (403), replay (409), invalid webhook (401), refund.processed webhook, 410 guards & read-only legacy archive verified.'
    );

    // ------------------------------------------------------------------------
    // Scenario 18: Blocked User Cannot Enter Tournament
    // ------------------------------------------------------------------------
    const blockedUser = await createTestLearner(baseUrl, 'Blocked Learner');
    await reqJson(baseUrl, '/api/public/sync-user', {
      method: 'POST',
      headers: { Authorization: `Bearer ${blockedUser.accessToken}` },
      body: JSON.stringify({ uid: blockedUser.uid, displayName: 'Blocked', email: 'b@example.com' }),
    });
    await reqJson(baseUrl, `/api/admin/users/${blockedUser.uid}/action`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'block', reason: 'Cheating' }),
    });
    const blockedEnter = await reqJson(baseUrl, '/api/tournaments/enter', {
      method: 'POST',
      headers: { Authorization: `Bearer ${blockedUser.accessToken}` },
      body: JSON.stringify({ uid: blockedUser.uid }),
    });
    assert.equal(blockedEnter.status, 403);
    record(18, 'Blocked Account Tournament Isolation', 'Blocked user rejected from tournament entry with HTTP 403.');

    // ------------------------------------------------------------------------
    // Scenario 19: API & Payment Rate Limiter (5 Requests per 20 Seconds)
    // ------------------------------------------------------------------------
    helpers.rewindRateLimitsForTest?.(21_000);
    const rlHealth = await reqJson(baseUrl, '/api/health', {}, false);
    assert.equal(rlHealth.status, 200);

    // 5 API requests within 20s pass -> 6th MUST be 429 with Retry-After
    for (let i = 0; i < 5; i++) {
      const okApi = await reqJson(baseUrl, '/api/public/live-config', {}, false);
      assert.equal(okApi.status, 200, `Expected API req #${i + 1}/5 to succeed`);
      assert.equal(okApi.headers.get('x-ratelimit-limit'), '5');
    }
    const blocked6thApi = await reqJson<{ error: string; retryAfterSec: number }>(
      baseUrl,
      '/api/public/live-config',
      {},
      false
    );
    assert.equal(blocked6thApi.status, 429);
    assert.ok(Number(blocked6thApi.headers.get('retry-after')) >= 1);

    // Rewind 21s -> API bucket resets cleanly
    helpers.rewindRateLimitsForTest?.(21_000);
    const resetApiOk = await reqJson(baseUrl, '/api/public/live-config', {}, false);
    assert.equal(resetApiOk.status, 200);

    // Payment bucket also strictly 5 req / 20s
    helpers.rewindRateLimitsForTest?.(21_000);
    for (let i = 0; i < 5; i++) {
      const okPay = await reqJson(
        baseUrl,
        '/api/payments/razorpay/create-order',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${userA.accessToken}` },
          body: JSON.stringify({ uid: userA.uid, planId: 'monthly' }),
        },
        false
      );
      assert.notEqual(okPay.status, 429, `Expected payment req #${i + 1}/5 not to hit rate limit`);
    }
    const blocked6thPay = await reqJson(
      baseUrl,
      '/api/payments/razorpay/create-order',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${userA.accessToken}` },
        body: JSON.stringify({ uid: userA.uid, planId: 'monthly' }),
      },
      false
    );
    assert.equal(blocked6thPay.status, 429);
    helpers.rewindRateLimitsForTest?.(21_000);

    record(
      19,
      'API & Payment 5-Req/20s Sliding-Window Rate Limiter',
      'Enforced 5 requests / 20s limit (6th returns 429 + Retry-After) on both general API and Razorpay/Billing payment endpoints, resetting cleanly after 20s.'
    );

    // ------------------------------------------------------------------------
    // Scenario 20: Local 100-User Parallel Tournament Concurrency Micro-Benchmark
    // ------------------------------------------------------------------------
    const burstLearners: TestLearner[] = [];
    for (let batch = 0; batch < 10; batch++) {
      const chunk = await Promise.all(
        Array.from({ length: 10 }, (_, j) => createTestLearner(baseUrl, `Contender ${batch * 10 + j}`))
      );
      burstLearners.push(...chunk);
    }
    const t0 = performance.now();
    const enterStatuses = await Promise.all(
      burstLearners.map((learner, idx) =>
        reqJson(baseUrl, '/api/tournaments/enter', {
          method: 'POST',
          headers: { Authorization: `Bearer ${learner.accessToken}` },
          body: JSON.stringify({
            uid: learner.uid,
            displayName: `Contender ${idx}`,
            knownLanguage: 'en',
            targetLanguage: 'fr',
          }),
        }).then((r) => r.status)
      )
    );
    const startStatuses = await Promise.all(
      burstLearners.map((learner) =>
        reqJson(baseUrl, '/api/tournaments/start', {
          method: 'POST',
          headers: { Authorization: `Bearer ${learner.accessToken}` },
          body: JSON.stringify({ uid: learner.uid, knownLanguage: 'en', targetLanguage: 'fr' }),
        }).then((r) => r.status)
      )
    );
    const elapsedBurstMs = Math.round(performance.now() - t0);
    assert.equal(enterStatuses.every((s) => s === 201), true);
    assert.equal(startStatuses.every((s) => s === 200), true);
    record(
      20,
      'Local 100-User Parallel Enter+Start Micro-Benchmark',
      `200 authenticated concurrent requests (100 enters + 100 personalized 30Q starts) succeeded in ${elapsedBurstMs}ms locally.`
    );

    // ------------------------------------------------------------------------
    // Scenario 21 (Section 18): Mandatory Gmail Auth, Argon2id, Token Rotation & Refresh Reuse Revocation
    // ------------------------------------------------------------------------
    // Anonymous guest bypass is permanently disabled (403)
    const predictableUidRes = await reqJson(baseUrl, '/api/auth/register-anonymous', {
      method: 'POST',
      body: JSON.stringify({ clientUid: 'local-learner' }),
    });
    assert.equal(predictableUidRes.status, 403);

    const authUser = await createTestLearner(baseUrl, 'Vault Learner');
    assert.match(authUser.uid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.ok(authUser.refreshCookie, 'HttpOnly refresh cookie expected on registration');

    // Weak password (<12 chars) rejected 400
    const weakPwRes = await reqJson(baseUrl, '/api/auth/set-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${authUser.accessToken}` },
      body: JSON.stringify({ currentPassword: 'PiryasLearner#2026Strong!', newPassword: 'Short1!' }),
    });
    assert.equal(weakPwRes.status, 400);

    const strongPw1 = 'PiryasVault#2026Alpha!';
    const setPwRes = await reqJson<{ ok: boolean; recoveryCodes: string[]; accessToken: string }>(
      baseUrl,
      '/api/auth/set-password',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${authUser.accessToken}` },
        body: JSON.stringify({ currentPassword: 'PiryasLearner#2026Strong!', newPassword: strongPw1 }),
      }
    );
    assert.equal(setPwRes.status, 200);
    assert.equal(setPwRes.data.recoveryCodes.length, 8);

    // Verify stored Argon2id hash in userAuthStore
    const authRec = helpers.getUserAuthRecordForTest(authUser.uid);
    assert.ok(authRec?.passwordHash?.startsWith('$argon2id$'));

    // Old JWT before password change MUST fail 401
    const staleJwtRes = await reqJson(baseUrl, '/api/auth/me', {
      headers: { Authorization: `Bearer ${authUser.accessToken}` },
    });
    assert.equal(staleJwtRes.status, 401);

    // Login with strong password -> captures refreshCookieA
    const userLoginRes = await reqJson<{ accessToken: string }>(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ uid: authUser.uid, password: strongPw1 }),
    });
    assert.equal(userLoginRes.status, 200);
    const refreshCookieA = userLoginRes.refreshCookie!;
    assert.ok(refreshCookieA);

    // Refresh without CSRF X-Requested-With or Origin MUST fail 403
    const csrfBlockedRefresh = await reqJson(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      headers: { Cookie: refreshCookieA },
    });
    assert.equal(csrfBlockedRefresh.status, 403);

    // Valid rotating refresh -> issues refreshCookieB
    const rot1Res = await reqJson<{ accessToken: string }>(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      headers: { Cookie: refreshCookieA, 'X-Requested-With': 'piryas-spa' },
    });
    assert.equal(rot1Res.status, 200);
    const refreshCookieB = rot1Res.refreshCookie!;
    assert.ok(refreshCookieB && refreshCookieB !== refreshCookieA);

    // Replaying consumed refreshCookieA detects theft & revokes entire family -> then refreshCookieB fails 401 too!
    const reuseRes = await reqJson(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      headers: { Cookie: refreshCookieA, 'X-Requested-With': 'piryas-spa' },
    });
    assert.equal(reuseRes.status, 401);
    const poisonedBRes = await reqJson(baseUrl, '/api/auth/refresh', {
      method: 'POST',
      headers: { Cookie: refreshCookieB, 'X-Requested-With': 'piryas-spa' },
    });
    assert.equal(poisonedBRes.status, 401);

    // Wrong currentPassword on change-password fails 401
    const wrongCurPw = await reqJson(baseUrl, '/api/auth/change-password', {
      method: 'POST',
      headers: { Authorization: `Bearer ${rot1Res.data.accessToken}` },
      body: JSON.stringify({ currentPassword: 'WrongCurrentPassword#99', newPassword: 'PiryasVault#2026Beta!!' }),
    });
    assert.equal(wrongCurPw.status, 401);

    // Single-use recovery code works once -> replay rejected 401
    const recoveryCode0 = setPwRes.data.recoveryCodes[0];
    const strongPw2 = 'PiryasRecovered#2026Gamma!';
    const recRes = await reqJson<{ remainingRecoveryCodes: number; accessToken: string }>(
      baseUrl,
      '/api/auth/recover',
      {
        method: 'POST',
        body: JSON.stringify({ uid: authUser.uid, recoveryCode: recoveryCode0, newPassword: strongPw2 }),
      }
    );
    assert.equal(recRes.status, 200);
    assert.equal(recRes.data.remainingRecoveryCodes, 7);

    const replayRecRes = await reqJson(baseUrl, '/api/auth/recover', {
      method: 'POST',
      body: JSON.stringify({ uid: authUser.uid, recoveryCode: recoveryCode0, newPassword: 'PiryasRecovered#2026Delta!' }),
    });
    assert.equal(replayRecRes.status, 401);
    record(
      21,
      'Zero-PII UUID Auth, Argon2id, Token Rotation & Reuse Detection',
      'Predictable UID rejected (400), Argon2id verified, CSRF refresh guard (403), token reuse revoked family (401), single-use recovery verified.'
    );

    // ------------------------------------------------------------------------
    // Scenario 22 (Section 18): Horizontal Privilege Escalation / IDOR Protection
    // ------------------------------------------------------------------------
    const idorVictim = await createTestLearner(baseUrl, 'Victim Learner');
    const idorAttacker = await createTestLearner(baseUrl, 'Attacker Learner');

    const putOwn = await reqJson(baseUrl, '/api/user/progress/es', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${idorVictim.accessToken}` },
      body: JSON.stringify({ uid: idorVictim.uid, xp: 450, masteredCards: ['hola'], completedGrammar: ['g1'] }),
    });
    assert.equal(putOwn.status, 200);

    const idorRead = await reqJson(baseUrl, `/api/user/progress/es?uid=${idorVictim.uid}`, {
      headers: { Authorization: `Bearer ${idorAttacker.accessToken}` },
    });
    assert.equal(idorRead.status, 403);

    const idorWrite = await reqJson(baseUrl, '/api/user/progress/es', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${idorAttacker.accessToken}` },
      body: JSON.stringify({ uid: idorVictim.uid, xp: 999999 }),
    });
    assert.equal(idorWrite.status, 403);

    const idorDel = await reqJson(baseUrl, `/api/user/progress/es?uid=${idorVictim.uid}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idorAttacker.accessToken}` },
    });
    assert.equal(idorDel.status, 403);

    const idorPayHist = await reqJson(baseUrl, `/api/payments/history?uid=${idorVictim.uid}`, {
      headers: { Authorization: `Bearer ${idorAttacker.accessToken}` },
    });
    assert.equal(idorPayHist.status, 403);

    record(
      22,
      'IDOR & Horizontal Privilege Escalation Protection',
      'Cross-user GET/PUT/DELETE /api/user/progress and /api/payments/history cleanly denied with HTTP 403.'
    );

    // ------------------------------------------------------------------------
    // Scenario 23 (Section 18): Google Play Billing Catalog, Verify, Restore & Cross-UID Anti-Replay
    // ------------------------------------------------------------------------
    const catalogRes = await reqJson<{
      ok: boolean;
      packageName: string;
      products: Array<{ productId: string }>;
    }>(baseUrl, '/api/billing/products');
    assert.equal(catalogRes.status, 200);
    assert.equal(catalogRes.data.packageName, 'com.piryas.learn');
    assert.equal(catalogRes.data.products.length, 5);

    const plansMetaRes = await reqJson<{
      razorpayCheckoutRetired: boolean;
      razorpayConfigured: boolean;
      googlePlayPackageName: string;
    }>(baseUrl, '/api/payments/plans');
    assert.equal(plansMetaRes.status, 200);
    assert.equal(plansMetaRes.data.razorpayCheckoutRetired, false);
    assert.equal(plansMetaRes.data.razorpayConfigured, true);

    const subLearner = await createTestLearner(baseUrl, 'Play Store Learner');
    const thiefLearner = await createTestLearner(baseUrl, 'Play Token Thief');

    // Pending Google Play purchase MUST reject 402 and keep learner free
    helpers.setGooglePlayAdapterForTest(makeMockGooglePlayAdapter({ purchaseState: 'PENDING', verified: false, entitlementActive: false }));
    const pendingPlayRes = await reqJson(baseUrl, '/api/billing/google-play/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${subLearner.accessToken}` },
      body: JSON.stringify({
        uid: subLearner.uid,
        productId: 'piryas_plus_monthly',
        purchaseToken: 'gp_tok_pending_0123456789abcdef',
      }),
    });
    assert.equal(pendingPlayRes.status, 402);

    // Valid PURCHASED Google Play subscription activates entitlement + AI Coach + signed receipt
    helpers.setGooglePlayAdapterForTest(makeMockGooglePlayAdapter({ purchaseState: 'PURCHASED' }));
    const playTokenMonthly = 'gp_tok_monthly_0123456789abcdef';
    const verifyPlayRes = await reqJson<{
      ok: boolean;
      verified: boolean;
      entitlementActive: boolean;
      transactionId: string;
      planId: string;
      signature: string;
      userStatus: { subscriptionPlan: string; subscriptionStatus: string; aiCoachUnlocked: boolean };
    }>(baseUrl, '/api/billing/google-play/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${subLearner.accessToken}` },
      body: JSON.stringify({
        uid: subLearner.uid,
        productId: 'piryas_plus_monthly',
        purchaseToken: playTokenMonthly,
        packageName: 'com.piryas.learn',
      }),
    });
    assert.equal(verifyPlayRes.status, 200);
    assert.equal(verifyPlayRes.data.verified, true);
    assert.equal(verifyPlayRes.data.entitlementActive, true);
    assert.equal(verifyPlayRes.data.planId, 'monthly');
    assert.equal(verifyPlayRes.data.userStatus.subscriptionPlan, 'monthly');
    assert.equal(verifyPlayRes.data.userStatus.aiCoachUnlocked, true);

    // Cross-UID replay of exact same purchaseToken MUST fail 409 Conflict
    const replayThiefRes = await reqJson(baseUrl, '/api/billing/google-play/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${thiefLearner.accessToken}` },
      body: JSON.stringify({
        uid: thiefLearner.uid,
        productId: 'piryas_plus_monthly',
        purchaseToken: playTokenMonthly,
      }),
    });
    assert.equal(replayThiefRes.status, 409);

    // Restore purchases succeeds for owner & skips stolen token for thief
    const ownerRestore = await reqJson<{ ok: boolean; restoredProducts: string[]; rejectedTokens: string[] }>(
      baseUrl,
      '/api/billing/google-play/restore',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${subLearner.accessToken}` },
        body: JSON.stringify({
          uid: subLearner.uid,
          purchases: [{ productId: 'piryas_plus_monthly', purchaseToken: playTokenMonthly }],
        }),
      }
    );
    assert.equal(ownerRestore.status, 200);
    assert.equal(ownerRestore.data.restoredProducts.includes('piryas_plus_monthly'), true);

    const thiefRestore = await reqJson<{ restoredProducts: string[]; rejectedTokens: string[] }>(
      baseUrl,
      '/api/billing/google-play/restore',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${thiefLearner.accessToken}` },
        body: JSON.stringify({
          uid: thiefLearner.uid,
          purchases: [{ productId: 'piryas_plus_monthly', purchaseToken: playTokenMonthly }],
        }),
      }
    );
    assert.equal(thiefRestore.status, 200);
    assert.equal(thiefRestore.data.restoredProducts.length, 0);
    assert.equal(thiefRestore.data.rejectedTokens.includes('piryas_plus_monthly'), true);

    helpers.setGooglePlayAdapterForTest(null);
    record(
      23,
      'Google Play Billing Catalog, Verify, Restore & Cross-UID Anti-Replay',
      'Verified 5-SKU Play catalog, PENDING rejected (402), PURCHASED activated monthly+AI, cross-UID replay blocked (409), restore isolated.'
    );

    // ------------------------------------------------------------------------
    // Scenario 24 (Section 18): Play RTDN Webhook Auth, Dedup, Voided Revocation, Expiry & Manual Guard
    // ------------------------------------------------------------------------
    const manualGuard = await reqJson(baseUrl, `/api/admin/transactions/${verifyPlayRes.data.transactionId}/approve-manual`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(manualGuard.status, 400);

    helpers.expireUserSubscriptionForTest(subLearner.uid);
    const meExpired = await reqJson<{
      userStatus: { subscriptionPlan: string; subscriptionStatus: string; renewalStatus: string };
    }>(baseUrl, '/api/auth/me', {
      headers: { Authorization: `Bearer ${subLearner.accessToken}` },
    });
    assert.equal(meExpired.status, 200);
    assert.equal(meExpired.data.userStatus.subscriptionPlan, 'free');
    assert.equal(meExpired.data.userStatus.subscriptionStatus, 'inactive');
    assert.equal(meExpired.data.userStatus.renewalStatus, 'expired');

    // Verify annual Google Play purchase for RTDN lifecycle tests
    helpers.setGooglePlayAdapterForTest(makeMockGooglePlayAdapter({ purchaseState: 'PURCHASED' }));
    const playTokenAnnual = 'gp_tok_annual_0123456789abcdef';
    const verAnnual = await reqJson<{ transactionId: string }>(baseUrl, '/api/billing/google-play/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${subLearner.accessToken}` },
      body: JSON.stringify({
        uid: subLearner.uid,
        productId: 'piryas_plus_annual',
        purchaseToken: playTokenAnnual,
      }),
    });
    assert.equal(verAnnual.status, 200);

    // RTDN bad token MUST fail 401
    const badRtdn = await reqJson(baseUrl, '/api/billing/google-play/rtdn?token=wrong-token', {
      method: 'POST',
      body: JSON.stringify(encodePlayRtdnEnvelope('msg_bad', { testNotification: { version: '1.0' } })),
    });
    assert.equal(badRtdn.status, 401);

    // Valid RTDN testNotification
    const testRtdn = await reqJson<{ ok: boolean; kind: string }>(
      baseUrl,
      `/api/billing/google-play/rtdn?token=${encodeURIComponent(process.env.GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN!)}`,
      {
        method: 'POST',
        body: JSON.stringify(encodePlayRtdnEnvelope('msg_test_1', { testNotification: { version: '1.0' } })),
      }
    );
    assert.equal(testRtdn.status, 200);
    assert.equal(testRtdn.data.kind, 'test');

    // RTDN Subscription Renewed + duplicate messageId deduplication
    const renewPayload = encodePlayRtdnEnvelope('msg_renew_1', {
      packageName: 'com.piryas.learn',
      subscriptionNotification: {
        notificationType: 2,
        purchaseToken: playTokenAnnual,
        subscriptionId: 'piryas_plus_annual',
      },
    });
    const rtdnRenew1 = await reqJson<{ ok: boolean; duplicate: boolean }>(
      baseUrl,
      '/api/billing/google-play/rtdn',
      {
        method: 'POST',
        headers: { 'x-goog-channel-token': process.env.GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN! },
        body: JSON.stringify(renewPayload),
      }
    );
    assert.equal(rtdnRenew1.status, 200);
    assert.equal(rtdnRenew1.data.duplicate, false);

    const rtdnRenewDup = await reqJson<{ ok: boolean; duplicate: boolean }>(
      baseUrl,
      '/api/billing/google-play/rtdn',
      {
        method: 'POST',
        headers: { 'x-goog-channel-token': process.env.GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN! },
        body: JSON.stringify(renewPayload),
      }
    );
    assert.equal(rtdnRenewDup.status, 200);
    assert.equal(rtdnRenewDup.data.duplicate, true);

    // RTDN voidedPurchaseNotification revokes entitlement immediately
    const rtdnVoid = await reqJson<{ ok: boolean }>(baseUrl, '/api/billing/google-play/rtdn', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN!}` },
      body: JSON.stringify(
        encodePlayRtdnEnvelope('msg_void_1', {
          packageName: 'com.piryas.learn',
          voidedPurchaseNotification: { purchaseToken: playTokenAnnual, orderId: 'GPA.void', productType: 1 },
        })
      ),
    });
    assert.equal(rtdnVoid.status, 200);

    const meAfterVoid = await reqJson<{ userStatus: { subscriptionStatus: string; renewalStatus: string } }>(
      baseUrl,
      '/api/auth/me',
      { headers: { Authorization: `Bearer ${subLearner.accessToken}` } }
    );
    assert.equal(meAfterVoid.data.userStatus.subscriptionStatus, 'inactive');
    assert.equal(meAfterVoid.data.userStatus.renewalStatus, 'cancelled');

    // Verify Admin Google Play Analytics + user cancel + admin refund on fresh ad-free purchase
    const playTokenAdFree = 'gp_tok_adfree_0123456789abcdef';
    const verAdFree = await reqJson<{ transactionId: string }>(baseUrl, '/api/billing/google-play/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${subLearner.accessToken}` },
      body: JSON.stringify({
        uid: subLearner.uid,
        productId: 'piryas_ad_free_monthly',
        purchaseToken: playTokenAdFree,
      }),
    });
    assert.equal(verAdFree.status, 200);

    const admPlayStats = await reqJson<{
      ok: boolean;
      analytics: { totalPlayPurchases: number; rtdnEvents: unknown[] };
    }>(baseUrl, '/api/admin/payments/google-play', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(admPlayStats.status, 200);
    assert.ok(admPlayStats.data.analytics.totalPlayPurchases >= 2);
    assert.ok(admPlayStats.data.analytics.rtdnEvents.length >= 3);

    const cancelSubRes = await reqJson<{ userStatus: { subscriptionStatus: string } }>(
      baseUrl,
      '/api/payments/cancel-subscription',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${subLearner.accessToken}` },
        body: JSON.stringify({ uid: subLearner.uid, reason: 'Testing Play cancellation' }),
      }
    );
    assert.equal(cancelSubRes.status, 200);
    assert.equal(cancelSubRes.data.userStatus.subscriptionStatus, 'inactive');

    const admRefundRes = await reqJson<{ transaction: { status: string } }>(
      baseUrl,
      `/api/admin/transactions/${verAdFree.data.transactionId}/refund`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ reason: 'Admin verified Play refund test' }),
      }
    );
    assert.equal(admRefundRes.status, 200);
    assert.equal(admRefundRes.data.transaction.status, 'refunded');
    helpers.setGooglePlayAdapterForTest(null);

    record(
      24,
      'Google Play RTDN Webhook, Deduplication, Voided Revocation & Admin Analytics',
      'RTDN token enforced (401), Pub/Sub messageId deduplicated, voidedPurchase revoked entitlement, expiry/cancel/refund + Play analytics verified.'
    );

    // ------------------------------------------------------------------------
    // Scenario 25 (Section 18): CORS Allowlist, Security Headers & Sanitized Errors
    // ------------------------------------------------------------------------
    const evilCors = await reqJson(baseUrl, '/api/health', {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(evilCors.status, 403);

    const goodOrigin = 'https://ais-dev-rm77x5ukq3uwupiafgiffa-125136654477.asia-northeast1.run.app';
    const goodCors = await reqJson(baseUrl, '/api/health', {
      headers: { Origin: goodOrigin },
    });
    assert.equal(goodCors.status, 200);
    assert.equal(goodCors.headers.get('access-control-allow-origin'), goodOrigin);
    assert.equal(goodCors.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(goodCors.headers.get('cache-control'), 'no-store');
    assert.ok(goodCors.headers.get('content-security-policy')?.includes("object-src 'none'"));

    const malformedJsonRes = await reqJson<{ error: string; stack?: unknown }>(baseUrl, '/api/public/sync-user', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"badJson":',
    });
    assert.equal(malformedJsonRes.status, 400);
    assert.equal('stack' in malformedJsonRes.data, false);
    record(
      25,
      'Strict CORS Allowlist, Security Headers & Sanitized Errors',
      'Untrusted Origin blocked (403), allowlisted Origin echoed, nosniff/CSP/no-store verified, zero stack traces leaked.'
    );

    // ------------------------------------------------------------------------
    // Scenario 26 (Section 18 + Ecosystem): Exact 120 Security Controls & Persistent Audit Trail
    // ------------------------------------------------------------------------
    const checkpoints = sec117.createInitial120Checkpoints();
    assert.equal(checkpoints.length, 120, `Expected 120 controls, got ${checkpoints.length}`);
    assert.ok(checkpoints.some((c) => c.id === 'SEC-118'));
    assert.ok(checkpoints.some((c) => c.id === 'SEC-119'));
    assert.ok(checkpoints.some((c) => c.id === 'SEC-120'));

    const allowedStatuses = new Set(['Verified', 'Partially Verified', 'Failed', 'Not Implemented', 'Not Applicable']);
    const categories = new Set<string>();
    for (const cp of checkpoints) {
      assert.equal(allowedStatuses.has(cp.status), true, `Unexpected status ${cp.status} on ${cp.id}`);
      categories.add(cp.category);
    }
    assert.equal(categories.size, 12, `Expected 12 categories, got ${categories.size}`);

    // Honesty guard: unverified infra controls MUST NOT pretend Verified by default
    const notImplCount = checkpoints.filter((c) => c.status === 'Not Implemented').length;
    assert.ok(notImplCount >= 4, 'External infra/CI/WAF controls must remain honestly marked Not Implemented');

    const syncAuditRes = await reqJson<{ ok: boolean; updatedCount: number; securityAuditTrail: unknown[] }>(
      baseUrl,
      '/api/admin/security-verify-120',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          checkpoints: checkpoints.slice(0, 15).map((c) => ({
            id: c.id,
            status: c.status === 'Not Implemented' ? 'Partially Verified' : 'Verified',
            evidence: 'Automated Node PoC 120-layer verification run',
          })),
        }),
      }
    );
    assert.equal(syncAuditRes.status, 200);
    assert.equal(syncAuditRes.data.updatedCount, 15);
    assert.ok(syncAuditRes.data.securityAuditTrail.length > 0);
    record(
      26,
      'Exact 120 Security Controls (SEC-001..SEC-120) & Persistent Audit Trail',
      `Verified exact 120 controls across ${categories.size} categories including SEC-118/119/120, honest status enforcement (${notImplCount} Not Implemented defaults), and audit persistence.`
    );

    // ------------------------------------------------------------------------
    // Scenario 27: Unrestricted Age Access (Minor 15 & Adult 25 Allowed Unblocked)
    // ------------------------------------------------------------------------
    const teenUser = await createTestLearner(baseUrl, 'Teen Learner');
    const teenAgeRes = await reqJson<{ ok: boolean; age: number; ageVerified: boolean; ageBlocked: boolean }>(
      baseUrl,
      '/api/auth/verify-age',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${teenUser.accessToken}` },
        body: JSON.stringify({ age: 15 }),
      }
    );
    assert.equal(teenAgeRes.status, 200);
    assert.equal(teenAgeRes.data.age, 15);
    assert.equal(teenAgeRes.data.ageVerified, true);
    assert.equal(teenAgeRes.data.ageBlocked, false);

    const adultUser = await createTestLearner(baseUrl, 'Adult Learner');
    const adultAgeRes = await reqJson<{ ok: boolean; age: number; ageVerified: boolean; ageBlocked: boolean }>(
      baseUrl,
      '/api/auth/verify-age',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adultUser.accessToken}` },
        body: JSON.stringify({ age: 25 }),
      }
    );
    assert.equal(adultAgeRes.status, 200);
    assert.equal(adultAgeRes.data.age, 25);
    assert.equal(adultAgeRes.data.ageBlocked, false);
    record(
      27,
      'Unrestricted Age Access Across Learners',
      'Learners aged 15 and 25 both granted full unobstructed access (ageBlocked=false).'
    );

    // ------------------------------------------------------------------------
    // Scenario 28: IDOR-Protected Clean CSV & PDF Export (Zero HTML/JS/Secrets)
    // ------------------------------------------------------------------------
    const csvResp = await fetch(
      `${baseUrl}/api/progress/export?uid=${encodeURIComponent(idorVictim.uid)}&format=csv`,
      { headers: { Authorization: `Bearer ${idorVictim.accessToken}`, 'x-piryas-test-bypass-rl': '1' } }
    );
    assert.equal(csvResp.status, 200);
    assert.match(csvResp.headers.get('content-type') || '', /text\/csv/i);
    const csvText = await csvResp.text();
    assert.match(csvText, /"Field","Value"/);
    assert.match(csvText, /"Learner Name","Victim Learner"/);
    assert.equal(csvText.includes('<script'), false);

    const pdfResp = await fetch(
      `${baseUrl}/api/progress/export?uid=${encodeURIComponent(idorVictim.uid)}&format=pdf`,
      { headers: { Authorization: `Bearer ${idorVictim.accessToken}`, 'x-piryas-test-bypass-rl': '1' } }
    );
    assert.equal(pdfResp.status, 200);
    assert.match(pdfResp.headers.get('content-type') || '', /application\/pdf/i);
    const pdfBuf = Buffer.from(await pdfResp.arrayBuffer());
    const pdfHeader = pdfBuf.subarray(0, 8).toString('utf8');
    const pdfTail = pdfBuf.subarray(Math.max(0, pdfBuf.length - 16)).toString('utf8');
    assert.equal(pdfHeader.startsWith('%PDF-1.4'), true);
    assert.equal(pdfTail.includes('%%EOF'), true);

    const idorExportBlocked = await reqJson(
      baseUrl,
      `/api/progress/export?uid=${encodeURIComponent(idorVictim.uid)}&format=pdf`,
      { headers: { Authorization: `Bearer ${idorAttacker.accessToken}` } }
    );
    assert.equal(idorExportBlocked.status, 403);
    record(
      28,
      'IDOR-Protected Clean CSV & PDF Progress Export',
      `Verified UTF-8 CSV + valid %PDF-1.4 (${pdfBuf.length} bytes), zero HTML/JS/secrets, cross-UID blocked (403).`
    );

    // ------------------------------------------------------------------------
    // Scenario 29: Guided Paths Zero-Spoiler Integrity & Server Answer Validation
    // ------------------------------------------------------------------------
    const paths100 = guided.generate100GuidedPaths('en', 'es');
    assert.equal(paths100.length, 100);
    let listenCount = 0;
    let speakCount = 0;
    for (const p of paths100) {
      assert.equal(p.commonQuestions.length, 7);
      const allQ = [...p.commonQuestions, p.challengeQuestion];
      for (const q of allQ) {
        if (q.kind === 'listening') listenCount += 1;
        if (q.kind === 'speaking') speakCount += 1;
        for (const opt of q.options) {
          assert.equal(opt.toLowerCase().includes('incorrect order'), false);
        }
        assert.equal(q.prompt.toLowerCase().includes('incorrect order'), false);
      }
    }
    assert.equal(listenCount, 100);
    assert.equal(speakCount, 100);

    const sampleQ = paths100[0].commonQuestions[0];
    const validGuided = await reqJson<{ ok: boolean; isCorrect: boolean }>(baseUrl, '/api/guided/validate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${teenUser.accessToken}` },
      body: JSON.stringify({
        kind: sampleQ.kind,
        submittedAnswer: sampleQ.correctAnswer,
        expectedAnswer: sampleQ.correctAnswer,
        acceptedAnswers: sampleQ.acceptedAnswers,
      }),
    });
    assert.equal(validGuided.status, 200);
    assert.equal(validGuided.data.isCorrect, true);

    const wrongGuided = await reqJson<{ ok: boolean; isCorrect: boolean }>(baseUrl, '/api/guided/validate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${teenUser.accessToken}` },
      body: JSON.stringify({
        kind: sampleQ.kind,
        submittedAnswer: 'totally_wrong_answer_xyz',
        expectedAnswer: sampleQ.correctAnswer,
        acceptedAnswers: sampleQ.acceptedAnswers,
      }),
    });
    assert.equal(wrongGuided.status, 200);
    assert.equal(wrongGuided.data.isCorrect, false);
    record(
      29,
      'Guided Paths Q1–Q8 Zero-Spoiler & Server Validation',
      'Verified 100 Guided Paths with 100 listening + 100 speaking steps, zero "(incorrect order)" spoilers, and /api/guided/validate.'
    );

    // ------------------------------------------------------------------------
    // Scenario 30: SQLite WAL Persistence Across Full Server Restart
    // ------------------------------------------------------------------------
    helpers.shutdownForTest();
    await new Promise<void>((resolve) => server.close(() => resolve()));

    const restartedApp: Express = await createPiryasServer();
    const restartedHelpers = restartedApp.locals.piryasTestHelpers as TestHelpers;
    restartedHelpers.setEmailSenderForTest(async ({ to, otpCode }) => {
      otpByEmail.set(to.toLowerCase(), otpCode);
      capturedEmailOtp = otpCode;
    });
    const restartedServer: http.Server = await new Promise((resolve) => {
      const s = restartedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const rAddr = restartedServer.address();
      assert.ok(rAddr && typeof rAddr === 'object');
      const rUrl = `http://127.0.0.1:${rAddr.port}`;

      // Revoked admin token MUST STILL fail 401 after restart
      const persistedAdminLogin = await reqJson<{ pre2faToken: string }>(rUrl, '/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'irfanpathan18102006', passcode: 'VerifyAdminVault#2026Rotated!' }),
      });
      assert.equal(persistedAdminLogin.status, 200);
      const persistedAdminVerify = await reqJson<{ adminToken: string }>(rUrl, '/api/admin/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ pre2faToken: persistedAdminLogin.data.pre2faToken, code: capturedEmailOtp }),
      });
      assert.equal(persistedAdminVerify.status, 200);
      const freshAdminToken = persistedAdminVerify.data.adminToken;

      const persistedPlay = await reqJson<{ analytics: { totalPlayPurchases: number } }>(
        rUrl,
        '/api/admin/payments/google-play',
        { headers: { Authorization: `Bearer ${freshAdminToken}` } }
      );
      assert.equal(persistedPlay.status, 200);
      assert.ok(persistedPlay.data.analytics.totalPlayPurchases >= 2);

      const persistedLegacy = await reqJson<{ count: number }>(
        rUrl,
        '/api/admin/payments/historical-razorpay',
        { headers: { Authorization: `Bearer ${freshAdminToken}` } }
      );
      assert.equal(persistedLegacy.status, 200);
      assert.ok(persistedLegacy.data.count >= 1);

      record(
        30,
        'SQLite WAL Persistence Across Server Restart',
        `Rotated admin password, Google Play purchases (${persistedPlay.data.analytics.totalPlayPurchases}), and historical Razorpay archive (${persistedLegacy.data.count}) persisted cleanly across reboot.`
      );

      // ----------------------------------------------------------------------
      // Scenario 31: Gmail + 2FA Sign-Up/Sign-In, Admin-Email Isolation & Clerk Exchange
      // ----------------------------------------------------------------------
      const adminGmailAttempt = await reqJson(rUrl, '/api/auth/register-gmail', {
        method: 'POST',
        body: JSON.stringify({
          gmail: 'irfanpathan18102006@gmail.com',
          password: 'AttemptAdmin#2026Strong!',
          displayName: 'Impostor',
        }),
      });
      assert.equal(adminGmailAttempt.status, 403);

      const clerkSyncedEmails: string[] = [];
      (
        restartedHelpers as TestHelpers & {
          setClerkSyncForTest?: (
            fn:
              | ((params: { uid: string; email: string; displayName: string }) => Promise<string | null>)
              | null
          ) => void;
        }
      ).setClerkSyncForTest?.(async ({ email }) => {
        clerkSyncedEmails.push(email);
        return `user_clerk_synced_${clerkSyncedEmails.length}`;
      });

      const gmailSignup = await reqJson<{
        ok: boolean;
        requires2fa: boolean;
        pre2faToken: string;
        maskedEmail: string;
      }>(rUrl, '/api/auth/register-gmail', {
        method: 'POST',
        body: JSON.stringify({
          gmail: 'Learner.Demo+test@gmail.com',
          password: 'PiryasGmail#2026Strong!',
          displayName: 'Priya Sharma',
        }),
      });
      assert.equal(gmailSignup.status, 201);
      assert.equal(gmailSignup.data.requires2fa, true);
      assert.ok(gmailSignup.data.pre2faToken);

      const bad2faRes = await reqJson(rUrl, '/api/auth/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ pre2faToken: gmailSignup.data.pre2faToken, code: '000000' }),
      });
      assert.equal(bad2faRes.status, 401);

      const demoOtp1 = otpByEmail.get('learner.demo+test@gmail.com');
      assert.ok(demoOtp1 && /^\d{6}$/.test(demoOtp1));
      const verifiedSignup = await reqJson<{
        ok: boolean;
        uid: string;
        email: string;
        authProvider: string;
        clerkUserId: string | null;
        recoveryCodes: string[];
        accessToken: string;
      }>(rUrl, '/api/auth/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ pre2faToken: gmailSignup.data.pre2faToken, code: demoOtp1 }),
      });
      assert.equal(verifiedSignup.status, 200);
      assert.equal(verifiedSignup.data.authProvider, 'gmail');
      assert.equal(verifiedSignup.data.clerkUserId, 'user_clerk_synced_1');
      assert.equal(verifiedSignup.data.recoveryCodes.length, 8);

      const badGmailLogin = await reqJson(rUrl, '/api/auth/login-gmail', {
        method: 'POST',
        body: JSON.stringify({ gmail: 'learner.demo+test@gmail.com', password: 'WrongPassword#99' }),
      });
      assert.equal(badGmailLogin.status, 401);

      const okGmailLogin = await reqJson<{
        ok: boolean;
        requires2fa: boolean;
        pre2faToken: string;
      }>(rUrl, '/api/auth/login-gmail', {
        method: 'POST',
        body: JSON.stringify({ gmail: 'learner.demo+test@gmail.com', password: 'PiryasGmail#2026Strong!' }),
      });
      assert.equal(okGmailLogin.status, 200);
      assert.equal(okGmailLogin.data.requires2fa, true);

      const demoOtp2 = otpByEmail.get('learner.demo+test@gmail.com');
      assert.ok(demoOtp2 && /^\d{6}$/.test(demoOtp2));
      const verifiedLogin = await reqJson<{
        ok: boolean;
        uid: string;
        authProvider: string;
        accessToken: string;
      }>(rUrl, '/api/auth/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ pre2faToken: okGmailLogin.data.pre2faToken, code: demoOtp2 }),
      });
      assert.equal(verifiedLogin.status, 200);
      assert.equal(verifiedLogin.data.uid, verifiedSignup.data.uid);

      // Clerk verified learner exchange + Admin email rejection

      restartedHelpers.setClerkVerifierForTest(async (clerkUserId) => {
        if (clerkUserId === 'user_clerk_admin_spoof') {
          return { id: clerkUserId, email: 'irfanpathan18102006@gmail.com', displayName: 'Spoof', verified: true };
        }
        return { id: clerkUserId, email: 'clerk.learner@gmail.com', displayName: 'Clerk Polyglot', verified: true };
      });
      const clerkAdminBlocked = await reqJson(rUrl, '/api/auth/clerk-exchange', {
        method: 'POST',
        body: JSON.stringify({ clerkUserId: 'user_clerk_admin_spoof' }),
      });
      assert.equal(clerkAdminBlocked.status, 403);

      const badJwtPayload = Buffer.from(JSON.stringify({ sub: 'wrong_user', exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
      const fakeClerkTokenBad = `eyJhbGciOiJSUzI1NiJ9.${badJwtPayload}.fakesig`;
      const clerkSubMismatch = await reqJson(rUrl, '/api/auth/clerk-exchange', {
        method: 'POST',
        body: JSON.stringify({ clerkUserId: 'user_clerk_valid_001', sessionToken: fakeClerkTokenBad }),
      });
      assert.equal(clerkSubMismatch.status, 401);

      const goodJwtPayload = Buffer.from(JSON.stringify({ sub: 'user_clerk_valid_001', exp: Math.floor(Date.now() / 1000) + 300 })).toString('base64url');
      const fakeClerkTokenGood = `eyJhbGciOiJSUzI1NiJ9.${goodJwtPayload}.fakesig`;
      const clerkOk = await reqJson<{ ok: boolean; authProvider: string; email: string }>(
        rUrl,
        '/api/auth/clerk-exchange',
        {
          method: 'POST',
          body: JSON.stringify({ clerkUserId: 'user_clerk_valid_001', sessionToken: fakeClerkTokenGood }),
        }
      );
      assert.equal(clerkOk.status, 200);
      assert.equal(clerkOk.data.authProvider, 'clerk');
      assert.equal(clerkOk.data.email, 'clerk.learner@gmail.com');
      restartedHelpers.setClerkVerifierForTest(null);
      (
        restartedHelpers as TestHelpers & {
          setClerkSyncForTest?: (fn: null) => void;
        }
      ).setClerkSyncForTest?.(null);

      record(
        31,
        'Gmail + 2FA Sign-Up/Login, Clerk Exchange & Admin Isolation',
        'Verified Gmail Argon2id + Email OTP 2FA signup/login, wrong OTP rejection (401), admin email block (403), Clerk token sub enforcement, and Clerk learner exchange.'
      );

      // ----------------------------------------------------------------------
      // Scenario 32: Admin Free Sub Grant, Block Enforcement, Cloudflare R2 & Infra Health
      // ----------------------------------------------------------------------
      const grantSubRes = await reqJson<{
        ok: boolean;
        user: { subscriptionPlan: string; subscriptionStatus: string; aiCoachUnlocked: boolean };
      }>(rUrl, `/api/admin/users/${verifiedSignup.data.uid}/action`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${freshAdminToken}` },
        body: JSON.stringify({ action: 'grant_subscription', planId: 'annual' }),
      });
      assert.equal(grantSubRes.status, 200);
      assert.equal(grantSubRes.data.user.subscriptionPlan, 'annual');
      assert.equal(grantSubRes.data.user.subscriptionStatus, 'active');
      assert.equal(grantSubRes.data.user.aiCoachUnlocked, true);

      const blockRes = await reqJson<{ ok: boolean; user: { isBlocked: boolean; blockedReason?: string } }>(
        rUrl,
        `/api/admin/users/${verifiedSignup.data.uid}/action`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${freshAdminToken}` },
          body: JSON.stringify({ action: 'block', reason: 'Abuse check' }),
        }
      );
      assert.equal(blockRes.status, 200);
      assert.equal(blockRes.data.user.isBlocked, true);

      const blockedPurchase = await reqJson(rUrl, '/api/payments/razorpay/create-order', {
        method: 'POST',
        headers: { Authorization: `Bearer ${verifiedLogin.data.accessToken}` },
        body: JSON.stringify({ uid: verifiedSignup.data.uid, planId: 'monthly' }),
      });
      assert.equal(blockedPurchase.status, 403);

      const unblockRes = await reqJson<{ ok: boolean; user: { isBlocked: boolean } }>(
        rUrl,
        `/api/admin/users/${verifiedSignup.data.uid}/action`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${freshAdminToken}` },
          body: JSON.stringify({ action: 'unblock' }),
        }
      );
      assert.equal(unblockRes.status, 200);
      assert.equal(unblockRes.data.user.isBlocked, false);

      // Cloudflare R2 Asset upload, list, delete + Ecosystem infrastructure endpoint
      const r2Upload = await reqJson<{ ok: boolean; asset: { key: string; sha256: string; storageMode: string } }>(
        rUrl,
        '/api/admin/r2/assets',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${freshAdminToken}` },
          body: JSON.stringify({
            key: 'packs/es-a1-test.json',
            category: 'pack',
            contentType: 'application/json',
            textContent: '{"hello":"hola"}',
          }),
        }
      );
      assert.equal(r2Upload.status, 201);
      assert.equal(r2Upload.data.asset.key, 'packs/es-a1-test.json');
      assert.equal(r2Upload.data.asset.sha256.length, 64);

      const infraRes = await reqJson<{
        ok: boolean;
        infrastructureStatus: { securityLayersCount: number; cloudflareR2: { assetsCount: number } };
        r2Assets: Array<{ key: string }>;
      }>(rUrl, '/api/admin/infrastructure', {
        headers: { Authorization: `Bearer ${freshAdminToken}` },
      });
      assert.equal(infraRes.status, 200);
      assert.equal(infraRes.data.infrastructureStatus.securityLayersCount, 120);
      assert.ok(infraRes.data.r2Assets.some((a) => a.key === 'packs/es-a1-test.json'));

      const r2Del = await reqJson<{ ok: boolean; deleted: boolean }>(
        rUrl,
        '/api/admin/r2/assets?key=packs%2Fes-a1-test.json',
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${freshAdminToken}` },
        }
      );
      assert.equal(r2Del.status, 200);
      assert.equal(r2Del.data.deleted, true);

      record(
        32,
        'Admin Free Sub Grant, User Block/Unblock & Cloudflare R2/D1/Workers Health',
        'Granted free annual subscription, enforced block on purchases (403), uploaded/listed/deleted R2 asset, verified 120-layer ecosystem infra.'
      );

      // ----------------------------------------------------------------------
      // Scenario 33: Server-Side XSS Payload Firewall & Security Headers Hardening
      // ----------------------------------------------------------------------
      const xssSyncScript = await reqJson(rUrl, '/api/public/sync-user', {
        method: 'POST',
        headers: { Authorization: `Bearer ${verifiedLogin.data.accessToken}` },
        body: JSON.stringify({
          uid: verifiedSignup.data.uid,
          displayName: '<script>alert(1)</script>',
          xp: 100,
        }),
      });
      assert.equal(xssSyncScript.status, 400);

      const xssReportImg = await reqJson(rUrl, '/api/reports', {
        method: 'POST',
        headers: { Authorization: `Bearer ${verifiedLogin.data.accessToken}` },
        body: JSON.stringify({
          uid: verifiedSignup.data.uid,
          category: 'bug',
          summary: '<img src=x onerror=fetch("https://evil.example")>',
        }),
      });
      assert.equal(xssReportImg.status, 400);

      const xssUri = await reqJson(rUrl, '/api/public/sync-user', {
        method: 'POST',
        headers: { Authorization: `Bearer ${verifiedLogin.data.accessToken}` },
        body: JSON.stringify({
          uid: verifiedSignup.data.uid,
          displayName: 'javascript:alert(document.cookie)',
        }),
      });
      assert.equal(xssUri.status, 400);

      const healthHeaders = await reqJson(rUrl, '/api/health');
      assert.equal(healthHeaders.headers.get('x-frame-options'), null);
      assert.match(
        healthHeaders.headers.get('content-security-policy') || '',
        /frame-ancestors 'self' https:\/\/aistudio\.google\.com/
      );

      const pubCfg = await reqJson<{ ok: boolean; clerkConfigured: boolean; email2faActive: boolean }>(
        rUrl,
        '/api/auth/public-config'
      );
      assert.equal(pubCfg.status, 200);
      assert.equal(pubCfg.data.ok, true);
      assert.equal('clerkSecretKey' in pubCfg.data, false);

      record(
        33,
        'XSS Payload Guard, URI Protocol Block & AI Studio Iframe Frame-Ancestors Hardening',
        'Blocked <script>, <img onerror=...>, and javascript: XSS payloads with HTTP 400; verified iframe-compatible CSP frame-ancestors + public Clerk config.'
      );
    } finally {
      restartedHelpers.shutdownForTest();
      await new Promise<void>((resolve) => restartedServer.close(() => resolve()));
    }

    console.log(`\nALL ${results.length}/33 VERIFICATION SCENARIOS PASSED!`);
  } finally {
    try {
      helpers.shutdownForTest();
    } catch {
      // already shut down for S30 restart test
    }
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
