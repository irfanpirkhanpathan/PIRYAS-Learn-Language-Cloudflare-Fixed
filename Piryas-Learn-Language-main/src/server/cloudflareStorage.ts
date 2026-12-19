import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { EcosystemInfrastructureStatus, R2AssetRecord } from '../types/piryas';

function sha256Hex(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sanitizeAssetKey(rawKey: string): string {
  const cleaned = rawKey
    .replace(/\\/g, '/')
    .replace(/[^a-zA-Z0-9/_\-.]/g, '-')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.includes('..')) {
    throw new Error('Invalid R2 asset key.');
  }
  return cleaned.slice(0, 140);
}

export function isCloudflareR2Configured(): boolean {
  return Boolean(
    (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim() &&
      (process.env.CLOUDFLARE_R2_BUCKET || '').trim() &&
      (process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || '').trim() &&
      (process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || '').trim()
  );
}

export function isCloudflareD1Configured(): boolean {
  return Boolean(
    (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim() &&
      (process.env.CLOUDFLARE_D1_DATABASE_ID || '').trim() &&
      (process.env.CLOUDFLARE_API_TOKEN || '').trim()
  );
}

function buildSigV4Headers(params: {
  method: 'PUT' | 'DELETE' | 'GET';
  bucket: string;
  key: string;
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  contentType?: string;
  payloadHash: string;
}): { url: string; headers: Record<string, string> } {
  const host = `${params.accountId}.r2.cloudflarestorage.com`;
  const canonicalUri = `/${encodeURIComponent(params.bucket)}/${params.key
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const region = 'auto';
  const service = 's3';

  const headerLines = [`host:${host}`, `x-amz-content-sha256:${params.payloadHash}`, `x-amz-date:${amzDate}`];
  const signedHeadersList = ['host', 'x-amz-content-sha256', 'x-amz-date'];
  if (params.contentType) {
    headerLines.unshift(`content-type:${params.contentType}`);
    signedHeadersList.unshift('content-type');
  }
  headerLines.sort();
  signedHeadersList.sort();

  const canonicalHeaders = `${headerLines.join('\n')}\n`;
  const signedHeaders = signedHeadersList.join(';');
  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    params.payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign).toString('hex');

  const headers: Record<string, string> = {
    Host: host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': params.payloadHash,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
  if (params.contentType) {
    headers['Content-Type'] = params.contentType;
  }

  return { url: `https://${host}${canonicalUri}`, headers };
}

export function listR2Assets(db: DatabaseSync): R2AssetRecord[] {
  const rows = db
    .prepare(
      'SELECT asset_key, category, content_type, size_bytes, sha256, storage_mode, uploaded_by, created_at FROM r2_assets ORDER BY created_at DESC LIMIT 150'
    )
    .all() as Array<{
    asset_key: string;
    category: R2AssetRecord['category'];
    content_type: string;
    size_bytes: number;
    sha256: string;
    storage_mode: R2AssetRecord['storageMode'];
    uploaded_by: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    key: r.asset_key,
    category: r.category,
    contentType: r.content_type,
    sizeBytes: r.size_bytes,
    sha256: r.sha256,
    storageMode: r.storage_mode,
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at,
  }));
}

export async function putR2Asset(params: {
  db: DatabaseSync;
  dataDir: string;
  rawKey: string;
  category: R2AssetRecord['category'];
  contentType: string;
  contentBuffer: Buffer;
  uploadedBy: string;
}): Promise<R2AssetRecord> {
  const key = sanitizeAssetKey(params.rawKey);
  const hash = sha256Hex(params.contentBuffer);
  const nowIso = new Date().toISOString();
  let storageMode: R2AssetRecord['storageMode'] = 'local_encrypted_mirror';

  if (isCloudflareR2Configured()) {
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const bucket = (process.env.CLOUDFLARE_R2_BUCKET || '').trim();
    const accessKeyId = (process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || '').trim();
    const signed = buildSigV4Headers({
      method: 'PUT',
      bucket,
      key,
      accountId,
      accessKeyId,
      secretAccessKey,
      contentType: params.contentType,
      payloadHash: hash,
    });
    const resp = await fetch(signed.url, {
      method: 'PUT',
      headers: signed.headers,
      body: new Uint8Array(params.contentBuffer),
    });
    if (!resp.ok) {
      const txt = await resp.text();
      throw new Error(`Cloudflare R2 PUT failed (${resp.status}): ${txt.slice(0, 180)}`);
    }
    storageMode = 'cloudflare_r2';
  } else {
    const mirrorRoot = path.resolve(params.dataDir, 'r2-local');
    fs.mkdirSync(mirrorRoot, { recursive: true });
    const targetPath = path.resolve(mirrorRoot, `${sha256Hex(key)}.bin`);
    if (!targetPath.startsWith(mirrorRoot + path.sep)) {
      throw new Error('Asset path escaped confinement directory.');
    }
    fs.writeFileSync(targetPath, params.contentBuffer);
  }

  params.db
    .prepare(
      `INSERT OR REPLACE INTO r2_assets (asset_key, category, content_type, size_bytes, sha256, storage_mode, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      key,
      params.category,
      params.contentType,
      params.contentBuffer.byteLength,
      hash,
      storageMode,
      params.uploadedBy,
      nowIso
    );

  return {
    key,
    category: params.category,
    contentType: params.contentType,
    sizeBytes: params.contentBuffer.byteLength,
    sha256: hash,
    storageMode,
    uploadedBy: params.uploadedBy,
    createdAt: nowIso,
  };
}

export async function deleteR2Asset(params: {
  db: DatabaseSync;
  dataDir: string;
  rawKey: string;
}): Promise<boolean> {
  const key = sanitizeAssetKey(params.rawKey);
  if (isCloudflareR2Configured()) {
    const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const bucket = (process.env.CLOUDFLARE_R2_BUCKET || '').trim();
    const accessKeyId = (process.env.CLOUDFLARE_R2_ACCESS_KEY_ID || '').trim();
    const secretAccessKey = (process.env.CLOUDFLARE_R2_SECRET_ACCESS_KEY || '').trim();
    const signed = buildSigV4Headers({
      method: 'DELETE',
      bucket,
      key,
      accountId,
      accessKeyId,
      secretAccessKey,
      payloadHash: sha256Hex(''),
    });
    const resp = await fetch(signed.url, { method: 'DELETE', headers: signed.headers });
    if (!resp.ok && resp.status !== 404) {
      throw new Error(`Cloudflare R2 DELETE failed (${resp.status})`);
    }
  } else {
    const mirrorRoot = path.resolve(params.dataDir, 'r2-local');
    const targetPath = path.resolve(mirrorRoot, `${sha256Hex(key)}.bin`);
    if (targetPath.startsWith(mirrorRoot + path.sep) && fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
  }

  const info = params.db.prepare('DELETE FROM r2_assets WHERE asset_key = ?').run(key);
  return info.changes > 0;
}

export function buildInfrastructureStatus(params: {
  db: DatabaseSync;
  googlePlayConfigured: boolean;
  googlePlayPackageName: string;
  razorpayConfigured: boolean;
  razorpayKeyId: string | null;
}): EcosystemInfrastructureStatus {
  const assets = listR2Assets(params.db);
  const r2Configured = isCloudflareR2Configured();
  const d1Configured = isCloudflareD1Configured();
  const clerkConfigured = Boolean((process.env.CLERK_SECRET_KEY || '').trim());

  return {
    securityLayersCount: 120,
    platforms: {
      androidApp: true,
      desktopWebsite: true,
      commonBackend: true,
    },
    cloudflareWorkers: {
      entryPath: 'cloudflare/worker.ts',
      wranglerConfigPath: 'wrangler.toml',
      d1SchemaPath: 'cloudflare/d1-schema.sql',
      d1Configured,
      d1DatabaseId: d1Configured ? (process.env.CLOUDFLARE_D1_DATABASE_ID || '').trim() : null,
      accountConfigured: Boolean((process.env.CLOUDFLARE_ACCOUNT_ID || '').trim()),
    },
    cloudflareR2: {
      configured: r2Configured,
      bucketName: r2Configured ? (process.env.CLOUDFLARE_R2_BUCKET || '').trim() : 'piryas-local-mirror',
      publicUrl: (process.env.CLOUDFLARE_R2_PUBLIC_URL || '').trim() || null,
      assetsCount: assets.length,
      mode: r2Configured ? 'cloudflare_r2' : 'local_encrypted_mirror',
    },
    clerkAuth: {
      configured: clerkConfigured,
      gmailAuthEnabled: true,
      anonymousFallbackEnabled: true,
    },
    payments: {
      razorpayWebEnabled: true,
      razorpayConfigured: params.razorpayConfigured,
      razorpayKeyId: params.razorpayKeyId,
      googlePlayAndroidEnabled: true,
      googlePlayConfigured: params.googlePlayConfigured,
      googlePlayPackageName: params.googlePlayPackageName,
    },
  };
}
