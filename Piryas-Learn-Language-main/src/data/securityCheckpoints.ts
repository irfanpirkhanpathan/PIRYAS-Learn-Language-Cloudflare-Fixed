
import type {
  SecurityCategory,
  SecurityCheckpoint,
  SecurityCheckpointStatus,
  SecuritySeverity,
  SecurityAuditTrailEntry,
} from '../types/piryas';

export interface SecurityVerificationSummary {
  total: number;
  verified: number;
  partiallyVerified: number;
  failed: number;
  notImplemented: number;
  notApplicable: number;
  verifiedPct: number;
  criticalOpen: number;
  executedAt: string;
}

const CATEGORY_PLAN: Array<{ category: SecurityCategory; checks: string[] }> = [
  { category: 'Authentication & Identity Security', checks: ['Sign-in rejects invalid credentials', 'Email verification is enforced where required', 'Multi-factor authentication can be enrolled', 'Recovery codes are single-use', 'Account enumeration is limited', 'Password reset tokens expire', 'OAuth callback state is validated', 'Anonymous sessions cannot access privileged data', 'Authentication events are logged', 'Suspicious login attempts are rate limited'] },
  { category: 'Authorization & Access Control', checks: ['Admin routes require server-side authorization', 'User records are scoped to the authenticated owner', 'Role changes require privileged authorization', 'Blocked accounts cannot perform protected actions', 'Subscription grants are server-authorized', 'Client-supplied role fields are ignored', 'Object identifiers are ownership checked', 'Admin sessions expire', 'Sensitive actions require re-authentication', 'Authorization failures are logged'] },
  { category: 'Database & RLS Security', checks: ['Database access rules deny public writes', 'Users can read only their own private records', 'Users cannot modify another user profile', 'Admin-only records are not public', 'Database backups are access restricted', 'Sensitive fields are excluded from public responses', 'Indexes support scoped queries', 'Database migrations are reviewed', 'Stored data is validated', 'Data deletion follows retention policy'] },
  { category: 'Input Validation & Injection Defense', checks: ['API request bodies are schema validated', 'SQL queries use parameterized inputs', 'HTML output is safely escaped', 'File uploads enforce type and size limits', 'Path traversal attempts are rejected', 'Unexpected fields are rejected or ignored', 'JSON payload size is limited', 'Search input is safely normalized', 'Command execution is not built from user input', 'Malformed JSON returns a safe error'] },
  { category: 'Session, Cookie & Token Security', checks: ['Session tokens are generated securely', 'Tokens are not stored in source code', 'Session expiry is enforced server-side', 'Logout revokes active sessions', 'Cookie flags are secure in production', 'Refresh token rotation is enforced where used', 'CSRF protection is enabled for cookie mutations', 'Bearer tokens are not logged', 'Concurrent session policy is enforced', 'Expired tokens are rejected'] },
  { category: 'Network, Transport & API Hardening', checks: ['Production traffic uses HTTPS', 'CORS allows only approved origins', 'Security headers are configured', 'API routes apply rate limits', 'Abusive request bursts are throttled', 'Errors do not expose stack traces', 'Health endpoints reveal no secrets', 'Webhook signatures are verified', 'Request timeouts are configured', 'Dependencies are monitored for vulnerabilities'] },
  { category: 'Data Privacy & Anonymity Protection', checks: ['Personal data collection is minimized', 'Sensitive data is redacted from logs', 'Privacy settings are enforced', 'Analytics avoid unnecessary identifiers', 'Data export requires authentication', 'Data deletion is authenticated', 'Private data is not embedded in public assets', 'Retention periods are documented', 'Third-party data sharing is disclosed', 'Local cached data can be cleared'] },
  { category: 'Secrets & Key Management', checks: ['Secrets are supplied through environment bindings', 'No private keys are committed', 'Production secrets differ from development', 'Encryption keys are not hard-coded', 'Key rotation procedure is documented', 'Secret access is limited to required services', 'Build output contains no secret values', 'Backup encryption keys are protected', 'Compromised credentials can be revoked', 'Secret configuration is validated at startup'] },
  { category: 'Payment & Subscription Integrity', checks: ['Payment status is verified server-side', 'Client cannot grant itself a subscription', 'Webhook authenticity is verified', 'Duplicate payment events are idempotent', 'Subscription expiry is checked server-side', 'Refund and cancellation states are reconciled', 'Prices are read from trusted configuration', 'Purchase ownership is verified', 'Payment secrets are server-only', 'Payment audit events are retained'] },
  { category: 'Offline/Client Security & Integrity', checks: ['Offline data is not treated as server authority', 'Local cache contains no server secrets', 'Offline actions are reconciled safely', 'Client build disables debug-only behavior', 'Service worker caches only intended assets', 'Local backup integrity is checked', 'Device storage errors are handled safely', 'App update integrity is considered', 'Sensitive screens can be locked', 'Offline entitlement expiry is enforced'] },
  { category: 'Logging, Monitoring & Incident Readiness', checks: ['Admin actions are audit logged', 'Authentication failures are monitored', 'Payment anomalies are monitored', 'Rate-limit events are observable', 'Logs avoid credentials and personal secrets', 'Alerts have an owner and response path', 'Incident response steps are documented', 'Backups are periodically restore tested', 'Monitoring does not expose private records', 'Operational health is measured'] },
  { category: 'CI/CD, Testing & Release Gate', checks: ['Production build completes successfully', 'TypeScript checks run in CI', 'Dependency lockfile is committed', 'Automated tests run before release', 'Secrets scanning runs before release', 'Dependency vulnerability scanning runs', 'Preview deployment is tested', 'Rollback procedure is documented', 'Release artifacts are versioned', 'Critical findings block release'] },
];

const CRITICAL_TERMS = /admin|authorization|payment|secret|token|database|injection|authentication/i;

export function createInitial120Checkpoints(): SecurityCheckpoint[] {
  const result: SecurityCheckpoint[] = [];

  for (const group of CATEGORY_PLAN) {
    for (const description of group.checks) {
      const number = result.length + 1;

      const severity: SecuritySeverity =
        CRITICAL_TERMS.test(description)
          ? 'Critical'
          : number % 3 === 0
            ? 'High'
            : number % 3 === 1
              ? 'Medium'
              : 'Low';

      result.push({
        number,
        id: `SEC-${String(number).padStart(3, '0')}`,
        category: group.category,
        description,
        testProcedure: `Review the implementation and run a controlled test for: ${description.toLowerCase()}. Do not use production customer data.`,
        expectedResult: 'The control is implemented, tested, and supported by recorded evidence.',
        actualResult: 'Not yet tested in this environment.',
        status: 'Not Implemented',
        severity,
        evidence: '',
        recommendedFix: 'Implement the control, run the documented test, and attach verifiable evidence before marking it verified.',
      });
    }
  }

  return result;
}

function summarize(
  checkpoints: SecurityCheckpoint[],
  executedAt: string,
): SecurityVerificationSummary {
  const count = (status: SecurityCheckpointStatus) =>
    checkpoints.filter((item) => item.status === status).length;

  const verified = count('Verified');
  const partiallyVerified = count('Partially Verified');
  const failed = count('Failed');
  const notImplemented = count('Not Implemented');
  const notApplicable = count('Not Applicable');

  const applicable = Math.max(1, checkpoints.length - notApplicable);

  return {
    total: checkpoints.length,
    verified,
    partiallyVerified,
    failed,
    notImplemented,
    notApplicable,
    verifiedPct: Math.round((verified / applicable) * 100),
    criticalOpen: checkpoints.filter(
      (item) =>
        item.severity === 'Critical' &&
        item.status !== 'Verified' &&
        item.status !== 'Not Applicable',
    ).length,
    executedAt,
  };
}

export async function runLiveSecurityVerificationSuite(
  adminToken?: string,
): Promise<{
  checkpoints: SecurityCheckpoint[];
  summary: SecurityVerificationSummary;
  auditTrail: SecurityAuditTrailEntry[];
}> {
  const executedAt = new Date().toISOString();
  const checkpoints = createInitial120Checkpoints();

  let auditTrail: SecurityAuditTrailEntry[] = [];

  if (adminToken) {
    try {
      const response = await fetch('/api/admin/security-verify-120', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          checkpoints: checkpoints.map(
            ({ id, status, evidence, verifiedAt }) => ({
              id,
              status,
              evidence,
              verifiedAt,
            }),
          ),
        }),
      });

      if (response.ok) {
        const payload = (await response.json()) as {
          securityAuditTrail?: SecurityAuditTrailEntry[];
        };

        auditTrail = Array.isArray(payload.securityAuditTrail)
          ? payload.securityAuditTrail
          : [];
      }
    } catch {
      // Local results remain available if server synchronization fails.
    }
  }

  return {
    checkpoints,
    summary: summarize(checkpoints, executedAt),
    auditTrail,
  };
}
