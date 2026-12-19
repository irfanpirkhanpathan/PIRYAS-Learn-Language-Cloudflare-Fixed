import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  Eye,
  FileCheck2,
  Fingerprint,
  HardDrive,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  createInitial120Checkpoints,
  runLiveSecurityVerificationSuite,
  type SecurityVerificationSummary,
} from '../data/securityCheckpoints';
import {
  beginTotpEnrollment,
  confirmAndEnableTotp,
  disableLocalVault,
  enrollDeviceBiometrics,
  getLocalAuthStatus,
  revokeAuthorizedDevice,
  secureLockSession,
  setupLocalPassphraseVault,
  verifyDeviceBiometrics,
  verifyPassphraseAndUnlock,
} from '../lib/authSecurity';
import {
  createEncryptedBackupFile,
  dryRunVerifyBackup,
  exportAllLocalDataSnapshot,
  getRecentWalEntries,
  restoreFromEncryptedBackup,
  simulateInterruptedWalTransactionTest,
  wipeAllLocalDataSecurely,
} from '../lib/offlineDb';
import {
  runSingleDeviceBenchmark,
  SERVER_LOAD_SCENARIOS,
} from '../lib/perfBenchmark';
import type {
  DeviceBenchmarkResult,
  IntegrityReport,
  LocalAuthStatus,
  PrivacySettings,
  SecurityAuditTrailEntry,
  SecurityCategory,
  SecurityCheckpoint,
  SecurityCheckpointStatus,
  UserProfile,
  WalEntry,
} from '../types/piryas';

type SecuritySubTab = 'checkpoints' | 'auth2fa' | 'privacy_backup' | 'performance';

interface SecurityAuditDashboardProps {
  profile: UserProfile;
  isSignedIn: boolean;
  adminToken?: string | null;
  serverAuditTrail?: SecurityAuditTrailEntry[];
  privacySettings: PrivacySettings;
  integrityReport: IntegrityReport | null;
  onUpdatePrivacySettings: (next: PrivacySettings) => Promise<void>;
  onRestoreCompleted: () => Promise<void>;
  onWipeCompleted: () => Promise<void>;
  onRefreshIntegrity: () => Promise<IntegrityReport>;
  onAuditCompleted?: (summary: SecurityVerificationSummary) => void;
}

const CATEGORIES: SecurityCategory[] = [
  'Authentication & Identity Security',
  'Authorization & Access Control',
  'Database & RLS Security',
  'Input Validation & Injection Defense',
  'Session, Cookie & Token Security',
  'Network, Transport & API Hardening',
  'Data Privacy & Anonymity Protection',
  'Secrets & Key Management',
  'Payment & Subscription Integrity',
  'Offline/Client Security & Integrity',
  'Logging, Monitoring & Incident Readiness',
  'CI/CD, Testing & Release Gate',
];

const STATUS_FILTERS: Array<'all' | SecurityCheckpointStatus> = [
  'all',
  'Verified',
  'Partially Verified',
  'Failed',
  'Not Implemented',
  'Not Applicable',
];

export const SecurityAuditDashboard: React.FC<SecurityAuditDashboardProps> = ({
  profile,
  isSignedIn,
  adminToken,
  serverAuditTrail = [],
  privacySettings,
  integrityReport,
  onUpdatePrivacySettings,
  onRestoreCompleted,
  onWipeCompleted,
  onRefreshIntegrity,
  onAuditCompleted,
}) => {
  const [subTab, setSubTab] = useState<SecuritySubTab>('checkpoints');

  // 120 Checkpoints state
  const [checkpoints, setCheckpoints] = useState<SecurityCheckpoint[]>(() =>
    createInitial120Checkpoints()
  );
  const [runningAudit, setRunningAudit] = useState(false);
  const [lastAuditAt, setLastAuditAt] = useState<string | null>(null);
  const [localAuditTrail, setLocalAuditTrail] = useState<SecurityAuditTrailEntry[]>(serverAuditTrail);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | SecurityCheckpointStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Auth & 2FA state
  const [authStatus, setAuthStatus] = useState<LocalAuthStatus | null>(null);
  const [newPassphrase, setNewPassphrase] = useState('');
  const [unlockPassphrase, setUnlockPassphrase] = useState('');
  const [unlockCode, setUnlockCode] = useState('');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  // TOTP enrollment state
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [totpConfirmCode, setTotpConfirmCode] = useState('');
  const [issuedRecoveryCodes, setIssuedRecoveryCodes] = useState<string[] | null>(null);

  // WAL & Privacy & Backup state
  const [walEntries, setWalEntries] = useState<WalEntry[]>([]);
  const [walTestResult, setWalTestResult] = useState<string | null>(null);
  const [localSnapshotJson, setLocalSnapshotJson] = useState<string | null>(null);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [restoreFileText, setRestoreFileText] = useState<string>('');
  const [restoreFileName, setRestoreFileName] = useState<string>('');
  const [dryRunResult, setDryRunResult] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [backupSuccess, setBackupSuccess] = useState<string | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // Performance benchmark state
  const [benchmark, setBenchmark] = useState<DeviceBenchmarkResult | null>(null);
  const [runningBench, setRunningBench] = useState(false);

  const refreshAuthAndWal = useCallback(async () => {
    const [status, wals] = await Promise.all([getLocalAuthStatus(), getRecentWalEntries(12)]);
    setAuthStatus(status);
    setWalEntries(wals);
  }, []);

  useEffect(() => {
    refreshAuthAndWal();
  }, [refreshAuthAndWal]);

  useEffect(() => {
    if (serverAuditTrail && serverAuditTrail.length > 0) {
      setLocalAuditTrail(serverAuditTrail);
    }
  }, [serverAuditTrail]);

  const summary = useMemo(() => {
    const total = checkpoints.length;
    const verified = checkpoints.filter((c) => c.status === 'Verified').length;
    const partiallyVerified = checkpoints.filter((c) => c.status === 'Partially Verified').length;
    const failed = checkpoints.filter((c) => c.status === 'Failed').length;
    const notImplemented = checkpoints.filter((c) => c.status === 'Not Implemented').length;
    const notApplicable = checkpoints.filter((c) => c.status === 'Not Applicable').length;
    const applicableTotal = Math.max(1, total - notApplicable);
    const verifiedPct = Math.round((verified / applicableTotal) * 100);
    const criticalOpen = checkpoints.filter(
      (c) => c.severity === 'Critical' && c.status !== 'Verified' && c.status !== 'Not Applicable'
    ).length;
    return {
      total,
      verified,
      partiallyVerified,
      failed,
      notImplemented,
      notApplicable,
      verifiedPct,
      criticalOpen,
    };
  }, [checkpoints]);

  const filteredCheckpoints = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return checkpoints.filter((cp) => {
      if (categoryFilter !== 'ALL' && cp.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && cp.status !== statusFilter) return false;
      if (
        q &&
        !cp.id.toLowerCase().includes(q) &&
        !cp.description.toLowerCase().includes(q) &&
        !cp.category.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [checkpoints, categoryFilter, statusFilter, searchTerm]);

  const handleRun117Audit = useCallback(async () => {
    setRunningAudit(true);
    try {
      const res = await runLiveSecurityVerificationSuite(adminToken || undefined);
      setCheckpoints(res.checkpoints);
      setLastAuditAt(res.summary.executedAt);
      if (res.auditTrail && res.auditTrail.length > 0) {
        setLocalAuditTrail(res.auditTrail);
      }
      onAuditCompleted?.(res.summary);
      await onRefreshIntegrity();
      await refreshAuthAndWal();
    } finally {
      setRunningAudit(false);
    }
  }, [adminToken, onAuditCompleted, onRefreshIntegrity, refreshAuthAndWal]);

  useEffect(() => {
    void handleRun117Audit();
  }, [handleRun117Audit]);

  // Auth handlers
  const handleCreateVaultPassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    try {
      const next = await setupLocalPassphraseVault(
        newPassphrase,
        privacySettings.autoLockMinutes
      );
      setAuthStatus(next);
      setNewPassphrase('');
      setAuthNotice('Local vault passphrase hashed with PBKDF2-SHA256 (150k iterations) and unlocked.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Failed to create local vault.');
    }
  };

  const handleUnlockVault = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthNotice(null);
    try {
      const res = await verifyPassphraseAndUnlock({
        passphrase: unlockPassphrase,
        totpOrRecoveryCode: unlockCode,
        sessionMinutes: privacySettings.autoLockMinutes,
      });
      setAuthStatus(res.status);
      if (!res.ok) {
        setAuthError(res.error || 'Verification failed.');
        return;
      }
      setUnlockPassphrase('');
      setUnlockCode('');
      setAuthNotice('Local vault session unlocked in volatile memory.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unlock error.');
    }
  };

  const handleStartTotpSetup = async () => {
    setAuthError(null);
    setAuthNotice(null);
    try {
      const { secretBase32, otpAuthUri } = await beginTotpEnrollment(
        profile.email || profile.displayName
      );
      const qrUrl = await QRCode.toDataURL(otpAuthUri, { width: 180, margin: 1 });
      setTotpSecret(secretBase32);
      setTotpQrDataUrl(qrUrl);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not initialize TOTP setup.');
    }
  };

  const handleConfirmTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpSecret) return;
    setAuthError(null);
    try {
      const { recoveryCodes } = await confirmAndEnableTotp(totpSecret, totpConfirmCode);
      setIssuedRecoveryCodes(recoveryCodes);
      setTotpSecret(null);
      setTotpQrDataUrl(null);
      setTotpConfirmCode('');
      setAuthNotice('TOTP 2FA enabled and encrypted at rest. Save your 8 single-use recovery codes below!');
      await refreshAuthAndWal();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Invalid TOTP verification code.');
    }
  };

  const handleEnrollBiometrics = async () => {
    setAuthError(null);
    setAuthNotice(null);
    try {
      const next = await enrollDeviceBiometrics(profile.displayName);
      setAuthStatus(next);
      setAuthNotice('Platform biometric passkey enrolled on this device.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Biometric enrollment failed.');
    }
  };

  const handleVerifyBiometrics = async () => {
    setAuthError(null);
    setAuthNotice(null);
    try {
      const next = await verifyDeviceBiometrics(privacySettings.autoLockMinutes);
      setAuthStatus(next);
      setAuthNotice('Biometric verification succeeded. Local vault unlocked.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Biometric unlock failed.');
    }
  };

  // Backup & Privacy handlers
  const handleInspectLocalData = async () => {
    const snap = await exportAllLocalDataSnapshot();
    setLocalSnapshotJson(JSON.stringify(snap, null, 2));
  };

  const handleDownloadPlainExport = async () => {
    const snap = await exportAllLocalDataSnapshot();
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `piryas-data-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadEncryptedBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setBackupError(null);
    setBackupSuccess(null);
    try {
      const encryptedStr = await createEncryptedBackupFile(backupPassphrase);
      const blob = new Blob([encryptedStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `piryas-encrypted-backup-${new Date().toISOString().slice(0, 10)}.piryas-backup.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupPassphrase('');
      setBackupSuccess('AES-256-GCM encrypted backup created. Run Dry-Run Verify on your downloaded file to confirm restore health.');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Failed to create encrypted backup.');
    }
  };

  const handleSelectBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoreFileName(file.name);
    setDryRunResult(null);
    setBackupError(null);
    setBackupSuccess(null);
    const reader = new FileReader();
    reader.onload = () => {
      setRestoreFileText(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.readAsText(file);
  };

  const handleDryRunVerify = async () => {
    setBackupError(null);
    setDryRunResult(null);
    try {
      const res = await dryRunVerifyBackup(restoreFileText, restorePassphrase);
      setDryRunResult(
        `Verified valid! Exported: ${res.exportedAt.slice(0, 19)} · Languages: ${res.languagesCount} · Total XP: ${res.totalXp} · Receipts: ${res.receiptsCount} · SHA-256: ${res.sha256.slice(0, 16)}...`
      );
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Dry-run verification failed.');
    }
  };

  const handleCommitRestore = async () => {
    setBackupError(null);
    setBackupSuccess(null);
    try {
      await restoreFromEncryptedBackup(restoreFileText, restorePassphrase);
      await onRestoreCompleted();
      await onRefreshIntegrity();
      await refreshAuthAndWal();
      setBackupSuccess('Backup restored atomically into IndexedDB and verified with SHA-256 checksums.');
    } catch (err) {
      setBackupError(err instanceof Error ? err.message : 'Restore failed.');
    }
  };

  const handleDeleteAllData = async () => {
    if (deleteConfirmText.trim() !== 'DELETE MY DATA') return;
    await wipeAllLocalDataSecurely();
    await disableLocalVault();
    setDeleteConfirmText('');
    setLocalSnapshotJson(null);
    await onWipeCompleted();
    await refreshAuthAndWal();
    setBackupSuccess('All local IndexedDB learning records, packs, audio cache, and vault credentials have been erased.');
  };

  const handleRunWalCrashTest = async () => {
    const res = await simulateInterruptedWalTransactionTest();
    setWalTestResult(res.details);
    await onRefreshIntegrity();
    await refreshAuthAndWal();
  };

  const handleRunPerfBenchmark = async () => {
    setRunningBench(true);
    try {
      const res = await runSingleDeviceBenchmark();
      setBenchmark(res);
    } finally {
      setRunningBench(false);
    }
  };

  const handleTogglePrivacy = async (key: keyof PrivacySettings, val: boolean) => {
    const next: PrivacySettings = {
      ...privacySettings,
      [key]: val,
      updatedAt: new Date().toISOString(),
    };
    await onUpdatePrivacySettings(next);
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header Banner */}
      <section className="bg-slate-900 text-white rounded-2xl p-6 sm:p-8 border border-slate-800 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-cyan-300">
              <ShieldCheck className="w-4 h-4" />
              <span>Enterprise Security, Vault & Reliability Center</span>
              <span aria-hidden="true">·</span>
              <span>120 Auditable Checkpoints</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
              Offline-First Protection, 2FA & Data Control
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Manage Gmail &amp; Clerk learner sign-in, CSPRNG UUID fallback, Argon2id user passwords, Admin Email OTP/TOTP 2FA, Cloudflare D1/R2 parity, WAL database integrity, AES-256-GCM encrypted backups, and honest live verification across all 120 security controls.
            </p>
          </div>

          <button
            type="button"
            onClick={handleRun117Audit}
            disabled={runningAudit}
            className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-slate-950 text-xs font-extrabold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-4 h-4" />
            {runningAudit ? 'Running Live Checks...' : 'Run Live Verification Suite'}
          </button>
        </div>

        {/* Sub-navigation Tabs */}
        <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
          {(
            [
              { id: 'checkpoints', label: '120 Security Checkpoints', icon: Shield },
              { id: 'auth2fa', label: 'Auth, 2FA & Devices', icon: KeyRound },
              { id: 'privacy_backup', label: 'Privacy, WAL & Backups', icon: Database },
              { id: 'performance', label: 'Performance & 100k Blueprint', icon: Activity },
            ] as { id: SecuritySubTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white text-slate-950'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* ==================================================================== */}
      {/* TAB 1: EXACTLY 117 SECURITY CHECKPOINTS                              */}
      {/* ==================================================================== */}
      {subTab === 'checkpoints' && (
        <div className="space-y-6">
          {/* Section 18 Honest KPI Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Verified Score</p>
              <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
                {summary.verifiedPct}%
              </p>
              <p className="text-[11px] text-slate-400">{summary.verified}/{summary.total - summary.notApplicable} applicable</p>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-900 rounded-xl p-4">
              <p className="text-xs text-emerald-700 dark:text-emerald-400">Verified</p>
              <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-400">
                {summary.verified}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 rounded-xl p-4">
              <p className="text-xs text-amber-700 dark:text-amber-400">Partially Verified</p>
              <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-amber-700 dark:text-amber-400">
                {summary.partiallyVerified}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900 rounded-xl p-4">
              <p className="text-xs text-rose-700 dark:text-rose-400">Failed</p>
              <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-rose-700 dark:text-rose-400">
                {summary.failed}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Not Impl / N/A</p>
              <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-slate-700 dark:text-slate-300">
                {summary.notImplemented} / {summary.notApplicable}
              </p>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">Critical Non-Verified</p>
              <p className="mt-1 font-mono text-2xl font-extrabold tabular-nums text-rose-600 dark:text-rose-400">
                {summary.criticalOpen}
              </p>
            </div>
          </div>

          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl p-4 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              <strong>Honest Green-Tick Policy:</strong> Only controls verified directly by live probes are marked <strong>Verified</strong>. Controls requiring external KMS/CI/WAF, multi-replica Redis, or live payment/SMTP credentials report <strong>Partially Verified</strong> or <strong>Not Implemented</strong>; inapplicable SQL/native items report <strong>Not Applicable</strong>.
            </span>
            {lastAuditAt && (
              <span className="font-mono text-[11px]">Last verified: {lastAuditAt.slice(0, 19)}Z</span>
            )}
          </div>

          {/* Filters */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col gap-3">
            <div className="flex flex-col lg:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search by SEC ID, description, or category..."
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                aria-label="Filter by security category"
              >
                <option value="ALL">All 12 Section 18 Categories (120)</option>
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat} ({checkpoints.filter((c) => c.category === cat).length})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              {STATUS_FILTERS.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
                    statusFilter === st
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {st === 'all' ? `All (${summary.total})` : st}
                </button>
              ))}
            </div>
          </div>

          {/* 117 Checkpoints List */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {filteredCheckpoints.map((cp) => {
              const isOpen = expandedId === cp.id;
              return (
                <div key={cp.id} className="p-4">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : cp.id)}
                    className="w-full text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-slate-500 tabular-nums">
                          #{String(cp.number).padStart(3, '0')} · {cp.id}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-indigo-700 dark:text-indigo-400">
                          {cp.category}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            cp.severity === 'Critical'
                              ? 'text-rose-600 dark:text-rose-400'
                              : cp.severity === 'High'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {cp.severity}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {cp.description}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold ${
                          cp.status === 'Verified'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : cp.status === 'Failed'
                              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                              : cp.status === 'Partially Verified'
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {cp.status === 'Verified' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : cp.status === 'Failed' ? (
                          <ShieldAlert className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5" />
                        )}
                        {cp.status}
                      </span>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div>
                        <p className="font-bold text-slate-700 dark:text-slate-300">Test Procedure</p>
                        <p className="mt-1 text-slate-600 dark:text-slate-400">{cp.testProcedure}</p>
                      </div>
                      <div>
                        <p className="font-bold text-slate-700 dark:text-slate-300">Expected Result</p>
                        <p className="mt-1 text-slate-600 dark:text-slate-400">{cp.expectedResult}</p>
                      </div>
                      <div>
                        <p className="font-bold text-slate-700 dark:text-slate-300">Actual Result</p>
                        <p className="mt-1 text-slate-900 dark:text-slate-200 font-medium">{cp.actualResult}</p>
                      </div>
                      <div>
                        <p className="font-bold text-slate-700 dark:text-slate-300">Evidence</p>
                        <p className="mt-1 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                          {cp.evidence}
                        </p>
                      </div>
                      <div className="md:col-span-2">
                        <p className="font-bold text-slate-700 dark:text-slate-300">Recommended Fix / Hardening</p>
                        <p className="mt-1 text-slate-600 dark:text-slate-400">{cp.recommendedFix}</p>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {localAuditTrail.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Persistent 120-Control Verification Audit Trail ({localAuditTrail.length})
              </h3>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {localAuditTrail.slice(0, 30).map((entry) => (
                  <div key={entry.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                        {entry.checkpointId}
                      </span>{' '}
                      <span className="text-slate-500">
                        {entry.previousStatus || 'Not Implemented'} &rarr;{' '}
                        <strong className="text-slate-900 dark:text-white">{entry.newStatus}</strong>
                      </span>
                      {(entry.evidence || entry.summary) && (
                        <p className="text-[11px] text-slate-500">{entry.evidence || entry.summary}</p>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {entry.actor || entry.verifiedBy || 'admin'} · {entry.timestamp.slice(0, 19)}Z
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: AUTHENTICATION, TOTP 2FA, BIOMETRICS & DEVICES (PHASE 4)      */}
      {/* ==================================================================== */}
      {subTab === 'auth2fa' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 space-y-6">
            {/* Explicit Scope Distinction */}
            <div className="bg-indigo-50 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 rounded-xl p-5 space-y-2">
              <h2 className="font-display text-base font-bold text-indigo-950 dark:text-indigo-100">
                Multi-Layer Identity Architecture: Gmail / Clerk Learner Auth vs Admin Zero-Trust Gate
              </h2>
              <p className="text-xs text-indigo-900 dark:text-indigo-200 leading-relaxed">
                <strong>1. Learner Account Auth:</strong> Normalized Gmail sign-up/login + optional Clerk token exchange + CSPRNG UUID v4 fallback, Argon2id password hashing, 8 one-time recovery codes &amp; HttpOnly rotating refresh tokens (forced role=learner).
              </p>
              <p className="text-xs text-indigo-900 dark:text-indigo-200 leading-relaxed">
                <strong>2. Optional Local Device Vault ({authStatus?.hasPassphrase ? (authStatus.isUnlocked ? 'Unlocked' : 'Locked') : 'Not Configured'}):</strong>{' '}
                Encrypts offline device backups with PBKDF2-SHA256, optional local TOTP &amp; WebAuthn biometrics.
              </p>
              <p className="text-xs text-indigo-900 dark:text-indigo-200 leading-relaxed">
                <strong>3. Exclusive Admin Gate (Unique ID + Passcode + 2FA):</strong>{' '}
                Only the verified Admin Unique ID / Email + scrypt passcode + mandatory 2FA unlocks Admin Panel and private server stores.
              </p>
            </div>

            {authNotice && (
              <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200">
                {authNotice}
              </div>
            )}
            {authError && (
              <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-800 dark:text-rose-200">
                {authError}
              </div>
            )}

            {/* Local Vault Passphrase Setup or Lock/Unlock */}
            {!authStatus?.hasPassphrase ? (
              <form
                onSubmit={handleCreateVaultPassphrase}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
              >
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Lock className="w-4 h-4 text-indigo-600" />
                  Create Local Vault Passphrase
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Your passphrase is never stored in plaintext. Only a salted 150,000-iteration PBKDF2-SHA256 verifier is saved in IndexedDB.
                </p>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={newPassphrase}
                  onChange={(e) => setNewPassphrase(e.target.value)}
                  placeholder="Enter strong passphrase (min 8 characters)..."
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                >
                  Create & Unlock Local Vault
                </button>
              </form>
            ) : !authStatus.isUnlocked ? (
              <form
                onSubmit={handleUnlockVault}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
              >
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Lock className="w-4 h-4 text-amber-600" />
                  Local Vault Locked
                </h3>
                <input
                  type="password"
                  required
                  value={unlockPassphrase}
                  onChange={(e) => setUnlockPassphrase(e.target.value)}
                  placeholder="Enter local vault passphrase..."
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                />
                {authStatus.totpEnabled && (
                  <input
                    type="text"
                    value={unlockCode}
                    onChange={(e) => setUnlockCode(e.target.value)}
                    placeholder="6-digit TOTP code or XXXX-XXXX recovery code..."
                    className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-white"
                  />
                )}
                <div className="flex flex-wrap gap-3">
                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                  >
                    Verify & Unlock
                  </button>
                  {authStatus.biometricEnabled && (
                    <button
                      type="button"
                      onClick={handleVerifyBiometrics}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                    >
                      <Fingerprint className="w-4 h-4 text-emerald-600" />
                      Unlock with Device Biometrics
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Unlock className="w-4 h-4 text-emerald-600" />
                      Local Vault Unlocked
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Session expires automatically at{' '}
                      {authStatus.sessionExpiresAtMs
                        ? new Date(authStatus.sessionExpiresAtMs).toLocaleTimeString()
                        : 'idle timeout'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      secureLockSession();
                      refreshAuthAndWal();
                      setAuthNotice('Session locked and ephemeral keys wiped from memory.');
                    }}
                    className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-bold cursor-pointer"
                  >
                    Secure Lock Now
                  </button>
                </div>

                {/* TOTP 2FA Enrollment */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        TOTP Two-Factor Authentication (RFC 6238)
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {authStatus.totpEnabled
                          ? `Active · ${authStatus.recoveryCodesRemaining} single-use recovery codes left`
                          : 'Encrypts your TOTP secret under your passphrase using AES-256-GCM.'}
                      </p>
                    </div>
                    {!authStatus.totpEnabled && !totpSecret && (
                      <button
                        type="button"
                        onClick={handleStartTotpSetup}
                        className="px-4 py-2 rounded-lg bg-indigo-600 text-white text-xs font-bold cursor-pointer"
                      >
                        Enable TOTP 2FA
                      </button>
                    )}
                  </div>

                  {totpSecret && totpQrDataUrl && (
                    <form
                      onSubmit={handleConfirmTotp}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row items-center gap-4">
                        <img
                          src={totpQrDataUrl}
                          alt="Scan TOTP QR code with Google Authenticator or Authy"
                          className="w-36 h-36 rounded-lg bg-white p-1.5 border border-slate-200"
                        />
                        <div className="space-y-2 text-xs">
                          <p className="font-bold text-slate-900 dark:text-white">
                            Scan with Authenticator App (Google Authenticator, 1Password, Authy)
                          </p>
                          <p className="text-slate-600 dark:text-slate-400">
                            Manual Base32 Key: <code className="font-mono font-bold select-all">{totpSecret}</code>
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <input
                              type="text"
                              required
                              maxLength={6}
                              value={totpConfirmCode}
                              onChange={(e) => setTotpConfirmCode(e.target.value)}
                              placeholder="Enter 6-digit code"
                              className="px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-mono text-sm w-40"
                            />
                            <button
                              type="submit"
                              className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold cursor-pointer"
                            >
                              Confirm 2FA
                            </button>
                          </div>
                        </div>
                      </div>
                    </form>
                  )}

                  {issuedRecoveryCodes && (
                    <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-2">
                      <p className="text-xs font-bold text-amber-950 dark:text-amber-100">
                        One-Time Recovery Codes (Store safely — shown once only!)
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
                        {issuedRecoveryCodes.map((rc) => (
                          <span
                            key={rc}
                            className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-center font-bold"
                          >
                            {rc}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {/* Device Biometrics */}
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Fingerprint className="w-4 h-4 text-emerald-600" />
                      Device Biometrics (WebAuthn Platform Passkey)
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {authStatus.biometricSupported
                        ? authStatus.biometricEnabled
                          ? 'Enrolled on this device.'
                          : 'Hardware/OS biometric authenticator supported.'
                        : 'Unavailable in this browser or sandboxed iframe context.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!authStatus.biometricSupported}
                    onClick={handleEnrollBiometrics}
                    className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    {authStatus.biometricEnabled ? 'Re-enroll Biometrics' : 'Enroll Biometrics'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Right Column: Authorized Devices */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-indigo-600" />
              Authorized Devices Registry
            </h3>
            {authStatus && authStatus.authorizedDevices.length > 0 ? (
              <div className="space-y-3">
                {authStatus.authorizedDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">
                        {dev.label} {dev.isCurrent ? '(Current Device)' : ''}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        Last verified: {dev.lastVerifiedAt.slice(0, 19)}Z
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await revokeAuthorizedDevice(dev.id);
                        await refreshAuthAndWal();
                      }}
                      className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 text-xs font-semibold hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      Revoke
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Create a local vault passphrase to register and manage authorized devices.
              </p>
            )}
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: PRIVACY CONTROLS, WAL INTEGRITY & ENCRYPTED BACKUPS (PHASES 5,8) */}
      {/* ==================================================================== */}
      {subTab === 'privacy_backup' && (
        <div className="space-y-6">
          {backupError && (
            <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-800 dark:text-rose-200">
              {backupError}
            </div>
          )}
          {backupSuccess && (
            <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200">
              {backupSuccess}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Granular Privacy & Permissions */}
            <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Eye className="w-4 h-4 text-indigo-600" />
                Privacy & Online Feature Controls
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Private learning records stay locally in IndexedDB. Disable optional cloud services anytime to run 100% on-device.
              </p>

              <div className="space-y-3">
                {(
                  [
                    {
                      key: 'allowOnlineAi',
                      title: 'Optional Cloud Gemini AI Enhancement',
                      desc: 'When off, Piryas AI Coach runs strictly on the local offline linguistic engine.',
                    },
                    {
                      key: 'allowCloudSync',
                      title: 'Firebase Cloud Sync & Leaderboards',
                      desc: 'When off, study progress stays strictly on this device.',
                    },
                    {
                      key: 'allowCloudTts',
                      title: 'Cloud Native Studio Audio (TTS)',
                      desc: 'When off, pronunciation uses cached offline clips and browser SpeechSynthesis.',
                    },
                  ] as const
                ).map((item) => {
                  const enabled = privacySettings[item.key];
                  return (
                    <div
                      key={item.key}
                      className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-4"
                    >
                      <div>
                        <p className="text-xs font-bold text-slate-900 dark:text-white">{item.title}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{item.desc}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleTogglePrivacy(item.key, !enabled)}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold shrink-0 cursor-pointer ${
                          enabled
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-300 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {enabled ? 'Enabled' : 'Disabled'}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={handleInspectLocalData}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Inspect Stored Data
                </button>
                <button
                  type="button"
                  onClick={handleDownloadPlainExport}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Portable JSON
                </button>
              </div>
            </div>

            {/* WAL Integrity & Crash Recovery */}
            <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-emerald-600" />
                  Database Integrity & WAL Crash Recovery
                </h2>
                <button
                  type="button"
                  onClick={async () => {
                    await onRefreshIntegrity();
                    await refreshAuthAndWal();
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Verify SHA-256
                </button>
              </div>

              {integrityReport && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                    <p className="text-slate-500">Status</p>
                    <p className={`font-bold ${integrityReport.healthy ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {integrityReport.healthy ? 'Healthy' : 'Tamper Alert'}
                    </p>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                    <p className="text-slate-500">Verified Keys</p>
                    <p className="font-mono font-bold tabular-nums">{integrityReport.recordsVerified}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                    <p className="text-slate-500">WAL Rolled Back</p>
                    <p className="font-mono font-bold tabular-nums">{integrityReport.walRolledBack}</p>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800">
                    <p className="text-slate-500">Schema</p>
                    <p className="font-mono font-bold tabular-nums">v{integrityReport.migrationVersion}</p>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleRunWalCrashTest}
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
                >
                  Test Interrupted WAL Recovery
                </button>
                {walTestResult && (
                  <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                    {walTestResult}
                  </span>
                )}
              </div>

              <div className="max-h-40 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800 text-[11px] font-mono">
                {walEntries.slice(0, 6).map((w) => (
                  <div key={w.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <span className="truncate text-slate-700 dark:text-slate-300">{w.operation}</span>
                    <span
                      className={
                        w.status === 'committed'
                          ? 'text-emerald-600 font-bold'
                          : w.status === 'rolled_back'
                            ? 'text-amber-600 font-bold'
                            : 'text-rose-600 font-bold'
                      }
                    >
                      {w.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Encrypted Backup Creation & Verified Restore */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleDownloadEncryptedBackup}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4"
            >
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Download className="w-4 h-4 text-blue-600" />
                Create AES-256-GCM Encrypted Backup
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Encrypts your profile, XP, mastered vocabulary, receipts, and privacy preferences with PBKDF2-SHA256 + AES-256-GCM + SHA-256 integrity hashes.
              </p>
              <input
                type="password"
                minLength={8}
                required
                value={backupPassphrase}
                onChange={(e) => setBackupPassphrase(e.target.value)}
                placeholder="Enter backup encryption passphrase (min 8 chars)..."
                className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
              />
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
              >
                Encrypt & Download .piryas-backup.json
              </button>
            </form>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Upload className="w-4 h-4 text-emerald-600" />
                Verify & Restore Encrypted Backup
              </h3>
              <div className="flex flex-wrap items-center gap-3">
                <label className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                  Choose .piryas-backup.json
                  <input
                    type="file"
                    accept=".json"
                    onChange={handleSelectBackupFile}
                    className="hidden"
                  />
                </label>
                {restoreFileName && (
                  <span className="text-xs font-mono text-slate-600 dark:text-slate-300">
                    {restoreFileName}
                  </span>
                )}
              </div>
              <input
                type="password"
                value={restorePassphrase}
                onChange={(e) => setRestorePassphrase(e.target.value)}
                placeholder="Enter backup passphrase..."
                className="w-full px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm"
              />
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={!restoreFileText || !restorePassphrase}
                  onClick={handleDryRunVerify}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-indigo-500 text-indigo-700 dark:text-indigo-300 text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  <FileCheck2 className="w-4 h-4" />
                  Dry-Run Verify (Non-Destructive)
                </button>
                <button
                  type="button"
                  disabled={!restoreFileText || !restorePassphrase}
                  onClick={handleCommitRestore}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  Restore Atomically
                </button>
              </div>
              {dryRunResult && (
                <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  {dryRunResult}
                </p>
              )}
            </div>
          </div>

          {localSnapshotJson && (
            <div className="bg-slate-950 text-slate-100 rounded-xl p-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-cyan-300">Live Local Data Inspector (IndexedDB Snapshot)</span>
                <button
                  type="button"
                  onClick={() => setLocalSnapshotJson(null)}
                  className="text-xs text-slate-400 hover:text-white cursor-pointer"
                >
                  Close
                </button>
              </div>
              <pre className="text-[11px] font-mono max-h-64 overflow-auto whitespace-pre-wrap">
                {localSnapshotJson}
              </pre>
            </div>
          )}

          {/* Safe Data Erasure */}
          <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-xl p-6 space-y-3">
            <h3 className="font-display text-base font-bold text-rose-900 dark:text-rose-200 flex items-center gap-2">
              <Trash2 className="w-4 h-4" />
              Erase All Local Data (Protected Confirmation)
            </h3>
            <p className="text-xs text-rose-800 dark:text-rose-300">
              Type <code className="font-mono font-bold">DELETE MY DATA</code> below to permanently wipe all offline packs, audio cache, learning progress, and local vault credentials from this device.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="Type DELETE MY DATA"
                className="px-4 py-2 rounded-lg bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 text-xs font-mono"
              />
              <button
                type="button"
                disabled={deleteConfirmText.trim() !== 'DELETE MY DATA'}
                onClick={handleDeleteAllData}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
              >
                Confirm Permanent Local Wipe
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4: SINGLE-DEVICE BENCHMARK & 100K SCALING BLUEPRINT (PHASE 7)    */}
      {/* ==================================================================== */}
      {subTab === 'performance' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Single-Device Real Performance Benchmark
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Measures actual IndexedDB, Web Crypto AES-256-GCM, and CPU history filtering on this physical device (distinct from multi-user server load testing).
                </p>
              </div>
              <button
                type="button"
                onClick={handleRunPerfBenchmark}
                disabled={runningBench}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer"
              >
                <Activity className="w-4 h-4" />
                {runningBench ? 'Measuring...' : 'Run Device Benchmark'}
              </button>
            </div>

            {benchmark && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800">
                  <p className="text-slate-500">Device Profile</p>
                  <p className="mt-1 font-bold text-slate-900 dark:text-white">
                    {benchmark.deviceTier} ({benchmark.hardwareConcurrency} cores)
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800">
                  <p className="text-slate-500">IndexedDB 50x Write / Read</p>
                  <p className="mt-1 font-mono font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {benchmark.idbWriteMs}ms / {benchmark.idbReadMs}ms
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800">
                  <p className="text-slate-500">AES-256-GCM Enc / Dec</p>
                  <p className="mt-1 font-mono font-bold tabular-nums text-indigo-600 dark:text-indigo-400">
                    {benchmark.aesEncryptMs}ms / {benchmark.aesDecryptMs}ms
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800">
                  <p className="text-slate-500">2,500-History Filter</p>
                  <p className="mt-1 font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {benchmark.historyFilterMs}ms
                  </p>
                </div>
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Multi-User Server Load Scenarios (1,000 / 10,000 / 100,000 Concurrent Users)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Honest reporting: Multi-user concurrency cannot be verified inside a single browser tab. These scenarios require external distributed k6/Artillery infrastructure against deployed cloud services.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2.5 pr-4">Concurrent Users</th>
                    <th className="py-2.5 pr-4">Target RPS</th>
                    <th className="py-2.5 pr-4">p95 Latency Budget</th>
                    <th className="py-2.5 pr-4">Required Infrastructure</th>
                    <th className="py-2.5">Verification Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {SERVER_LOAD_SCENARIOS.map((sc) => (
                    <tr key={sc.concurrentUsers}>
                      <td className="py-3 pr-4 font-mono font-bold tabular-nums">
                        {sc.concurrentUsers.toLocaleString()}
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums">{sc.targetRps.toLocaleString()} req/s</td>
                      <td className="py-3 pr-4 font-mono tabular-nums">&lt; {sc.p95BudgetMs}ms</td>
                      <td className="py-3 pr-4 text-slate-600 dark:text-slate-300">{sc.architectureRequirement}</td>
                      <td className="py-3 font-semibold text-amber-700 dark:text-amber-400">
                        Not Tested (Requires External Load Infra)
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
