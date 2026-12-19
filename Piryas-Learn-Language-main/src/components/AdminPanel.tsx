import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Award,
  Ban,
  Bell,
  BookOpen,
  Bot,
  CheckCircle2,
  Cloud,
  CreditCard,
  Database,
  DollarSign,
  Download,
  FileWarning,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tag,
  Trash2,
  Trophy,
  Unlock,
  UserCheck,
  Users,
} from 'lucide-react';
import QRCode from 'qrcode';
import { formatCurrencyAmount } from '../data/gamification';
import { LANGUAGES } from '../data/languages';
import {
  runLiveSecurityVerificationSuite,
  type SecurityVerificationSummary,
} from '../data/securityCheckpoints';
import { generatePersonalizedTournamentExam } from '../data/tournamentBank';
import type {
  AdminAnnouncement,
  AdminAuditLogEntry,
  AdminAuthLogEntry,
  AdminBanner,
  AdminChampionship,
  AdminContentItem,
  AdminPlanOverride,
  AdminRole,
  AdminRulePermission,
  AdminTransactionRecord,
  AdminUserRecord,
  AdminWebhookLogEntry,
  AiAccessLogEntry,
  AiGatewayConfig,
  AppReportRecord,
  CEFRLevel,
  DbHealthStatus,
  DiamondRewardLedgerEntry,
  EcosystemInfrastructureStatus,
  FreePlanConfig,
  GooglePlayAnalyticsSummary,
  HistoricalRazorpayRecord,
  IntegrityReport,
  PaymentStatus,
  PentestProbeResult,
  PrivacySettings,
  R2AssetRecord,
  SecurityAlertRecord,
  SecurityAuditTrailEntry,
  TournamentQuestion,
  TournamentRound,
  UserProfile,
} from '../types/piryas';
import { SecurityAuditDashboard } from './SecurityAuditDashboard';

type AdminTab =
  | 'overview'
  | 'users'
  | 'payments'
  | 'ai_privacy'
  | 'content'
  | 'announcements'
  | 'championships'
  | 'reports_rules'
  | 'audit_health';

interface AdminAccountSummary {
  id: string;
  unique_id: string;
  email: string;
  display_name: string;
  role: AdminRole;
  two_fa_confirmed: number;
  must_change_password: number;
  active: number;
  created_at: string;
  updated_at: string;
}

interface AdminSessionSummary {
  jti: string;
  admin_id: string;
  role: AdminRole;
  scope: string;
  ip: string;
  user_agent: string;
  expires_at_ms: number;
  revoked: number;
  created_at: string;
  last_seen_at: string;
}

interface AdminOverviewPayload {
  serverTime: string;
  version: number;
  updatedAt: string;
  maintenanceMode: boolean;
  kpis: {
    totalUsers: number;
    activeUsers24h?: number;
    paidUsers?: number;
    freeUsers?: number;
    verifiedUsers: number;
    blockedUsers: number;
    activeSubscribers: number;
    aiCoachUnlockedUsers: number;
    totalRevenueCents: number;
    subscriptionRevenueCents?: number;
    totalCommissionCents: number;
    refundedCents: number;
    succeededTxCount: number;
    failedTxCount: number;
    refundedTxCount: number;
    openReportsCount: number;
    tournamentEntriesCount?: number;
    tournamentCollectionsInr?: number;
    unresolvedAlertsCount?: number;
  };
  aiGatewayConfig?: AiGatewayConfig;
  aiAccessLogs?: AiAccessLogEntry[];
  adminAuditLogs?: AdminAuditLogEntry[];
  adminAuthLogs?: AdminAuthLogEntry[];
  webhookLogs?: AdminWebhookLogEntry[];
  paymentGatewayStatus?: {
    googlePlayBillingConfigured: boolean;
    googlePlayPackageName: string;
    rtdnTokenConfigured: boolean;
    razorpayCheckoutRetired: boolean;
    razorpayConfigured: boolean;
    webhookSecretConfigured: boolean;
    smtpConfigured: boolean;
  };
  infrastructureStatus?: EcosystemInfrastructureStatus;
  r2Assets?: R2AssetRecord[];
  securityLayersCount?: number;
  googlePlayAnalytics?: GooglePlayAnalyticsSummary;
  historicalRazorpayTransactions?: HistoricalRazorpayRecord[];
  adminAccounts?: AdminAccountSummary[];
  adminSessions?: AdminSessionSummary[];
  securityAlerts?: SecurityAlertRecord[];
  securityAuditTrail?: SecurityAuditTrailEntry[];
  dbHealth?: DbHealthStatus;
  tournamentConfig?: {
    enabled: boolean;
    title: string;
    cycleHours: number;
    playWindowHours: number;
    category: string;
    difficulty: CEFRLevel;
    paidEntryEnabled: boolean;
    cashPayoutsEnabled: boolean;
    entryFeeInr: number;
    prizePoolInr: number;
    participantDiamondReward: number;
    rulesSummary: string;
  };
  activeTournament?: TournamentRound;
  tournamentHistory?: TournamentRound[];
  diamondRewardLedger?: DiamondRewardLedgerEntry[];
  tournamentPayments?: Array<{
    transactionId: string;
    roundId: string;
    uid: string;
    amountInr: number;
    paymentMethod: string;
    status: 'verified' | 'refunded';
    createdAt: string;
    refundedAt?: string;
    refundReason?: string;
  }>;
  users: AdminUserRecord[];
  transactions: AdminTransactionRecord[];
  plans: AdminPlanOverride[];
  freePlanConfig?: FreePlanConfig;
  banners: AdminBanner[];
  contentItems: AdminContentItem[];
  announcements: AdminAnnouncement[];
  championships: AdminChampionship[];
  reports: AppReportRecord[];
  rules: AdminRulePermission[];
}

interface AdminPanelProps {
  profile: UserProfile;
  adminToken: string | null;
  privacySettings: PrivacySettings;
  integrityReport: IntegrityReport | null;
  onAdminAuthChange: (token: string | null, adminUniqueId?: string) => void;
  onUpdatePrivacySettings: (next: PrivacySettings) => Promise<void>;
  onRestoreCompleted: () => Promise<void>;
  onWipeCompleted: () => Promise<void>;
  onRefreshIntegrity: () => Promise<IntegrityReport>;
  onCloseAdminPanel: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  profile,
  adminToken,
  privacySettings,
  integrityReport,
  onAdminAuthChange,
  onUpdatePrivacySettings,
  onRestoreCompleted,
  onWipeCompleted,
  onRefreshIntegrity,
  onCloseAdminPanel,
}) => {
  // Auth / Email or Unique ID + Passcode + Mandatory 2FA (Email OTP or TOTP Authenticator)
  const [statusLoading, setStatusLoading] = useState(true);
  const [bootstrapped, setBootstrapped] = useState<boolean>(true);
  const [uniqueIdInput, setUniqueIdInput] = useState('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [pre2faToken, setPre2faToken] = useState<string | null>(null);
  const [deliveryChannel, setDeliveryChannel] = useState<'email' | 'totp'>('totp');
  const [totpProvisioningUri, setTotpProvisioningUri] = useState<string | null>(null);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [maskedOtpEmail, setMaskedOtpEmail] = useState<string>('');
  const [resendCooldownSec, setResendCooldownSec] = useState<number>(0);
  const [resendingOtp, setResendingOtp] = useState(false);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Authenticated Admin Role & Password Rotation state
  const [adminAccountLabel, setAdminAccountLabel] = useState<string>('Verified Admin');
  const [adminRole, setAdminRole] = useState<AdminRole>('super_admin');
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [confirmNewPasswordInput, setConfirmNewPasswordInput] = useState('');
  const [rotatingPassword, setRotatingPassword] = useState(false);
  const [passwordFormError, setPasswordFormError] = useState<string | null>(null);

  // Staff Admin RBAC creation state
  const [newAdminUniqueId, setNewAdminUniqueId] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'admin' | 'support_admin' | 'auditor'>('support_admin');
  const [newAdminPasscode, setNewAdminPasscode] = useState('');
  const [createdStaffTotpUri, setCreatedStaffTotpUri] = useState<string | null>(null);

  // Live Admin Workspace state
  const [activeSubTab, setActiveSubTab] = useState<AdminTab>('overview');
  const [overview, setOverview] = useState<AdminOverviewPayload | null>(null);
  const [streamStatus, setStreamStatus] = useState<'connecting' | 'live_sse' | 'poll_1s'>('connecting');
  const [lastPulseAt, setLastPulseAt] = useState<string>('');
  const [actionBannerMsg, setActionBannerMsg] = useState<string | null>(null);

  // Security & Pentest state
  const [pentestProbes, setPentestProbes] = useState<PentestProbeResult[]>([]);
  const [pentestSafe, setPentestSafe] = useState<boolean>(false);
  const [twoFaVerifiedLive, setTwoFaVerifiedLive] = useState<boolean>(true);
  const [checkpointsSummary, setCheckpointsSummary] = useState<SecurityVerificationSummary | null>(null);
  const [runningFullAudit, setRunningFullAudit] = useState(false);

  // User Management filters & per-user controls
  const [userSearch, setUserSearch] = useState('');
  const [userFilter, setUserFilter] = useState<'all' | 'verified' | 'blocked' | 'subscribed'>('all');
  const [grantPlanByUid, setGrantPlanByUid] = useState<Record<string, string>>({});
  const [blockReasonByUid, setBlockReasonByUid] = useState<Record<string, string>>({});

  // Cloudflare R2 Asset Vault form
  const [r2Key, setR2Key] = useState('');
  const [r2Category, setR2Category] = useState<'media' | 'audio' | 'pack' | 'backup'>('pack');
  const [r2Text, setR2Text] = useState('');
  const [r2Busy, setR2Busy] = useState(false);

  // Payment / Plans editor
  const [txFilter, setTxFilter] = useState<'all' | PaymentStatus>('all');
  const [txSearch, setTxSearch] = useState('');
  const [txDateFilter, setTxDateFilter] = useState('');
  const [editablePlans, setEditablePlans] = useState<AdminPlanOverride[]>([]);
  const [editableFreePlan, setEditableFreePlan] = useState<FreePlanConfig | null>(null);
  const [savingPlans, setSavingPlans] = useState(false);

  // Content forms
  const [newBannerTitle, setNewBannerTitle] = useState('');
  const [newBannerSubtitle, setNewBannerSubtitle] = useState('');
  const [newBannerCta, setNewBannerCta] = useState('Explore Plans');
  const [newBannerTarget, setNewBannerTarget] = useState<AdminBanner['targetTab']>('subscription');

  const [newContentKind, setNewContentKind] = useState<AdminContentItem['kind']>('vocab_word');
  const [newContentLang, setNewContentLang] = useState('en');
  const [newContentTitle, setNewContentTitle] = useState('');
  const [newContentBody, setNewContentBody] = useState('');

  // Announcements / Notifications / Offers form
  const [newAnnKind, setNewAnnKind] = useState<AdminAnnouncement['kind']>('offer');
  const [newAnnTitle, setNewAnnTitle] = useState('');
  const [newAnnMsg, setNewAnnMsg] = useState('');
  const [newAnnPromo, setNewAnnPromo] = useState('');
  const [newAnnDiscount, setNewAnnDiscount] = useState('');

  // Championships & 30Q Exam Bank Preview
  const [newChampTitle, setNewChampTitle] = useState('');
  const [newChampLang, setNewChampLang] = useState('en');
  const [newChampLevel, setNewChampLevel] = useState<CEFRLevel>('B1');
  const [newChampReward, setNewChampReward] = useState('500 Study Gems + Trophy Badge');
  const [newChampFee, setNewChampFee] = useState('0');
  const [previewLang, setPreviewLang] = useState('es');
  const [previewTierFilter, setPreviewTierFilter] = useState<'all' | 'Easy' | 'Medium' | 'Hard' | 'Advanced'>('all');

  // 48h Tournament Config editor
  const [trnTitle, setTrnTitle] = useState('');
  const [trnCategory, setTrnCategory] = useState('');
  const [trnDifficulty, setTrnDifficulty] = useState<CEFRLevel>('B1');
  const [trnRewardDiamonds, setTrnRewardDiamonds] = useState('10');
  const [trnEnabled, setTrnEnabled] = useState(true);
  const [trnCycleHours, setTrnCycleHours] = useState('48');
  const [trnPlayWindowHours, setTrnPlayWindowHours] = useState('12');
  const [trnEntryFeeInr, setTrnEntryFeeInr] = useState('10');
  const [trnPrizePoolInr, setTrnPrizePoolInr] = useState('0');

  const flashNotice = useCallback((msg: string) => {
    setActionBannerMsg(msg);
    setTimeout(() => setActionBannerMsg((cur) => (cur === msg ? null : cur)), 3500);
  }, []);

  // Check Admin bootstrap status on mount
  useEffect(() => {
    let active = true;
    fetch('/api/admin/status')
      .then((r) => r.json())
      .then((data: { bootstrapped?: boolean; deliveryMethod?: 'email_otp' | 'totp' }) => {
        if (active) {
          setBootstrapped(Boolean(data.bootstrapped));
          setDeliveryChannel(data.deliveryMethod === 'email_otp' ? 'email' : 'totp');
        }
      })
      .catch(() => {
        // leave default
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Render QR code when server issues a one-time TOTP provisioning URI
  useEffect(() => {
    if (!totpProvisioningUri) {
      setTotpQrDataUrl(null);
      return;
    }
    let active = true;
    QRCode.toDataURL(totpProvisioningUri, { width: 180, margin: 1 })
      .then((url) => {
        if (active) setTotpQrDataUrl(url);
      })
      .catch(() => {
        if (active) setTotpQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [totpProvisioningUri]);

  // 60-second Email OTP resend cooldown ticker
  useEffect(() => {
    if (!pre2faToken || resendCooldownSec <= 0) return;
    const t = setInterval(() => {
      setResendCooldownSec((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [pre2faToken, resendCooldownSec]);

  // Fetch initial overview + run Pentest + 120 audit automatically once logged in
  const fetchOverviewOnce = useCallback(async () => {
    if (!adminToken) return;
    try {
      const resp = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (resp.status === 401) {
        onAdminAuthChange(null);
        return;
      }
      if (!resp.ok) return;
      const data = (await resp.json()) as AdminOverviewPayload;
      setOverview(data);
      setLastPulseAt(new Date().toLocaleTimeString());
      setEditablePlans((prev) => (prev.length === 0 ? data.plans : prev));
      if (data.freePlanConfig) {
        setEditableFreePlan((prev) => prev || data.freePlanConfig || null);
      }
      if (data.tournamentConfig && !trnTitle) {
        setTrnEnabled(data.tournamentConfig.enabled !== false);
        setTrnTitle(data.tournamentConfig.title);
        setTrnCategory(data.tournamentConfig.category);
        setTrnDifficulty(data.tournamentConfig.difficulty);
        setTrnCycleHours(String(data.tournamentConfig.cycleHours || 48));
        setTrnPlayWindowHours(String(data.tournamentConfig.playWindowHours || 12));
        setTrnEntryFeeInr(String(data.tournamentConfig.entryFeeInr ?? 10));
        setTrnPrizePoolInr(String(data.tournamentConfig.prizePoolInr ?? 0));
        setTrnRewardDiamonds(String(data.tournamentConfig.participantDiamondReward));
      }
    } catch {
      // ignore transient poll error
    }
  }, [adminToken, onAdminAuthChange, trnTitle]);

  const handleRunSecurityAndPentest = useCallback(async () => {
    if (!adminToken) return;
    setRunningFullAudit(true);
    try {
      const [pentestResp, suiteRes] = await Promise.all([
        fetch('/api/admin/security-pentest', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        }),
        runLiveSecurityVerificationSuite(adminToken),
      ]);

      if (pentestResp.ok) {
        const pData = (await pentestResp.json()) as {
          allSafe: boolean;
          twoFaActive: boolean;
          probes: PentestProbeResult[];
        };
        setPentestProbes(pData.probes);
        setPentestSafe(pData.allSafe);
        setTwoFaVerifiedLive(pData.twoFaActive);
      }

      setCheckpointsSummary(suiteRes.summary);
      await onRefreshIntegrity();
    } finally {
      setRunningFullAudit(false);
    }
  }, [adminToken, onRefreshIntegrity]);

  // 1-second real-time SSE + 1s fallback sync while Admin session is active
  useEffect(() => {
    if (!adminToken) return;
    let cancelled = false;
    let eventSource: EventSource | null = null;
    let fallbackPollTimer: ReturnType<typeof setInterval> | null = null;

    fetchOverviewOnce();
    handleRunSecurityAndPentest();

    const startPolling = () => {
      if (fallbackPollTimer) return;
      setStreamStatus('poll_1s');
      fallbackPollTimer = setInterval(() => {
        if (!cancelled) void fetchOverviewOnce();
      }, 1000);
    };

    const connectSse = async () => {
      try {
        const ticketResp = await fetch('/api/admin/stream-ticket', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        if (!ticketResp.ok || cancelled) {
          startPolling();
          return;
        }
        const { ticket } = (await ticketResp.json()) as { ticket: string };
        if (cancelled || !ticket) {
          startPolling();
          return;
        }
        eventSource = new EventSource(`/api/admin/stream?ticket=${encodeURIComponent(ticket)}`);
        eventSource.onopen = () => {
          if (!cancelled) setStreamStatus('live_sse');
        };
        eventSource.onmessage = (evt) => {
          if (cancelled) return;
          try {
            const payload = JSON.parse(evt.data) as AdminOverviewPayload;
            setOverview(payload);
            setLastPulseAt(new Date().toLocaleTimeString());
          } catch {
            // ignore parse error
          }
        };
        eventSource.onerror = () => {
          eventSource?.close();
          eventSource = null;
          startPolling();
        };
      } catch {
        startPolling();
      }
    };

    connectSse();

    return () => {
      cancelled = true;
      eventSource?.close();
      if (fallbackPollTimer) clearInterval(fallbackPollTimer);
    };
  }, [adminToken, fetchOverviewOnce, handleRunSecurityAndPentest]);

  // Auth Step 1 Handlers (Bootstrap OR Login -> Unique ID + Passcode -> Email OTP or TOTP 2FA)
  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setOtpNotice(null);
    if (passcodeInput.length < 10) {
      setAuthError('Admin passcode must be at least 10 characters.');
      return;
    }
    if (passcodeInput !== confirmPasscodeInput) {
      setAuthError('Passcodes do not match.');
      return;
    }
    setAuthSubmitting(true);
    try {
      const resp = await fetch('/api/admin/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uniqueId: uniqueIdInput.trim(),
          passcode: passcodeInput,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        pre2faToken?: string;
        deliveryChannel?: 'email' | 'totp';
        maskedEmail?: string;
        totpProvisioningUri?: string;
        resendCooldownSeconds?: number;
      };
      if (!resp.ok || !data.pre2faToken) {
        setAuthError(data.error || 'Admin vault setup failed.');
        return;
      }
      const chan = data.deliveryChannel || (data.totpProvisioningUri ? 'totp' : 'email');
      setDeliveryChannel(chan);
      setPre2faToken(data.pre2faToken);
      setTotpProvisioningUri(data.totpProvisioningUri || null);
      setMaskedOtpEmail(data.maskedEmail || '');
      setResendCooldownSec(data.resendCooldownSeconds ?? (chan === 'email' ? 60 : 0));
      setOtpNotice(
        chan === 'email'
          ? `6-digit verification code emailed to ${data.maskedEmail || 'your admin inbox'}. Valid for 5 minutes.`
          : 'Scan the 2FA QR code below with Google Authenticator / Authy / 1Password and enter the 6-digit TOTP code.'
      );
      setPasscodeInput('');
      setConfirmPasscodeInput('');
    } catch {
      setAuthError('Network error initializing admin vault.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setOtpNotice(null);
    setAuthSubmitting(true);
    try {
      const resp = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uniqueId: uniqueIdInput.trim(),
          passcode: passcodeInput,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        pre2faToken?: string;
        deliveryChannel?: 'email' | 'totp';
        maskedEmail?: string;
        totpProvisioningUri?: string;
        resendCooldownSeconds?: number;
      };
      if (!resp.ok || !data.pre2faToken) {
        setAuthError(data.error || 'Invalid administrator credentials.');
        return;
      }
      const chan = data.deliveryChannel || (data.totpProvisioningUri ? 'totp' : 'email');
      setDeliveryChannel(chan);
      setPre2faToken(data.pre2faToken);
      setTotpProvisioningUri(data.totpProvisioningUri || null);
      setMaskedOtpEmail(data.maskedEmail || '');
      setResendCooldownSec(data.resendCooldownSeconds ?? (chan === 'email' ? 60 : 0));
      setOtpNotice(
        chan === 'email'
          ? `6-digit verification code emailed to ${data.maskedEmail || 'your admin inbox'}. Valid for 5 minutes.`
          : data.totpProvisioningUri
            ? 'First-time 2FA setup: scan the QR code below with your Authenticator app and enter the 6-digit code.'
            : 'Enter the 6-digit TOTP code from your paired Authenticator app.'
      );
      setPasscodeInput('');
    } catch {
      setAuthError('Network error signing into Admin Panel.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!pre2faToken || resendCooldownSec > 0 || resendingOtp || deliveryChannel !== 'email') return;
    setAuthError(null);
    setOtpNotice(null);
    setResendingOtp(true);
    try {
      const resp = await fetch('/api/admin/resend-2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pre2faToken }),
      });
      const data = (await resp.json()) as {
        error?: string;
        maskedEmail?: string;
        retryAfterSeconds?: number;
        resendCooldownSeconds?: number;
      };
      if (!resp.ok) {
        if (typeof data.retryAfterSeconds === 'number') {
          setResendCooldownSec(data.retryAfterSeconds);
        }
        setAuthError(data.error || 'Unable to resend OTP email.');
        return;
      }
      setResendCooldownSec(data.resendCooldownSeconds ?? 60);
      setOtpNotice(`Fresh 6-digit verification code sent to ${data.maskedEmail || maskedOtpEmail}.`);
    } catch {
      setAuthError('Network error requesting a new OTP email.');
    } finally {
      setResendingOtp(false);
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pre2faToken) return;
    setAuthError(null);
    setAuthSubmitting(true);
    try {
      const resp = await fetch('/api/admin/verify-2fa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pre2faToken,
          code: totpCodeInput.trim(),
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        adminToken?: string;
        adminUniqueId?: string;
        role?: AdminRole;
        displayName?: string;
        mustChangePassword?: boolean;
      };
      if (!resp.ok || !data.adminToken) {
        setAuthError(data.error || 'Invalid 2FA verification code.');
        return;
      }
      const verifiedLabel = data.displayName
        ? `${data.displayName} (${data.adminUniqueId || 'admin'})`
        : data.adminUniqueId || 'Verified Admin';
      setAdminAccountLabel(verifiedLabel);
      setAdminRole(data.role || 'super_admin');
      setMustChangePassword(Boolean(data.mustChangePassword));
      if (data.mustChangePassword) {
        setShowPasswordModal(true);
      }
      setPre2faToken(null);
      setTotpProvisioningUri(null);
      setTotpQrDataUrl(null);
      setTotpCodeInput('');
      setOtpNotice(null);
      setResendCooldownSec(0);
      onAdminAuthChange(data.adminToken, data.adminUniqueId);
    } catch {
      setAuthError('Network error verifying 2FA code.');
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleAdminLogout = async () => {
    if (adminToken) {
      try {
        await fetch('/api/admin/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${adminToken}` },
        });
      } catch {
        // ignore
      }
    }
    setMustChangePassword(false);
    setShowPasswordModal(false);
    onAdminAuthChange(null);
    setOverview(null);
    onCloseAdminPanel();
  };

  // Admin Mutator Helpers
  const authedFetch = useCallback(
    async (url: string, init: RequestInit = {}) => {
      if (!adminToken) return null;
      const resp = await fetch(url, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init.headers || {}),
          Authorization: `Bearer ${adminToken}`,
        },
      });
      if (resp.status === 401) {
        onAdminAuthChange(null);
        return null;
      }
      return resp;
    },
    [adminToken, onAdminAuthChange]
  );

  const handleUserAction = async (
    uid: string,
    action: 'verify' | 'unverify' | 'block' | 'unblock' | 'grant_subscription' | 'revoke_subscription' | 'toggle_ai_coach',
    planId?: string,
    reason?: string
  ) => {
    const resp = await authedFetch(`/api/admin/users/${encodeURIComponent(uid)}/action`, {
      method: 'POST',
      body: JSON.stringify({ action, planId, ...(reason ? { reason } : {}) }),
    });
    if (resp?.ok) {
      flashNotice(`User ${uid} updated (${action.replace(/_/g, ' ')}).`);
      void fetchOverviewOnce();
    }
  };

  const handleUploadR2Asset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!r2Key.trim() || !r2Text.trim()) return;
    setR2Busy(true);
    try {
      const resp = await authedFetch('/api/admin/r2/assets', {
        method: 'POST',
        body: JSON.stringify({
          key: r2Key.trim(),
          category: r2Category,
          contentType: 'application/json',
          textContent: r2Text,
        }),
      });
      if (resp?.ok) {
        setR2Key('');
        setR2Text('');
        flashNotice('Asset uploaded to Cloudflare R2 / encrypted vault.');
        void fetchOverviewOnce();
      } else {
        flashNotice('Failed to store R2 asset.');
      }
    } finally {
      setR2Busy(false);
    }
  };

  const handleDeleteR2Asset = async (key: string) => {
    const resp = await authedFetch(`/api/admin/r2/assets?key=${encodeURIComponent(key)}`, {
      method: 'DELETE',
    });
    if (resp?.ok) {
      flashNotice(`Removed R2 asset ${key}.`);
      void fetchOverviewOnce();
    }
  };

  const handleSavePlans = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPlans(true);
    try {
      const resp = await authedFetch('/api/admin/plans', {
        method: 'PUT',
        body: JSON.stringify({
          plans: editablePlans,
          ...(editableFreePlan ? { freePlanConfig: editableFreePlan } : {}),
        }),
      });
      if (resp?.ok) {
        flashNotice('Free & Paid subscription tiers updated live across app.');
        void fetchOverviewOnce();
      }
    } finally {
      setSavingPlans(false);
    }
  };

  const handleRefundTransaction = async (txId: string) => {
    const resp = await authedFetch(`/api/admin/transactions/${encodeURIComponent(txId)}/refund`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Refund approved via Admin Panel' }),
    });
    if (resp?.ok) {
      flashNotice(`Transaction ${txId} refunded and subscription revoked.`);
      void fetchOverviewOnce();
    }
  };

  const handleRotatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFormError(null);
    if (newPasswordInput.length < 10 || newPasswordInput.length > 128) {
      setPasswordFormError('New password must be between 10 and 128 characters.');
      return;
    }
    if (newPasswordInput !== confirmNewPasswordInput) {
      setPasswordFormError('New passwords do not match.');
      return;
    }
    setRotatingPassword(true);
    try {
      const resp = await authedFetch('/api/admin/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: currentPasswordInput,
          newPassword: newPasswordInput,
        }),
      });
      if (!resp) return;
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !data.ok) {
        setPasswordFormError(data.error || 'Unable to rotate admin password.');
        return;
      }
      setMustChangePassword(false);
      setShowPasswordModal(false);
      setCurrentPasswordInput('');
      setNewPasswordInput('');
      setConfirmNewPasswordInput('');
      flashNotice('Admin password rotated and prior sessions revoked.');
      void fetchOverviewOnce();
    } finally {
      setRotatingPassword(false);
    }
  };

  const handleCreateStaffAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatedStaffTotpUri(null);
    const resp = await authedFetch('/api/admin/admins', {
      method: 'POST',
      body: JSON.stringify({
        uniqueId: newAdminUniqueId.trim(),
        email: newAdminEmail.trim(),
        displayName: newAdminName.trim(),
        role: newAdminRole,
        initialPasscode: newAdminPasscode,
      }),
    });
    if (!resp) return;
    const data = (await resp.json()) as { ok?: boolean; error?: string; totpProvisioningUri?: string };
    if (!resp.ok || !data.ok) {
      flashNotice(data.error || 'Unable to create staff admin account.');
      return;
    }
    setNewAdminUniqueId('');
    setNewAdminEmail('');
    setNewAdminName('');
    setNewAdminPasscode('');
    setCreatedStaffTotpUri(data.totpProvisioningUri || null);
    flashNotice(`Staff admin created with role=${newAdminRole} and first-login password change enforced.`);
    void fetchOverviewOnce();
  };

  const handleToggleAdminActive = async (id: string, active: boolean) => {
    const resp = await authedFetch(`/api/admin/admins/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ active }),
    });
    if (resp?.ok) {
      flashNotice(`Admin account ${active ? 'reactivated' : 'deactivated'}.`);
      void fetchOverviewOnce();
    }
  };

  const handleRevokeSession = async (jti: string) => {
    const resp = await authedFetch(`/api/admin/sessions/${encodeURIComponent(jti)}/revoke`, {
      method: 'POST',
    });
    if (resp?.ok) {
      flashNotice('Admin session revoked in SQLite persistence store.');
      void fetchOverviewOnce();
    }
  };

  const handleExportPayments = async (format: 'csv' | 'json') => {
    const resp = await authedFetch(
      `/api/admin/payments/export?format=${format}&status=${encodeURIComponent(txFilter)}`
    );
    if (!resp?.ok) return;
    const text = await resp.text();
    const blob = new Blob([text], {
      type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `piryas-payments-${txFilter}-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    flashNotice(`Exported payments ledger (${format.toUpperCase()}).`);
  };

  const handleCreateBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBannerTitle.trim()) return;
    const resp = await authedFetch('/api/admin/banners', {
      method: 'POST',
      body: JSON.stringify({
        title: newBannerTitle,
        subtitle: newBannerSubtitle,
        ctaLabel: newBannerCta,
        targetTab: newBannerTarget,
        placement: 'path_banner',
        active: true,
      }),
    });
    if (resp?.ok) {
      setNewBannerTitle('');
      setNewBannerSubtitle('');
      flashNotice('Banner published live to learners.');
      void fetchOverviewOnce();
    }
  };

  const handleCreateContent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContentTitle.trim() || !newContentBody.trim()) return;
    const resp = await authedFetch('/api/admin/content', {
      method: 'POST',
      body: JSON.stringify({
        kind: newContentKind,
        langCode: newContentLang,
        title: newContentTitle,
        body: newContentBody,
        active: true,
      }),
    });
    if (resp?.ok) {
      setNewContentTitle('');
      setNewContentBody('');
      flashNotice('Content item added and synced live.');
      void fetchOverviewOnce();
    }
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAnnTitle.trim() || !newAnnMsg.trim()) return;
    const resp = await authedFetch('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify({
        kind: newAnnKind,
        title: newAnnTitle,
        message: newAnnMsg,
        promoCode: newAnnPromo.trim() || undefined,
        discountPct: newAnnDiscount ? Number(newAnnDiscount) : undefined,
        active: true,
      }),
    });
    if (resp?.ok) {
      setNewAnnTitle('');
      setNewAnnMsg('');
      setNewAnnPromo('');
      setNewAnnDiscount('');
      flashNotice('Notification / Offer pushed live to app!');
      void fetchOverviewOnce();
    }
  };

  const handleCreateChampionship = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChampTitle.trim()) return;
    const resp = await authedFetch('/api/admin/championships', {
      method: 'POST',
      body: JSON.stringify({
        title: newChampTitle,
        langCode: newChampLang,
        cefrLevel: newChampLevel,
        rewardPool: newChampReward,
        entryFeeGems: Number(newChampFee) || 0,
        status: 'live',
      }),
    });
    if (resp?.ok) {
      setNewChampTitle('');
      flashNotice('Exam & Earn Championship launched live!');
      void fetchOverviewOnce();
    }
  };

  const handleToggleAiGateway = async (patch: Partial<AiGatewayConfig>) => {
    const resp = await authedFetch('/api/admin/ai-gateway', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    if (resp?.ok) {
      flashNotice('AI Permission Gateway rules updated live.');
      void fetchOverviewOnce();
    }
  };

  const handleDownloadDbBackup = async () => {
    const resp = await authedFetch('/api/admin/db-backup', { method: 'POST' });
    if (!resp?.ok) return;
    const data = (await resp.json()) as { backup?: unknown };
    const blob = new Blob([JSON.stringify(data.backup || data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `piryas-admin-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    flashNotice('Database snapshot backup exported & recorded in Audit Log.');
    void fetchOverviewOnce();
  };

  const handleUpdateTournamentConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await authedFetch('/api/admin/tournaments/config', {
      method: 'PUT',
      body: JSON.stringify({
        enabled: trnEnabled,
        title: trnTitle,
        category: trnCategory,
        difficulty: trnDifficulty,
        cycleHours: Number(trnCycleHours) || 48,
        playWindowHours: Number(trnPlayWindowHours) || 12,
        entryFeeInr: Number(trnEntryFeeInr) || 10,
        prizePoolInr: Number(trnPrizePoolInr) || 0,
        participantDiamondReward: Number(trnRewardDiamonds) || 10,
      }),
    });
    if (resp?.ok) {
      flashNotice('48h/12h Tournament configuration saved live.');
      void fetchOverviewOnce();
    }
  };

  const filteredUsers = useMemo(() => {
    if (!overview) return [];
    const q = userSearch.trim().toLowerCase();
    return overview.users.filter((u) => {
      if (userFilter === 'verified' && !u.isVerified) return false;
      if (userFilter === 'blocked' && !u.isBlocked) return false;
      if (userFilter === 'subscribed' && u.subscriptionStatus !== 'active') return false;
      if (q && !u.displayName.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q) && !u.uid.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [overview, userSearch, userFilter]);

  const filteredTx = useMemo(() => {
    if (!overview) return [];
    const q = txSearch.trim().toLowerCase();
    return overview.transactions.filter((t) => {
      if (txFilter !== 'all' && t.status !== txFilter) return false;
      if (txDateFilter && !t.createdAt.startsWith(txDateFilter)) return false;
      if (q) {
        const match =
          t.transactionId.toLowerCase().includes(q) ||
          t.uid.toLowerCase().includes(q) ||
          (t.userEmail || '').toLowerCase().includes(q) ||
          (t.razorpayOrderId || '').toLowerCase().includes(q) ||
          (t.razorpayPaymentId || '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [overview, txFilter, txSearch, txDateFilter]);

  const previewExamQuestions: TournamentQuestion[] = useMemo(() => {
    const known = previewLang === 'en' ? 'hi' : 'en';
    const full = generatePersonalizedTournamentExam({
      roundId: 'admin_preview_bank',
      uid: 'admin_inspector',
      knownLanguage: known,
      targetLanguage: previewLang,
      attemptNonce: 'inspector',
    });
    if (previewTierFilter === 'all') return full;
    return full.filter((q) => q.difficultyTier === previewTierFilter);
  }, [previewLang, previewTierFilter]);

  const greenTickReady = Boolean(
    adminToken &&
      twoFaVerifiedLive &&
      pentestSafe &&
      pentestProbes.length > 0 &&
      checkpointsSummary &&
      checkpointsSummary.failed === 0 &&
      checkpointsSummary.verifiedPct > 0 &&
      integrityReport?.healthy !== false
  );

  // ============================================================================
  // UNAUTHENTICATED ZERO-TRUST ADMIN GATE (LOGIN / FIRST-RUN SETUP + MANDATORY 2FA)
  // ============================================================================
  if (!adminToken) {
    return (
      <div className="min-h-[calc(100vh-4rem)] bg-slate-950 text-white py-10 px-4 flex items-center justify-center">
        <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                <span>Restricted Admin Security Gate</span>
              </div>
              <h1 className="font-display text-2xl font-extrabold">
                {pre2faToken
                  ? deliveryChannel === 'email'
                    ? 'Verify Admin Email OTP (2FA)'
                    : 'Verify Admin Authenticator 2FA'
                  : bootstrapped
                    ? 'PIRYAS Admin Sign-In'
                    : 'Claim Primary Admin Vault'}
              </h1>
              <p className="text-xs text-slate-400 leading-relaxed">
                Accessible exclusively with your private Admin Unique ID, passcode, and mandatory 2FA verification. Google Sign-In and Vite auto-unlock are permanently disabled.
              </p>
            </div>
            <button
              type="button"
              onClick={onCloseAdminPanel}
              className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              Exit
            </button>
          </div>

          {authError && (
            <div className="p-3.5 rounded-xl bg-rose-950/60 border border-rose-700 text-xs font-medium text-rose-200">
              {authError}
            </div>
          )}

          {otpNotice && !authError && (
            <div className="p-3.5 rounded-xl bg-emerald-950/50 border border-emerald-700 text-xs font-medium text-emerald-200 flex items-center gap-2">
              {deliveryChannel === 'email' ? (
                <Mail className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <KeyRound className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <span>{otpNotice}</span>
            </div>
          )}

          {statusLoading ? (
            <div className="py-8 text-center text-xs text-slate-400">Checking security gate status...</div>
          ) : pre2faToken ? (
            <form onSubmit={handleVerify2fa} className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-800/80 border border-slate-700 space-y-2 text-xs">
                <p className="font-bold text-cyan-300 flex items-center gap-1.5">
                  {deliveryChannel === 'email' ? <Mail className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
                  {deliveryChannel === 'email' ? 'Email Verification Required' : 'Authenticator TOTP Verification Required'}
                </p>
                {deliveryChannel === 'email' ? (
                  <p className="text-slate-300">
                    Enter the 6-digit single-use OTP sent to{' '}
                    <span className="font-mono font-bold text-white">{maskedOtpEmail || 'your admin inbox'}</span>. Expires in 5 minutes.
                  </p>
                ) : (
                  <p className="text-slate-300">
                    Enter the 6-digit RFC 6238 code from your Authenticator app.
                  </p>
                )}

                {totpQrDataUrl && (
                  <div className="pt-2 flex flex-col items-center gap-2">
                    <img
                      src={totpQrDataUrl}
                      alt="Scan Admin 2FA TOTP QR Code"
                      className="w-44 h-44 rounded-lg bg-white p-2"
                    />
                    {totpProvisioningUri && (
                      <p className="font-mono text-[10px] text-slate-400 break-all text-center select-all">
                        {totpProvisioningUri}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                  {deliveryChannel === 'email' ? '6-Digit Email OTP Code' : '6-Digit Authenticator Code'}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  autoFocus
                  value={totpCodeInput}
                  onChange={(e) => setTotpCodeInput(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 font-mono text-lg tracking-widest text-center text-white"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  disabled={authSubmitting}
                  className="flex-1 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold cursor-pointer whitespace-nowrap"
                >
                  {authSubmitting ? 'Verifying 2FA...' : 'Verify 2FA & Unlock'}
                </button>
                {deliveryChannel === 'email' && (
                  <button
                    type="button"
                    disabled={resendCooldownSec > 0 || resendingOtp}
                    onClick={() => void handleResendOtp()}
                    className="px-4 py-3 rounded-xl border border-slate-700 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {resendingOtp
                      ? 'Sending...'
                      : resendCooldownSec > 0
                        ? `Resend (${resendCooldownSec}s)`
                        : 'Resend OTP'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPre2faToken(null);
                    setTotpProvisioningUri(null);
                    setTotpQrDataUrl(null);
                    setTotpCodeInput('');
                    setOtpNotice(null);
                  }}
                  className="px-3.5 py-3 rounded-xl border border-slate-700 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Back
                </button>
              </div>
            </form>
          ) : !bootstrapped ? (
            <form onSubmit={handleBootstrapSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Admin Email or Unique ID
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={uniqueIdInput}
                  onChange={(e) => setUniqueIdInput(e.target.value)}
                  placeholder="Enter admin email or unique ID..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Create Strong Admin Passcode (min 10 chars, scrypt-hashed)
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter strong admin passcode..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Confirm Admin Passcode
                </label>
                <input
                  type="password"
                  required
                  minLength={10}
                  value={confirmPasscodeInput}
                  onChange={(e) => setConfirmPasscodeInput(e.target.value)}
                  placeholder="Confirm admin passcode..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>
              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <KeyRound className="w-4 h-4" />
                {authSubmitting ? 'Creating Encrypted Vault...' : 'Claim Admin Vault & Pair 2FA'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Admin Email or Unique ID
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={uniqueIdInput}
                  onChange={(e) => setUniqueIdInput(e.target.value)}
                  placeholder="Enter admin email or unique ID..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Admin Passcode
                </label>
                <input
                  type="password"
                  required
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Enter Admin passcode..."
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>
              <button
                type="submit"
                disabled={authSubmitting}
                className="w-full py-3 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Lock className="w-4 h-4" />
                {authSubmitting ? 'Checking Credentials...' : 'Continue to 2FA Verification'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // AUTHENTICATED ADMIN COMMAND CENTER (REAL-TIME 1-SECOND LIVE WORKSPACE)
  // ============================================================================
  return (
    <div className="min-h-[calc(100vh-4rem)] bg-slate-50 dark:bg-slate-950">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Top Command Header & Green-Tick Launch Verification Banner */}
        <section className="bg-slate-900 text-white rounded-2xl p-6 border border-slate-800 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/20 text-emerald-300 font-bold">
                  <Activity className="w-3.5 h-3.5" />
                  Live 1s Sync ({streamStatus === 'live_sse' ? 'SSE Stream' : '1s Auto-Sync'}) · {lastPulseAt || 'Connected'}
                </span>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-500/20 text-indigo-200 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {adminRole.toUpperCase()} · {adminAccountLabel}
                </span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold">
                PIRYAS Exclusive Admin Panel
              </h1>
              <p className="text-xs text-slate-300">
                Full real-time ecosystem control: Android & Desktop Web, Gmail/Clerk Auth, Razorpay + Google Play Billing, Cloudflare Workers/D1/R2, 48h tournaments & 120 security controls.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowPasswordModal((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-bold cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Rotate Password
              </button>
              <button
                type="button"
                onClick={handleRunSecurityAndPentest}
                disabled={runningFullAudit}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                {runningFullAudit ? 'Testing Security...' : 'Run Security & Anti-Hack Audit'}
              </button>
              <button
                type="button"
                onClick={handleAdminLogout}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Lock & Sign Out
              </button>
            </div>
          </div>

          {(mustChangePassword || showPasswordModal) && (
            <form
              onSubmit={handleRotatePassword}
              className="p-4 rounded-xl bg-amber-950/60 border border-amber-500/70 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-amber-200 text-sm">
                    {mustChangePassword
                      ? 'First-Time Login: Admin Password Change Required'
                      : 'Rotate Admin Passcode (Revokes Prior Sessions)'}
                  </p>
                  <p className="text-amber-300/90">
                    Choose a strong passcode of at least 10 characters. Older admin sessions will be invalidated automatically.
                  </p>
                </div>
                {!mustChangePassword && (
                  <button
                    type="button"
                    onClick={() => setShowPasswordModal(false)}
                    className="px-2.5 py-1 rounded border border-amber-500/50 text-amber-200 cursor-pointer"
                  >
                    Close
                  </button>
                )}
              </div>
              {passwordFormError && (
                <p className="text-rose-300 font-semibold">{passwordFormError}</p>
              )}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                <input
                  type="password"
                  required
                  value={currentPasswordInput}
                  onChange={(e) => setCurrentPasswordInput(e.target.value)}
                  placeholder="Current passcode"
                  className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
                />
                <input
                  type="password"
                  required
                  minLength={10}
                  value={newPasswordInput}
                  onChange={(e) => setNewPasswordInput(e.target.value)}
                  placeholder="New passcode (min 10 chars)"
                  className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
                />
                <input
                  type="password"
                  required
                  minLength={10}
                  value={confirmNewPasswordInput}
                  onChange={(e) => setConfirmNewPasswordInput(e.target.value)}
                  placeholder="Confirm new passcode"
                  className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white"
                />
                <button
                  type="submit"
                  disabled={rotatingPassword}
                  className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold cursor-pointer"
                >
                  {rotatingPassword ? 'Updating...' : 'Save New Passcode'}
                </button>
              </div>
            </form>
          )}

          {/* App & Admin Panel Green-Tick Launch Readiness Bar */}
          <div
            className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              greenTickReady
                ? 'bg-emerald-950/70 border-emerald-500/70'
                : 'bg-amber-950/50 border-amber-600/70'
            }`}
          >
            <div className="flex items-start gap-3">
              {greenTickReady ? (
                <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-6 h-6 text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="text-xs space-y-1">
                <p className="font-bold text-sm text-white flex flex-wrap items-center gap-2">
                  {greenTickReady
                    ? 'SAFE FOR LAUNCH · APP & ADMIN PANEL GREEN-TICK VERIFIED'
                    : 'Running Automated Security, 2FA & Anti-Hack Checks...'}
                  {greenTickReady && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[11px] font-extrabold">
                      <CheckCircle2 className="w-3 h-3" /> GREEN TICK
                    </span>
                  )}
                </p>
                <p className="text-slate-300">
                  Admin 2FA: <strong className="text-emerald-300">{twoFaVerifiedLive ? 'Verified' : 'Pending'}</strong> · Anti-Hack Probes:{' '}
                  <strong className="text-emerald-300">
                    {pentestProbes.filter((p) => p.safe).length}/{pentestProbes.length} Safe
                  </strong>{' '}
                  · {overview?.securityLayersCount ?? 120} Controls:{' '}
                  <strong className="text-emerald-300">
                    {checkpointsSummary
                      ? `${checkpointsSummary.verifiedPct}% Verified (${checkpointsSummary.verified} Verified, ${checkpointsSummary.partiallyVerified} Partial, ${checkpointsSummary.failed} Failed, ${checkpointsSummary.notImplemented} Not Impl, ${checkpointsSummary.notApplicable} N/A)`
                      : 'Checking...'}
                  </strong>
                </p>
              </div>
            </div>
            <div className="text-[11px] text-slate-300 sm:text-right">
              Version <span className="font-mono font-bold text-white">v{overview?.version ?? 1}</span>
              <br />
              Maintenance: <strong className={overview?.maintenanceMode ? 'text-amber-300' : 'text-emerald-300'}>{overview?.maintenanceMode ? 'ON' : 'OFF'}</strong>
            </div>
          </div>

          {/* Admin Section Tabs */}
          <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
            {(
              [
                { id: 'overview', label: 'Overview, Ecosystem & 120 Security', icon: ShieldCheck },
                { id: 'users', label: `Users (${overview?.kpis.totalUsers ?? 0})`, icon: Users },
                { id: 'payments', label: `Payments & Pricing (${overview?.transactions.length ?? 0})`, icon: CreditCard },
                { id: 'ai_privacy', label: `AI Gateway (${overview?.aiGatewayConfig?.enabled ? 'OPEN' : 'LOCKED'})`, icon: Bot },
                { id: 'content', label: 'Banners & Words', icon: Layers },
                { id: 'announcements', label: 'Notifications & Offers', icon: Megaphone },
                { id: 'championships', label: '48h Tournament & Exams', icon: Trophy },
                { id: 'reports_rules', label: `Reports (${overview?.kpis.openReportsCount ?? 0}) & Rules`, icon: FileWarning },
                { id: 'audit_health', label: `Audit Logs, R2 & DB (${overview?.kpis.unresolvedAlertsCount ?? 0})`, icon: Database },
              ] as { id: AdminTab; label: string; icon: React.ComponentType<{ className?: string }> }[]
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveSubTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                    active ? 'bg-white text-slate-950' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </section>

        {actionBannerMsg && (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-300 dark:border-emerald-700 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{actionBannerMsg}</span>
          </div>
        )}

        {/* ==================================================================== */}
        {/* TAB 1: OVERVIEW, ANTI-HACK PENTEST PROBES & 117 CHECKPOINTS          */}
        {/* ==================================================================== */}
        {activeSubTab === 'overview' && (
          <div className="space-y-6">
            {/* Live Financial, User & Tournament KPIs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-4">
              <KpiCard label="Registered / Active 24h" value={`${overview?.kpis.totalUsers ?? 0} / ${overview?.kpis.activeUsers24h ?? 0}`} />
              <KpiCard label="Paid / Free Users" value={`${overview?.kpis.paidUsers ?? 0} / ${overview?.kpis.freeUsers ?? 0}`} accent="text-indigo-600 dark:text-indigo-400" />
              <KpiCard label="Verified / Blocked" value={`${overview?.kpis.verifiedUsers ?? 0} / ${overview?.kpis.blockedUsers ?? 0}`} />
              <KpiCard label="Sub Revenue / Gross" value={`${formatCurrencyAmount(overview?.kpis.subscriptionRevenueCents ?? 0, 'INR')} / ${formatCurrencyAmount(overview?.kpis.totalRevenueCents ?? 0, 'INR')}`} accent="text-emerald-600 dark:text-emerald-400" />
              <KpiCard label="Commission Earned" value={formatCurrencyAmount(overview?.kpis.totalCommissionCents ?? 0, 'INR')} accent="text-blue-600 dark:text-blue-400" />
              <KpiCard label="Failed / Refunded Tx" value={`${overview?.kpis.failedTxCount ?? 0} / ${overview?.kpis.refundedTxCount ?? 0}`} accent="text-rose-600 dark:text-rose-400" />
              <KpiCard label="48h Tournament Entries" value={`${overview?.kpis.tournamentEntriesCount ?? 0} (₹${overview?.kpis.tournamentCollectionsInr ?? 0})`} accent="text-amber-600 dark:text-amber-400" />
              <KpiCard label="Security Alerts / Reports" value={`${overview?.kpis.unresolvedAlertsCount ?? 0} / ${overview?.kpis.openReportsCount ?? 0}`} accent="text-rose-600 dark:text-rose-400" />
            </div>

            {/* PIRYAS Ecosystem Architecture & Live Service Status */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Cloud className="w-5 h-5 text-indigo-600" />
                    PIRYAS Unified Ecosystem Status
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Real-time service topology across Android APK, Desktop/Mobile Website, Common Backend, Cloudflare Workers/D1/R2, Clerk/Gmail Auth & Razorpay/Play Billing.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[11px] font-bold">
                  {overview?.securityLayersCount ?? 120} SECURITY LAYERS ACTIVE
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Smartphone className="w-4 h-4 text-emerald-600" /> Android Native App
                    </span>
                    <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300 font-bold">
                      {overview?.infrastructureStatus?.payments.googlePlayConfigured ? 'PLAY READY' : 'NATIVE BRIDGE'}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    Google Play Billing ({overview?.infrastructureStatus?.payments.googlePlayPackageName || 'com.piryas.learn'}) + RTDN Webhook.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Globe className="w-4 h-4 text-blue-600" /> Desktop &amp; Mobile Web
                    </span>
                    <span
                      className={`font-mono text-[11px] font-bold ${
                        overview?.infrastructureStatus?.payments.razorpayConfigured
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {overview?.infrastructureStatus?.payments.razorpayConfigured ? 'RAZORPAY LIVE' : 'KEYS PENDING'}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    Responsive Web SPA + Razorpay Checkout (UPI, Cards, NetBanking) with HMAC-SHA256 verification.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Server className="w-4 h-4 text-indigo-600" /> Common Backend API
                    </span>
                    <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300 font-bold tabular-nums">
                      WAL · v{overview?.version ?? 1}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    Shared Express REST + SQLite WAL + AES-256-GCM encrypted stores + zero-spoiler grading.
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Cloud className="w-4 h-4 text-orange-600" /> Cloudflare Workers &amp; D1
                    </span>
                    <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 font-bold">
                      {overview?.infrastructureStatus?.cloudflareWorkers.d1Configured ? 'D1 BOUND' : 'SCHEMA READY'}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 font-mono text-[11px] truncate">
                    {overview?.infrastructureStatus?.cloudflareWorkers.entryPath || 'cloudflare/worker.ts'} ·{' '}
                    {overview?.infrastructureStatus?.cloudflareWorkers.d1SchemaPath || 'cloudflare/d1-schema.sql'}
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <HardDrive className="w-4 h-4 text-cyan-600" /> Cloudflare R2 Vault
                    </span>
                    <span className="font-mono text-[11px] text-cyan-700 dark:text-cyan-300 font-bold tabular-nums">
                      {overview?.infrastructureStatus?.cloudflareR2.assetsCount ?? overview?.r2Assets?.length ?? 0} OBJECTS
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    Mode: <span className="font-mono">{overview?.infrastructureStatus?.cloudflareR2.mode || 'local_encrypted_mirror'}</span>
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-violet-600" /> Gmail &amp; Clerk Auth
                    </span>
                    <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300 font-bold">
                      {overview?.infrastructureStatus?.clerkAuth.configured ? 'GMAIL + CLERK' : 'GMAIL + ARGON2ID'}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    Gmail Sign-Up/Login locked to learner role; Admin panel isolated behind Unique ID + 2FA.
                  </p>
                </div>
              </div>
            </section>

            {/* Live Anti-Hack Pentest Probes Grid */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Shield className="w-5 h-5 text-emerald-600" />
                    Live Anti-Hack Intrusion Probes (App, Admin Panel, 2FA & Payment Gateway)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Real adversarial attack checks executed against backend auth middleware, 2FA TOTP verifier, payment receipt HMAC signer, and public API isolation.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRunSecurityAndPentest}
                  disabled={runningFullAudit}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${runningFullAudit ? 'animate-spin' : ''}`} />
                  Re-Test Attacks
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {pentestProbes.map((probe) => (
                  <div
                    key={probe.id}
                    className={`p-4 rounded-xl border space-y-1.5 ${
                      probe.safe
                        ? 'bg-emerald-50/60 dark:bg-emerald-950/25 border-emerald-300 dark:border-emerald-800'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-bold text-slate-600 dark:text-slate-400">
                        {probe.id} · {probe.target}
                      </span>
                      {probe.safe ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-bold">
                          <CheckCircle2 className="w-3 h-3" /> SAFE
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold">
                          <ShieldAlert className="w-3 h-3" /> VULNERABLE
                        </span>
                      )}
                    </div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{probe.attackName}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{probe.detail}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Full 120 Checkpoints + Local Vault + Backups + Performance Dashboard (Admin-Exclusive) */}
            <SecurityAuditDashboard
              profile={profile}
              isSignedIn={true}
              adminToken={adminToken}
              serverAuditTrail={overview?.securityAuditTrail}
              privacySettings={privacySettings}
              integrityReport={integrityReport}
              onUpdatePrivacySettings={onUpdatePrivacySettings}
              onRestoreCompleted={onRestoreCompleted}
              onWipeCompleted={onWipeCompleted}
              onRefreshIntegrity={onRefreshIntegrity}
              onAuditCompleted={(s) => setCheckpointsSummary(s)}
            />
          </div>
        )}

        {/* ==================================================================== */}
        {/* TAB 2: USER MANAGEMENT (VIEW, VERIFY, SUBSCRIPTION, AI COACH, BLOCK) */}
        {/* ==================================================================== */}
        {activeSubTab === 'users' && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  User Management & Access Controls
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verify accounts, grant/revoke Paid Subscriptions + AI Coach access, or block malicious UIDs live in 1 second.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Search name, email, uid..."
                    className="pl-8 pr-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                </div>
                {(['all', 'verified', 'subscribed', 'blocked'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setUserFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize cursor-pointer ${
                      userFilter === f
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            {filteredUsers.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No matching user sessions synced yet. Learners appear live as soon as they open or study in PIRYAS.
              </p>
            ) : (
              <div className="space-y-3">
                {filteredUsers.map((u) => (
                  <div
                    key={u.uid}
                    className={`p-4 rounded-xl border flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
                      u.isBlocked
                        ? 'bg-rose-50/50 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800'
                        : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900 dark:text-white">{u.displayName}</span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 font-mono text-[10px] font-bold uppercase">
                          {u.authProvider || (u.email ? 'gmail' : 'uuid')}
                        </span>
                        {u.isVerified && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold">
                            <UserCheck className="w-3 h-3" /> Verified
                          </span>
                        )}
                        {u.subscriptionStatus === 'active' && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold">
                            <Sparkles className="w-3 h-3" /> {u.subscriptionPlan.toUpperCase()}
                          </span>
                        )}
                        {u.isBlocked && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-600 text-white text-[11px] font-bold">
                            <Ban className="w-3 h-3" /> BLOCKED
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 font-mono truncate">
                        UID: {u.uid} {u.email ? `· ${u.email}` : ''}
                        {u.clerkUserId ? ` · Clerk: ${u.clerkUserId}` : ''}
                      </p>
                      {u.isBlocked && u.blockedReason && (
                        <p className="text-[11px] text-rose-700 dark:text-rose-300 font-medium">
                          Block Reason: {u.blockedReason}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500">
                        Lang: {u.knownLanguage} &rarr; {u.activeLanguage} · XP: {u.xp} · Streak: {u.streak}d · AI Coach:{' '}
                        <strong>{u.aiCoachUnlocked ? 'Unlocked' : 'Locked'}</strong> · Last active: {u.lastActiveAt.slice(0, 19)}Z
                      </p>
                      {(u.subscriptionStartsAtIso || u.subscriptionExpiresAtIso || u.renewalStatus) && (
                        <p className="text-[11px] text-indigo-700 dark:text-indigo-300 font-mono">
                          Sub Timeline: {u.subscriptionStartsAtIso ? `Start ${u.subscriptionStartsAtIso.slice(0, 10)}` : ''}
                          {u.subscriptionExpiresAtIso ? ` · Expiry ${u.subscriptionExpiresAtIso.slice(0, 10)}` : ''}
                          {u.renewalStatus ? ` · Renewal: ${u.renewalStatus}` : ''}
                        </p>
                      )}
                      {u.guidedProgress && (
                        <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                          Guided Path: <strong>{u.guidedProgress.completedPaths}</strong> paths · Accuracy{' '}
                          <strong className="font-mono tabular-nums">{u.guidedProgress.accuracyPct}%</strong>
                          {u.guidedProgress.weakAreas.length > 0
                            ? ` · Weak areas: ${u.guidedProgress.weakAreas.join(', ')}`
                            : ' · Weak areas: None'}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleUserAction(u.uid, u.isVerified ? 'unverify' : 'verify')}
                        className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-xs font-semibold hover:bg-white dark:hover:bg-slate-700 cursor-pointer"
                      >
                        {u.isVerified ? 'Unverify' : 'Verify User'}
                      </button>

                      <div className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 p-0.5">
                        <select
                          aria-label={`Free subscription tier for ${u.displayName}`}
                          value={grantPlanByUid[u.uid] || 'ad_free'}
                          onChange={(e) =>
                            setGrantPlanByUid((prev) => ({ ...prev, [u.uid]: e.target.value }))
                          }
                          className="px-2 py-1 text-xs font-semibold bg-transparent text-slate-800 dark:text-slate-100 outline-none"
                        >
                          <option value="ad_free">Ad-Free</option>
                          <option value="monthly">Plus Monthly</option>
                          <option value="annual">Plus Annual</option>
                          <option value="lifetime">Plus Lifetime</option>
                        </select>
                        <button
                          type="button"
                          onClick={() =>
                            handleUserAction(
                              u.uid,
                              'grant_subscription',
                              grantPlanByUid[u.uid] || 'ad_free'
                            )
                          }
                          className="px-2.5 py-1 rounded-md bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 cursor-pointer"
                        >
                          Grant Free Sub
                        </button>
                      </div>

                      {u.subscriptionStatus === 'active' && (
                        <button
                          type="button"
                          onClick={() => handleUserAction(u.uid, 'revoke_subscription')}
                          className="px-3 py-1.5 rounded-lg border border-amber-400 text-amber-800 dark:text-amber-300 text-xs font-semibold cursor-pointer"
                        >
                          Revoke Sub
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleUserAction(u.uid, 'toggle_ai_coach')}
                        className="px-3 py-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 text-xs font-semibold cursor-pointer"
                      >
                        {u.aiCoachUnlocked ? 'Lock AI' : 'Unlock AI'}
                      </button>

                      {!u.isBlocked && (
                        <input
                          type="text"
                          value={blockReasonByUid[u.uid] || ''}
                          onChange={(e) =>
                            setBlockReasonByUid((prev) => ({ ...prev, [u.uid]: e.target.value }))
                          }
                          placeholder="Block reason..."
                          className="w-28 px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px]"
                        />
                      )}

                      <button
                        type="button"
                        onClick={() =>
                          handleUserAction(
                            u.uid,
                            u.isBlocked ? 'unblock' : 'block',
                            undefined,
                            !u.isBlocked ? blockReasonByUid[u.uid]?.trim() || undefined : undefined
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                          u.isBlocked
                            ? 'bg-emerald-600 text-white'
                            : 'bg-rose-600 text-white hover:bg-rose-700'
                        }`}
                      >
                        {u.isBlocked ? 'Unblock' : 'Block User'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ==================================================================== */}
        {/* TAB 3: PAYMENTS, FAILED TX, REFUNDS, COMMISSIONS & ADMIN PRICING     */}
        {/* ==================================================================== */}
        {activeSubTab === 'payments' && overview && (
          <div className="space-y-6">
            {/* Admin-Only Subscription Plan Price & Commission Editor */}
            <form
              onSubmit={handleSavePlans}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <DollarSign className="w-5 h-5 text-emerald-600" />
                    Admin-Only Subscription Pricing & Commission Editor
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Only Admin can modify subscription pricing or commissions. Changes push live to learner checkout within 1 second.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={savingPlans}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  {savingPlans ? 'Saving Live...' : 'Save Live Pricing'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {editablePlans.map((plan, idx) => (
                  <div
                    key={plan.id}
                    className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-slate-900 dark:text-white">{plan.id.toUpperCase()}</p>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={plan.active !== false}
                          onChange={(e) => {
                            const active = e.target.checked;
                            setEditablePlans((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, active } : p))
                            );
                          }}
                        />
                        <span>{plan.active !== false ? 'Active' : 'Disabled'}</span>
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] text-slate-500 block mb-1">Price (INR ₹)</label>
                        <input
                          type="number"
                          min={1}
                          value={Math.round(plan.baseCents / 100)}
                          onChange={(e) => {
                            const rupees = Math.max(1, Number(e.target.value) || 1);
                            setEditablePlans((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, baseCents: rupees * 100 } : p))
                            );
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-500 block mb-1">Commission %</label>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step={0.5}
                          value={plan.commissionPct}
                          onChange={(e) => {
                            const pct = Math.max(0, Math.min(50, Number(e.target.value) || 0));
                            setEditablePlans((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, commissionPct: pct } : p))
                            );
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 font-mono"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] text-slate-500 block mb-1">Badge Label</label>
                        <input
                          type="text"
                          value={plan.badge || ''}
                          onChange={(e) => {
                            const badge = e.target.value;
                            setEditablePlans((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, badge } : p))
                            );
                          }}
                          placeholder="Best Value"
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-500 block mb-1">Duration (days)</label>
                        <input
                          type="number"
                          min={1}
                          value={plan.durationDays ?? ''}
                          placeholder={plan.id === 'lifetime' ? 'Lifetime' : '30'}
                          onChange={(e) => {
                            const val = e.target.value.trim();
                            const durationDays = val ? Math.max(1, Number(val)) : null;
                            setEditablePlans((prev) =>
                              prev.map((p, i) => (i === idx ? { ...p, durationDays } : p))
                            );
                          }}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 font-mono"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">Features (one per line)</label>
                      <textarea
                        rows={2}
                        value={(plan.features || []).join('\n')}
                        onChange={(e) => {
                          const features = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
                          setEditablePlans((prev) =>
                            prev.map((p, i) => (i === idx ? { ...p, features } : p))
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-[11px]"
                      />
                    </div>
                  </div>
                ))}

                {editableFreePlan && (
                  <div className="p-4 rounded-xl bg-slate-100/80 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-slate-900 dark:text-white">FREE TIER CONFIG</p>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editableFreePlan.active}
                          onChange={(e) =>
                            setEditableFreePlan((prev) => (prev ? { ...prev, active: e.target.checked } : prev))
                          }
                        />
                        <span>{editableFreePlan.active ? 'Shown' : 'Hidden'}</span>
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[11px] text-slate-500 block mb-1">Display Name</label>
                        <input
                          type="text"
                          value={editableFreePlan.name}
                          onChange={(e) =>
                            setEditableFreePlan((prev) => (prev ? { ...prev, name: e.target.value } : prev))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] text-slate-500 block mb-1">Badge</label>
                        <input
                          type="text"
                          value={editableFreePlan.badge}
                          onChange={(e) =>
                            setEditableFreePlan((prev) => (prev ? { ...prev, badge: e.target.value } : prev))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-500 block mb-1">Included Free Features (one per line)</label>
                      <textarea
                        rows={3}
                        value={editableFreePlan.features.join('\n')}
                        onChange={(e) => {
                          const features = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean);
                          setEditableFreePlan((prev) => (prev ? { ...prev, features } : prev));
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 text-[11px]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </form>

            {/* Google Play Billing Analytics */}
            {overview.googlePlayAnalytics && (
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <CreditCard className="w-5 h-5 text-emerald-600" />
                      Google Play Billing Analytics ({overview.paymentGatewayStatus?.googlePlayPackageName || 'com.piryas.learn'})
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Real-time SQLite ledger of Play Console in-app unlocks, subscriptions, country currency totals &amp; RTDN void/renewal state.
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                    <p className="text-slate-500">Total Play Purchases</p>
                    <p className="font-mono text-lg font-extrabold text-slate-900 dark:text-white">
                      {overview.googlePlayAnalytics.totalPlayPurchases}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                    <p className="text-slate-500">Active Subscriptions</p>
                    <p className="font-mono text-lg font-extrabold text-emerald-600 dark:text-emerald-400">
                      {overview.googlePlayAnalytics.activeSubscriptions}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                    <p className="text-slate-500">Active One-Time Unlocks</p>
                    <p className="font-mono text-lg font-extrabold text-indigo-600 dark:text-indigo-400">
                      {overview.googlePlayAnalytics.activeOneTimeUnlocks}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                    <p className="text-slate-500">Revoked / Canceled</p>
                    <p className="font-mono text-lg font-extrabold text-rose-600 dark:text-rose-400">
                      {overview.googlePlayAnalytics.revokedOrRefundedCount}
                    </p>
                  </div>
                </div>
              </section>
            )}

            {/* Transactions, Play & Platform Orders, Refunds, Commissions & Export */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Google Play &amp; Platform Payment Ledger, Refunds &amp; Commissions
                  </h3>
                  <p className="text-xs text-slate-500">
                    Gross: {formatCurrencyAmount(overview.kpis.totalRevenueCents, 'INR')} · Commission: {formatCurrencyAmount(overview.kpis.totalCommissionCents, 'INR')} · Refunded: {formatCurrencyAmount(overview.kpis.refundedCents, 'INR')}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleExportPayments('csv')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportPayments('json')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> JSON
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['all', 'created', 'pending', 'paid', 'succeeded', 'failed', 'cancelled', 'refunded', 'expired'] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setTxFilter(st)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize cursor-pointer ${
                        txFilter === st
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={txSearch}
                      onChange={(e) => setTxSearch(e.target.value)}
                      placeholder="Search tx, order, payment, UID..."
                      className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                    />
                  </div>
                  <input
                    type="date"
                    value={txDateFilter}
                    onChange={(e) => setTxDateFilter(e.target.value)}
                    aria-label="Filter transactions by date"
                    className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-mono"
                  />
                </div>
              </div>

              {filteredTx.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No transactions in this filter yet.</p>
              ) : (
                <div className="space-y-2.5">
                  {filteredTx.map((tx) => (
                    <div
                      key={tx.transactionId}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {tx.transactionId}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                              tx.status === 'paid' || tx.status === 'succeeded'
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                : tx.status === 'failed'
                                  ? 'bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300'
                                  : tx.status === 'pending' || tx.status === 'created'
                                    ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                                    : tx.status === 'cancelled' || tx.status === 'expired'
                                      ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                                      : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                            }`}
                          >
                            {tx.status}
                          </span>
                          <span className="font-semibold text-indigo-700 dark:text-indigo-300">
                            {tx.planId.toUpperCase()} · {tx.paymentMethod.toUpperCase()}
                            {tx.productId ? ` · SKU ${tx.productId}` : ''}
                            {tx.roundId ? ` · Round ${tx.roundId}` : ''}
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-400">
                          UID: {tx.uid} · Amount: <strong>{formatCurrencyAmount(tx.amountCents, tx.currency)}</strong> · Commission:{' '}
                          <strong>{formatCurrencyAmount(tx.commissionCents, tx.currency)}</strong> · Net:{' '}
                          <strong>{formatCurrencyAmount(tx.netCents, tx.currency)}</strong>
                        </p>
                        {(tx.razorpayOrderId || tx.razorpayPaymentId || tx.orderId) && (
                          <p className="font-mono text-[11px] text-slate-500">
                            {tx.orderId ? `Order: ${tx.orderId}` : ''}
                            {tx.razorpayOrderId && !tx.orderId ? `Order: ${tx.razorpayOrderId}` : ''}
                            {tx.razorpayPaymentId ? ` · Payment: ${tx.razorpayPaymentId}` : ''}
                            {tx.webhookVerified ? ' · Verified' : ''}
                          </p>
                        )}
                        {tx.failureReason && (
                          <p className="text-rose-600 dark:text-rose-400 font-medium">Failure reason: {tx.failureReason}</p>
                        )}
                        {tx.refundReason && (
                          <p className="text-amber-700 dark:text-amber-300 font-medium">Refund note: {tx.refundReason}</p>
                        )}
                      </div>

                      {(tx.status === 'paid' || tx.status === 'succeeded') && (
                        <button
                          type="button"
                          onClick={() => handleRefundTransaction(tx.transactionId)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 font-bold hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Issue Refund
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Google Play RTDN & Webhook Event Log */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Google Play RTDN &amp; Webhook Event Log ({overview.webhookLogs?.length ?? 0})
              </h3>
              {!overview.webhookLogs || overview.webhookLogs.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No RTDN or webhook deliveries recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {overview.webhookLogs.map((w) => (
                    <div
                      key={w.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-mono font-bold text-slate-900 dark:text-white">
                          [{(w.provider || 'google_play').toUpperCase()}] {w.event} · {w.status.toUpperCase()} ({w.verified ? 'Verified' : 'Rejected'})
                        </p>
                        <p className="text-slate-600 dark:text-slate-300">
                          {w.summary} {w.orderId ? `· Order ${w.orderId}` : ''} {w.paymentId ? `· Ref ${w.paymentId}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">{w.timestamp.slice(0, 19)}Z</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Historical Razorpay Archive (Read-Only Pre-Migration Rows) */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Historical Razorpay Archive (Read-Only Pre-Migration Records)
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Active Web Razorpay Checkout transactions appear in the main Payment Ledger above alongside Google Play Billing Android transactions. Pre-migration legacy rows remain read-only here.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono text-[11px] font-bold">
                  READ-ONLY ARCHIVE ({overview.historicalRazorpayTransactions?.length ?? 0})
                </span>
              </div>
              {!overview.historicalRazorpayTransactions || overview.historicalRazorpayTransactions.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No legacy Razorpay transactions archived.</p>
              ) : (
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {overview.historicalRazorpayTransactions.map((h) => (
                    <div
                      key={h.transaction_id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-mono font-bold text-slate-900 dark:text-white">
                          {h.transaction_id} · {h.plan_id.toUpperCase()} · {h.status.toUpperCase()}
                        </p>
                        <p className="text-slate-600 dark:text-slate-300 font-mono text-[11px]">
                          UID: {h.uid} · Order: {h.order_id || '—'} · PayID: {h.payment_id || '—'} · {formatCurrencyAmount(h.amount_cents, h.currency)}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">{h.created_at.slice(0, 19)}Z</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ==================================================================== */}
        {/* TAB 4: CONTENT MANAGEMENT (BANNERS, CATEGORIES, LISTINGS, WORDS)     */}
        {/* ==================================================================== */}
        {activeSubTab === 'content' && overview && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Banners Manager */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Layers className="w-5 h-5 text-blue-600" />
                Live Banners Manager
              </h2>
              <form onSubmit={handleCreateBanner} className="space-y-2.5 text-xs">
                <input
                  type="text"
                  required
                  value={newBannerTitle}
                  onChange={(e) => setNewBannerTitle(e.target.value)}
                  placeholder="Banner headline..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
                <input
                  type="text"
                  value={newBannerSubtitle}
                  onChange={(e) => setNewBannerSubtitle(e.target.value)}
                  placeholder="Banner subtitle..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newBannerCta}
                    onChange={(e) => setNewBannerCta(e.target.value)}
                    placeholder="CTA Label"
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                  <select
                    value={newBannerTarget}
                    onChange={(e) => setNewBannerTarget(e.target.value as AdminBanner['targetTab'])}
                    className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="subscription">Subscription</option>
                    <option value="coach">AI Coach</option>
                    <option value="challenges">Challenges</option>
                    <option value="languages">Languages</option>
                  </select>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-blue-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                {overview.banners.map((b) => (
                  <div
                    key={b.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white truncate">{b.title}</p>
                      <p className="text-slate-500 truncate">{b.subtitle}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          authedFetch(`/api/admin/banners/${encodeURIComponent(b.id)}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ active: !b.active }),
                          }).then(() => fetchOverviewOnce())
                        }
                        className={`px-2.5 py-1 rounded font-bold cursor-pointer ${
                          b.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {b.active ? 'Live' : 'Hidden'}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          authedFetch(`/api/admin/banners/${encodeURIComponent(b.id)}`, {
                            method: 'DELETE',
                          }).then(() => fetchOverviewOnce())
                        }
                        className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        aria-label="Delete banner"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Categories, Listings & Custom Words Manager */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-indigo-600" />
                Categories, Listings & Custom Words
              </h2>
              <form onSubmit={handleCreateContent} className="space-y-2.5 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={newContentKind}
                    onChange={(e) => setNewContentKind(e.target.value as AdminContentItem['kind'])}
                    className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  >
                    <option value="vocab_word">Custom Vocabulary Word</option>
                    <option value="category">Course Category</option>
                    <option value="listing">Featured Listing</option>
                    <option value="guided_note">Guided Path Study Note</option>
                  </select>
                  <select
                    value={newContentLang}
                    onChange={(e) => setNewContentLang(e.target.value)}
                    className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.name} ({l.code})
                      </option>
                    ))}
                  </select>
                </div>
                <input
                  type="text"
                  required
                  value={newContentTitle}
                  onChange={(e) => setNewContentTitle(e.target.value)}
                  placeholder="Title / Word Pair..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={newContentBody}
                    onChange={(e) => setNewContentBody(e.target.value)}
                    placeholder="Meaning, example, or listing description..."
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-indigo-600 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Save
                  </button>
                </div>
              </form>

              <div className="space-y-2.5">
                {overview.contentItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white truncate">
                        [{item.kind} · {item.langCode.toUpperCase()}] {item.title}
                      </p>
                      <p className="text-slate-500 truncate">{item.body}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        authedFetch(`/api/admin/content/${encodeURIComponent(item.id)}`, {
                          method: 'DELETE',
                        }).then(() => fetchOverviewOnce())
                      }
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer shrink-0"
                      aria-label="Delete content"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* ==================================================================== */}
        {/* TAB 5: NOTIFICATIONS, IMPORTANT UPDATES, OFFERS & ANNOUNCEMENTS      */}
        {/* ==================================================================== */}
        {activeSubTab === 'announcements' && overview && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Bell className="w-5 h-5 text-amber-500" />
              Live Notifications, Important Updates, Offers & Announcements
            </h2>
            <form onSubmit={handleCreateAnnouncement} className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
              <select
                value={newAnnKind}
                onChange={(e) => setNewAnnKind(e.target.value as AdminAnnouncement['kind'])}
                className="md:col-span-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                <option value="offer">Special Offer</option>
                <option value="notification">Notification</option>
                <option value="important_update">Important Update</option>
                <option value="announcement">Announcement</option>
              </select>
              <input
                type="text"
                required
                value={newAnnTitle}
                onChange={(e) => setNewAnnTitle(e.target.value)}
                placeholder="Headline..."
                className="md:col-span-3 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <input
                type="text"
                required
                value={newAnnMsg}
                onChange={(e) => setNewAnnMsg(e.target.value)}
                placeholder="Message to learners..."
                className="md:col-span-4 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <input
                type="text"
                value={newAnnPromo}
                onChange={(e) => setNewAnnPromo(e.target.value)}
                placeholder="Promo (optional)"
                className="md:col-span-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 uppercase font-mono"
              />
              <button
                type="submit"
                className="md:col-span-1 px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
              >
                Push
              </button>
            </form>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {overview.announcements.map((a) => (
                <div
                  key={a.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-200 font-bold uppercase text-[10px]">
                      <Tag className="w-3 h-3" /> {a.kind.replace('_', ' ')}
                    </span>
                    <p className="font-bold text-sm text-slate-900 dark:text-white">{a.title}</p>
                    <p className="text-slate-600 dark:text-slate-300">{a.message}</p>
                    {a.promoCode && (
                      <p className="font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        Code: {a.promoCode} {a.discountPct ? `(${a.discountPct}% off)` : ''}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        authedFetch(`/api/admin/announcements/${encodeURIComponent(a.id)}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ active: !a.active }),
                        }).then(() => fetchOverviewOnce())
                      }
                      className={`px-2.5 py-1 rounded font-bold cursor-pointer ${
                        a.active ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {a.active ? 'Live' : 'Paused'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        authedFetch(`/api/admin/announcements/${encodeURIComponent(a.id)}`, {
                          method: 'DELETE',
                        }).then(() => fetchOverviewOnce())
                      }
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                      aria-label="Delete announcement"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* ==================================================================== */}
        {/* TAB 3B: AI PERMISSION GATEWAY & PRIVACY EGRESS LOGS                  */}
        {/* ==================================================================== */}
        {activeSubTab === 'ai_privacy' && overview && overview.aiGatewayConfig && (
          <div className="space-y-6">
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Bot className="w-5 h-5 text-indigo-600" />
                    Admin AI Permission Gateway (Default-Deny Architecture)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    When locked, zero prompts, audio, or photos reach Gemini API (server responds HTTP 403 AI_GATEWAY_LOCKED) while learners continue seamlessly on the Local Offline Engine.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleAiGateway({ enabled: !overview.aiGatewayConfig?.enabled })}
                  className={`px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${
                    overview.aiGatewayConfig.enabled
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                      : 'bg-rose-600 text-white hover:bg-rose-700'
                  }`}
                >
                  {overview.aiGatewayConfig.enabled ? 'Master AI Gateway: ENABLED' : 'Master AI Gateway: LOCKED (DENY ALL)'}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                {(
                  [
                    { key: 'allowAiTutor', label: 'AI Tutor Chat' },
                    { key: 'allowVoiceTranscription', label: 'Cloud Speech Stt' },
                    { key: 'allowTts', label: 'Cloud Voice TTS' },
                    { key: 'allowImageAnalysis', label: 'Photo Vision Lab' },
                    { key: 'redactPii', label: 'Mandatory PII Redactor' },
                  ] as const
                ).map((item) => {
                  const val = Boolean(overview.aiGatewayConfig?.[item.key]);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => void handleToggleAiGateway({ [item.key]: !val })}
                      className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        val
                          ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-700'
                          : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <p className="font-bold text-slate-900 dark:text-white">{item.label}</p>
                      <p className={`mt-1 font-mono font-bold ${val ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500'}`}>
                        {val ? 'ALLOWED' : 'DENIED'}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Live AI Data Access &amp; PII Redaction Log ({overview.aiAccessLogs?.length ?? 0})
              </h3>
              {!overview.aiAccessLogs || overview.aiAccessLogs.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No AI gateway requests recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {overview.aiAccessLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="space-y-0.5">
                        <p className="font-mono font-bold text-slate-900 dark:text-white">
                          {log.endpoint} · {log.allowed ? 'ALLOWED' : 'BLOCKED (403)'}
                        </p>
                        <p className="text-slate-600 dark:text-slate-400">
                          {log.reason} · Redactions: <strong>{log.redactedFieldCount}</strong> {log.uid ? `· UID: ${log.uid}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">{log.timestamp.slice(0, 19)}Z</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ==================================================================== */}
        {/* TAB 6: 48-HOUR TOURNAMENTS & EXAM & EARN CHAMPIONSHIPS               */}
        {/* ==================================================================== */}
        {activeSubTab === 'championships' && overview && (
          <div className="space-y-6">
            {overview.activeTournament && (
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Trophy className="w-5 h-5 text-amber-500" />
                      48h/12h Automated Tournament Control ({overview.activeTournament.roundId})
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Status: <strong>{overview.activeTournament.status.toUpperCase()}</strong> · Closes {overview.activeTournament.closesAtIso.slice(0, 19)}Z · Next 48h Open {overview.activeTournament.nextOpensAtIso.slice(0, 19)}Z · PaidEntry={String(overview.activeTournament.paidEntryEnabled)} · Flagged={overview.activeTournament.flaggedCount ?? 0}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {overview.activeTournament.status === 'live' && (
                      <button
                        type="button"
                        onClick={() =>
                          authedFetch(`/api/admin/tournaments/${encodeURIComponent(overview.activeTournament!.roundId)}/close-publish`, {
                            method: 'POST',
                          }).then(() => {
                            flashNotice('Round closed, ranked, published, and +10 Diamonds credited to ledger.');
                            void fetchOverviewOnce();
                          })
                        }
                        className="px-3.5 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold cursor-pointer"
                      >
                        Close &amp; Publish Results
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        authedFetch('/api/admin/tournaments/open-next', {
                          method: 'POST',
                        }).then(() => {
                          flashNotice('Fresh 12h tournament round opened immediately.');
                          void fetchOverviewOnce();
                        })
                      }
                      className="px-3.5 py-2 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white text-xs font-bold cursor-pointer"
                    >
                      Open Next Round Now
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        authedFetch(`/api/admin/tournaments/${encodeURIComponent(overview.activeTournament!.roundId)}/approve-winners`, {
                          method: 'POST',
                        }).then(() => {
                          flashNotice('Tournament round winners approved.');
                          void fetchOverviewOnce();
                        })
                      }
                      className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                    >
                      {overview.activeTournament.winnersApproved ? 'Winners Approved' : 'Approve Winners'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        authedFetch(`/api/admin/tournaments/${encodeURIComponent(overview.activeTournament!.roundId)}/cancel`, {
                          method: 'POST',
                        }).then(() => {
                          flashNotice('Round cancelled, verified entry payments refunded, and next round scheduled.');
                          void fetchOverviewOnce();
                        })
                      }
                      className="px-3.5 py-2 rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 text-xs font-bold cursor-pointer"
                    >
                      Cancel &amp; Refund Round
                    </button>
                  </div>
                </div>

                <form onSubmit={handleUpdateTournamentConfig} className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
                  <label className="md:col-span-2 flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={trnEnabled}
                      onChange={(e) => setTrnEnabled(e.target.checked)}
                    />
                    <span>Enabled</span>
                  </label>
                  <input
                    type="text"
                    value={trnTitle}
                    onChange={(e) => setTrnTitle(e.target.value)}
                    placeholder="Tournament title"
                    className="md:col-span-4 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                  <input
                    type="text"
                    value={trnCategory}
                    onChange={(e) => setTrnCategory(e.target.value)}
                    placeholder="Category"
                    className="md:col-span-4 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  />
                  <select
                    value={trnDifficulty}
                    onChange={(e) => setTrnDifficulty(e.target.value as CEFRLevel)}
                    className="md:col-span-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  >
                    {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as CEFRLevel[]).map((lvl) => (
                      <option key={lvl} value={lvl}>CEFR {lvl}</option>
                    ))}
                  </select>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 mb-0.5">Cycle (h)</label>
                    <input
                      type="number"
                      min={1}
                      max={336}
                      value={trnCycleHours}
                      onChange={(e) => setTrnCycleHours(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 mb-0.5">Play Window (h)</label>
                    <input
                      type="number"
                      min={1}
                      max={336}
                      value={trnPlayWindowHours}
                      onChange={(e) => setTrnPlayWindowHours(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 mb-0.5">Entry Fee (₹)</label>
                    <input
                      type="number"
                      min={0}
                      max={5000}
                      value={trnEntryFeeInr}
                      onChange={(e) => setTrnEntryFeeInr(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 mb-0.5">Prize Pool (₹)</label>
                    <input
                      type="number"
                      min={0}
                      max={500000}
                      value={trnPrizePoolInr}
                      onChange={(e) => setTrnPrizePoolInr(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 mb-0.5">Finisher Diamonds</label>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={trnRewardDiamonds}
                      onChange={(e) => setTrnRewardDiamonds(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                  <div className="md:col-span-2 flex items-end">
                    <button
                      type="submit"
                      className="w-full px-3 py-2 rounded-lg bg-blue-700 text-white font-bold cursor-pointer"
                    >
                      Save Config
                    </button>
                  </div>
                </form>

                {overview.activeTournament.entries && overview.activeTournament.entries.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Participant Entries &amp; Anti-Cheat Risk Review ({overview.activeTournament.entries.length})
                    </h3>
                    {overview.activeTournament.entries.map((entry) => (
                      <div
                        key={entry.uid}
                        className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                          (entry.riskScore ?? 0) >= 40
                            ? 'bg-rose-50/70 dark:bg-rose-950/25 border-rose-300 dark:border-rose-800'
                            : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">
                            {entry.displayName} ({entry.uid}) · {entry.status} · Risk: {entry.riskScore ?? 0}/100
                          </p>
                          <p className="text-slate-500 font-mono tabular-nums">
                            Score: {entry.correctCount ?? 0}/{entry.totalQuestions} ({entry.accuracyPct ?? 0}%) · Time: {entry.elapsedMs ? `${(entry.elapsedMs / 1000).toFixed(2)}s` : '—'} · Tabs: {entry.tabSwitchCount ?? 0} · CamWarns: {entry.cameraWarnings ?? 0} · +{entry.diamondsAwarded}◆
                          </p>
                          {entry.suspiciousFlags && entry.suspiciousFlags.length > 0 && (
                            <p className="text-rose-700 dark:text-rose-300 font-semibold mt-0.5">
                              Flags: {entry.suspiciousFlags.join(', ')}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {(entry.riskScore ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                authedFetch(`/api/admin/tournaments/${encodeURIComponent(overview.activeTournament!.roundId)}/clear-flag`, {
                                  method: 'POST',
                                  body: JSON.stringify({ uid: entry.uid }),
                                }).then(() => {
                                  flashNotice(`Cleared anti-cheat flag for ${entry.uid}.`);
                                  void fetchOverviewOnce();
                                })
                              }
                              className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold cursor-pointer"
                            >
                              Clear Flag
                            </button>
                          )}
                          {entry.status !== 'disqualified' && (
                            <button
                              type="button"
                              onClick={() =>
                                authedFetch(`/api/admin/tournaments/${encodeURIComponent(overview.activeTournament!.roundId)}/suspend-entry`, {
                                  method: 'POST',
                                  body: JSON.stringify({ uid: entry.uid }),
                                }).then(() => {
                                  flashNotice(`Suspended tournament entry for ${entry.uid}.`);
                                  void fetchOverviewOnce();
                                })
                              }
                              className="px-3 py-1 rounded-lg bg-rose-600 text-white font-bold cursor-pointer"
                            >
                              Suspend Entry
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Diamond Reward Ledger + Tournament Payments */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Diamond Reward Ledger ({overview.diamondRewardLedger?.length ?? 0})
                    </h3>
                    <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px]">
                      {!overview.diamondRewardLedger || overview.diamondRewardLedger.length === 0 ? (
                        <p className="text-slate-500">No diamond grants issued yet.</p>
                      ) : (
                        overview.diamondRewardLedger.slice(0, 20).map((l) => (
                          <div key={l.ledgerId} className="flex items-center justify-between gap-2 py-1 border-b border-slate-200/70 dark:border-slate-700/70">
                            <span className="font-mono truncate">{l.uid} · {l.roundId}</span>
                            <span className="font-bold text-sky-700 dark:text-sky-300 shrink-0">
                              +{l.amount}◆ ({l.claimedByClientAt ? 'Synced' : 'Pending'})
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-2">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                      Tournament Entry Payments &amp; Refunds ({overview.tournamentPayments?.length ?? 0})
                    </h3>
                    <div className="space-y-1.5 max-h-44 overflow-y-auto text-[11px]">
                      {!overview.tournamentPayments || overview.tournamentPayments.length === 0 ? (
                        <p className="text-slate-500">Free mode active — no ₹10 entry payments recorded.</p>
                      ) : (
                        overview.tournamentPayments.slice(0, 20).map((p) => (
                          <div key={p.transactionId} className="flex items-center justify-between gap-2 py-1 border-b border-slate-200/70 dark:border-slate-700/70">
                            <span className="font-mono truncate">{p.transactionId} · {p.uid}</span>
                            <span className={`font-bold shrink-0 ${p.status === 'refunded' ? 'text-amber-600' : 'text-emerald-600'}`}>
                              ₹{p.amountInr} · {p.status.toUpperCase()}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Trophy className="w-5 h-5 text-amber-500" />
                Exam & Earn / Language Championships
              </h2>

            <form onSubmit={handleCreateChampionship} className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
              <input
                type="text"
                required
                value={newChampTitle}
                onChange={(e) => setNewChampTitle(e.target.value)}
                placeholder="Championship Title..."
                className="md:col-span-4 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <select
                value={newChampLang}
                onChange={(e) => setNewChampLang(e.target.value)}
                className="md:col-span-2 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                {LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
              <select
                value={newChampLevel}
                onChange={(e) => setNewChampLevel(e.target.value as CEFRLevel)}
                className="md:col-span-1 px-2 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              >
                {(['A1', 'A2', 'B1', 'B2', 'C1', 'C2'] as CEFRLevel[]).map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={newChampReward}
                onChange={(e) => setNewChampReward(e.target.value)}
                placeholder="Reward Pool..."
                className="md:col-span-3 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <input
                type="number"
                min={0}
                value={newChampFee}
                onChange={(e) => setNewChampFee(e.target.value)}
                placeholder="Gems Fee"
                className="md:col-span-1 px-2 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
              />
              <button
                type="submit"
                className="md:col-span-1 px-3 py-2 rounded-lg bg-indigo-600 text-white font-bold cursor-pointer"
              >
                Launch
              </button>
            </form>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {overview.championships.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Award className="w-4 h-4 text-amber-500" />
                      <span className="font-bold text-sm text-slate-900 dark:text-white">{c.title}</span>
                    </div>
                    <p className="text-slate-600 dark:text-slate-300">
                      Lang: {c.langCode.toUpperCase()} · CEFR {c.cefrLevel} · Reward: <strong>{c.rewardPool}</strong> · Entry: {c.entryFeeGems} Gems
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <select
                      value={c.status}
                      onChange={(e) =>
                        authedFetch(`/api/admin/championships/${encodeURIComponent(c.id)}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ status: e.target.value }),
                        }).then(() => fetchOverviewOnce())
                      }
                      className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 font-semibold"
                    >
                      <option value="upcoming">Upcoming</option>
                      <option value="live">Live</option>
                      <option value="completed">Completed</option>
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        authedFetch(`/api/admin/championships/${encodeURIComponent(c.id)}`, {
                          method: 'DELETE',
                        }).then(() => fetchOverviewOnce())
                      }
                      className="p-1.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                      aria-label="Delete championship"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
            </section>

            {/* 30-Question 10-Format Tournament Question Bank Inspector */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    30-Question 10-Format Tournament Bank Preview
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Inspect sample generated items across Q1–4 Easy, Q5–10 Medium, Q11–20 Hard, and Q21–30 Advanced for any language.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={previewLang}
                    onChange={(e) => setPreviewLang(e.target.value)}
                    className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                  >
                    {LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.name} ({l.code})
                      </option>
                    ))}
                  </select>
                  {(['all', 'Easy', 'Medium', 'Hard', 'Advanced'] as const).map((tier) => (
                    <button
                      key={tier}
                      type="button"
                      onClick={() => setPreviewTierFilter(tier)}
                      className={`px-2.5 py-1.5 rounded-lg font-semibold capitalize cursor-pointer ${
                        previewTierFilter === tier
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {tier}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {previewExamQuestions.map((q) => (
                  <div
                    key={q.id}
                    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-1"
                  >
                    <p className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
                      Q{q.questionNumber} · {q.difficultyTier} ({q.cefrLevel}) · {q.category}
                    </p>
                    <p className="font-semibold text-slate-900 dark:text-white">{q.promptKnown}</p>
                    {q.incorrectSentence && (
                      <p className="text-amber-700 dark:text-amber-300 font-mono">
                        Faulty: {q.incorrectSentence}
                      </p>
                    )}
                    <p className="text-emerald-700 dark:text-emerald-400">
                      Expected: <strong>{q.correctAnswer}</strong>
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* ==================================================================== */}
        {/* TAB 7: APP REPORTS & PLATFORM RULES / PERMISSIONS                    */}
        {/* ==================================================================== */}
        {activeSubTab === 'reports_rules' && overview && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                App Reports & User Submissions
              </h2>
              {overview.reports.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No app reports submitted yet.</p>
              ) : (
                <div className="space-y-3">
                  {overview.reports.map((rep) => (
                    <div
                      key={rep.id}
                      className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">
                          [{rep.category.toUpperCase()}] {rep.userName} ({rep.uid})
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                            rep.status === 'open'
                              ? 'bg-rose-100 text-rose-800'
                              : rep.status === 'resolved'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {rep.status}
                        </span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300">{rep.summary}</p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            authedFetch(`/api/admin/reports/${encodeURIComponent(rep.id)}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'resolved' }),
                            }).then(() => fetchOverviewOnce())
                          }
                          className="px-2.5 py-1 rounded bg-emerald-600 text-white font-bold cursor-pointer"
                        >
                          Mark Resolved
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            authedFetch(`/api/admin/reports/${encodeURIComponent(rep.id)}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ status: 'dismissed' }),
                            }).then(() => fetchOverviewOnce())
                          }
                          className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-600 font-semibold cursor-pointer"
                        >
                          Dismiss
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                  Rules, Permissions & Maintenance Control
                </h2>
                <button
                  type="button"
                  onClick={() =>
                    authedFetch('/api/admin/rules', {
                      method: 'POST',
                      body: JSON.stringify({ maintenanceMode: !overview.maintenanceMode }),
                    }).then(() => {
                      flashNotice(`Maintenance Mode ${!overview.maintenanceMode ? 'enabled' : 'disabled'} live.`);
                      void fetchOverviewOnce();
                    })
                  }
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    overview.maintenanceMode
                      ? 'bg-amber-600 text-white'
                      : 'border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {overview.maintenanceMode ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                  {overview.maintenanceMode ? 'Disable Maintenance Mode' : 'Enable Maintenance Mode'}
                </button>
              </div>

              <div className="space-y-3">
                {overview.rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold uppercase text-indigo-700 dark:text-indigo-300">{rule.role}</span>
                      <span className="font-mono text-[11px] text-slate-500">{rule.enforcedAt}</span>
                    </div>
                    <p className="text-slate-800 dark:text-slate-200 font-medium">{rule.scope}</p>
                    <p className="font-mono text-[11px] text-slate-500">{rule.permissions.join(' · ')}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* ==================================================================== */}
        {/* TAB 8: DB HEALTH, BACKUP EXPORT, SECURITY ALERTS & ADMIN AUDIT LOG   */}
        {/* ==================================================================== */}
        {activeSubTab === 'audit_health' && overview && (
          <div className="space-y-6">
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Database className="w-5 h-5 text-blue-600" />
                    Database, Google Play Gateway &amp; Email 2FA Health
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    SQLite WAL: <strong>{String(overview.dbHealth?.sqliteWalActive ?? true)}</strong> ({overview.dbHealth?.sqliteDbPath || 'piryas.db'}) · Rate Limiter: <strong>{overview.dbHealth?.rateLimiterBackend || 'sqlite'}</strong> · Secrets: <strong>{overview.dbHealth?.secretsSource || 'keyring'}</strong> · State Size: {((overview.dbHealth?.stateFileSizeBytes ?? 0) / 1024).toFixed(1)} KB · Last Backup: {overview.dbHealth?.lastBackupAt || 'Never'}
                  </p>
                  {overview.paymentGatewayStatus && (
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      Google Play Billing ({overview.paymentGatewayStatus.googlePlayPackageName}):{' '}
                      <strong>{overview.paymentGatewayStatus.googlePlayBillingConfigured ? 'Service Account Ready' : 'Not Configured'}</strong> · RTDN Token:{' '}
                      <strong>{overview.paymentGatewayStatus.rtdnTokenConfigured ? 'Configured' : 'Missing'}</strong> · Razorpay Web Checkout:{' '}
                      <strong>{overview.paymentGatewayStatus.razorpayConfigured ? 'Configured & Live' : 'Pending Keys'}</strong> · Webhook Secret:{' '}
                      <strong>{overview.paymentGatewayStatus.webhookSecretConfigured ? 'Configured' : 'Missing'}</strong> · Admin SMTP Email:{' '}
                      <strong>{overview.paymentGatewayStatus.smtpConfigured ? 'Configured' : 'Missing'}</strong>
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleDownloadDbBackup}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Export Encrypted/JSON Snapshot
                </button>
              </div>
            </section>

            {/* Cloudflare R2 Object Storage & Edge Asset Vault */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-cyan-600" />
                    Cloudflare R2 Storage Vault &amp; Edge Packs ({overview.r2Assets?.length ?? 0})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Stores audio, language packs, media &amp; backups in Cloudflare R2 (SigV4) or encrypted local mirror fallback with SHA-256 integrity.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px] font-bold text-slate-700 dark:text-slate-300">
                  {overview.infrastructureStatus?.cloudflareR2.mode || 'local_encrypted_mirror'}
                </span>
              </div>

              <form onSubmit={handleUploadR2Asset} className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
                <input
                  type="text"
                  required
                  value={r2Key}
                  onChange={(e) => setR2Key(e.target.value)}
                  placeholder="Asset key (e.g. packs/es-a1.json)"
                  className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                />
                <select
                  value={r2Category}
                  onChange={(e) => setR2Category(e.target.value as 'media' | 'audio' | 'pack' | 'backup')}
                  className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  <option value="pack">pack</option>
                  <option value="audio">audio</option>
                  <option value="media">media</option>
                  <option value="backup">backup</option>
                </select>
                <input
                  type="text"
                  required
                  value={r2Text}
                  onChange={(e) => setR2Text(e.target.value)}
                  placeholder="JSON or asset payload..."
                  className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                />
                <button
                  type="submit"
                  disabled={r2Busy}
                  className="px-4 py-2 rounded-lg bg-cyan-700 hover:bg-cyan-800 text-white font-bold cursor-pointer"
                >
                  {r2Busy ? 'Uploading...' : 'Store in R2 Vault'}
                </button>
              </form>

              {!overview.r2Assets || overview.r2Assets.length === 0 ? (
                <p className="text-xs text-slate-500 py-3 text-center">No R2 assets stored yet.</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto">
                  {overview.r2Assets.map((asset) => (
                    <div
                      key={asset.key}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-mono font-bold text-slate-900 dark:text-white truncate">
                          [{asset.category.toUpperCase()}] {asset.key}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {asset.sizeBytes} bytes · SHA-256: {asset.sha256.slice(0, 16)}... · {asset.storageMode}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteR2Asset(asset.key)}
                        className="px-2.5 py-1 rounded bg-rose-600 text-white font-bold text-[11px] cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Admin RBAC Staff Accounts & Active Sessions Governance */}
            {(adminRole === 'super_admin' || adminRole === 'auditor') && (
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Users className="w-4 h-4 text-emerald-600" />
                      Admin RBAC Accounts ({overview.adminAccounts?.length ?? 0}) &amp; Active Sessions ({overview.adminSessions?.length ?? 0})
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Multi-admin role separation (super_admin, admin, support_admin, auditor) with persisted SQLite session revocation.
                    </p>
                  </div>
                </div>

                {adminRole === 'super_admin' && (
                  <form onSubmit={handleCreateStaffAdmin} className="grid grid-cols-1 md:grid-cols-6 gap-2.5 text-xs">
                    <input
                      type="text"
                      required
                      value={newAdminUniqueId}
                      onChange={(e) => setNewAdminUniqueId(e.target.value)}
                      placeholder="Unique ID"
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono"
                    />
                    <input
                      type="email"
                      required
                      value={newAdminEmail}
                      onChange={(e) => setNewAdminEmail(e.target.value)}
                      placeholder="Email"
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                    />
                    <input
                      type="text"
                      required
                      value={newAdminName}
                      onChange={(e) => setNewAdminName(e.target.value)}
                      placeholder="Display Name"
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                    />
                    <select
                      value={newAdminRole}
                      onChange={(e) => setNewAdminRole(e.target.value as 'admin' | 'support_admin' | 'auditor')}
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                    >
                      <option value="admin">admin</option>
                      <option value="support_admin">support_admin</option>
                      <option value="auditor">auditor</option>
                    </select>
                    <input
                      type="password"
                      required
                      minLength={10}
                      value={newAdminPasscode}
                      onChange={(e) => setNewAdminPasscode(e.target.value)}
                      placeholder="Initial passcode (10+)"
                      className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                    />
                    <button
                      type="submit"
                      className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer"
                    >
                      Add Staff Admin
                    </button>
                  </form>
                )}

                {createdStaffTotpUri && (
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 text-xs">
                    <p className="font-bold text-emerald-800 dark:text-emerald-200">
                      One-Time Staff TOTP Provisioning URI (share securely with staff admin):
                    </p>
                    <p className="font-mono text-[11px] break-all select-all text-emerald-700 dark:text-emerald-300 mt-1">
                      {createdStaffTotpUri}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">Admin Accounts</h4>
                    {(overview.adminAccounts || []).map((acc) => (
                      <div
                        key={acc.id}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 dark:text-white truncate">
                            {acc.display_name} ({acc.unique_id}) · <span className="text-indigo-600 dark:text-indigo-400">{acc.role}</span>
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 truncate">
                            {acc.email} · 2FA: {acc.two_fa_confirmed ? 'Confirmed' : 'Pending'} · PwdResetReq: {acc.must_change_password ? 'Yes' : 'No'}
                          </p>
                        </div>
                        {adminRole === 'super_admin' && acc.id !== 'adm_primary_super' && (
                          <button
                            type="button"
                            onClick={() => void handleToggleAdminActive(acc.id, acc.active === 0)}
                            className={`px-2.5 py-1 rounded font-bold shrink-0 cursor-pointer ${
                              acc.active === 1
                                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                                : 'bg-emerald-600 text-white'
                            }`}
                          >
                            {acc.active === 1 ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    <h4 className="text-xs font-bold text-slate-700 dark:text-slate-300">Issued Admin Sessions</h4>
                    {(overview.adminSessions || []).map((sess) => (
                      <div
                        key={sess.jti}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-mono font-bold text-slate-900 dark:text-white truncate">
                            {sess.role} · {sess.admin_id} · {sess.revoked ? 'REVOKED' : 'ACTIVE'}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 truncate">
                            IP: {sess.ip || 'unknown'} · Last seen: {sess.last_seen_at.slice(0, 19)}Z
                          </p>
                        </div>
                        {adminRole === 'super_admin' && sess.revoked === 0 && (
                          <button
                            type="button"
                            onClick={() => void handleRevokeSession(sess.jti)}
                            className="px-2.5 py-1 rounded bg-rose-600 text-white font-bold shrink-0 cursor-pointer"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* Admin Login & Email 2FA Authentication Logs */}
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Mail className="w-4 h-4 text-indigo-600" />
                Admin Login &amp; Email 2FA Logs ({overview.adminAuthLogs?.length ?? 0})
              </h3>
              {!overview.adminAuthLogs || overview.adminAuthLogs.length === 0 ? (
                <p className="text-xs text-slate-500 py-4 text-center">No admin authentication events recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {overview.adminAuthLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <p className="font-mono font-bold text-slate-900 dark:text-white">
                          {log.stage.toUpperCase()} · {log.result.toUpperCase()} · {log.email}
                        </p>
                        <p className="text-slate-600 dark:text-slate-300">
                          {log.detail} {log.ip ? `· IP ${log.ip}` : ''}
                        </p>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500">{log.timestamp.slice(0, 19)}Z</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Security Alerts ({overview.securityAlerts?.length ?? 0})
                </h3>
                {!overview.securityAlerts || overview.securityAlerts.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">No security alerts triggered.</p>
                ) : (
                  <div className="space-y-2.5 max-h-96 overflow-y-auto">
                    {overview.securityAlerts.map((alert) => (
                      <div
                        key={alert.id}
                        className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="space-y-0.5">
                          <p className="font-bold text-slate-900 dark:text-white">
                            [{alert.severity}] {alert.category}
                          </p>
                          <p className="text-slate-600 dark:text-slate-300">{alert.message}</p>
                          <p className="font-mono text-[11px] text-slate-500">{alert.timestamp.slice(0, 19)}Z</p>
                        </div>
                        {!alert.resolved ? (
                          <button
                            type="button"
                            onClick={() =>
                              authedFetch(`/api/admin/alerts/${encodeURIComponent(alert.id)}/resolve`, {
                                method: 'POST',
                              }).then(() => void fetchOverviewOnce())
                            }
                            className="px-2.5 py-1 rounded bg-emerald-600 text-white font-bold shrink-0 cursor-pointer"
                          >
                            Resolve
                          </button>
                        ) : (
                          <span className="text-[11px] font-bold text-emerald-600">Resolved</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Immutable Admin Audit Log ({overview.adminAuditLogs?.length ?? 0})
                </h3>
                {!overview.adminAuditLogs || overview.adminAuditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">No admin actions logged yet.</p>
                ) : (
                  <div className="space-y-2.5 max-h-96 overflow-y-auto">
                    {overview.adminAuditLogs.map((entry) => (
                      <div
                        key={entry.id}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">{entry.action}</span>
                          <span className={entry.result === 'success' ? 'text-emerald-600 font-bold' : 'text-rose-600 font-bold'}>
                            {entry.result.toUpperCase()}
                          </span>
                        </div>
                        <p className="text-slate-600 dark:text-slate-300">
                          Target: {entry.targetId} · {entry.details}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {entry.adminEmail} · {entry.timestamp.slice(0, 19)}Z
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const KpiCard: React.FC<{ label: string; value: string; accent?: string }> = ({ label, value, accent }) => (
  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
    <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
    <p className={`mt-1 font-mono text-xl font-extrabold tabular-nums ${accent || 'text-slate-900 dark:text-white'}`}>
      {value}
    </p>
  </div>
);
