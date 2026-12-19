import type { DatabaseSync } from 'node:sqlite';

export interface LockoutRecord {
  count: number;
  firstAttemptAt: number;
  lockedUntil: number;
}

export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
  backend: 'sqlite' | 'redis_configured';
}

export class PersistentSecurityStore {
  private readonly db: DatabaseSync;
  private readonly redisConfigured: boolean;

  constructor(db: DatabaseSync) {
    this.db = db;
    this.redisConfigured = Boolean((process.env.REDIS_URL || '').trim());
  }

  public isRedisConfigured(): boolean {
    return this.redisConfigured;
  }

  public checkSlidingWindowRateLimit(
    bucketKey: string,
    limit: number,
    windowMs: number,
    nowMs = Date.now()
  ): RateLimitCheckResult {
    const row = this.db
      .prepare('SELECT hits_json FROM rate_limits WHERE bucket_key = ?')
      .get(bucketKey) as { hits_json: string } | undefined;

    let hits: number[] = [];
    if (row?.hits_json) {
      try {
        const parsed = JSON.parse(row.hits_json);
        if (Array.isArray(parsed)) {
          hits = parsed.filter((ts): ts is number => typeof ts === 'number' && nowMs - ts < windowMs);
        }
      } catch {
        hits = [];
      }
    }

    if (hits.length >= limit) {
      const oldest = hits[0] ?? nowMs;
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(1000, windowMs - (nowMs - oldest)),
        backend: this.redisConfigured ? 'redis_configured' : 'sqlite',
      };
    }

    hits.push(nowMs);
    this.db
      .prepare(
        'INSERT OR REPLACE INTO rate_limits (bucket_key, hits_json, updated_at_ms) VALUES (?, ?, ?)'
      )
      .run(bucketKey, JSON.stringify(hits), nowMs);

    return {
      allowed: true,
      remaining: Math.max(0, limit - hits.length),
      retryAfterMs: 0,
      backend: this.redisConfigured ? 'redis_configured' : 'sqlite',
    };
  }

  public getLockout(lockKey: string, nowMs = Date.now()): LockoutRecord {
    const row = this.db
      .prepare('SELECT count, first_attempt_at, locked_until FROM auth_lockouts WHERE lock_key = ?')
      .get(lockKey) as
      | { count: number; first_attempt_at: number; locked_until: number }
      | undefined;
    if (!row) {
      return { count: 0, firstAttemptAt: nowMs, lockedUntil: 0 };
    }
    return {
      count: row.count,
      firstAttemptAt: row.first_attempt_at,
      lockedUntil: row.locked_until,
    };
  }

  public checkLockout(
    lockKey: string,
    windowMs: number,
    nowMs = Date.now()
  ): { locked: boolean; retryAfterSec: number; rec: LockoutRecord } {
    const rec = this.getLockout(lockKey, nowMs);
    if (rec.lockedUntil > nowMs) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((rec.lockedUntil - nowMs) / 1000)),
        rec,
      };
    }
    if (rec.firstAttemptAt > 0 && nowMs - rec.firstAttemptAt > windowMs) {
      this.clearFailures(lockKey);
      const reset: LockoutRecord = { count: 0, firstAttemptAt: nowMs, lockedUntil: 0 };
      return { locked: false, retryAfterSec: 0, rec: reset };
    }
    return { locked: false, retryAfterSec: 0, rec };
  }

  public recordFailure(
    lockKey: string,
    maxAttempts: number,
    windowMs: number,
    lockoutMs: number,
    nowMs = Date.now()
  ): LockoutRecord {
    const current = this.getLockout(lockKey, nowMs);
    const expiredWindow = current.firstAttemptAt === 0 || nowMs - current.firstAttemptAt > windowMs;
    const nextCount = expiredWindow ? 1 : current.count + 1;
    const nextFirst = expiredWindow ? nowMs : current.firstAttemptAt;
    const nextLockedUntil = nextCount >= maxAttempts ? nowMs + lockoutMs : current.lockedUntil;

    this.db
      .prepare(
        'INSERT OR REPLACE INTO auth_lockouts (lock_key, count, first_attempt_at, locked_until) VALUES (?, ?, ?, ?)'
      )
      .run(lockKey, nextCount, nextFirst, nextLockedUntil);

    return {
      count: nextCount,
      firstAttemptAt: nextFirst,
      lockedUntil: nextLockedUntil,
    };
  }

  public clearFailures(lockKey: string): void {
    this.db.prepare('DELETE FROM auth_lockouts WHERE lock_key = ?').run(lockKey);
  }

  public revokeTokenJti(tokenType: 'admin' | 'user', jti: string, expiresAtMs: number): void {
    if (!jti) return;
    this.db
      .prepare(
        'INSERT OR REPLACE INTO revoked_tokens (token_type, jti, expires_at_ms, revoked_at) VALUES (?, ?, ?, ?)'
      )
      .run(tokenType, jti, expiresAtMs, new Date().toISOString());
    if (tokenType === 'admin') {
      this.db.prepare('UPDATE admin_sessions SET revoked = 1 WHERE jti = ?').run(jti);
    }
  }

  public isTokenJtiRevoked(tokenType: 'admin' | 'user', jti: string): boolean {
    if (!jti) return true;
    const row = this.db
      .prepare('SELECT 1 AS found FROM revoked_tokens WHERE token_type = ? AND jti = ?')
      .get(tokenType, jti) as { found: number } | undefined;
    if (row?.found === 1) return true;
    if (tokenType === 'admin') {
      const sess = this.db
        .prepare('SELECT revoked FROM admin_sessions WHERE jti = ?')
        .get(jti) as { revoked: number } | undefined;
      if (sess && sess.revoked === 1) return true;
    }
    return false;
  }

  public pruneExpiredEntries(nowMs = Date.now()): void {
    this.db.prepare('DELETE FROM revoked_tokens WHERE expires_at_ms < ?').run(nowMs - 86_400_000);
    this.db.prepare('DELETE FROM otp_challenges WHERE expires_at_ms < ?').run(nowMs - 86_400_000);
  }
}
