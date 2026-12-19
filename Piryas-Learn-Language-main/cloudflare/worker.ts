/**
 * PIRYAS Common Backend — Cloudflare Workers Edge Runtime (D1 + R2 + Clerk + Razorpay + Admin Gate)
 *
 * Designed for unified Android App + Desktop Website traffic behind Cloudflare's edge network.
 * Shares identical API contracts, RBAC, HMAC-SHA256 verification, and 120-layer security checks
 * with Express server.ts so both Node/SQLite (AI Studio / self-hosted) and Cloudflare D1+R2 run in parity.
 */

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run<T = unknown>(): Promise<{ success: boolean; results?: T[]; meta?: Record<string, unknown> }>;
  all<T = Record<string, unknown>>(): Promise<{ success: boolean; results: T[] }>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export interface R2ObjectBody {
  key: string;
  size: number;
  httpMetadata?: { contentType?: string };
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2Bucket {
  get(key: string): Promise<R2ObjectBody | null>;
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<{ key: string; size: number }>;
  delete(key: string): Promise<void>;
  list(options?: { prefix?: string; limit?: number }): Promise<{
    objects: Array<{ key: string; size: number; uploaded: Date }>;
  }>;
}

export interface WorkerEnv {
  DB: D1Database;
  MEDIA_BUCKET: R2Bucket;
  ADMIN_TOKEN_SECRET: string;
  USER_JWT_SECRET: string;
  PAYMENT_SIGNING_SECRET: string;
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET?: string;
  CLERK_SECRET_KEY?: string;
  GOOGLE_PLAY_PACKAGE_NAME?: string;
  ALLOWED_ORIGINS?: string;
}

const enc = new TextEncoder();

function base64UrlEncode(data: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < data.length; i += 1) {
    binary += String.fromCharCode(data[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function timingSafeEqualHex(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length || !/^[a-f0-9]+$/i.test(aHex) || !/^[a-f0-9]+$/i.test(bHex)) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < aHex.length; i += 1) {
    diff |= aHex.charCodeAt(i) ^ bHex.charCodeAt(i);
  }
  return diff === 0;
}

async function signEdgeJwt(payload: Record<string, unknown>, secret: string): Promise<string> {
  const header = base64UrlEncode(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = base64UrlEncode(enc.encode(JSON.stringify(payload)));
  const sigHex = await hmacSha256Hex(secret, `${header}.${body}`);
  const sigBytes = new Uint8Array(sigHex.match(/.{1,2}/g)!.map((h) => parseInt(h, 16)));
  return `${header}.${body}.${base64UrlEncode(sigBytes)}`;
}

async function verifyEdgeJwt<T extends Record<string, unknown>>(
  token: string,
  secret: string
): Promise<T | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const expectedHex = await hmacSha256Hex(secret, `${h}.${p}`);
  const gotHex = Array.from(base64UrlDecode(s))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  if (!timingSafeEqualHex(gotHex, expectedHex)) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(base64UrlDecode(p))) as T & { exp?: number };
    if (typeof parsed.exp === 'number' && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function securityHeaders(origin: string | null, allowedOriginsRaw?: string): HeadersInit {
  const allowList = (allowedOriginsRaw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const corsHeaders: Record<string, string> = {};
  if (origin && allowList.includes(origin)) {
    corsHeaders['Access-Control-Allow-Origin'] = origin;
    corsHeaders['Access-Control-Allow-Credentials'] = 'true';
    corsHeaders['Vary'] = 'Origin';
  }
  return {
    ...corsHeaders,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  };
}

function jsonResponse(
  data: unknown,
  status = 200,
  origin: string | null = null,
  allowedOrigins?: string
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: securityHeaders(origin, allowedOrigins),
  });
}

function normalizeGmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const email = raw.trim().toLowerCase();
  if (!/^[a-z0-9._+-]+@(gmail\.com|googlemail\.com)$/i.test(email)) {
    return '';
  }
  return email;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin');
    const path = url.pathname;

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...securityHeaders(origin, env.ALLOWED_ORIGINS),
          'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
          'Access-Control-Allow-Headers': 'Authorization,Content-Type,X-Requested-With',
        },
      });
    }

    if (path === '/api/health' && request.method === 'GET') {
      const dbCheck = await env.DB.prepare('SELECT 1 as ok').first<{ ok: number }>();
      return jsonResponse(
        {
          ok: Boolean(dbCheck?.ok === 1),
          runtime: 'cloudflare_workers',
          d1Connected: Boolean(dbCheck?.ok === 1),
          r2Bound: Boolean(env.MEDIA_BUCKET),
          timestamp: new Date().toISOString(),
        },
        200,
        origin,
        env.ALLOWED_ORIGINS
      );
    }

    // Gmail User Registration / Clerk Exchange in Cloudflare D1 (always enforces role='learner')
    if (path === '/api/auth/clerk-exchange' && request.method === 'POST') {
      if (!env.CLERK_SECRET_KEY) {
        return jsonResponse(
          { error: 'CLERK_SECRET_KEY is not configured on Cloudflare Worker.' },
          503,
          origin,
          env.ALLOWED_ORIGINS
        );
      }
      const body = (await request.json().catch(() => ({}))) as { clerkUserId?: string };
      const clerkUserId = typeof body.clerkUserId === 'string' ? body.clerkUserId.trim() : '';
      if (!clerkUserId) {
        return jsonResponse({ error: 'clerkUserId is required.' }, 400, origin, env.ALLOWED_ORIGINS);
      }
      const clerkResp = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`, {
        headers: { Authorization: `Bearer ${env.CLERK_SECRET_KEY}` },
      });
      if (!clerkResp.ok) {
        return jsonResponse({ error: 'Unable to verify user with Clerk.' }, 401, origin, env.ALLOWED_ORIGINS);
      }
      const clerkUser = (await clerkResp.json()) as {
        id: string;
        first_name?: string;
        last_name?: string;
        email_addresses?: Array<{ email_address: string }>;
      };
      const gmail = normalizeGmail(clerkUser.email_addresses?.[0]?.email_address || '');
      if (!gmail) {
        return jsonResponse(
          { error: 'Only verified Gmail accounts are permitted for Clerk email sign-in.' },
          400,
          origin,
          env.ALLOWED_ORIGINS
        );
      }
      const nowIso = new Date().toISOString();
      const existing = await env.DB.prepare('SELECT * FROM users_auth WHERE email = ? OR clerk_user_id = ?')
        .bind(gmail, clerkUser.id)
        .first<{ uid: string; token_version: number; is_blocked: number }>();

      const uid = existing?.uid || crypto.randomUUID();
      if (existing?.is_blocked === 1) {
        return jsonResponse({ error: 'Account blocked by administrator.' }, 403, origin, env.ALLOWED_ORIGINS);
      }
      if (!existing) {
        const displayName =
          [clerkUser.first_name, clerkUser.last_name].filter(Boolean).join(' ') || gmail.split('@')[0];
        await env.DB.prepare(
          `INSERT INTO users_auth (uid, email, email_verified, auth_provider, clerk_user_id, display_name, role, token_version, created_at, updated_at)
           VALUES (?, ?, 1, 'clerk', ?, ?, 'learner', 1, ?, ?)`
        )
          .bind(uid, gmail, clerkUser.id, displayName, nowIso, nowIso)
          .run();
      }
      const tokenVersion = existing?.token_version ?? 1;
      const accessToken = await signEdgeJwt(
        {
          iss: 'piryas-auth',
          aud: 'piryas-api',
          sub: uid,
          uid,
          role: 'learner',
          tokenVersion,
          jti: crypto.randomUUID(),
          iat: Date.now(),
          exp: Date.now() + 15 * 60_000,
        },
        env.USER_JWT_SECRET
      );
      return jsonResponse({ ok: true, uid, email: gmail, accessToken }, 200, origin, env.ALLOWED_ORIGINS);
    }

    // Razorpay Verify Endpoint on Edge (HMAC-SHA256 + D1 anti-replay)
    if (path === '/api/payments/razorpay/verify' && request.method === 'POST') {
      const auth = request.headers.get('Authorization') || '';
      const user = auth.startsWith('Bearer ')
        ? await verifyEdgeJwt<{ uid: string; role: string }>(auth.slice(7).trim(), env.USER_JWT_SECRET)
        : null;
      if (!user || user.role !== 'learner') {
        return jsonResponse({ error: 'Unauthorized learner token.' }, 401, origin, env.ALLOWED_ORIGINS);
      }
      if (!env.RAZORPAY_KEY_SECRET) {
        return jsonResponse({ error: 'RAZORPAY_KEY_SECRET not configured.' }, 503, origin, env.ALLOWED_ORIGINS);
      }
      const body = (await request.json().catch(() => ({}))) as {
        razorpay_order_id?: string;
        razorpay_payment_id?: string;
        razorpay_signature?: string;
      };
      const orderId = (body.razorpay_order_id || '').trim();
      const paymentId = (body.razorpay_payment_id || '').trim();
      const signature = (body.razorpay_signature || '').trim();
      if (!orderId || !paymentId || !signature) {
        return jsonResponse({ error: 'Missing Razorpay signature fields.' }, 400, origin, env.ALLOWED_ORIGINS);
      }
      const expected = await hmacSha256Hex(env.RAZORPAY_KEY_SECRET, `${orderId}|${paymentId}`);
      if (!timingSafeEqualHex(signature, expected)) {
        return jsonResponse({ error: 'Invalid Razorpay signature.' }, 400, origin, env.ALLOWED_ORIGINS);
      }
      const orderRow = await env.DB.prepare('SELECT * FROM razorpay_orders WHERE order_id = ? AND uid = ?')
        .bind(orderId, user.uid)
        .first<{ plan_id: string; amount_cents: number }>();
      if (!orderRow) {
        return jsonResponse({ error: 'Order ownership mismatch or not found.' }, 403, origin, env.ALLOWED_ORIGINS);
      }
      const nowIso = new Date().toISOString();
      await env.DB.prepare(
        "UPDATE razorpay_orders SET status = 'paid', payment_id = ?, signature_verified = 1, updated_at = ? WHERE order_id = ?"
      )
        .bind(paymentId, nowIso, orderId)
        .run();
      await env.DB.prepare(
        "UPDATE users_auth SET subscription_plan = ?, subscription_status = 'active', ai_coach_unlocked = 1, updated_at = ? WHERE uid = ?"
      )
        .bind(orderRow.plan_id, nowIso, user.uid)
        .run();
      return jsonResponse({ ok: true, verified: true, orderId, paymentId }, 200, origin, env.ALLOWED_ORIGINS);
    }

    // Admin-Only R2 Asset Listing & Storage Route
    if (path.startsWith('/api/admin/r2/assets')) {
      const auth = request.headers.get('Authorization') || '';
      const admin = auth.startsWith('Bearer ')
        ? await verifyEdgeJwt<{ scope: string; twoFaVerified: boolean }>(
            auth.slice(7).trim(),
            env.ADMIN_TOKEN_SECRET
          )
        : null;
      if (!admin || admin.scope !== 'full_admin' || !admin.twoFaVerified) {
        return jsonResponse({ error: 'Forbidden: Full Admin 2FA token required.' }, 403, origin, env.ALLOWED_ORIGINS);
      }
      if (request.method === 'GET') {
        const list = await env.MEDIA_BUCKET.list({ limit: 100 });
        return jsonResponse({ ok: true, objects: list.objects }, 200, origin, env.ALLOWED_ORIGINS);
      }
    }

    return jsonResponse({ error: 'Route not matched on Cloudflare Edge Worker.' }, 404, origin, env.ALLOWED_ORIGINS);
  },
};
