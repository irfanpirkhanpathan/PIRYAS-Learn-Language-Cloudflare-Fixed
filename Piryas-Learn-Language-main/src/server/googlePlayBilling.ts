import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { encryptFieldWithKey, sha256Hex } from './cryptoAndSecrets.ts';
import type { DbGooglePlayPurchaseRow, DbRtdnEventRow } from './db.ts';

export type PlayPlanId = 'hints_20' | 'ad_free' | 'monthly' | 'annual' | 'lifetime';

export interface PlayCatalogProduct {
  productId: string;
  planId: PlayPlanId;
  productType: 'inapp' | 'subs';
  title: string;
  description: string;
  durationDays: number | null;
  referencePriceInr: string;
  referenceAmountCents: number;
  basePlanId?: string;
}

export const GOOGLE_PLAY_PACKAGE_NAME =
  (process.env.GOOGLE_PLAY_PACKAGE_NAME || '').trim() || 'com.piryas.learn';

export const PLAY_PRODUCT_CATALOG: PlayCatalogProduct[] = [
  {
    productId: 'piryas_hints_unlock_20',
    planId: 'hints_20',
    productType: 'inapp',
    title: 'Unlimited Guided Path Hints',
    description: 'Unlock unlimited clue hints across all 100 Guided Paths & 15 languages.',
    durationDays: null,
    referencePriceInr: '₹20',
    referenceAmountCents: 2000,
  },
  {
    productId: 'piryas_ad_free_monthly',
    planId: 'ad_free',
    productType: 'subs',
    title: 'Ad-Free Learning Pass',
    description: 'Remove all ads and timer breaks across Guided Paths & Challenges.',
    durationDays: 30,
    referencePriceInr: '₹200 / month',
    referenceAmountCents: 20000,
    basePlanId: 'monthly-base',
  },
  {
    productId: 'piryas_plus_monthly',
    planId: 'monthly',
    productType: 'subs',
    title: 'PIRYAS Plus Monthly',
    description: 'Unlimited Hearts, Ad-Free, Unlimited Hints, AI Coach & Offline Packs.',
    durationDays: 30,
    referencePriceInr: '₹699 / month',
    referenceAmountCents: 69900,
    basePlanId: 'monthly-base',
  },
  {
    productId: 'piryas_plus_annual',
    planId: 'annual',
    productType: 'subs',
    title: 'PIRYAS Plus Annual',
    description: 'Full 12-month PIRYAS Plus access with AI Coach and offline packs.',
    durationDays: 365,
    referencePriceInr: '₹6,999 / year',
    referenceAmountCents: 699900,
    basePlanId: 'annual-base',
  },
  {
    productId: 'piryas_lifetime_unlock',
    planId: 'lifetime',
    productType: 'inapp',
    title: 'PIRYAS Lifetime Mastery',
    description: 'Permanent unlock of all 15 languages, Guided Paths, AI Coach & Ad-Free.',
    durationDays: null,
    referencePriceInr: '₹19,999',
    referenceAmountCents: 1999900,
  },
];

export function findPlayProductById(productId: string): PlayCatalogProduct | undefined {
  return PLAY_PRODUCT_CATALOG.find((p) => p.productId === productId);
}

export function findPlayProductByPlanId(planId: string): PlayCatalogProduct | undefined {
  return PLAY_PRODUCT_CATALOG.find((p) => p.planId === planId);
}

interface GoogleServiceAccountCreds {
  clientEmail: string;
  privateKey: string;
}

export function getGooglePlayServiceAccountCreds(): GoogleServiceAccountCreds | null {
  const jsonRaw = (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || '').trim();
  if (jsonRaw) {
    try {
      const parsed = JSON.parse(jsonRaw) as {
        client_email?: string;
        private_key?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        return {
          clientEmail: parsed.client_email.trim(),
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch {
      // fall through to individual env vars
    }
  }

  const email = (process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL || '').trim();
  const key = (process.env.GOOGLE_PLAY_PRIVATE_KEY || '').trim();
  if (email && key) {
    return {
      clientEmail: email,
      privateKey: key.replace(/\\n/g, '\n'),
    };
  }
  return null;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function fetchGooglePlayAccessToken(
  creds: GoogleServiceAccountCreds,
  fetchFn: typeof fetch
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.privateKey));
  const assertion = `${signingInput}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const resp = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Google OAuth token exchange failed (${resp.status}): ${errText.slice(0, 180)}`);
  }
  const data = (await resp.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('Google OAuth response did not include access_token');
  }
  return data.access_token;
}

export interface VerifiedGooglePlayResult {
  verified: boolean;
  entitlementActive: boolean;
  purchaseState:
    | 'PURCHASED'
    | 'CANCELED'
    | 'PENDING'
    | 'EXPIRED'
    | 'ON_HOLD'
    | 'PAUSED'
    | 'REVOKED';
  orderId: string;
  countryCode: string;
  currency: string;
  amountMicros: number;
  autoRenewing: boolean;
  acknowledged: boolean;
  startTimeMs: number;
  expiryTimeMs: number | null;
  reason?: string;
}

export interface GooglePlayVerificationTestAdapter {
  verifyPurchase?: (params: {
    packageName: string;
    productId: string;
    productType: 'inapp' | 'subs';
    purchaseToken: string;
  }) => Promise<VerifiedGooglePlayResult>;
}

export async function verifyPurchaseWithGooglePlayApi(params: {
  packageName: string;
  productId: string;
  productType: 'inapp' | 'subs';
  purchaseToken: string;
  testAdapter?: GooglePlayVerificationTestAdapter;
  fetchFn?: typeof fetch;
}): Promise<VerifiedGooglePlayResult> {
  if (
    process.env.PIRYAS_TEST_NO_LISTEN === '1' &&
    params.testAdapter?.verifyPurchase
  ) {
    return params.testAdapter.verifyPurchase({
      packageName: params.packageName,
      productId: params.productId,
      productType: params.productType,
      purchaseToken: params.purchaseToken,
    });
  }

  const creds = getGooglePlayServiceAccountCreds();
  if (!creds) {
    throw new Error(
      'GOOGLE_PLAY_NOT_CONFIGURED: Configure GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL and GOOGLE_PLAY_PRIVATE_KEY (or GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) on the server.'
    );
  }

  const fetchImpl = params.fetchFn || fetch;
  const accessToken = await fetchGooglePlayAccessToken(creds, fetchImpl);
  const pkgEnc = encodeURIComponent(params.packageName);
  const tokenEnc = encodeURIComponent(params.purchaseToken);

  if (params.productType === 'subs') {
    const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkgEnc}/purchases/subscriptionsv2/tokens/${tokenEnc}`;
    const resp = await fetchImpl(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) {
      const errTxt = await resp.text().catch(() => '');
      return {
        verified: false,
        entitlementActive: false,
        purchaseState: 'CANCELED',
        orderId: '',
        countryCode: 'IN',
        currency: 'INR',
        amountMicros: 0,
        autoRenewing: false,
        acknowledged: false,
        startTimeMs: 0,
        expiryTimeMs: null,
        reason: `Google Play Developer API error (${resp.status}): ${errTxt.slice(0, 140)}`,
      };
    }

    const body = (await resp.json()) as {
      subscriptionState?: string;
      latestOrderId?: string;
      acknowledgementState?: string;
      regionCode?: string;
      startTime?: string;
      lineItems?: Array<{
        productId?: string;
        expiryTime?: string;
        autoRenewingPlan?: {
          autoRenewEnabled?: boolean;
          recurringPrice?: { currencyCode?: string; units?: string; nanos?: number };
        };
      }>;
    };

    const matchingItem =
      body.lineItems?.find((li) => li.productId === params.productId) || body.lineItems?.[0];
    const startTimeMs = body.startTime ? Date.parse(body.startTime) : Date.now();
    const expiryTimeMs = matchingItem?.expiryTime ? Date.parse(matchingItem.expiryTime) : null;
    const nowMs = Date.now();
    const subState = body.subscriptionState || 'SUBSCRIPTION_STATE_UNSPECIFIED';
    const isActiveState =
      (subState === 'SUBSCRIPTION_STATE_ACTIVE' ||
        subState === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD' ||
        subState === 'SUBSCRIPTION_STATE_CANCELED') &&
      Boolean(expiryTimeMs && expiryTimeMs > nowMs);

    let acknowledged = body.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
    if (isActiveState && !acknowledged) {
      const ackUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkgEnc}/purchases/subscriptions/${encodeURIComponent(
        params.productId
      )}/tokens/${tokenEnc}:acknowledge`;
      const ackResp = await fetchImpl(ackUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });
      if (ackResp.ok) acknowledged = true;
    }

    const recurringPrice = matchingItem?.autoRenewingPlan?.recurringPrice;
    const unitsNum = Number(recurringPrice?.units || 0);
    const nanosNum = Number(recurringPrice?.nanos || 0);
    const amountMicros = Math.round(unitsNum * 1_000_000 + nanosNum / 1_000);

    const mappedState: VerifiedGooglePlayResult['purchaseState'] =
      subState === 'SUBSCRIPTION_STATE_ACTIVE' || subState === 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD'
        ? 'PURCHASED'
        : subState === 'SUBSCRIPTION_STATE_ON_HOLD'
          ? 'ON_HOLD'
          : subState === 'SUBSCRIPTION_STATE_PAUSED'
            ? 'PAUSED'
            : subState === 'SUBSCRIPTION_STATE_CANCELED'
              ? isActiveState
                ? 'CANCELED'
                : 'EXPIRED'
              : subState === 'SUBSCRIPTION_STATE_EXPIRED'
                ? 'EXPIRED'
                : 'PENDING';

    return {
      verified: true,
      entitlementActive: isActiveState,
      purchaseState: mappedState,
      orderId: body.latestOrderId || '',
      countryCode: body.regionCode || 'IN',
      currency: recurringPrice?.currencyCode || 'INR',
      amountMicros,
      autoRenewing: Boolean(matchingItem?.autoRenewingPlan?.autoRenewEnabled),
      acknowledged,
      startTimeMs: Number.isFinite(startTimeMs) ? startTimeMs : nowMs,
      expiryTimeMs: expiryTimeMs && Number.isFinite(expiryTimeMs) ? expiryTimeMs : null,
    };
  }

  // One-time INAPP product (piryas_hints_unlock_20 or piryas_lifetime_unlock)
  const url = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkgEnc}/purchases/products/${encodeURIComponent(
    params.productId
  )}/tokens/${tokenEnc}`;
  const resp = await fetchImpl(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!resp.ok) {
    const errTxt = await resp.text().catch(() => '');
    return {
      verified: false,
      entitlementActive: false,
      purchaseState: 'CANCELED',
      orderId: '',
      countryCode: 'IN',
      currency: 'INR',
      amountMicros: 0,
      autoRenewing: false,
      acknowledged: false,
      startTimeMs: 0,
      expiryTimeMs: null,
      reason: `Google Play Product API error (${resp.status}): ${errTxt.slice(0, 140)}`,
    };
  }

  const body = (await resp.json()) as {
    purchaseState?: number; // 0 = Purchased, 1 = Canceled, 2 = Pending
    acknowledgementState?: number; // 0 = Yet to ack, 1 = Ack
    orderId?: string;
    regionCode?: string;
    purchaseTimeMillis?: string;
  };
  const stateNum = typeof body.purchaseState === 'number' ? body.purchaseState : 2;
  const purchased = stateNum === 0;
  let acknowledged = body.acknowledgementState === 1;

  if (purchased && !acknowledged) {
    const ackUrl = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${pkgEnc}/purchases/products/${encodeURIComponent(
      params.productId
    )}/tokens/${tokenEnc}:acknowledge`;
    const ackResp = await fetchImpl(ackUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    if (ackResp.ok) acknowledged = true;
  }

  const catalog = findPlayProductById(params.productId);
  const startTimeMs = body.purchaseTimeMillis ? Number(body.purchaseTimeMillis) : Date.now();
  return {
    verified: true,
    entitlementActive: purchased,
    purchaseState: purchased ? 'PURCHASED' : stateNum === 1 ? 'CANCELED' : 'PENDING',
    orderId: body.orderId || '',
    countryCode: body.regionCode || 'IN',
    currency: 'INR',
    amountMicros: (catalog?.referenceAmountCents || 0) * 10_000,
    autoRenewing: false,
    acknowledged,
    startTimeMs: Number.isFinite(startTimeMs) ? startTimeMs : Date.now(),
    expiryTimeMs: null,
  };
}

export function upsertGooglePlayPurchaseRow(
  db: DatabaseSync,
  row: Omit<DbGooglePlayPurchaseRow, 'created_at' | 'updated_at'> & {
    created_at?: string;
    updated_at?: string;
  }
): { conflictUid?: string; row: DbGooglePlayPurchaseRow } {
  const existing = db
    .prepare('SELECT * FROM google_play_purchases WHERE purchase_token_hash = ?')
    .get(row.purchase_token_hash) as DbGooglePlayPurchaseRow | undefined;

  if (existing && existing.uid !== row.uid) {
    return { conflictUid: existing.uid, row: existing };
  }

  const nowIso = new Date().toISOString();
  const createdAt = existing?.created_at || row.created_at || nowIso;
  const updatedAt = row.updated_at || nowIso;
  const id = existing?.id || row.id;

  db.prepare(
    `INSERT OR REPLACE INTO google_play_purchases (
      id, uid, product_id, product_type, package_name, purchase_token_hash,
      order_id, country_code, currency, amount_micros, purchase_state,
      auto_renewing, acknowledged, start_time_ms, expiry_time_ms,
      entitlement_active, verification_source, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    row.uid,
    row.product_id,
    row.product_type,
    row.package_name,
    row.purchase_token_hash,
    row.order_id,
    row.country_code,
    row.currency,
    row.amount_micros,
    row.purchase_state,
    row.auto_renewing,
    row.acknowledged,
    row.start_time_ms,
    row.expiry_time_ms,
    row.entitlement_active,
    row.verification_source,
    createdAt,
    updatedAt
  );

  const saved = db
    .prepare('SELECT * FROM google_play_purchases WHERE id = ?')
    .get(id) as unknown as DbGooglePlayPurchaseRow;
  return { row: saved };
}

export interface ParsedRtdnPayload {
  packageName: string;
  eventTimeMillis: number;
  kind: 'subscription' | 'one_time' | 'voided' | 'test';
  notificationType: number;
  productId: string;
  purchaseToken: string;
  orderId?: string;
}

export function decodePlayRtdnMessageData(base64Data: string): ParsedRtdnPayload | null {
  try {
    const raw = JSON.parse(Buffer.from(base64Data, 'base64').toString('utf8')) as {
      packageName?: string;
      eventTimeMillis?: string | number;
      testNotification?: Record<string, unknown>;
      subscriptionNotification?: {
        notificationType?: number;
        purchaseToken?: string;
        subscriptionId?: string;
      };
      oneTimeProductNotification?: {
        notificationType?: number;
        purchaseToken?: string;
        sku?: string;
      };
      voidedPurchaseNotification?: {
        purchaseToken?: string;
        orderId?: string;
        productType?: number;
      };
    };

    const packageName = raw.packageName || GOOGLE_PLAY_PACKAGE_NAME;
    const eventTimeMillis = Number(raw.eventTimeMillis || Date.now());

    if (raw.subscriptionNotification?.purchaseToken) {
      return {
        packageName,
        eventTimeMillis,
        kind: 'subscription',
        notificationType: Number(raw.subscriptionNotification.notificationType || 0),
        productId: raw.subscriptionNotification.subscriptionId || '',
        purchaseToken: raw.subscriptionNotification.purchaseToken,
      };
    }

    if (raw.oneTimeProductNotification?.purchaseToken) {
      return {
        packageName,
        eventTimeMillis,
        kind: 'one_time',
        notificationType: Number(raw.oneTimeProductNotification.notificationType || 0),
        productId: raw.oneTimeProductNotification.sku || '',
        purchaseToken: raw.oneTimeProductNotification.purchaseToken,
      };
    }

    if (raw.voidedPurchaseNotification?.purchaseToken) {
      return {
        packageName,
        eventTimeMillis,
        kind: 'voided',
        notificationType: 99,
        productId: '',
        purchaseToken: raw.voidedPurchaseNotification.purchaseToken,
        orderId: raw.voidedPurchaseNotification.orderId,
      };
    }

    if (raw.testNotification) {
      return {
        packageName,
        eventTimeMillis,
        kind: 'test',
        notificationType: 0,
        productId: '',
        purchaseToken: '',
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function recordRtdnEventRow(
  db: DatabaseSync,
  keyBuf: Buffer,
  params: {
    messageId: string;
    notificationType: number;
    productId: string;
    purchaseToken: string;
    packageName: string;
    status: string;
    summary: string;
    rawPayload: unknown;
  }
): { duplicate: boolean; row: DbRtdnEventRow } {
  const existing = db
    .prepare('SELECT * FROM rtdn_events WHERE message_id = ?')
    .get(params.messageId) as DbRtdnEventRow | undefined;
  if (existing) return { duplicate: true, row: existing };

  const id = `rtdn_${crypto.randomUUID().slice(0, 12)}`;
  const tokenHash = params.purchaseToken ? sha256Hex(params.purchaseToken) : '';
  const receivedAt = new Date().toISOString();
  const rawEnc = encryptFieldWithKey(JSON.stringify(params.rawPayload), keyBuf);

  db.prepare(
    `INSERT INTO rtdn_events (
      id, message_id, notification_type, product_id, purchase_token_hash,
      package_name, status, summary, raw_event_enc, received_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.messageId,
    params.notificationType,
    params.productId,
    tokenHash,
    params.packageName,
    params.status,
    params.summary,
    rawEnc,
    receivedAt
  );

  const row = db.prepare('SELECT * FROM rtdn_events WHERE id = ?').get(id) as unknown as DbRtdnEventRow;
  return { duplicate: false, row };
}

export function buildGooglePlayAnalytics(db: DatabaseSync) {
  const purchases = db
    .prepare('SELECT * FROM google_play_purchases ORDER BY created_at DESC LIMIT 200')
    .all() as unknown as DbGooglePlayPurchaseRow[];
  const rtdnEvents = db
    .prepare('SELECT id, message_id, notification_type, product_id, package_name, status, summary, received_at FROM rtdn_events ORDER BY received_at DESC LIMIT 50')
    .all() as unknown as Array<Omit<DbRtdnEventRow, 'purchase_token_hash' | 'raw_event_enc'>>;

  const byCountry: Record<string, { count: number; currencies: Record<string, number> }> = {};
  const byProduct: Record<string, { count: number; activeCount: number }> = {};

  for (const p of purchases) {
    if (!byCountry[p.country_code]) {
      byCountry[p.country_code] = { count: 0, currencies: {} };
    }
    byCountry[p.country_code].count += 1;
    const major = p.amount_micros / 1_000_000;
    byCountry[p.country_code].currencies[p.currency] =
      Number(((byCountry[p.country_code].currencies[p.currency] || 0) + major).toFixed(2));

    if (!byProduct[p.product_id]) {
      byProduct[p.product_id] = { count: 0, activeCount: 0 };
    }
    byProduct[p.product_id].count += 1;
    if (p.entitlement_active === 1) {
      byProduct[p.product_id].activeCount += 1;
    }
  }

  return {
    totalPlayPurchases: purchases.length,
    activeSubscriptions: purchases.filter((p) => p.product_type === 'subs' && p.entitlement_active === 1).length,
    activeOneTimeUnlocks: purchases.filter((p) => p.product_type === 'inapp' && p.entitlement_active === 1).length,
    revokedOrRefundedCount: purchases.filter(
      (p) => p.purchase_state === 'REVOKED' || p.purchase_state === 'CANCELED'
    ).length,
    byCountry,
    byProduct,
    purchases,
    rtdnEvents,
  };
}
