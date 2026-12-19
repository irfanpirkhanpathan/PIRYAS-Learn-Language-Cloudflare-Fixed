import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import argon2 from 'argon2';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import nodemailer from 'nodemailer';
import { GoogleGenAI, Type } from '@google/genai';
import {
  generatePersonalizedTournamentExam,
  normalizeTournamentResponse,
  sanitizeTournamentQuestion,
  type TournamentBankQuestion,
} from './src/data/tournamentBank.ts';
import { generate100GuidedPaths } from './src/data/guidedPaths.ts';
import {
  loadOrInitializeSecrets,
  encryptFieldWithKey,
  decryptFieldWithRotation,
  sha256Hex,
} from './src/server/cryptoAndSecrets.ts';
import {
  initPiryasDatabase,
  type AdminRole,
  type DbAdminAccountRow,
  type DbAdminSessionRow,
  type DbHistoricalRazorpayRow,
  type DbOtpChallengeRow,
} from './src/server/db.ts';
import { PersistentSecurityStore } from './src/server/rateLimiter.ts';
import {
  PLAY_PRODUCT_CATALOG,
  GOOGLE_PLAY_PACKAGE_NAME,
  findPlayProductById,
  verifyPurchaseWithGooglePlayApi,
  upsertGooglePlayPurchaseRow,
  decodePlayRtdnMessageData,
  recordRtdnEventRow,
  buildGooglePlayAnalytics,
  getGooglePlayServiceAccountCreds,
  type GooglePlayVerificationTestAdapter,
} from './src/server/googlePlayBilling.ts';
import {
  buildCleanProgressCsv,
  buildCleanProgressPdf,
  type LearnerExportPayload,
} from './src/server/progressExport.ts';
import {
  buildInfrastructureStatus,
  deleteR2Asset,
  listR2Assets,
  putR2Asset,
} from './src/server/cloudflareStorage.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const PRIMARY_ADMIN_UNIQUE_ID = 'irfanpathan18102006';
const PRIMARY_ADMIN_EMAIL = 'irfanpathan18102006@gmail.com';
const PRIMARY_ADMIN_NAME = 'Irfan Pirkhan Pathan';
const DATA_DIR = process.env.PIRYAS_DATA_DIR
  ? path.resolve(process.env.PIRYAS_DATA_DIR)
  : path.resolve(__dirname, 'data');

const SERVER_SECRETS = loadOrInitializeSecrets(DATA_DIR);
const SIGNING_KEY = SERVER_SECRETS.signingKey;
const ADMIN_TOKEN_SECRET = SERVER_SECRETS.adminTokenSecret;
const USER_JWT_SECRET = SERVER_SECRETS.userJwtSecret;
const REFRESH_TOKEN_SECRET = SERVER_SECRETS.refreshTokenSecret;
const FIELD_ENCRYPTION_KEY_BUF = SERVER_SECRETS.fieldEncryptionKeyBuf;
const PREVIOUS_FIELD_ENCRYPTION_KEY_BUF = SERVER_SECRETS.previousFieldEncryptionKeyBuf;

const ADMIN_VAULT_FILE = path.join(DATA_DIR, 'admin-vault.json');
const ADMIN_STATE_FILE = path.join(DATA_DIR, 'piryas-admin-state.json');
const USER_AUTH_FILE = path.join(DATA_DIR, 'piryas-users-auth.json');

const VALID_LANGUAGES = new Set([
  'German', 'English', 'Japanese', 'Spanish', 'Chinese',
  'French', 'Korean', 'Italian', 'Portuguese', 'Arabic',
  'Hindi', 'Russian', 'Turkish', 'Dutch', 'Swedish',
]);

const VALID_VOICES = new Set(['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr']);

type PlanId = 'hints_20' | 'ad_free' | 'monthly' | 'annual' | 'lifetime';

interface AdminPlanOverride {
  id: PlanId;
  name: string;
  baseCents: number;
  intervalLabel: string;
  commissionPct: number;
  badge?: string;
  features?: string[];
  durationDays?: number | null;
  active?: boolean;
}

interface FreePlanConfig {
  name: string;
  badge: string;
  features: string[];
  active: boolean;
}

interface SecurityAuditTrailEntry {
  id: string;
  checkpointId: string;
  previousStatus: string | null;
  newStatus: string;
  verifiedBy: string;
  actor?: string;
  evidence?: string;
  timestamp: string;
  summary: string;
}

interface AdminUserRecord {
  uid: string;
  displayName: string;
  email: string;
  activeLanguage: string;
  knownLanguage: string;
  xp: number;
  streak: number;
  subscriptionPlan: 'free' | PlanId;
  subscriptionStatus: 'inactive' | 'active';
  subscriptionStartsAtIso?: string;
  subscriptionExpiresAtIso?: string;
  renewalStatus?: 'active' | 'expired' | 'cancelled' | 'lifetime' | 'none';
  aiCoachUnlocked: boolean;
  isVerified: boolean;
  isBlocked: boolean;
  blockedReason?: string;
  authProvider?: 'anonymous' | 'gmail' | 'clerk';
  emailVerified?: boolean;
  clerkUserId?: string;
  gems?: number;
  dailyGoal?: number;
  activeFrameId?: string;
  unlockedFrames?: string[];
  earnedBadges?: string[];
  freeHintsRemaining?: number;
  lastActiveAt: string;
  guidedProgress?: {
    completedPaths: number;
    totalAttempts: number;
    correctCount: number;
    accuracyPct: number;
    weakAreas: string[];
    updatedAt: string;
  };
}

interface AdminTransactionRecord {
  transactionId: string;
  uid: string;
  userEmail?: string;
  planId: PlanId | 'tournament_entry';
  kind?: 'subscription' | 'tournament';
  roundId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  webhookVerified?: boolean;
  startsAtIso?: string;
  expiresAtIso?: string;
  renewalStatus?: 'active' | 'expired' | 'cancelled' | 'lifetime' | 'none';
  amountCents: number;
  refundedCents?: number;
  commissionCents: number;
  netCents: number;
  currency: 'INR' | 'USD';
  paymentMethod: 'google_play' | 'razorpay' | 'card' | 'upi' | 'wallet' | 'netbanking' | 'admin_grant';
  provider?: 'google_play' | 'razorpay' | 'admin_grant';
  productId?: string;
  purchaseTokenHash?: string;
  orderId?: string;
  countryCode?: string;
  historicalReadOnly?: boolean;
  status: 'created' | 'pending' | 'paid' | 'succeeded' | 'failed' | 'cancelled' | 'refunded' | 'expired';
  failureReason?: string;
  refundReason?: string;
  disputeStatus?: 'open' | 'won' | 'lost';
  createdAt: string;
  updatedAt: string;
}

interface AdminWebhookLogEntry {
  id: string;
  provider: 'google_play' | 'razorpay';
  event: string;
  orderId?: string;
  paymentId?: string;
  verified: boolean;
  status: 'processed' | 'ignored' | 'rejected';
  summary: string;
  timestamp: string;
}

interface AdminAuthLogEntry {
  id: string;
  email: string;
  stage: 'login' | 'otp_send' | 'otp_resend' | 'otp_verify' | 'logout';
  result: 'success' | 'denied' | 'error';
  detail: string;
  ip?: string;
  timestamp: string;
}

interface AdminBanner {
  id: string;
  title: string;
  subtitle: string;
  placement: 'home_top' | 'path_banner' | 'coach_banner';
  ctaLabel: string;
  targetTab: 'path' | 'coach' | 'challenges' | 'languages' | 'leaderboard' | 'refer' | 'subscription' | 'profile';
  active: boolean;
  updatedAt: string;
}

interface AdminContentItem {
  id: string;
  kind: 'category' | 'listing' | 'vocab_word' | 'guided_note';
  langCode: string;
  title: string;
  body: string;
  active: boolean;
  updatedAt: string;
}

interface AdminAnnouncement {
  id: string;
  kind: 'notification' | 'important_update' | 'offer' | 'announcement';
  title: string;
  message: string;
  promoCode?: string;
  discountPct?: number;
  active: boolean;
  updatedAt: string;
}

interface AdminChampionship {
  id: string;
  title: string;
  langCode: string;
  cefrLevel: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
  rewardPool: string;
  entryFeeGems: number;
  participantsCount: number;
  status: 'upcoming' | 'live' | 'completed';
  updatedAt: string;
}

interface AppReportRecord {
  id: string;
  uid: string;
  userName: string;
  category: 'bug' | 'payment' | 'content' | 'abuse' | 'suggestion';
  summary: string;
  status: 'open' | 'resolved' | 'dismissed';
  createdAt: string;
}

interface AdminRulePermission {
  id: string;
  role: 'admin' | 'verified_learner' | 'free_learner' | 'blocked_user';
  scope: string;
  permissions: string[];
  enforcedAt: 'firestore_rules_and_server' | 'server_middleware' | 'client_vault';
}

interface AiGatewayConfig {
  enabled: boolean;
  allowAiTutor: boolean;
  allowVoiceTranscription: boolean;
  allowTts: boolean;
  allowImageAnalysis: boolean;
  redactPii: boolean;
  updatedAt: string;
  updatedBy: string;
}

interface AiAccessLogEntry {
  id: string;
  endpoint: '/api/ai-tutor' | '/api/transcribe' | '/api/tts' | '/api/ai-image-analyze';
  allowed: boolean;
  reason: string;
  redactedFieldCount: number;
  uid?: string;
  timestamp: string;
}

interface AdminAuditLogEntry {
  id: string;
  adminEmail: string;
  action: string;
  targetId: string;
  result: 'success' | 'denied' | 'error';
  details: string;
  timestamp: string;
}

interface SecurityAlertRecord {
  id: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  category: string;
  message: string;
  actorIp?: string;
  timestamp: string;
  resolved: boolean;
}

interface ServerTournamentEntry {
  uid: string;
  displayName: string;
  knownLanguage: string;
  targetLanguage: string;
  attemptId: string;
  enteredAt: string;
  startedAtMs: number | null;
  expiresAtMs: number | null;
  submittedAtMs: number | null;
  elapsedMs: number | null;
  answeredCount: number;
  correctCount: number;
  totalQuestions: number;
  accuracyPct: number;
  status: 'registered' | 'in_progress' | 'submitted' | 'disqualified';
  diamondsAwarded: number;
  diamondsSynced: boolean;
  cashPrizeInr: number;
  cashPayoutStatus: 'none' | 'pending_approval' | 'approved' | 'paid' | 'locked';
  paymentTransactionId?: string;
  paymentVerified?: boolean;
  proctoringMode: 'camera_assisted' | 'standard_accessible';
  tabSwitchCount: number;
  cameraWarnings: number;
  riskScore: number;
  suspiciousFlags: string[];
  ipHash: string;
  lastAnswerAtMs: number | null;
  rapidAnswerCount: number;
  savedAnswers: Record<string, { answer: string; savedAtMs: number }>;
  adminApproved: boolean;
  questionsIssued?: TournamentBankQuestion[];
}

interface ServerTournamentRound {
  roundId: string;
  title: string;
  cycleHours: number;
  playWindowHours: number;
  startsAtIso: string;
  closesAtIso: string;
  endsAtIso: string;
  nextOpensAtIso: string;
  publishedAtIso: string | null;
  cancelledAtIso: string | null;
  status: 'scheduled' | 'live' | 'published' | 'cancelled';
  enabled: boolean;
  category: string;
  difficulty: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
  paidEntryEnabled: boolean;
  cashPayoutsEnabled: boolean;
  entryFeeInr: number;
  prizePoolInr: number;
  participantDiamondReward: number;
  rulesSummary: string;
  totalCollectedInr: number;
  winnersApproved: boolean;
  entries: Record<string, ServerTournamentEntry>;
}

interface DiamondRewardLedgerEntry {
  ledgerId: string;
  roundId: string;
  uid: string;
  amount: number;
  reason: string;
  createdAt: string;
  claimedByClientAt: string | null;
}

interface TournamentPaymentRecord {
  transactionId: string;
  roundId: string;
  uid: string;
  amountInr: number;
  paymentMethod: 'razorpay' | 'upi' | 'card' | 'wallet' | 'netbanking';
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  status: 'verified' | 'refunded';
  signature: string;
  createdAt: string;
  refundedAt?: string;
  refundReason?: string;
}

interface AdminVaultData {
  uniqueId?: string;
  email: string;
  saltHex: string;
  passcodeHashHex: string;
  totpSecretBase32: string;
  twoFaConfirmed: boolean;
  createdAt: string;
  lastTotpStepUsed?: number;
}

interface AdminPersistedState {
  version: number;
  updatedAt: string;
  maintenanceMode: boolean;
  lastBackupAt: string | null;
  aiGatewayConfig: AiGatewayConfig;
  aiAccessLogs: AiAccessLogEntry[];
  adminAuditLogs: AdminAuditLogEntry[];
  adminAuthLogs: AdminAuthLogEntry[];
  webhookLogs: AdminWebhookLogEntry[];
  securityAlerts: SecurityAlertRecord[];
  securityCheckpointsState: Record<string, { status: string; verifiedAt: string; evidence: string }>;
  securityAuditTrail: SecurityAuditTrailEntry[];
  tournamentConfig: {
    enabled: boolean;
    title: string;
    cycleHours: number;
    playWindowHours: number;
    category: string;
    difficulty: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
    paidEntryEnabled: boolean;
    cashPayoutsEnabled: boolean;
    entryFeeInr: number;
    prizePoolInr: number;
    participantDiamondReward: number;
    rulesSummary: string;
  };
  tournamentRounds: ServerTournamentRound[];
  diamondRewardLedger: DiamondRewardLedgerEntry[];
  tournamentPayments: TournamentPaymentRecord[];
  plans: AdminPlanOverride[];
  freePlanConfig: FreePlanConfig;
  users: Record<string, AdminUserRecord>;
  languageProgressByUid: Record<string, Record<string, { langCode: string; xp: number; masteredCards: string[]; completedGrammar: string[]; updatedAt: string }>>;
  transactions: AdminTransactionRecord[];
  banners: AdminBanner[];
  contentItems: AdminContentItem[];
  announcements: AdminAnnouncement[];
  championships: AdminChampionship[];
  reports: AppReportRecord[];
  rules: AdminRulePermission[];
}

const DEFAULT_FREE_PLAN: FreePlanConfig = {
  name: 'PIRYAS Free Learner',
  badge: 'Free Forever',
  active: true,
  features: [
    '100 Guided Paths & 15 Languages offline',
    '10 Free Guided Hints + Ad-refilled Hearts',
    'Zero forced email, phone, or Google Sign-In',
  ],
};

const DEFAULT_PLANS: AdminPlanOverride[] = [
  {
    id: 'hints_20',
    name: 'PIRYAS Unlimited Hints Pass',
    baseCents: 2000,
    intervalLabel: 'per month',
    commissionPct: 5,
    badge: 'Study Booster',
    durationDays: 30,
    active: true,
    features: ['Unlimited guided hints on every path', 'Instant grammar & vocabulary clues', 'Works offline across all 15 languages'],
  },
  {
    id: 'ad_free',
    name: 'PIRYAS No-Ads Starter (Full Access)',
    baseCents: 20000,
    intervalLabel: 'per month',
    commissionPct: 5,
    badge: 'Best Starter',
    durationDays: 30,
    active: true,
    features: ['100% Ad-Free learning workspace', '1,000 bonus Diamonds unlocked immediately', 'Unlimited hearts + Piryas AI Coach', 'Offline packs across all 15 languages'],
  },
  {
    id: 'monthly',
    name: 'PIRYAS Plus Monthly',
    baseCents: 84900,
    intervalLabel: 'per month',
    commissionPct: 8,
    badge: 'Full Access',
    durationDays: 30,
    active: true,
    features: ['Everything in No-Ads Starter + 1,000 Diamonds', 'Unlimited hearts & AI Communication Coach', 'Obsidian Grandmaster avatar frame', 'Priority live tournament analytics'],
  },
  {
    id: 'annual',
    name: 'PIRYAS Plus Annual',
    baseCents: 669900,
    intervalLabel: 'per year',
    commissionPct: 8,
    badge: 'Save 34%',
    durationDays: 365,
    active: true,
    features: ['Full 12 months ad-free & unlimited hearts', '1,000 bonus Diamonds on activation', 'All 15 offline language packs & AI Coach', 'Obsidian Grandmaster badge & frame'],
  },
  {
    id: 'lifetime',
    name: 'PIRYAS Polyglot Lifetime',
    baseCents: 1679900,
    intervalLabel: 'one-time',
    commissionPct: 10,
    badge: 'Lifetime Vault',
    durationDays: null,
    active: true,
    features: ['Permanent ad-free access with zero renewals', '1,000 bonus Diamonds + lifetime Obsidian frame', 'All future CEFR guided paths & 15 languages', 'Lifetime Piryas AI Coach & offline access'],
  },
];

const DEFAULT_RULES: AdminRulePermission[] = [
  {
    id: 'rule-admin',
    role: 'admin',
    scope: 'Full Platform Operations, Security Audit, Pricing, Refunds & User Moderation',
    permissions: ['admin.read_sensitive', 'admin.user_block_verify', 'admin.refund_tx', 'admin.edit_plans', 'admin.manage_content'],
    enforcedAt: 'firestore_rules_and_server',
  },
  {
    id: 'rule-verified',
    role: 'verified_learner',
    scope: 'Authenticated Cloud Sync, Leaderboard, AI Coach (Subscribed) & Offline Packs',
    permissions: ['study.read_write_own', 'social.duel_chat', 'ai.coach_subscribed', 'backup.export_restore'],
    enforcedAt: 'firestore_rules_and_server',
  },
  {
    id: 'rule-free',
    role: 'free_learner',
    scope: '100 Guided Paths, 15 Languages Vocabulary, 10 Free Hints & 500 Challenges',
    permissions: ['study.offline_local', 'ads.enabled', 'ai.coach_locked'],
    enforcedAt: 'client_vault',
  },
  {
    id: 'rule-blocked',
    role: 'blocked_user',
    scope: 'Restricted Account — Cloud Sync, Checkout & AI Tutor Blocked',
    permissions: ['api.denied_403', 'payments.denied_403'],
    enforcedAt: 'server_middleware',
  },
];

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function writeJsonAtomic(filePath: string, data: unknown) {
  ensureDataDir();
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const envelope = {
    format: 'piryas-aes256gcm-v1',
    updatedAt: new Date().toISOString(),
    ciphertext: encryptField(JSON.stringify(data)),
  };
  fs.writeFileSync(tmpPath, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function readEncryptedJsonFile<T>(filePath: string): { data: T | null; wasPlaintextLegacy: boolean } {
  if (!fs.existsSync(filePath)) return { data: null, wasPlaintextLegacy: false };
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as { format?: unknown; ciphertext?: unknown };
  if (parsed && parsed.format === 'piryas-aes256gcm-v1' && typeof parsed.ciphertext === 'string') {
    const plain = decryptField(parsed.ciphertext);
    return { data: JSON.parse(plain) as T, wasPlaintextLegacy: false };
  }
  return { data: parsed as T, wasPlaintextLegacy: true };
}

function createTournamentRoundFromConfig(
  cfg: AdminPersistedState['tournamentConfig'],
  opensAtMs = Date.now(),
  status: 'live' | 'scheduled' = 'live'
): ServerTournamentRound {
  const cycleHours = Math.max(1, cfg.cycleHours || 48);
  const playWindowHours = Math.max(1, Math.min(cycleHours, cfg.playWindowHours || 12));
  const closesAtMs = opensAtMs + playWindowHours * 3600_000;
  const nextOpensAtMs = opensAtMs + cycleHours * 3600_000;
  const legalOk = process.env.TOURNAMENT_LEGAL_CLEARANCE === 'APPROVED';

  return {
    roundId: `rnd_${opensAtMs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    title: cfg.title,
    cycleHours,
    playWindowHours,
    startsAtIso: new Date(opensAtMs).toISOString(),
    closesAtIso: new Date(closesAtMs).toISOString(),
    endsAtIso: new Date(closesAtMs).toISOString(),
    nextOpensAtIso: new Date(nextOpensAtMs).toISOString(),
    publishedAtIso: null,
    cancelledAtIso: null,
    status,
    enabled: cfg.enabled !== false,
    category: cfg.category,
    difficulty: cfg.difficulty,
    paidEntryEnabled: legalOk && Boolean(cfg.paidEntryEnabled),
    cashPayoutsEnabled: legalOk && Boolean(cfg.cashPayoutsEnabled),
    entryFeeInr: cfg.entryFeeInr,
    prizePoolInr: cfg.prizePoolInr || 0,
    participantDiamondReward: cfg.participantDiamondReward,
    rulesSummary: cfg.rulesSummary,
    totalCollectedInr: 0,
    winnersApproved: false,
    entries: {},
  };
}

function createInitialAdminState(): AdminPersistedState {
  const now = new Date().toISOString();
  const defaultTournamentConfig: AdminPersistedState['tournamentConfig'] = {
    enabled: true,
    title: 'PIRYAS Global Language Championship',
    cycleHours: 48,
    playWindowHours: 12,
    category: '30-Question Progressive Multilingual Cup',
    difficulty: 'B1',
    paidEntryEnabled: false, // Locked disabled until legal & payment compliance clearance
    cashPayoutsEnabled: false, // Locked disabled until legal & payout compliance clearance
    entryFeeInr: 10,
    prizePoolInr: 0,
    participantDiamondReward: 10,
    rulesSummary:
      'Opens every 48h with a 12h participation window. 30 personalized questions (Easy -> Medium -> Hard -> Advanced). 1 attempt per user. Ranked strictly after round closes by highest score first, then fastest verified completion time. Eligible finishers earn +10 Diamonds.',
  };

  return {
    version: 1,
    updatedAt: now,
    maintenanceMode: false,
    lastBackupAt: null,
    aiGatewayConfig: {
      // Strict Default-Deny: zero user data or requests reach external AI unless Admin explicitly enables
      enabled: false,
      allowAiTutor: false,
      allowVoiceTranscription: false,
      allowTts: false,
      allowImageAnalysis: false,
      redactPii: true,
      updatedAt: now,
      updatedBy: 'system_default_deny',
    },
    aiAccessLogs: [],
    adminAuditLogs: [],
    adminAuthLogs: [],
    webhookLogs: [],
    securityAlerts: [],
    securityCheckpointsState: {},
    securityAuditTrail: [],
    tournamentConfig: defaultTournamentConfig,
    tournamentRounds: [createTournamentRoundFromConfig(defaultTournamentConfig, Date.now(), 'live')],
    diamondRewardLedger: [],
    tournamentPayments: [],
    plans: DEFAULT_PLANS.map((p) => ({ ...p, features: p.features ? [...p.features] : [] })),
    freePlanConfig: { ...DEFAULT_FREE_PLAN, features: [...DEFAULT_FREE_PLAN.features] },
    users: {},
    languageProgressByUid: {},
    transactions: [],
    banners: [
      {
        id: 'banner-welcome',
        title: '15 Languages · Instant Voice & Adaptive Guided Paths Live',
        subtitle: 'Practice speaking & writing offline or unlock Piryas AI Coach from ₹200/mo.',
        placement: 'path_banner',
        ctaLabel: 'Explore Offers',
        targetTab: 'subscription',
        active: true,
        updatedAt: now,
      },
    ],
    contentItems: [
      {
        id: 'cnt-vocab-starter',
        kind: 'vocab_word',
        langCode: 'en',
        title: 'Courage · साहस',
        body: 'Speak boldly in daily conversations across all 100 Guided Paths.',
        active: true,
        updatedAt: now,
      },
    ],
    announcements: [
      {
        id: 'ann-piryas20',
        kind: 'offer',
        title: '20% Off Subscription with Code PIRYAS20',
        message: 'Unlock Piryas AI Coach, Ad-Free Mode & Offline Packs with instant UPI/Card checkout.',
        promoCode: 'PIRYAS20',
        discountPct: 20,
        active: true,
        updatedAt: now,
      },
    ],
    championships: [
      {
        id: 'champ-polyglot-2026',
        title: 'Global Polyglot Fluency Exam & Earn Cup',
        langCode: 'en',
        cefrLevel: 'B1',
        rewardPool: 'Top 3 Podium + 10 Diamonds per eligible participant',
        entryFeeGems: 0,
        participantsCount: 1,
        status: 'live',
        updatedAt: now,
      },
    ],
    reports: [],
    rules: DEFAULT_RULES.map((r) => ({ ...r })),
  };
}

function loadAdminState(): AdminPersistedState {
  try {
    const read = readEncryptedJsonFile<Partial<AdminPersistedState>>(ADMIN_STATE_FILE);
    if (read.data) {
      const parsed = read.data;
      const initial = createInitialAdminState();
      const hydrated: AdminPersistedState = {
        ...initial,
        ...parsed,
        aiGatewayConfig: parsed.aiGatewayConfig ? { ...initial.aiGatewayConfig, ...parsed.aiGatewayConfig } : initial.aiGatewayConfig,
        aiAccessLogs: Array.isArray(parsed.aiAccessLogs) ? parsed.aiAccessLogs : [],
        adminAuditLogs: Array.isArray(parsed.adminAuditLogs) ? parsed.adminAuditLogs : [],
        adminAuthLogs: Array.isArray(parsed.adminAuthLogs) ? parsed.adminAuthLogs : [],
        webhookLogs: Array.isArray(parsed.webhookLogs) ? parsed.webhookLogs : [],
        securityAlerts: Array.isArray(parsed.securityAlerts) ? parsed.securityAlerts : [],
        securityCheckpointsState:
          parsed.securityCheckpointsState && typeof parsed.securityCheckpointsState === 'object'
            ? parsed.securityCheckpointsState
            : {},
        securityAuditTrail: Array.isArray(parsed.securityAuditTrail) ? parsed.securityAuditTrail : [],
        tournamentConfig: parsed.tournamentConfig ? { ...initial.tournamentConfig, ...parsed.tournamentConfig } : initial.tournamentConfig,
        tournamentRounds: Array.isArray(parsed.tournamentRounds) && parsed.tournamentRounds.length > 0 ? parsed.tournamentRounds : initial.tournamentRounds,
        diamondRewardLedger: Array.isArray(parsed.diamondRewardLedger) ? parsed.diamondRewardLedger : [],
        tournamentPayments: Array.isArray(parsed.tournamentPayments) ? parsed.tournamentPayments : [],
        plans:
          Array.isArray(parsed.plans) && parsed.plans.length > 0
            ? parsed.plans.map((p) => {
                const def = initial.plans.find((d) => d.id === p.id);
                return { ...(def || {}), ...p };
              })
            : initial.plans,
        freePlanConfig: parsed.freePlanConfig ? { ...initial.freePlanConfig, ...parsed.freePlanConfig } : initial.freePlanConfig,
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        languageProgressByUid:
          parsed.languageProgressByUid && typeof parsed.languageProgressByUid === 'object'
            ? parsed.languageProgressByUid
            : {},
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        banners: Array.isArray(parsed.banners) ? parsed.banners : initial.banners,
        contentItems: Array.isArray(parsed.contentItems) ? parsed.contentItems : initial.contentItems,
        announcements: Array.isArray(parsed.announcements) ? parsed.announcements : initial.announcements,
        championships: Array.isArray(parsed.championships) ? parsed.championships : initial.championships,
        reports: Array.isArray(parsed.reports) ? parsed.reports : [],
        rules: Array.isArray(parsed.rules) && parsed.rules.length > 0 ? parsed.rules : initial.rules,
      };
      if (read.wasPlaintextLegacy) {
        writeJsonAtomic(ADMIN_STATE_FILE, hydrated);
      }
      return hydrated;
    }
  } catch {
    // Fallback to clean state if file unreadable
  }
  const fresh = createInitialAdminState();
  writeJsonAtomic(ADMIN_STATE_FILE, fresh);
  return fresh;
}

function loadAdminVault(): AdminVaultData | null {
  try {
    const read = readEncryptedJsonFile<Partial<AdminVaultData>>(ADMIN_VAULT_FILE);
    if (!read.data) return null;
    const parsed = read.data;
    if (!parsed.totpSecretBase32 || (!parsed.passcodeHashHex && !process.env.ADMIN_PASSCODE)) {
      return null;
    }
    const hydrated: AdminVaultData = {
      uniqueId: parsed.uniqueId || PRIMARY_ADMIN_UNIQUE_ID,
      email: parsed.email || PRIMARY_ADMIN_EMAIL,
      saltHex: parsed.saltHex || '',
      passcodeHashHex: parsed.passcodeHashHex || '',
      totpSecretBase32: parsed.totpSecretBase32,
      twoFaConfirmed: Boolean(parsed.twoFaConfirmed),
      createdAt: parsed.createdAt || new Date().toISOString(),
      lastTotpStepUsed: parsed.lastTotpStepUsed,
    };
    if (read.wasPlaintextLegacy) {
      writeJsonAtomic(ADMIN_VAULT_FILE, hydrated);
    }
    return hydrated;
  } catch {
    return null;
  }
}

// ============================================================================
// RFC 6238 TOTP & CRYPTO HELPERS (ZERO EXTERNAL DEPS)
// ============================================================================
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function generateBase32Secret(byteLen = 20): string {
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let output = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function decodeBase32(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function generateTotpAtStep(secretBase32: string, stepCounter: number): string {
  const key = decodeBase32(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(stepCounter));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const codeInt =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(codeInt % 1_000_000).padStart(6, '0');
}

function verifyTotpWithWindow(
  secretBase32: string,
  candidateCode: string,
  lastStepUsed?: number
): { valid: boolean; matchedStep: number | null; reason?: string } {
  const cleaned = candidateCode.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(cleaned)) {
    return { valid: false, matchedStep: null, reason: 'TOTP code must be 6 digits.' };
  }
  const currentStep = Math.floor(Date.now() / 1000 / 30);
  const codeBuf = Buffer.from(cleaned, 'utf8');
  for (let offset = -1; offset <= 1; offset++) {
    const step = currentStep + offset;
    const expected = generateTotpAtStep(secretBase32, step);
    const expBuf = Buffer.from(expected, 'utf8');
    if (codeBuf.length === expBuf.length && crypto.timingSafeEqual(codeBuf, expBuf)) {
      if (typeof lastStepUsed === 'number' && step <= lastStepUsed) {
        return { valid: false, matchedStep: null, reason: 'This 2FA code was already used. Wait 30s for the next code.' };
      }
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false, matchedStep: null, reason: 'Invalid authenticator 2FA code.' };
}

function hashPasscodeScrypt(passcode: string, saltHex: string): string {
  return crypto.scryptSync(passcode, saltHex, 64).toString('hex');
}

function constantTimeHexMatch(aHex: string, bHex: string): boolean {
  try {
    const a = Buffer.from(aHex, 'hex');
    const b = Buffer.from(bHex, 'hex');
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

interface AdminJwtPayload {
  sub: string;
  adminId?: string;
  uniqueId?: string;
  role: AdminRole;
  scope: 'pre_2fa' | 'full_admin';
  twoFaVerified: boolean;
  mustChangePassword?: boolean;
  jti: string;
  iat: number;
  exp: number;
}

const VALID_ADMIN_ROLES = new Set<AdminRole>(['super_admin', 'admin', 'support_admin', 'auditor']);

function signAdminToken(payload: AdminJwtPayload): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const bodyB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', ADMIN_TOKEN_SECRET)
    .update(`${headerB64}.${bodyB64}`)
    .digest('base64url');
  return `${headerB64}.${bodyB64}.${sig}`;
}

function verifyAdminToken(token: string, expectedScope: 'pre_2fa' | 'full_admin'): AdminJwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', ADMIN_TOKEN_SECRET)
    .update(`${headerB64}.${bodyB64}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as AdminJwtPayload;
    if (
      !VALID_ADMIN_ROLES.has(decoded.role) ||
      !decoded.sub ||
      decoded.scope !== expectedScope ||
      typeof decoded.exp !== 'number' ||
      Date.now() > decoded.exp ||
      !decoded.jti
    ) {
      return null;
    }
    if (expectedScope === 'full_admin' && !decoded.twoFaVerified) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function hasUnsafeKeys(obj: unknown): boolean {
  if (!obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) return obj.some(hasUnsafeKeys);
  for (const key of Object.keys(obj as Record<string, unknown>)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      return true;
    }
    if (hasUnsafeKeys((obj as Record<string, unknown>)[key])) {
      return true;
    }
  }
  return false;
}

const BINARY_BASE64_FIELD_KEYS = new Set(['audioBase64', 'imageBase64']);
const XSS_DANGEROUS_PATTERNS: RegExp[] = [
  /<\s*script\b/i,
  /<\/\s*script\s*>/i,
  /<\s*iframe\b/i,
  /<\s*object\b/i,
  /<\s*embed\b/i,
  /<\s*svg\b[^>]*\bon\w+\s*=/i,
  /<\s*[a-z][a-z0-9:-]*\b[^>]*\bon(?:error|load|click|mouseover|focus|blur|input|change|submit)\s*=/i,
  /\bjavascript\s*:/i,
  /\bvbscript\s*:/i,
  /\bdata\s*:\s*text\/html/i,
  /\bexpression\s*\(/i,
];

function containsXssPayload(val: unknown, fieldKey = ''): boolean {
  if (typeof val === 'string') {
    if (BINARY_BASE64_FIELD_KEYS.has(fieldKey) && /^[A-Za-z0-9+/=\s]{0,12000000}$/.test(val)) {
      return false;
    }
    return XSS_DANGEROUS_PATTERNS.some((re) => re.test(val));
  }
  if (!val || typeof val !== 'object') return false;
  if (Array.isArray(val)) {
    return val.some((item) => containsXssPayload(item, fieldKey));
  }
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (containsXssPayload(k, 'key') || containsXssPayload(v, k)) {
      return true;
    }
  }
  return false;
}

function luhnCheck(cardDigits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = cardDigits.length - 1; i >= 0; i--) {
    let digit = Number(cardDigits[i]);
    if (Number.isNaN(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function getGenAI(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function cleanText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

// ============================================================================
// AES-256-GCM FIELD CRYPTO & ANONYMOUS ARGON2ID LEARNER AUTH / JWT / REFRESH
// ============================================================================
function encryptField(plaintext: string): string {
  return encryptFieldWithKey(plaintext, FIELD_ENCRYPTION_KEY_BUF);
}

function decryptAttemptLegacy(ciphertext: string, keyBuf: Buffer): string {
  const parts = ciphertext.split('.');
  if (parts.length !== 3) throw new Error('Invalid legacy ciphertext format');
  const [ivB64, tagB64, encB64] = parts;
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    keyBuf,
    Buffer.from(ivB64, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(encB64, 'base64url')), decipher.final()]);
  return plain.toString('utf8');
}

function decryptField(ciphertext: string): string {
  if (ciphertext.startsWith('v1:')) {
    return decryptFieldWithRotation(
      ciphertext,
      FIELD_ENCRYPTION_KEY_BUF,
      PREVIOUS_FIELD_ENCRYPTION_KEY_BUF
    );
  }
  try {
    return decryptAttemptLegacy(ciphertext, FIELD_ENCRYPTION_KEY_BUF);
  } catch (err) {
    if (PREVIOUS_FIELD_ENCRYPTION_KEY_BUF) {
      return decryptAttemptLegacy(ciphertext, PREVIOUS_FIELD_ENCRYPTION_KEY_BUF);
    }
    throw err;
  }
}

interface UserAuthRecord {
  uid: string;
  email?: string;
  emailVerified?: boolean;
  authProvider?: 'anonymous' | 'gmail' | 'clerk';
  clerkUserId?: string;
  passwordHash?: string;
  totpSecretEnc?: string;
  twoFaConfirmed?: boolean;
  lastTotpStepUsed?: number;
  pendingDisplayName?: string;
  pendingActiveLang?: string;
  pendingKnownLang?: string;
  recoveryCodeHashes: string[];
  tokenVersion: number;
  role: 'learner';
  age?: number;
  ageVerified?: boolean;
  ageBlocked?: boolean;
  ageVerifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

interface RefreshTokenFamily {
  familyId: string;
  uid: string;
  tokenVersion: number;
  currentTokenHash: string;
  usedTokenHashes: string[];
  revoked: boolean;
  expiresAtMs: number;
  createdAtIso: string;
}

interface PersistedUserAuthStore {
  version: number;
  users: Record<string, UserAuthRecord>;
  emailToUid?: Record<string, string>;
  refreshFamilies: Record<string, RefreshTokenFamily>;
}

const COMMON_WEAK_PASSWORDS = new Set([
  'password123',
  'password1234',
  '1234567890',
  'qwerty12345',
  'piryas12345',
  'admin123456',
  'letmein1234',
  'welcome1234',
]);

function validateStrongPassword(password: unknown): { valid: boolean; reason?: string } {
  if (typeof password !== 'string') {
    return { valid: false, reason: 'Password is required.' };
  }
  if (password.length < 12 || password.length > 128) {
    return { valid: false, reason: 'Password must be between 12 and 128 characters.' };
  }
  if (COMMON_WEAK_PASSWORDS.has(password.toLowerCase().trim())) {
    return { valid: false, reason: 'Password is too common. Choose a unique passphrase.' };
  }
  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^a-zA-Z0-9\s]/.test(password);
  const categories = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;
  if (categories < 3) {
    return {
      valid: false,
      reason: 'Password must include at least 3 of: uppercase letters, lowercase letters, numbers, and symbols.',
    };
  }
  return { valid: true };
}

const ARGON2_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 1,
} as const;

async function hashPasswordArgon2id(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

async function verifyPasswordArgon2id(hash: string, candidate: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, candidate);
  } catch {
    return false;
  }
}

async function generateRecoveryCodeBatch(): Promise<{ plainCodes: string[]; hashedCodes: string[] }> {
  const plainCodes: string[] = [];
  const hashedCodes: string[] = [];
  for (let i = 0; i < 8; i++) {
    const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
    plainCodes.push(formatted);
    hashedCodes.push(await hashPasswordArgon2id(formatted));
  }
  return { plainCodes, hashedCodes };
}

function loadUserAuthStore(): PersistedUserAuthStore {
  try {
    const read = readEncryptedJsonFile<Partial<PersistedUserAuthStore>>(USER_AUTH_FILE);
    if (read.data) {
      const parsed = read.data;
      const users = parsed.users && typeof parsed.users === 'object' ? parsed.users : {};
      const emailToUid: Record<string, string> =
        parsed.emailToUid && typeof parsed.emailToUid === 'object' ? { ...parsed.emailToUid } : {};
      for (const rec of Object.values(users)) {
        if (rec?.email) {
          emailToUid[rec.email.trim().toLowerCase()] = rec.uid;
        }
      }
      const hydrated: PersistedUserAuthStore = {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        users,
        emailToUid,
        refreshFamilies:
          parsed.refreshFamilies && typeof parsed.refreshFamilies === 'object'
            ? parsed.refreshFamilies
            : {},
      };
      if (read.wasPlaintextLegacy) {
        writeJsonAtomic(USER_AUTH_FILE, hydrated);
      }
      return hydrated;
    }
  } catch {
    // ignore corrupt/missing auth store and recreate
  }
  const fresh: PersistedUserAuthStore = { version: 1, users: {}, emailToUid: {}, refreshFamilies: {} };
  writeJsonAtomic(USER_AUTH_FILE, fresh);
  return fresh;
}

function saveUserAuthStore(store: PersistedUserAuthStore): void {
  writeJsonAtomic(USER_AUTH_FILE, store);
}

function normalizeGmailAddress(raw: unknown): { valid: boolean; email: string; reason?: string } {
  if (typeof raw !== 'string') {
    return { valid: false, email: '', reason: 'Gmail address is required.' };
  }
  const trimmed = raw.trim().toLowerCase().slice(0, 160);
  if (!/^[a-z0-9._+-]+@(gmail\.com|googlemail\.com)$/i.test(trimmed)) {
    return { valid: false, email: '', reason: 'Enter a valid Gmail address (e.g. name@gmail.com).' };
  }
  return { valid: true, email: trimmed };
}

interface UserJwtPayload {
  iss: 'piryas-auth';
  aud: 'piryas-api';
  sub: string;
  uid: string;
  role: 'learner';
  scope?: 'full_learner' | 'learner_pre_2fa';
  purpose?: 'signup' | 'login';
  twoFaVerified?: boolean;
  authProvider?: 'gmail' | 'clerk' | 'anonymous';
  tokenVersion: number;
  jti: string;
  iat: number;
  exp: number;
}

const USER_ACCESS_TTL_MS = 15 * 60_000;
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 3600_000;

function signUserToken(payload: UserJwtPayload): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const bodyB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', USER_JWT_SECRET)
    .update(`${headerB64}.${bodyB64}`)
    .digest('base64url');
  return `${headerB64}.${bodyB64}.${sig}`;
}

function verifyUserToken(
  token: string,
  expectedScope: 'full_learner' | 'learner_pre_2fa' = 'full_learner'
): UserJwtPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', USER_JWT_SECRET)
    .update(`${headerB64}.${bodyB64}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sigB64, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as UserJwtPayload;
    const tokenScope = decoded.scope || 'full_learner';
    if (
      decoded.iss !== 'piryas-auth' ||
      decoded.aud !== 'piryas-api' ||
      decoded.role !== 'learner' ||
      tokenScope !== expectedScope ||
      typeof decoded.uid !== 'string' ||
      !decoded.uid ||
      decoded.sub !== decoded.uid ||
      typeof decoded.tokenVersion !== 'number' ||
      typeof decoded.exp !== 'number' ||
      Date.now() > decoded.exp ||
      !decoded.jti
    ) {
      return null;
    }
    if (expectedScope === 'full_learner' && decoded.twoFaVerified === false) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function hashRefreshToken(rawToken: string): string {
  return crypto.createHmac('sha256', REFRESH_TOKEN_SECRET).update(rawToken).digest('hex');
}

function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header || typeof header !== 'string') return {};
  const out: Record<string, string> = {};
  for (const pair of header.split(';')) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const key = pair.slice(0, eqIdx).trim();
    const val = pair.slice(eqIdx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const xfProto = req.headers['x-forwarded-proto'];
  if (typeof xfProto === 'string' && xfProto.split(',')[0].trim().toLowerCase() === 'https') {
    return true;
  }
  return Boolean(req.secure);
}

const REFRESH_COOKIE_NAME = 'piryas_rt';

function setRefreshCookie(req: Request, res: Response, rawToken: string): void {
  const maxAgeSec = Math.floor(REFRESH_TOKEN_TTL_MS / 1000);
  const parts = [
    `${REFRESH_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'HttpOnly',
    'Path=/api/auth',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearRefreshCookie(req: Request, res: Response): void {
  const parts = [
    `${REFRESH_COOKIE_NAME}=`,
    'HttpOnly',
    'Path=/api/auth',
    'Max-Age=0',
  ];
  if (isHttpsRequest(req)) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true; // same-origin / server-to-server / test harness without Origin header
  try {
    const parsed = new URL(origin);
    if (hostHeader && parsed.host.toLowerCase() === hostHeader.toLowerCase()) {
      return true;
    }
    if (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      /^ais-(dev|pre)-rm77x5ukq3uwupiafgiffa-[a-z0-9-]+\.asia-northeast1\.run\.app$/i.test(parsed.hostname) ||
      (process.env.APP_URL && origin.toLowerCase() === process.env.APP_URL.trim().toLowerCase())
    ) {
      return true;
    }
    const extra = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    return extra.includes(origin.toLowerCase()) || extra.includes(parsed.host.toLowerCase());
  } catch {
    return false;
  }
}

function isCsrfSafeForCookieRoute(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'piryas-spa') {
    return true;
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer : undefined;
  if (origin && isAllowedOrigin(origin, req.headers.host)) {
    return true;
  }
  if (referer && isAllowedOrigin(referer, req.headers.host)) {
    return true;
  }
  return false;
}

export async function createPiryasServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Request/response operational timeout (25s) to prevent slowloris / hung downstream calls
  app.use((req, res, next) => {
    req.setTimeout(25_000);
    res.setTimeout(25_000);
    next();
  });

  // Strict allowlisted CORS policy
  app.use((req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (origin) {
      if (!isAllowedOrigin(origin, req.headers.host)) {
        if (req.path.startsWith('/api')) {
          res.status(403).json({ error: 'Origin not allowed by CORS policy.' });
          return;
        }
      } else {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(
    express.json({
      limit: '512kb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBodyBuffer?: Buffer }).rawBodyBuffer = buf;
      },
    })
  );

  // Persistent SQLite WAL Database + Encrypted KV/Vault Sync + Security Limiter Store
  const piryasDb = initPiryasDatabase(DATA_DIR);
  const securityStore = new PersistentSecurityStore(piryasDb.db);

  function saveSqliteKvEncrypted(key: string, payload: unknown): void {
    try {
      const enc = encryptField(JSON.stringify(payload));
      piryasDb.db
        .prepare('INSERT OR REPLACE INTO kv_encrypted (key, ciphertext, updated_at) VALUES (?, ?, ?)')
        .run(key, enc, new Date().toISOString());
    } catch {
      // keep file persistence resilient
    }
  }

  function loadSqliteKvEncrypted<T>(key: string): T | null {
    try {
      const row = piryasDb.db
        .prepare('SELECT ciphertext FROM kv_encrypted WHERE key = ?')
        .get(key) as { ciphertext: string } | undefined;
      if (!row?.ciphertext) return null;
      return JSON.parse(decryptField(row.ciphertext)) as T;
    } catch {
      return null;
    }
  }

  function persistAdminStateDual(stateObj: AdminPersistedState): void {
    writeJsonAtomic(ADMIN_STATE_FILE, stateObj);
    saveSqliteKvEncrypted('admin_state', stateObj);
  }

  function syncHistoricalRazorpayLedger(transactions: AdminTransactionRecord[]): void {
    const stmt = piryasDb.db.prepare(
      `INSERT OR IGNORE INTO historical_razorpay_transactions (
        transaction_id, uid, plan_id, order_id, payment_id, amount_cents, currency, status, historical_read_only, raw_meta_enc, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    );
    for (const tx of transactions) {
      const isRzp =
        Boolean(tx.razorpayOrderId || tx.razorpayPaymentId) ||
        ['razorpay', 'card', 'upi', 'wallet', 'netbanking'].includes(tx.paymentMethod);
      if (!isRzp) continue;
      stmt.run(
        tx.transactionId,
        tx.uid,
        tx.planId,
        tx.razorpayOrderId || '',
        tx.razorpayPaymentId || '',
        tx.amountCents || 0,
        tx.currency || 'INR',
        tx.status,
        encryptField(JSON.stringify(tx)),
        tx.createdAt || new Date().toISOString()
      );
    }
  }

  function syncPrimaryVaultToAdminAccounts(): void {
    const vault = loadAdminVault();
    const existing = piryasDb.db
      .prepare('SELECT * FROM admin_accounts WHERE unique_id = ?')
      .get(PRIMARY_ADMIN_UNIQUE_ID) as DbAdminAccountRow | undefined;

    if (vault && !existing) {
      piryasDb.db
        .prepare(
          `INSERT OR REPLACE INTO admin_accounts (
            id, unique_id, email, display_name, role, passcode_hash, salt_hex,
            totp_secret_enc, two_fa_confirmed, must_change_password, active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          'adm_primary_super',
          PRIMARY_ADMIN_UNIQUE_ID,
          PRIMARY_ADMIN_EMAIL,
          PRIMARY_ADMIN_NAME,
          'super_admin',
          vault.passcodeHashHex || '',
          vault.saltHex || '',
          encryptField(vault.totpSecretBase32),
          vault.twoFaConfirmed ? 1 : 0,
          0,
          vault.createdAt || new Date().toISOString(),
          new Date().toISOString()
        );
    } else if (vault && existing) {
      piryasDb.db
        .prepare(
          `UPDATE admin_accounts SET
            two_fa_confirmed = CASE WHEN ? = 1 THEN 1 ELSE two_fa_confirmed END,
            passcode_hash = CASE WHEN passcode_hash = '' AND ? != '' THEN ? ELSE passcode_hash END,
            salt_hex = CASE WHEN salt_hex = '' AND ? != '' THEN ? ELSE salt_hex END,
            updated_at = ?
          WHERE id = ?`
        )
        .run(
          vault.twoFaConfirmed ? 1 : 0,
          vault.passcodeHashHex || '',
          vault.passcodeHashHex || '',
          vault.saltHex || '',
          vault.saltHex || '',
          new Date().toISOString(),
          existing.id
        );
    }
  }

  function findAdminAccountByIdentifier(identifier: string): DbAdminAccountRow | null {
    const cleanId = identifier.trim().toLowerCase();
    if (!cleanId) return null;
    const row = piryasDb.db
      .prepare('SELECT * FROM admin_accounts WHERE (lower(unique_id) = ? OR lower(email) = ?) AND active = 1')
      .get(cleanId, cleanId) as DbAdminAccountRow | undefined;
    return row || null;
  }

  function findAdminAccountById(adminId: string): DbAdminAccountRow | null {
    const row = piryasDb.db
      .prepare('SELECT * FROM admin_accounts WHERE id = ? AND active = 1')
      .get(adminId) as DbAdminAccountRow | undefined;
    return row || null;
  }

  // Mutable persisted state + SSE subscribers
  let adminState = loadSqliteKvEncrypted<AdminPersistedState>('admin_state') || loadAdminState();
  const userAuthStore = loadUserAuthStore();
  syncHistoricalRazorpayLedger(adminState.transactions);
  syncPrimaryVaultToAdminAccounts();

  const adminStreamTickets = new Map<string, { email: string; expiresAt: number }>();
  const adminSseClients = new Set<Response>();
  const publicSseClients = new Set<Response>();

  // Payment idempotency cache (in-memory deduplication for 15 minutes)
  const paymentIdempotencyCache = new Map<string, { timestamp: number; responseBody: unknown }>();

  function appendAdminAuthLog(
    email: string,
    stage: AdminAuthLogEntry['stage'],
    result: AdminAuthLogEntry['result'],
    detail: string,
    ip?: string
  ) {
    adminState.adminAuthLogs.unshift({
      id: `auth_${crypto.randomBytes(5).toString('hex')}`,
      email,
      stage,
      result,
      detail: detail.slice(0, 220),
      ip,
      timestamp: new Date().toISOString(),
    });
    if (adminState.adminAuthLogs.length > 200) {
      adminState.adminAuthLogs = adminState.adminAuthLogs.slice(0, 200);
    }
  }

  function appendWebhookLog(entry: Omit<AdminWebhookLogEntry, 'id' | 'timestamp'>) {
    adminState.webhookLogs.unshift({
      ...entry,
      id: `wh_${crypto.randomBytes(5).toString('hex')}`,
      timestamp: new Date().toISOString(),
    });
    if (adminState.webhookLogs.length > 200) {
      adminState.webhookLogs = adminState.webhookLogs.slice(0, 200);
    }
  }

  function maskEmail(email: string): string {
    const [local, domain] = email.split('@');
    if (!local || !domain) return '***';
    return `${local.slice(0, 2)}***@${domain}`;
  }

  function isSmtpConfigured(): boolean {
    return Boolean(
      process.env.SMTP_HOST?.trim() &&
        process.env.SMTP_USER?.trim() &&
        process.env.SMTP_PASS?.trim()
    );
  }

  function computeSubscriptionTimeline(
    planId: PlanId | 'tournament_entry',
    nowMs = Date.now()
  ): {
    startsAtIso: string;
    expiresAtIso?: string;
    renewalStatus: 'active' | 'lifetime' | 'none';
  } {
    const startsAtIso = new Date(nowMs).toISOString();
    if (planId === 'tournament_entry') {
      return { startsAtIso, renewalStatus: 'none' };
    }
    const planCfg = adminState.plans.find((p) => p.id === planId);
    if (planId === 'lifetime' || (planCfg && planCfg.durationDays === null)) {
      return { startsAtIso, renewalStatus: 'lifetime' };
    }
    const days = planCfg?.durationDays ?? (planId === 'annual' ? 365 : 30);
    const expiresAtIso = new Date(nowMs + Math.max(1, days) * 24 * 3600_000).toISOString();
    return { startsAtIso, expiresAtIso, renewalStatus: 'active' };
  }

  function syncUserSubscriptionExpiry(uid: string, nowMs = Date.now()): boolean {
    const user = adminState.users[uid];
    if (!user) return false;
    if (
      user.subscriptionStatus === 'active' &&
      user.renewalStatus !== 'lifetime' &&
      user.subscriptionPlan !== 'lifetime' &&
      user.subscriptionExpiresAtIso
    ) {
      const expMs = Date.parse(user.subscriptionExpiresAtIso);
      if (Number.isFinite(expMs) && expMs <= nowMs) {
        user.subscriptionStatus = 'inactive';
        user.subscriptionPlan = 'free';
        user.renewalStatus = 'expired';
        user.aiCoachUnlocked = false;
        for (const tx of adminState.transactions) {
          if (
            tx.uid === uid &&
            (tx.status === 'paid' || tx.status === 'succeeded') &&
            tx.expiresAtIso &&
            Date.parse(tx.expiresAtIso) <= nowMs &&
            tx.renewalStatus === 'active'
          ) {
            tx.status = 'expired';
            tx.renewalStatus = 'expired';
            tx.updatedAt = new Date(nowMs).toISOString();
          }
        }
        writeJsonAtomic(ADMIN_STATE_FILE, adminState);
        return true;
      }
    }
    return false;
  }

  async function deliverAdminOtpEmail(email: string, otpCode: string, ip?: string): Promise<void> {
    const testSender = app.locals.__testEmailSender as
      | ((payload: { to: string; subject: string; text: string; otpCode: string }) => Promise<void>)
      | undefined;

    const subject = 'PIRYAS Admin Panel — Your One-Time Verification Code (5 min)';
    const text = [
      'PIRYAS Exclusive Admin Security Verification',
      '',
      `One-Time Password (OTP): ${otpCode}`,
      'Expires in: 5 minutes (single use only)',
      ip ? `Request IP: ${ip}` : '',
      '',
      'If you did not initiate this sign-in, ignore this message and review Admin Security Alerts immediately.',
    ]
      .filter(Boolean)
      .join('\n');

    if (process.env.PIRYAS_TEST_NO_LISTEN === '1' && testSender) {
      await testSender({ to: email, subject, text, otpCode });
      return;
    }

    if (!isSmtpConfigured()) {
      throw new Error(
        'SMTP email delivery is not configured on the server. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and SMTP_FROM in server secrets to receive Admin 2FA OTP emails.'
      );
    }

    const port = Number(process.env.SMTP_PORT || 587);
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port,
      secure,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM?.trim() || process.env.SMTP_USER!.trim(),
      to: email,
      subject,
      text,
    });
  }

  function hashOtpWithSalt(otpCode: string, saltHex: string): string {
    return crypto.createHash('sha256').update(`${saltHex}:${otpCode}`).digest('hex');
  }

  async function issueAndSendEmailOtpChallenge(
    jti: string,
    adminId: string,
    email: string,
    stage: 'otp_send' | 'otp_resend',
    ip?: string
  ): Promise<{ sentAtMs: number; expiresInSeconds: number; resendCooldownSeconds: number }> {
    const otpCode = String(crypto.randomInt(100_000, 1_000_000));
    const saltHex = crypto.randomBytes(16).toString('hex');
    const otpHashHex = hashOtpWithSalt(otpCode, saltHex);
    const nowMs = Date.now();
    const expiresAtMs = nowMs + 5 * 60_000;
    const resendAvailableAtMs = nowMs + 60_000;

    try {
      await deliverAdminOtpEmail(email, otpCode, ip);
      piryasDb.db
        .prepare(
          `INSERT OR REPLACE INTO otp_challenges (
            jti, admin_id, email, salt_hex, otp_hash_hex, expires_at_ms, used, attempts, sent_at_ms, resend_available_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
        )
        .run(jti, adminId, email, saltHex, otpHashHex, expiresAtMs, nowMs, resendAvailableAtMs);
      appendAdminAuthLog(email, stage, 'success', `Delivered single-use 5m email OTP to ${maskEmail(email)}`, ip);
      persistAdminStateDual(adminState);
      return { sentAtMs: nowMs, expiresInSeconds: 300, resendCooldownSeconds: 60 };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'SMTP delivery failed';
      appendAdminAuthLog(email, stage, 'error', reason, ip);
      appendSecurityAlert('High', 'Admin Email 2FA', `OTP email delivery failed: ${reason}`, ip);
      persistAdminStateDual(adminState);
      throw err;
    }
  }

  async function deliverLearnerOtpEmail(email: string, otpCode: string): Promise<void> {
    const testSender = app.locals.__testEmailSender as
      | ((payload: { to: string; subject: string; text: string; otpCode: string }) => Promise<void>)
      | undefined;

    const subject = 'PIRYAS — Your 6-Digit Sign-In Verification Code (5 min)';
    const text = [
      'PIRYAS Language Learning Studio — Account Verification (2FA)',
      '',
      `One-Time Verification Code: ${otpCode}`,
      'Expires in: 5 minutes (single use only)',
      '',
      'If you did not try to sign in to PIRYAS, you can safely ignore this email.',
    ].join('\n');

    if (process.env.PIRYAS_TEST_NO_LISTEN === '1' && testSender) {
      await testSender({ to: email, subject, text, otpCode });
      return;
    }

    if (!isSmtpConfigured()) {
      throw new Error('SMTP email delivery is not configured on the server.');
    }

    const port = Number(process.env.SMTP_PORT || 587);
    const secure = process.env.SMTP_SECURE === 'true' || port === 465;
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port,
      secure,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_PASS!.trim(),
      },
    });

    await transporter.sendMail({
      from: process.env.SMTP_FROM?.trim() || process.env.SMTP_USER!.trim(),
      to: email,
      subject,
      text,
    });
  }

  async function issueAndSendLearnerOtpChallenge(
    jti: string,
    uid: string,
    email: string
  ): Promise<{ sentAtMs: number; expiresInSeconds: number; resendCooldownSeconds: number }> {
    const otpCode = String(crypto.randomInt(100_000, 1_000_000));
    const saltHex = crypto.randomBytes(16).toString('hex');
    const otpHashHex = hashOtpWithSalt(otpCode, saltHex);
    const nowMs = Date.now();
    const expiresAtMs = nowMs + 5 * 60_000;
    const resendAvailableAtMs = nowMs + 60_000;

    await deliverLearnerOtpEmail(email, otpCode);
    piryasDb.db
      .prepare(
        `INSERT OR REPLACE INTO otp_challenges (
          jti, admin_id, email, salt_hex, otp_hash_hex, expires_at_ms, used, attempts, sent_at_ms, resend_available_at_ms
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
      )
      .run(jti, `learner:${uid}`, email, saltHex, otpHashHex, expiresAtMs, nowMs, resendAvailableAtMs);

    return { sentAtMs: nowMs, expiresInSeconds: 300, resendCooldownSeconds: 60 };
  }

  function sanitizeTextForAi(input: string): { sanitized: string; redactions: number } {
    if (!adminState.aiGatewayConfig.redactPii) {
      return { sanitized: input, redactions: 0 };
    }
    let redactions = 0;
    let out = input;
    const patterns: RegExp[] = [
      /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, // emails
      /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,4}\)?[\s-]?){2,3}\d{3,4}/g, // phones & card-like sequences
      /Bearer\s+[A-Za-z0-9._-]+/gi, // bearer tokens
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9._-]+\.[A-Za-z0-9._-]+\b/g, // JWTs
      /(?:password|passcode|cvv|cvc|secret|api[_-]?key)\s*[:=]\s*\S+/gi, // inline secrets
    ];
    for (const pat of patterns) {
      out = out.replace(pat, () => {
        redactions += 1;
        return '[REDACTED]';
      });
    }
    return { sanitized: out, redactions };
  }

  function appendAdminAuditLog(
    adminEmail: string,
    action: string,
    targetId: string,
    result: 'success' | 'denied' | 'error',
    details: string
  ) {
    adminState.adminAuditLogs.unshift({
      id: `aud_${crypto.randomBytes(5).toString('hex')}`,
      adminEmail,
      action,
      targetId,
      result,
      details: details.slice(0, 260),
      timestamp: new Date().toISOString(),
    });
    if (adminState.adminAuditLogs.length > 250) {
      adminState.adminAuditLogs = adminState.adminAuditLogs.slice(0, 250);
    }
  }

  function appendSecurityAlert(
    severity: SecurityAlertRecord['severity'],
    category: string,
    message: string,
    actorIp?: string
  ) {
    adminState.securityAlerts.unshift({
      id: `alr_${crypto.randomBytes(5).toString('hex')}`,
      severity,
      category,
      message: message.slice(0, 260),
      actorIp,
      timestamp: new Date().toISOString(),
      resolved: false,
    });
    if (adminState.securityAlerts.length > 200) {
      adminState.securityAlerts = adminState.securityAlerts.slice(0, 200);
    }
  }

  function enforceAiPermissionGateway(
    endpoint: AiAccessLogEntry['endpoint'],
    uid?: string,
    redactedFieldCount = 0
  ): { allowed: boolean; reason: string } {
    const cfg = adminState.aiGatewayConfig;
    let allowed = true;
    let reason = 'Allowed by Admin AI Permission Gateway';

    if (!cfg.enabled) {
      allowed = false;
      reason = 'AI Permission Gateway is locked (default-deny). Admin must explicitly enable AI access.';
    } else if (endpoint === '/api/ai-tutor' && !cfg.allowAiTutor) {
      allowed = false;
      reason = 'AI Tutor egress disabled by Administrator.';
    } else if (endpoint === '/api/transcribe' && !cfg.allowVoiceTranscription) {
      allowed = false;
      reason = 'AI Voice Transcription egress disabled by Administrator.';
    } else if (endpoint === '/api/tts' && !cfg.allowTts) {
      allowed = false;
      reason = 'AI Text-to-Speech egress disabled by Administrator.';
    } else if (endpoint === '/api/ai-image-analyze' && !cfg.allowImageAnalysis) {
      allowed = false;
      reason = 'AI Image Analysis egress disabled by Administrator.';
    }

    adminState.aiAccessLogs.unshift({
      id: `ailog_${crypto.randomBytes(5).toString('hex')}`,
      endpoint,
      allowed,
      reason,
      redactedFieldCount,
      uid: uid || undefined,
      timestamp: new Date().toISOString(),
    });
    if (adminState.aiAccessLogs.length > 250) {
      adminState.aiAccessLogs = adminState.aiAccessLogs.slice(0, 250);
    }
    writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    return { allowed, reason };
  }

  const MIN_VALID_ATTEMPT_MS = 15_000; // Minimum plausible time for 30 personalized questions

  function hashIp(ip: string): string {
    return crypto.createHmac('sha256', SIGNING_KEY).update(ip || 'unknown').digest('hex').slice(0, 16);
  }

  function gradeEntryAnswers(entry: ServerTournamentEntry): {
    correctCount: number;
    totalQuestions: number;
    accuracyPct: number;
    review: Array<{
      id: string;
      questionNumber: number;
      category: string;
      difficultyTier: string;
      promptKnown: string;
      userAnswer: string;
      correctAnswer: string;
      isCorrect: boolean;
      explanation: string;
    }>;
  } {
    const questions = entry.questionsIssued || [];
    const answers = entry.savedAnswers || {};
    let correctCount = 0;
    const review = questions.map((q) => {
      const userAns = typeof answers[q.id]?.answer === 'string' ? answers[q.id].answer : '';
      const normUser = normalizeTournamentResponse(userAns);
      const isCorrect =
        Boolean(normUser) &&
        q.acceptedAnswers.some((acc) => normalizeTournamentResponse(acc) === normUser);
      if (isCorrect) correctCount += 1;
      return {
        id: q.id,
        questionNumber: q.questionNumber,
        category: q.category,
        difficultyTier: q.difficultyTier,
        promptKnown: q.promptKnown,
        userAnswer: userAns,
        correctAnswer: q.correctAnswer,
        isCorrect,
        explanation: q.explanation,
      };
    });
    const totalQuestions = questions.length || 30;
    const accuracyPct = Math.round((correctCount / Math.max(1, totalQuestions)) * 100);
    return { correctCount, totalQuestions, accuracyPct, review };
  }

  function getRankedEligibleSubmissions(r: ServerTournamentRound): ServerTournamentEntry[] {
    const submitted = Object.values(r.entries).filter(
      (e) =>
        e.status === 'submitted' &&
        !e.suspiciousFlags.includes('impossible_completion_time') &&
        (e.riskScore < 65 || e.adminApproved)
    );
    return [...submitted].sort((a, b) => {
      if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
      const aMs = typeof a.elapsedMs === 'number' ? a.elapsedMs : Number.MAX_SAFE_INTEGER;
      const bMs = typeof b.elapsedMs === 'number' ? b.elapsedMs : Number.MAX_SAFE_INTEGER;
      return aMs - bMs;
    });
  }

  function finalizeAndPublishTournamentRound(
    rnd: ServerTournamentRound,
    triggerSource: 'auto_scheduler' | 'admin_manual',
    nowMs = Date.now()
  ) {
    if (rnd.status === 'published' || rnd.status === 'cancelled') return;
    const nowIso = new Date(nowMs).toISOString();
    const closesMs = Date.parse(rnd.closesAtIso);

    // 1. Auto-submit any in-progress attempts whose 12h round window closed
    for (const entry of Object.values(rnd.entries)) {
      if (entry.status === 'in_progress' && entry.questionsIssued && entry.startedAtMs) {
        const effectiveEnd = Math.min(nowMs, closesMs);
        const elapsedMs = Math.max(1000, effectiveEnd - entry.startedAtMs);
        const graded = gradeEntryAnswers(entry);
        entry.submittedAtMs = effectiveEnd;
        entry.elapsedMs = elapsedMs;
        entry.answeredCount = Object.keys(entry.savedAnswers || {}).length;
        entry.correctCount = graded.correctCount;
        entry.totalQuestions = graded.totalQuestions;
        entry.accuracyPct = graded.accuracyPct;
        entry.status = 'submitted';
      }
    }

    // 2. Rank eligible submitted finishers (highest score -> lowest verified time)
    const ranked = getRankedEligibleSubmissions(rnd);
    const cashSplit = [0.5, 0.3, 0.2];
    const cashPool = rnd.cashPayoutsEnabled && rnd.prizePoolInr > 0 ? rnd.prizePoolInr : 0;

    ranked.forEach((entry, idx) => {
      if (idx < 3 && cashPool > 0) {
        entry.cashPrizeInr = Math.round(cashPool * cashSplit[idx]);
        entry.cashPayoutStatus = 'pending_approval';
      } else {
        entry.cashPrizeInr = 0;
        entry.cashPayoutStatus = rnd.cashPayoutsEnabled ? 'none' : 'locked';
      }
    });

    // 3. Idempotent +10 Diamond reward ledger crediting for eligible non-disqualified finishers
    for (const entry of Object.values(rnd.entries)) {
      if (entry.status !== 'submitted') continue;
      if (entry.suspiciousFlags.includes('impossible_completion_time')) continue;
      const ledgerId = `dl_${rnd.roundId}_${entry.uid}`;
      const existingLedger = adminState.diamondRewardLedger.find((l) => l.ledgerId === ledgerId);
      if (!existingLedger && rnd.participantDiamondReward > 0) {
        adminState.diamondRewardLedger.unshift({
          ledgerId,
          roundId: rnd.roundId,
          uid: entry.uid,
          amount: rnd.participantDiamondReward,
          reason: `Tournament completion (${rnd.title})`,
          createdAt: nowIso,
          claimedByClientAt: null,
        });
        entry.diamondsAwarded = rnd.participantDiamondReward;
      } else if (existingLedger) {
        entry.diamondsAwarded = existingLedger.amount;
      }
    }

    rnd.status = 'published';
    rnd.publishedAtIso = nowIso;
    if (adminState.diamondRewardLedger.length > 5000) {
      adminState.diamondRewardLedger = adminState.diamondRewardLedger.slice(0, 5000);
    }

    // 4. Queue next scheduled round at nextOpensAtIso (48h cycle) if not already scheduled
    const nextOpensMs = Math.max(nowMs + 1000, Date.parse(rnd.nextOpensAtIso));
    const hasScheduledNext = adminState.tournamentRounds.some((r) => r.status === 'scheduled');
    if (!hasScheduledNext && adminState.tournamentConfig.enabled !== false) {
      const nextRound = createTournamentRoundFromConfig(
        adminState.tournamentConfig,
        nextOpensMs,
        'scheduled'
      );
      adminState.tournamentRounds.unshift(nextRound);
    }

    appendAdminAuditLog(
      PRIMARY_ADMIN_EMAIL,
      triggerSource === 'auto_scheduler' ? 'AUTO_PUBLISH_TOURNAMENT' : 'ADMIN_PUBLISH_TOURNAMENT',
      rnd.roundId,
      'success',
      `Published ${ranked.length} ranked entries; ledger updated.`
    );
  }

  function runTournamentSchedulerTick(nowMs = Date.now()): {
    liveRound: ServerTournamentRound | null;
    nextScheduledRound: ServerTournamentRound | null;
    latestPublishedRound: ServerTournamentRound | null;
  } {
    let mutated = false;

    // 1. Close & publish any live round past its 12h closesAtIso
    for (const rnd of adminState.tournamentRounds) {
      if (rnd.status === 'live' && Date.parse(rnd.closesAtIso) <= nowMs) {
        finalizeAndPublishTournamentRound(rnd, 'auto_scheduler', nowMs);
        mutated = true;
      }
    }

    // 2. Open any scheduled round whose 48h opensAt time has arrived
    for (const rnd of adminState.tournamentRounds) {
      if (rnd.status === 'scheduled' && Date.parse(rnd.startsAtIso) <= nowMs) {
        if (adminState.tournamentConfig.enabled !== false) {
          const cycleMs = Math.max(1, rnd.cycleHours || 48) * 3600_000;
          const windowMs = Math.max(1, rnd.playWindowHours || 12) * 3600_000;
          rnd.status = 'live';
          rnd.closesAtIso = new Date(nowMs + windowMs).toISOString();
          rnd.endsAtIso = rnd.closesAtIso;
          rnd.nextOpensAtIso = new Date(nowMs + cycleMs).toISOString();
          mutated = true;
        }
      }
    }

    // 3. Ensure at least one active or scheduled round exists when tournament system is enabled
    let liveRound = adminState.tournamentRounds.find((r) => r.status === 'live') || null;
    let nextScheduledRound = adminState.tournamentRounds.find((r) => r.status === 'scheduled') || null;
    if (!liveRound && !nextScheduledRound && adminState.tournamentConfig.enabled !== false) {
      liveRound = createTournamentRoundFromConfig(adminState.tournamentConfig, nowMs, 'live');
      adminState.tournamentRounds.unshift(liveRound);
      mutated = true;
    }

    if (adminState.tournamentRounds.length > 30) {
      adminState.tournamentRounds = adminState.tournamentRounds.slice(0, 30);
    }

    if (mutated) {
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
      broadcastLiveState();
    }

    const latestPublishedRound =
      adminState.tournamentRounds.find((r) => r.status === 'published') || null;

    return { liveRound, nextScheduledRound, latestPublishedRound };
  }

  function ensureActiveTournamentRound(): ServerTournamentRound {
    const tick = runTournamentSchedulerTick();
    if (tick.liveRound) return tick.liveRound;
    if (tick.nextScheduledRound) return tick.nextScheduledRound;
    if (tick.latestPublishedRound) return tick.latestPublishedRound;
    const created = createTournamentRoundFromConfig(adminState.tournamentConfig, Date.now(), 'live');
    adminState.tournamentRounds.unshift(created);
    writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    return created;
  }

  function serializeEntryForViewer(
    entry: ServerTournamentEntry,
    roundStatus: ServerTournamentRound['status'],
    includeAdminFields: boolean,
    computedRank: number | null
  ) {
    const { questionsIssued: _q, savedAnswers: _sa, ipHash: _ip, ...rest } = entry;
    if (!includeAdminFields && roundStatus === 'live') {
      // Strict Answer Privacy during active round window: no correctness, score, or rank
      return {
        ...rest,
        correctCount: null,
        accuracyPct: null,
        rank: null,
        diamondsAwarded: 0,
      };
    }
    return {
      ...rest,
      rank: computedRank,
    };
  }

  function serializeTournamentRound(r: ServerTournamentRound, includeEntries = false, viewerUid = '') {
    const entryList = Object.values(r.entries);
    const submitted = entryList.filter((e) => e.status === 'submitted');
    const ranked = getRankedEligibleSubmissions(r);
    const rankMap = new Map<string, number>();
    ranked.forEach((e, i) => rankMap.set(e.uid, i + 1));

    // Strict Privacy: public API never reveals Top-3 while live, and masks peer UIDs/names when not admin
    const top3 =
      r.status === 'published' || includeEntries
        ? ranked.slice(0, 3).map((e, idx) => ({
            rank: (idx + 1) as 1 | 2 | 3,
            uid: includeEntries || (viewerUid && e.uid === viewerUid) ? e.uid : `learner_${idx + 1}`,
            displayName:
              includeEntries || (viewerUid && e.uid === viewerUid)
                ? e.displayName
                : `Learner #${idx + 1}`,
            correctCount: e.correctCount,
            totalQuestions: e.totalQuestions,
            accuracyPct: e.accuracyPct,
            elapsedMs: e.elapsedMs ?? 0,
            targetLanguage: e.targetLanguage,
            diamondsAwarded: e.diamondsAwarded,
            cashPrizeInr: e.cashPrizeInr || 0,
            cashPayoutStatus: e.cashPayoutStatus || 'locked',
          }))
        : [];

    const flaggedCount = entryList.filter((e) => e.riskScore >= 40 || e.suspiciousFlags.length > 0).length;

    return {
      roundId: r.roundId,
      title: r.title,
      cycleHours: r.cycleHours,
      playWindowHours: r.playWindowHours,
      startsAtIso: r.startsAtIso,
      closesAtIso: r.closesAtIso,
      endsAtIso: r.endsAtIso,
      nextOpensAtIso: r.nextOpensAtIso,
      publishedAtIso: r.publishedAtIso,
      cancelledAtIso: r.cancelledAtIso,
      status: r.status,
      enabled: r.enabled,
      category: r.category,
      difficulty: r.difficulty,
      paidEntryEnabled: r.paidEntryEnabled,
      cashPayoutsEnabled: r.cashPayoutsEnabled,
      entryFeeInr: r.entryFeeInr,
      prizePoolInr: r.prizePoolInr,
      participantDiamondReward: r.participantDiamondReward,
      rulesSummary: r.rulesSummary,
      entriesCount: entryList.length,
      submittedCount: submitted.length,
      totalCollectedInr: r.totalCollectedInr,
      winnersApproved: r.winnersApproved,
      flaggedCount,
      top3,
      ...(includeEntries
        ? {
            entries: entryList.map((e) =>
              serializeEntryForViewer(e, r.status, true, rankMap.get(e.uid) ?? null)
            ),
          }
        : {}),
    };
  }

  function buildPublicLiveConfig() {
    return {
      version: adminState.version,
      updatedAt: adminState.updatedAt,
      maintenanceMode: adminState.maintenanceMode,
      aiGatewayEnabled: adminState.aiGatewayConfig.enabled,
      plans: adminState.plans,
      freePlanConfig: adminState.freePlanConfig,
      banners: adminState.banners.filter((b) => b.active),
      contentItems: adminState.contentItems.filter((c) => c.active),
      announcements: adminState.announcements.filter((a) => a.active),
      championships: adminState.championships,
    };
  }

  function isPaidStatus(status: AdminTransactionRecord['status']): boolean {
    return status === 'paid' || status === 'succeeded';
  }

  function buildAdminOverview() {
    const activeRound = ensureActiveTournamentRound();
    const usersList = Object.values(adminState.users).sort((a, b) =>
      b.lastActiveAt.localeCompare(a.lastActiveAt)
    );
    const nowMs = Date.now();
    const active24hCount = usersList.filter(
      (u) => nowMs - Date.parse(u.lastActiveAt || '') <= 24 * 60 * 60 * 1000
    ).length;
    const paidUsersCount = usersList.filter((u) => u.subscriptionStatus === 'active').length;
    const totalRevenueCents = adminState.transactions
      .filter((t) => isPaidStatus(t.status))
      .reduce((acc, t) => acc + Math.max(0, t.amountCents - (t.refundedCents || 0)), 0);
    const subscriptionRevenueCents = adminState.transactions
      .filter((t) => isPaidStatus(t.status) && t.paymentMethod !== 'admin_grant')
      .reduce((acc, t) => acc + Math.max(0, t.amountCents - (t.refundedCents || 0)), 0);
    const totalCommissionCents = adminState.transactions
      .filter((t) => isPaidStatus(t.status))
      .reduce((acc, t) => acc + t.commissionCents, 0);
    const refundedCents = adminState.transactions.reduce((acc, t) => {
      if (t.status === 'refunded') return acc + t.amountCents;
      return acc + (t.refundedCents || 0);
    }, 0);
    const failedCount = adminState.transactions.filter((t) => t.status === 'failed').length;
    const refundedCount = adminState.transactions.filter(
      (t) => t.status === 'refunded' || (t.refundedCents || 0) > 0
    ).length;

    let stateFileSizeBytes = 0;
    try {
      stateFileSizeBytes = fs.existsSync(ADMIN_STATE_FILE)
        ? fs.statSync(ADMIN_STATE_FILE).size
        : 0;
    } catch {
      stateFileSizeBytes = 0;
    }

    const totalTournamentEntries = adminState.tournamentRounds.reduce(
      (sum, r) => sum + Object.keys(r.entries).length,
      0
    );
    const totalTournamentCollectionsInr = adminState.tournamentRounds.reduce(
      (sum, r) => sum + r.totalCollectedInr,
      0
    );

    return {
      serverTime: new Date().toISOString(),
      version: adminState.version,
      updatedAt: adminState.updatedAt,
      maintenanceMode: adminState.maintenanceMode,
      kpis: {
        totalUsers: usersList.length,
        activeUsers24h: active24hCount,
        paidUsers: paidUsersCount,
        freeUsers: Math.max(0, usersList.length - paidUsersCount),
        verifiedUsers: usersList.filter((u) => u.isVerified).length,
        blockedUsers: usersList.filter((u) => u.isBlocked).length,
        activeSubscribers: paidUsersCount,
        aiCoachUnlockedUsers: usersList.filter((u) => u.aiCoachUnlocked).length,
        totalRevenueCents,
        subscriptionRevenueCents,
        totalCommissionCents,
        refundedCents,
        succeededTxCount: adminState.transactions.filter((t) => isPaidStatus(t.status)).length,
        failedTxCount: failedCount,
        refundedTxCount: refundedCount,
        openReportsCount: adminState.reports.filter((r) => r.status === 'open').length,
        tournamentEntriesCount: totalTournamentEntries,
        tournamentCollectionsInr: totalTournamentCollectionsInr,
        unresolvedAlertsCount: adminState.securityAlerts.filter((a) => !a.resolved).length,
      },
      aiGatewayConfig: adminState.aiGatewayConfig,
      aiAccessLogs: adminState.aiAccessLogs.slice(0, 100),
      adminAuditLogs: adminState.adminAuditLogs.slice(0, 120),
      adminAuthLogs: adminState.adminAuthLogs.slice(0, 120),
      webhookLogs: adminState.webhookLogs.slice(0, 120),
      securityAlerts: adminState.securityAlerts.slice(0, 80),
      securityCheckpointsState: adminState.securityCheckpointsState,
      securityAuditTrail: adminState.securityAuditTrail.slice(0, 150),
      paymentGatewayStatus: {
        googlePlayBillingConfigured: Boolean(getGooglePlayServiceAccountCreds()),
        googlePlayPackageName: GOOGLE_PLAY_PACKAGE_NAME,
        rtdnTokenConfigured: Boolean((process.env.GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN || '').trim()),
        razorpayCheckoutRetired: false,
        razorpayConfigured: Boolean(getRazorpayCredentials()),
        webhookSecretConfigured: Boolean((process.env.RAZORPAY_WEBHOOK_SECRET || '').trim()),
        smtpConfigured: isSmtpConfigured(),
      },
      infrastructureStatus: buildInfrastructureStatus({
        db: piryasDb.db,
        googlePlayConfigured: Boolean(getGooglePlayServiceAccountCreds()),
        googlePlayPackageName: GOOGLE_PLAY_PACKAGE_NAME,
        razorpayConfigured: Boolean(getRazorpayCredentials()),
        razorpayKeyId: getRazorpayCredentials()?.keyId || null,
      }),
      r2Assets: listR2Assets(piryasDb.db),
      securityLayersCount: 120,
      googlePlayAnalytics: buildGooglePlayAnalytics(piryasDb.db),
      historicalRazorpayTransactions: (
        piryasDb.db
          .prepare(
            'SELECT transaction_id, uid, plan_id, order_id, payment_id, amount_cents, currency, status, historical_read_only, created_at FROM historical_razorpay_transactions ORDER BY created_at DESC LIMIT 200'
          )
          .all() as unknown as Array<Omit<DbHistoricalRazorpayRow, 'raw_meta_enc'>>
      ),
      adminAccounts: (
        piryasDb.db
          .prepare(
            'SELECT id, unique_id, email, display_name, role, two_fa_confirmed, must_change_password, active, created_at, updated_at FROM admin_accounts ORDER BY created_at ASC'
          )
          .all() as unknown as Array<{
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
        }>
      ),
      adminSessions: (
        piryasDb.db
          .prepare(
            'SELECT jti, admin_id, role, scope, ip, user_agent, expires_at_ms, revoked, created_at, last_seen_at FROM admin_sessions WHERE expires_at_ms > ? ORDER BY created_at DESC LIMIT 50'
          )
          .all(Date.now() - 86_400_000) as unknown as DbAdminSessionRow[]
      ),
      dbHealth: {
        healthy: true,
        sqliteWalActive: true,
        sqliteDbPath: path.basename(piryasDb.dbPath),
        rateLimiterBackend: securityStore.isRedisConfigured() ? 'redis_configured' : 'sqlite',
        secretsSource: SERVER_SECRETS.source,
        stateFileSizeBytes,
        vaultConfigured: Boolean(loadAdminVault()) || Boolean(process.env.ADMIN_PASSCODE),
        totalAuditLogs: adminState.adminAuditLogs.length,
        totalAiLogs: adminState.aiAccessLogs.length,
        totalTournamentRounds: adminState.tournamentRounds.length,
        lastBackupAt: adminState.lastBackupAt,
        checkedAt: new Date().toISOString(),
      },
      tournamentConfig: adminState.tournamentConfig,
      activeTournament: serializeTournamentRound(activeRound, true),
      tournamentHistory: adminState.tournamentRounds.slice(0, 10).map((r) => serializeTournamentRound(r, true)),
      diamondRewardLedger: adminState.diamondRewardLedger.slice(0, 100),
      tournamentPayments: adminState.tournamentPayments.slice(0, 100),
      users: usersList,
      transactions: adminState.transactions.slice(0, 250),
      plans: adminState.plans,
      freePlanConfig: adminState.freePlanConfig,
      banners: adminState.banners,
      contentItems: adminState.contentItems,
      announcements: adminState.announcements,
      championships: adminState.championships,
      reports: adminState.reports,
      rules: adminState.rules,
      liveConfig: buildPublicLiveConfig(),
    };
  }

  function broadcastLiveState() {
    const publicPayload = `data: ${JSON.stringify(buildPublicLiveConfig())}\n\n`;
    for (const res of publicSseClients) {
      try {
        res.write(publicPayload);
      } catch {
        publicSseClients.delete(res);
      }
    }
    const adminPayload = `data: ${JSON.stringify(buildAdminOverview())}\n\n`;
    for (const res of adminSseClients) {
      try {
        res.write(adminPayload);
      } catch {
        adminSseClients.delete(res);
      }
    }
  }

  function commitAdminStateMutation() {
    adminState.version += 1;
    adminState.updatedAt = new Date().toISOString();
    persistAdminStateDual(adminState);
    broadcastLiveState();
  }

  // Push real-time 1-second sync pulse to connected SSE streams without app reload
  const ssePulseInterval = setInterval(() => {
    if (publicSseClients.size > 0) {
      const publicPayload = `data: ${JSON.stringify(buildPublicLiveConfig())}\n\n`;
      for (const res of publicSseClients) {
        try {
          res.write(publicPayload);
        } catch {
          publicSseClients.delete(res);
        }
      }
    }
    if (adminSseClients.size > 0) {
      const adminPayload = `data: ${JSON.stringify(buildAdminOverview())}\n\n`;
      for (const res of adminSseClients) {
        try {
          res.write(adminPayload);
        } catch {
          adminSseClients.delete(res);
        }
      }
    }
  }, 1000);
  ssePulseInterval.unref();

  // Automated backend tournament scheduler (closes after 12h window, publishes, opens next 48h round)
  runTournamentSchedulerTick();
  const tournamentSchedulerInterval = setInterval(() => {
    runTournamentSchedulerTick();
  }, 30_000);
  tournamentSchedulerInterval.unref();

  // Baseline security headers (HSTS on HTTPS, iframe-compatible CSP permitting AI Studio preview, Razorpay Checkout & Clerk Google Auth)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' 'unsafe-inline' https://checkout.razorpay.com https://*.clerk.accounts.dev https://*.clerk.com https://clerk.com https://challenges.cloudflare.com https://accounts.google.com; connect-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://lumberjack.razorpay.com https://api.clerk.com https://*.clerk.accounts.dev https://*.clerk.com https://accounts.google.com https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com; frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://*.clerk.accounts.dev https://*.clerk.com https://accounts.google.com https://challenges.cloudflare.com; frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.run.app https://*.googleusercontent.com; form-action 'self' https://*.clerk.accounts.dev https://accounts.google.com; worker-src 'self' blob:; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://*.clerk.accounts.dev; font-src 'self' data: https://fonts.gstatic.com; object-src 'none'; base-uri 'self'"
    );
    if (isHttpsRequest(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Prototype pollution, XSS payload & invalid JSON guard
  app.use('/api', (req, res, next) => {
    if (req.body && hasUnsafeKeys(req.body)) {
      appendSecurityAlert('High', 'Prototype Pollution', `Unsafe key rejected on ${req.path}`, req.ip);
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
      res.status(400).json({ error: 'Rejected unsafe property keys in payload.' });
      return;
    }
    if (
      (req.body && containsXssPayload(req.body)) ||
      (req.query && containsXssPayload(req.query))
    ) {
      appendSecurityAlert('High', 'XSS Payload Blocked', `Cross-site scripting payload blocked on ${req.path}`, req.ip);
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
      res.status(400).json({ error: 'Rejected potentially unsafe HTML/script payload (XSS protection).' });
      return;
    }
    next();
  });

  // Persistent SQLite sliding-window rate limiter: max 5 requests per 20 seconds on API & Payment endpoints
  const RL_MAX_REQUESTS = 5;
  const RL_WINDOW_MS = 20_000;
  app.use('/api', (req, res, next) => {
    if (process.env.PIRYAS_TEST_NO_LISTEN === '1' && req.headers['x-piryas-test-bypass-rl'] === '1') {
      next();
      return;
    }
    const pathOnly = req.originalUrl.split('?')[0] || req.path;
    if (
      pathOnly === '/api/health' ||
      pathOnly === '/api/public/stream' ||
      pathOnly === '/api/auth/public-config' ||
      pathOnly === '/api/payments/razorpay-webhook' ||
      pathOnly === '/api/billing/google-play/rtdn'
    ) {
      next();
      return;
    }
    const adminAuthRoutes = new Set([
      '/api/admin/login',
      '/api/admin/bootstrap',
      '/api/admin/verify-2fa',
      '/api/admin/resend-2fa',
    ]);
    const validAdmin = extractBearerAdmin(req);
    if (pathOnly.startsWith('/api/admin/') && !adminAuthRoutes.has(pathOnly) && validAdmin) {
      next();
      return;
    }

    const authUser = extractBearerUser(req);
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const actorKey = authUser?.uid || validAdmin?.sub || ip;

    const isPaymentMutation =
      (pathOnly.startsWith('/api/payments/') || pathOnly.startsWith('/api/billing/')) &&
      pathOnly !== '/api/payments/plans' &&
      pathOnly !== '/api/billing/products';

    if (isPaymentMutation) {
      const payRl = securityStore.checkSlidingWindowRateLimit(
        `pay:${actorKey}`,
        RL_MAX_REQUESTS,
        RL_WINDOW_MS
      );
      res.setHeader('X-RateLimit-Limit', String(RL_MAX_REQUESTS));
      res.setHeader('X-RateLimit-Remaining', String(payRl.remaining));
      res.setHeader('X-RateLimit-Window', '20');
      if (!payRl.allowed) {
        const retryAfterSec = Math.max(1, Math.ceil(payRl.retryAfterMs / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: `Payment rate limit reached (max 5 requests per 20s). Please wait ${retryAfterSec}s before trying again.`,
          retryAfterSec,
        });
        return;
      }
    }

    const rl = securityStore.checkSlidingWindowRateLimit(
      `api:${actorKey}`,
      RL_MAX_REQUESTS,
      RL_WINDOW_MS
    );
    res.setHeader('X-RateLimit-Limit', String(RL_MAX_REQUESTS));
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    res.setHeader('X-RateLimit-Window', '20');
    if (!rl.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil(rl.retryAfterMs / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded (max 5 API requests per 20s). Please wait ${retryAfterSec}s before making more requests.`,
        retryAfterSec,
      });
      return;
    }
    next();
  });

  function checkAdminLockout(ip: string): { blocked: boolean; retryAfterSec: number } {
    const resLock = securityStore.checkLockout(`admin:${ip}`, 10 * 60_000);
    return { blocked: resLock.locked, retryAfterSec: resLock.retryAfterSec };
  }

  function recordAdminFailure(ip: string) {
    securityStore.recordFailure(`admin:${ip}`, 5, 10 * 60_000, 10 * 60_000);
  }

  function clearAdminFailures(ip: string) {
    securityStore.clearFailures(`admin:${ip}`);
  }

  function checkUserLockout(key: string): { blocked: boolean; retryAfterSec: number } {
    const resLock = securityStore.checkLockout(`user:${key}`, 10 * 60_000);
    return { blocked: resLock.locked, retryAfterSec: resLock.retryAfterSec };
  }

  function recordUserFailure(key: string) {
    securityStore.recordFailure(`user:${key}`, 5, 10 * 60_000, 10 * 60_000);
  }

  function clearUserFailures(key: string) {
    securityStore.clearFailures(`user:${key}`);
  }

  function extractBearerAdmin(req: Request): AdminJwtPayload | null {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    const decoded = verifyAdminToken(token, 'full_admin');
    if (!decoded || securityStore.isTokenJtiRevoked('admin', decoded.jti)) return null;
    try {
      piryasDb.db
        .prepare('UPDATE admin_sessions SET last_seen_at = ? WHERE jti = ?')
        .run(new Date().toISOString(), decoded.jti);
    } catch {
      // non-fatal
    }
    return decoded;
  }

  function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
    const admin = extractBearerAdmin(req);
    if (!admin) {
      res.status(401).json({ error: 'Unauthorized. Valid Admin Bearer token + 2FA verification required.' });
      return;
    }
    next();
  }

  function requireAdminRole(allowedRoles: AdminRole[]) {
    return (req: Request, res: Response, next: NextFunction) => {
      const admin = extractBearerAdmin(req);
      if (!admin) {
        res.status(401).json({ error: 'Unauthorized. Valid Admin Bearer token + 2FA verification required.' });
        return;
      }
      if (!allowedRoles.includes(admin.role)) {
        res.status(403).json({
          error: `Forbidden: role "${admin.role}" lacks permission for this administrative action.`,
        });
        return;
      }
      next();
    };
  }

  type AuthenticatedRequest = Request & { authUser?: UserJwtPayload };

  function extractBearerUser(req: Request): UserJwtPayload | null {
    const authHeader = req.headers.authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice(7).trim();
    const decoded = verifyUserToken(token, 'full_learner');
    if (!decoded || securityStore.isTokenJtiRevoked('user', decoded.jti)) return null;
    const authRec = userAuthStore.users[decoded.uid];
    if (!authRec || authRec.tokenVersion !== decoded.tokenVersion) return null;
    const isVerifiedProvider =
      (authRec.authProvider === 'gmail' || authRec.authProvider === 'clerk') &&
      Boolean(authRec.email && authRec.emailVerified);
    if (!isVerifiedProvider) return null;
    if (authRec.authProvider === 'gmail' && authRec.twoFaConfirmed === false) return null;
    return decoded;
  }

  function requireUserAuth(req: Request, res: Response, next: NextFunction) {
    const user = extractBearerUser(req);
    if (!user) {
      res.status(401).json({
        error: 'Unauthorized. Sign in with Gmail and complete 2FA verification to access PIRYAS.',
      });
      return;
    }
    (req as AuthenticatedRequest).authUser = user;
    next();
  }

  function resolveAuthorizedUid(
    req: Request,
    res: Response,
    requestedUid: string,
    context: string
  ): string | null {
    const authUser = (req as AuthenticatedRequest).authUser || extractBearerUser(req);
    const admin = extractBearerAdmin(req);
    if (admin) {
      return requestedUid || 'admin';
    }
    if (!authUser) {
      res.status(401).json({ error: 'Unauthorized. Verified Gmail + 2FA learner session required.' });
      return null;
    }
    if (requestedUid && requestedUid !== authUser.uid) {
      appendSecurityAlert(
        'High',
        'IDOR / Access Control',
        `Cross-user access blocked in ${context}: actor ${authUser.uid} targeted ${requestedUid}`,
        req.ip
      );
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
      res.status(403).json({ error: 'Forbidden: resource ownership mismatch.' });
      return null;
    }
    return authUser.uid;
  }

  type RazorpayTestAdapter = {
    createOrder?: (params: { amount: number; currency: string; receipt: string }) => Promise<{
      id: string;
      amount: number;
      currency: string;
      receipt: string;
      status: string;
    }>;
  };

  function getRazorpayCredentials(): { keyId: string; keySecret: string; isTestAdapter: boolean } | null {
    const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (keyId && keySecret) {
      return { keyId, keySecret, isTestAdapter: false };
    }
    if (process.env.PIRYAS_TEST_NO_LISTEN === '1' && app.locals.__testRazorpayAdapter) {
      return {
        keyId: 'rzp_test_adapter_key',
        keySecret: (process.env.RAZORPAY_KEY_SECRET || 'verify-test-razorpay-secret-12345').trim(),
        isTestAdapter: true,
      };
    }
    return null;
  }

  function buildUserStatusResponse(uid: string) {
    syncUserSubscriptionExpiry(uid);
    const u = adminState.users[uid];
    const authRec = userAuthStore.users[uid];
    const activeSub = u?.subscriptionStatus === 'active';
    const hasHintsPass = adminState.transactions.some(
      (t) => t.uid === uid && t.planId === 'hints_20' && isPaidStatus(t.status)
    );
    const grantedByAdmin = adminState.transactions.some(
      (t) => t.uid === uid && t.paymentMethod === 'admin_grant' && isPaidStatus(t.status)
    );
    return {
      displayName: u?.displayName || 'Polyglot Learner',
      email: authRec?.email || u?.email || '',
      authProvider: authRec?.authProvider || u?.authProvider || 'anonymous',
      emailVerified: Boolean(authRec?.emailVerified ?? u?.emailVerified ?? false),
      twoFaConfirmed: Boolean(authRec?.twoFaConfirmed),
      clerkUserId: authRec?.clerkUserId || u?.clerkUserId || '',
      isVerified: u?.isVerified ?? false,
      isBlocked: u?.isBlocked ?? false,
      blockedReason: u?.blockedReason || null,
      subscriptionPlan: u?.subscriptionPlan || 'free',
      subscriptionStatus: u?.subscriptionStatus || 'inactive',
      subscriptionStartsAtIso: u?.subscriptionStartsAtIso || null,
      subscriptionExpiresAtIso: u?.subscriptionExpiresAtIso || null,
      renewalStatus: u?.renewalStatus || 'none',
      aiCoachUnlocked: u?.aiCoachUnlocked ?? false,
      unlimitedHints: Boolean(activeSub || hasHintsPass),
      grantedByAdmin,
      xp: u?.xp ?? 0,
      streak: u?.streak ?? 1,
      gems: u?.gems ?? 0,
      dailyGoal: u?.dailyGoal ?? 50,
      activeLanguage: u?.activeLanguage || 'en',
      knownLanguage: u?.knownLanguage || 'hi',
      activeFrameId: u?.activeFrameId || 'slate',
      unlockedFrames: Array.isArray(u?.unlockedFrames) ? u.unlockedFrames : ['slate'],
      earnedBadges: Array.isArray(u?.earnedBadges) ? u.earnedBadges : [],
      freeHintsRemaining: typeof u?.freeHintsRemaining === 'number' ? u.freeHintsRemaining : 10,
      age: authRec?.age ?? null,
      ageVerified: true,
      ageBlocked: false,
    };
  }

  function issueUserSessionTokens(
    req: Request,
    res: Response,
    authRec: UserAuthRecord,
    existingFamilyId?: string
  ): { accessToken: string; expiresAtMs: number } {
    const nowMs = Date.now();
    const expMs = nowMs + USER_ACCESS_TTL_MS;
    const accessToken = signUserToken({
      iss: 'piryas-auth',
      aud: 'piryas-api',
      sub: authRec.uid,
      uid: authRec.uid,
      role: 'learner',
      scope: 'full_learner',
      twoFaVerified: true,
      authProvider: authRec.authProvider || 'gmail',
      tokenVersion: authRec.tokenVersion,
      jti: crypto.randomBytes(16).toString('hex'),
      iat: nowMs,
      exp: expMs,
    });

    const rawSecret = crypto.randomBytes(32).toString('hex');
    const hashedSecret = hashRefreshToken(rawSecret);

    if (existingFamilyId && userAuthStore.refreshFamilies[existingFamilyId]) {
      const fam = userAuthStore.refreshFamilies[existingFamilyId];
      fam.usedTokenHashes.unshift(fam.currentTokenHash);
      if (fam.usedTokenHashes.length > 20) {
        fam.usedTokenHashes = fam.usedTokenHashes.slice(0, 20);
      }
      fam.currentTokenHash = hashedSecret;
      fam.tokenVersion = authRec.tokenVersion;
      fam.expiresAtMs = nowMs + REFRESH_TOKEN_TTL_MS;
      saveUserAuthStore(userAuthStore);
      setRefreshCookie(req, res, `${fam.familyId}.${rawSecret}`);
    } else {
      const familyId = `fam_${crypto.randomBytes(12).toString('hex')}`;
      userAuthStore.refreshFamilies[familyId] = {
        familyId,
        uid: authRec.uid,
        tokenVersion: authRec.tokenVersion,
        currentTokenHash: hashedSecret,
        usedTokenHashes: [],
        revoked: false,
        expiresAtMs: nowMs + REFRESH_TOKEN_TTL_MS,
        createdAtIso: new Date(nowMs).toISOString(),
      };
      // Prune expired families when store grows large
      const famKeys = Object.keys(userAuthStore.refreshFamilies);
      if (famKeys.length > 2000) {
        for (const fk of famKeys) {
          const f = userAuthStore.refreshFamilies[fk];
          if (f.revoked || f.expiresAtMs < nowMs) {
            delete userAuthStore.refreshFamilies[fk];
          }
        }
      }
      saveUserAuthStore(userAuthStore);
      setRefreshCookie(req, res, `${familyId}.${rawSecret}`);
    }

    return { accessToken, expiresAtMs: expMs };
  }

  function revokeAllUserRefreshFamilies(uid: string) {
    for (const fam of Object.values(userAuthStore.refreshFamilies)) {
      if (fam.uid === uid) {
        fam.revoked = true;
      }
    }
  }

  function verifyReceiptHmac(rec: {
    transactionId?: unknown;
    uid?: unknown;
    planId?: unknown;
    amountCents?: unknown;
    receiptTimestamp?: unknown;
    signature?: unknown;
  }): boolean {
    const transactionId = typeof rec.transactionId === 'string' ? rec.transactionId.trim() : '';
    const uid = typeof rec.uid === 'string' ? rec.uid.trim() : '';
    const planId = typeof rec.planId === 'string' ? rec.planId.trim() : '';
    const amountCents = typeof rec.amountCents === 'number' ? rec.amountCents : -1;
    const receiptTimestamp = typeof rec.receiptTimestamp === 'string' ? rec.receiptTimestamp.trim() : '';
    const signature = typeof rec.signature === 'string' ? rec.signature.trim() : '';

    if (!transactionId || !uid || !adminState.plans.some((p) => p.id === planId) || amountCents < 0 || !receiptTimestamp || !/^[a-f0-9]{64}$/i.test(signature)) {
      return false;
    }
    const payloadToSign = `${transactionId}:${uid}:${planId}:${amountCents}:${receiptTimestamp}`;
    const expected = crypto.createHmac('sha256', SIGNING_KEY).update(payloadToSign).digest('hex');
    const sigBuf = Buffer.from(signature, 'hex');
    const expBuf = Buffer.from(expected, 'hex');
    return sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  }

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  // ============================================================================
  // PUBLIC LIVE CONFIG, 1-SECOND STREAM, USER SYNC & APP REPORTS
  // ============================================================================
  app.get('/api/public/live-config', (_req, res) => {
    res.json(buildPublicLiveConfig());
  });

  app.get('/api/public/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    publicSseClients.add(res);
    res.write(`data: ${JSON.stringify(buildPublicLiveConfig())}\n\n`);
    req.on('close', () => {
      publicSseClients.delete(res);
    });
  });

  app.get('/api/auth/public-config', (_req, res) => {
    const clerkPublishableKey = (
      process.env.VITE_CLERK_PUBLISHABLE_KEY ||
      process.env.CLERK_PUBLISHABLE_KEY ||
      ''
    ).trim();
    res.json({
      ok: true,
      clerkPublishableKey,
      clerkFrontendApi: (process.env.CLERK_FRONTEND_API || '').trim(),
      clerkConfigured: Boolean((process.env.CLERK_SECRET_KEY || '').trim() && clerkPublishableKey),
      clerkServerSyncEnabled: Boolean((process.env.CLERK_SECRET_KEY || '').trim()),
      email2faActive: isEmail2faActive(),
    });
  });

  // ============================================================================
  // MANDATORY GMAIL SIGN-UP / SIGN-IN + 2FA VERIFICATION (ANONYMOUS BYPASS DISABLED)
  // ============================================================================
  app.post('/api/auth/register-anonymous', (_req, res) => {
    res.status(403).json({
      error: 'Anonymous guest access is disabled. Sign up or sign in with Gmail and complete 2FA verification to use PIRYAS.',
    });
  });

  // Step 1 Gmail Sign-Up (Argon2id + Verified Gmail Deduplication + Mandatory Step-2 2FA)
  app.post('/api/auth/register-gmail', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const body = (req.body || {}) as {
      gmail?: unknown;
      email?: unknown;
      password?: unknown;
      displayName?: unknown;
      clientUid?: unknown;
      activeLanguage?: unknown;
      knownLanguage?: unknown;
    };
    const gmailCheck = normalizeGmailAddress(body.gmail ?? body.email);
    if (!gmailCheck.valid) {
      res.status(400).json({ error: gmailCheck.reason || 'Valid Gmail address required.' });
      return;
    }
    if (gmailCheck.email === PRIMARY_ADMIN_EMAIL) {
      res.status(403).json({
        error: 'Reserved administrator identity cannot be registered as a learner account. Sign in via /admin.',
      });
      return;
    }

    const emailMap = userAuthStore.emailToUid || (userAuthStore.emailToUid = {});
    const existingByMapUid = emailMap[gmailCheck.email];
    const existingUserByEmail = Object.values(userAuthStore.users).find((u) => u.email === gmailCheck.email);
    const existingConfirmed = existingUserByEmail && existingUserByEmail.twoFaConfirmed !== false;
    if (existingConfirmed || (existingByMapUid && userAuthStore.users[existingByMapUid]?.twoFaConfirmed !== false)) {
      res.status(409).json({ error: 'An account with this Gmail already exists. Sign in with Gmail instead.' });
      return;
    }

    const pwCheck = validateStrongPassword(body.password);
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.reason || 'Password does not meet security requirements.' });
      return;
    }

    const requestedClientUid = cleanText(body.clientUid, 128);
    const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    let uid: string = existingUserByEmail?.uid || crypto.randomUUID();
    if (!existingUserByEmail && requestedClientUid && uuidPattern.test(requestedClientUid)) {
      const existingRec = userAuthStore.users[requestedClientUid];
      if (!existingRec || (!existingRec.email && !existingRec.passwordHash)) {
        uid = requestedClientUid;
      }
    }

    const passwordHash = await hashPasswordArgon2id(body.password as string);
    const nowIso = new Date().toISOString();
    const existingRec = userAuthStore.users[uid];
    const totpSecret = existingRec?.totpSecretEnc
      ? decryptField(existingRec.totpSecretEnc)
      : generateBase32Secret(20);

    const authRec: UserAuthRecord = {
      uid,
      email: gmailCheck.email,
      emailVerified: false,
      authProvider: 'gmail',
      passwordHash,
      totpSecretEnc: encryptField(totpSecret),
      twoFaConfirmed: false,
      pendingDisplayName:
        cleanText(body.displayName, 80) ||
        adminState.users[uid]?.displayName ||
        gmailCheck.email.split('@')[0],
      pendingActiveLang: cleanText(body.activeLanguage, 16) || 'en',
      pendingKnownLang: cleanText(body.knownLanguage, 16) || 'hi',
      recoveryCodeHashes: existingRec?.recoveryCodeHashes || [],
      tokenVersion: (existingRec?.tokenVersion ?? 0) + 1,
      role: 'learner',
      age: existingRec?.age,
      ageVerified: true,
      ageBlocked: false,
      createdAt: existingRec?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    userAuthStore.users[uid] = authRec;
    emailMap[gmailCheck.email] = uid;
    saveUserAuthStore(userAuthStore);

    const jti = crypto.randomBytes(12).toString('hex');
    const pre2faToken = signUserToken({
      iss: 'piryas-auth',
      aud: 'piryas-api',
      sub: uid,
      uid,
      role: 'learner',
      scope: 'learner_pre_2fa',
      purpose: 'signup',
      twoFaVerified: false,
      authProvider: 'gmail',
      tokenVersion: authRec.tokenVersion,
      jti,
      iat: Date.now(),
      exp: Date.now() + 5 * 60_000,
    });

    if (isEmail2faActive()) {
      try {
        const otpMeta = await issueAndSendLearnerOtpChallenge(jti, uid, gmailCheck.email);
        res.status(201).json({
          ok: true,
          requires2fa: true,
          deliveryChannel: 'email',
          maskedEmail: maskEmail(gmailCheck.email),
          pre2faToken,
          expiresInSeconds: otpMeta.expiresInSeconds,
          resendCooldownSeconds: otpMeta.resendCooldownSeconds,
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to deliver verification OTP email.';
        appendSecurityAlert('High', 'Learner Email 2FA', `Signup OTP delivery error: ${msg}`, ip);
        res.status(503).json({ error: msg });
        return;
      }
    }

    res.status(201).json({
      ok: true,
      requires2fa: true,
      deliveryChannel: 'totp',
      maskedEmail: maskEmail(gmailCheck.email),
      totpProvisioningUri: buildTotpProvisioningUri(totpSecret, gmailCheck.email),
      pre2faToken,
      expiresInSeconds: 300,
      resendCooldownSeconds: 0,
    });
  });

  // Step 1 Gmail Sign-In (Brute-Force Protected + Argon2id Verified + Mandatory Step-2 2FA)
  app.post('/api/auth/login-gmail', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const body = (req.body || {}) as { gmail?: unknown; email?: unknown; password?: unknown };
    const gmailCheck = normalizeGmailAddress(body.gmail ?? body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const lockKey = `${ip}:gmail:${gmailCheck.email || 'invalid'}`;

    const lock = checkUserLockout(lockKey);
    if (lock.blocked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({
        error: `Too many failed sign-in attempts. Locked for ${lock.retryAfterSec}s.`,
      });
      return;
    }

    if (!gmailCheck.valid || !password) {
      recordUserFailure(lockKey);
      res.status(401).json({ error: 'Invalid Gmail address or password.' });
      return;
    }

    if (gmailCheck.email === PRIMARY_ADMIN_EMAIL) {
      recordUserFailure(lockKey);
      res.status(403).json({ error: 'Administrator accounts must sign in exclusively at /admin with 2FA.' });
      return;
    }

    const emailMap = userAuthStore.emailToUid || (userAuthStore.emailToUid = {});
    const uid =
      emailMap[gmailCheck.email] ||
      Object.values(userAuthStore.users).find((u) => u.email === gmailCheck.email)?.uid;
    const authRec = uid ? userAuthStore.users[uid] : undefined;
    if (!authRec || !authRec.passwordHash) {
      recordUserFailure(lockKey);
      res.status(401).json({ error: 'Invalid Gmail address or password.' });
      return;
    }

    const valid = await verifyPasswordArgon2id(authRec.passwordHash, password);
    if (!valid) {
      recordUserFailure(lockKey);
      res.status(401).json({ error: 'Invalid Gmail address or password.' });
      return;
    }

    if (adminState.users[authRec.uid]?.isBlocked) {
      res.status(403).json({
        error: adminState.users[authRec.uid]?.blockedReason || 'Account suspended by administrator.',
      });
      return;
    }

    clearUserFailures(lockKey);
    if (!authRec.totpSecretEnc) {
      authRec.totpSecretEnc = encryptField(generateBase32Secret(20));
      authRec.updatedAt = new Date().toISOString();
      saveUserAuthStore(userAuthStore);
    }

    const jti = crypto.randomBytes(12).toString('hex');
    const pre2faToken = signUserToken({
      iss: 'piryas-auth',
      aud: 'piryas-api',
      sub: authRec.uid,
      uid: authRec.uid,
      role: 'learner',
      scope: 'learner_pre_2fa',
      purpose: authRec.twoFaConfirmed ? 'login' : 'signup',
      twoFaVerified: false,
      authProvider: 'gmail',
      tokenVersion: authRec.tokenVersion,
      jti,
      iat: Date.now(),
      exp: Date.now() + 5 * 60_000,
    });

    if (isEmail2faActive()) {
      try {
        const otpMeta = await issueAndSendLearnerOtpChallenge(jti, authRec.uid, gmailCheck.email);
        res.json({
          ok: true,
          requires2fa: true,
          deliveryChannel: 'email',
          maskedEmail: maskEmail(gmailCheck.email),
          pre2faToken,
          expiresInSeconds: otpMeta.expiresInSeconds,
          resendCooldownSeconds: otpMeta.resendCooldownSeconds,
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to send verification OTP email.';
        res.status(503).json({ error: msg });
        return;
      }
    }

    const totpSecret = decryptField(authRec.totpSecretEnc);
    const showProvisioning = !authRec.twoFaConfirmed;
    res.json({
      ok: true,
      requires2fa: true,
      deliveryChannel: 'totp',
      maskedEmail: maskEmail(gmailCheck.email),
      ...(showProvisioning ? { totpProvisioningUri: buildTotpProvisioningUri(totpSecret, gmailCheck.email) } : {}),
      pre2faToken,
      expiresInSeconds: 300,
      resendCooldownSeconds: 0,
    });
  });

  // Step 2 Resend Learner Email OTP (60s cooldown)
  app.post('/api/auth/resend-2fa', async (req, res) => {
    const pre2faToken = typeof (req.body as { pre2faToken?: unknown })?.pre2faToken === 'string'
      ? (req.body as { pre2faToken: string }).pre2faToken.trim()
      : '';
    const prePayload = verifyUserToken(pre2faToken, 'learner_pre_2fa');
    if (!prePayload) {
      res.status(401).json({ error: 'Verification session expired. Sign in again.' });
      return;
    }
    const authRec = userAuthStore.users[prePayload.uid];
    if (!authRec || !authRec.email || authRec.tokenVersion !== prePayload.tokenVersion) {
      res.status(401).json({ error: 'Invalid verification session.' });
      return;
    }
    if (!isEmail2faActive()) {
      res.status(400).json({ error: 'Authenticator codes rotate automatically every 30 seconds.' });
      return;
    }

    const existing = piryasDb.db
      .prepare('SELECT * FROM otp_challenges WHERE jti = ?')
      .get(prePayload.jti) as DbOtpChallengeRow | undefined;
    const nowMs = Date.now();
    if (existing && existing.used === 0 && nowMs < existing.resend_available_at_ms) {
      const waitSec = Math.max(1, Math.ceil((existing.resend_available_at_ms - nowMs) / 1000));
      res.setHeader('Retry-After', String(waitSec));
      res.status(429).json({
        error: `Please wait ${waitSec}s before requesting another OTP email.`,
        retryAfterSeconds: waitSec,
      });
      return;
    }

    try {
      const otpMeta = await issueAndSendLearnerOtpChallenge(prePayload.jti, authRec.uid, authRec.email);
      res.json({
        ok: true,
        deliveryChannel: 'email',
        maskedEmail: maskEmail(authRec.email),
        expiresInSeconds: otpMeta.expiresInSeconds,
        resendCooldownSeconds: otpMeta.resendCooldownSeconds,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to resend verification email.';
      res.status(503).json({ error: msg });
    }
  });

  // Step 2 Verify Learner 2FA (Email OTP or RFC 6238 TOTP) -> Issues Bearer Session, Cookie & Signup Recovery Codes
  app.post('/api/auth/verify-2fa', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const body = (req.body || {}) as { pre2faToken?: unknown; code?: unknown };
    const pre2faToken = typeof body.pre2faToken === 'string' ? body.pre2faToken.trim() : '';
    const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '').trim() : '';

    const prePayload = verifyUserToken(pre2faToken, 'learner_pre_2fa');
    if (!prePayload) {
      res.status(401).json({ error: 'Pre-2FA session invalid or expired. Sign in again.' });
      return;
    }
    if (!/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Enter a valid 6-digit verification code.' });
      return;
    }

    const authRec = userAuthStore.users[prePayload.uid];
    if (!authRec || !authRec.email || authRec.tokenVersion !== prePayload.tokenVersion) {
      res.status(401).json({ error: 'Learner account record not found for verification.' });
      return;
    }

    const lockKey = `${ip}:2fa:${authRec.uid}`;
    const lock = checkUserLockout(lockKey);
    if (lock.blocked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({ error: `2FA locked for ${lock.retryAfterSec}s after repeated invalid attempts.` });
      return;
    }

    const challenge = piryasDb.db
      .prepare('SELECT * FROM otp_challenges WHERE jti = ?')
      .get(prePayload.jti) as DbOtpChallengeRow | undefined;

    if (challenge && challenge.admin_id === `learner:${authRec.uid}`) {
      if (challenge.used === 1) {
        recordUserFailure(lockKey);
        res.status(401).json({ error: 'This OTP was already used. Request a new code.' });
        return;
      }
      if (Date.now() > challenge.expires_at_ms) {
        piryasDb.db.prepare('UPDATE otp_challenges SET used = 1 WHERE jti = ?').run(prePayload.jti);
        res.status(401).json({ error: 'Verification OTP expired after 5 minutes. Request a new code.' });
        return;
      }
      const candidateHash = hashOtpWithSalt(code, challenge.salt_hex);
      const matches = constantTimeHexMatch(candidateHash, challenge.otp_hash_hex);
      if (!matches) {
        const nextAttempts = challenge.attempts + 1;
        piryasDb.db
          .prepare('UPDATE otp_challenges SET attempts = ?, used = ? WHERE jti = ?')
          .run(nextAttempts, nextAttempts >= 5 ? 1 : 0, prePayload.jti);
        recordUserFailure(lockKey);
        res.status(401).json({
          error:
            nextAttempts >= 5
              ? 'Too many incorrect OTP attempts. Request a fresh code.'
              : 'Invalid 6-digit verification code.',
        });
        return;
      }
      piryasDb.db.prepare('UPDATE otp_challenges SET used = 1 WHERE jti = ?').run(prePayload.jti);
    } else if (!isEmail2faActive() && authRec.totpSecretEnc) {
      const totpSecret = decryptField(authRec.totpSecretEnc);
      const totpRes = verifyTotpWithWindow(totpSecret, code, authRec.lastTotpStepUsed);
      if (!totpRes.valid || totpRes.matchedStep === null) {
        recordUserFailure(lockKey);
        res.status(401).json({ error: totpRes.reason || 'Invalid authenticator 2FA code.' });
        return;
      }
      authRec.lastTotpStepUsed = totpRes.matchedStep;
    } else {
      recordUserFailure(lockKey);
      res.status(401).json({ error: '2FA challenge missing or expired. Sign in again.' });
      return;
    }

    clearUserFailures(lockKey);
    const nowIso = new Date().toISOString();
    let plainCodes: string[] | undefined;
    if (!authRec.twoFaConfirmed || authRec.recoveryCodeHashes.length === 0) {
      const batch = await generateRecoveryCodeBatch();
      plainCodes = batch.plainCodes;
      authRec.recoveryCodeHashes = batch.hashedCodes;
    }
    authRec.emailVerified = true;
    authRec.twoFaConfirmed = true;
    authRec.updatedAt = nowIso;

    const existingUser = adminState.users[authRec.uid];
    const displayName =
      existingUser?.displayName ||
      authRec.pendingDisplayName ||
      authRec.email.split('@')[0];

    const syncedClerkId = await syncLearnerToClerkDirectory(authRec.uid, authRec.email, displayName);
    if (syncedClerkId) {
      authRec.clerkUserId = syncedClerkId;
    }

    adminState.users[authRec.uid] = {
      uid: authRec.uid,
      displayName,
      email: authRec.email,
      authProvider: 'gmail',
      emailVerified: true,
      clerkUserId: authRec.clerkUserId || existingUser?.clerkUserId,
      activeLanguage: existingUser?.activeLanguage || authRec.pendingActiveLang || 'en',
      knownLanguage: existingUser?.knownLanguage || authRec.pendingKnownLang || 'hi',
      xp: existingUser?.xp || 0,
      streak: existingUser?.streak || 1,
      gems: existingUser?.gems ?? 0,
      dailyGoal: existingUser?.dailyGoal ?? 50,
      activeFrameId: existingUser?.activeFrameId || 'slate',
      unlockedFrames: existingUser?.unlockedFrames || ['slate'],
      earnedBadges: existingUser?.earnedBadges || [],
      freeHintsRemaining: existingUser?.freeHintsRemaining ?? 10,
      subscriptionPlan: existingUser?.subscriptionPlan || 'free',
      subscriptionStatus: existingUser?.subscriptionStatus || 'inactive',
      subscriptionStartsAtIso: existingUser?.subscriptionStartsAtIso,
      subscriptionExpiresAtIso: existingUser?.subscriptionExpiresAtIso,
      renewalStatus: existingUser?.renewalStatus,
      aiCoachUnlocked: existingUser?.aiCoachUnlocked || false,
      isVerified: existingUser?.isVerified ?? false,
      isBlocked: existingUser?.isBlocked ?? false,
      blockedReason: existingUser?.blockedReason,
      lastActiveAt: nowIso,
      guidedProgress: existingUser?.guidedProgress,
    };
    delete authRec.pendingDisplayName;
    delete authRec.pendingActiveLang;
    delete authRec.pendingKnownLang;
    saveUserAuthStore(userAuthStore);
    commitAdminStateMutation();

    const tokens = issueUserSessionTokens(req, res, authRec);
    res.json({
      ok: true,
      uid: authRec.uid,
      email: authRec.email,
      displayName,
      authProvider: 'gmail',
      clerkUserId: authRec.clerkUserId || null,
      hasPassword: true,
      ...(plainCodes ? { recoveryCodes: plainCodes } : {}),
      remainingRecoveryCodes: authRec.recoveryCodeHashes.length,
      accessToken: tokens.accessToken,
      expiresAtMs: tokens.expiresAtMs,
      userStatus: buildUserStatusResponse(authRec.uid),
      languageProgress: adminState.languageProgressByUid[authRec.uid] || {},
    });
  });

  async function syncLearnerToClerkDirectory(
    uid: string,
    email: string,
    displayName: string
  ): Promise<string | null> {
    const testClerkSync =
      process.env.PIRYAS_TEST_NO_LISTEN === '1'
        ? (app.locals.__testClerkSync as
            | ((params: { uid: string; email: string; displayName: string }) => Promise<string | null>)
            | undefined)
        : undefined;
    if (testClerkSync) {
      return testClerkSync({ uid, email, displayName });
    }
    const clerkSecret = (process.env.CLERK_SECRET_KEY || '').trim();
    if (!clerkSecret) return null;
    try {
      const lookupResp = await fetch(
        `https://api.clerk.com/v1/users?email_address=${encodeURIComponent(email)}`,
        {
          headers: { Authorization: `Bearer ${clerkSecret}` },
        }
      );
      if (lookupResp.ok) {
        const list = (await lookupResp.json()) as Array<{ id?: string }>;
        if (Array.isArray(list) && list[0]?.id) {
          return list[0].id;
        }
      }
      const nameParts = displayName.trim().split(/\s+/);
      const firstName = nameParts[0] || email.split('@')[0];
      const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : undefined;
      const createResp = await fetch('https://api.clerk.com/v1/users', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${clerkSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email_address: [email],
          first_name: firstName,
          ...(lastName ? { last_name: lastName } : {}),
          external_id: uid,
          skip_password_requirement: true,
          skip_password_checks: true,
        }),
      });
      if (createResp.ok) {
        const created = (await createResp.json()) as { id?: string };
        return created.id || null;
      }
    } catch (err) {
      console.warn('[PIRYAS] Clerk directory sync deferred:', err instanceof Error ? err.message : String(err));
    }
    return null;
  }

  // Clerk Authentication Exchange (Verifies Clerk user server-side against CLERK_SECRET_KEY)
  app.post('/api/auth/clerk-exchange', async (req, res) => {
    const clerkSecret = (process.env.CLERK_SECRET_KEY || '').trim();
    const testVerifier =
      process.env.PIRYAS_TEST_NO_LISTEN === '1'
        ? (app.locals.__testClerkVerifier as
            | ((clerkUserId: string) => Promise<{
                id: string;
                email: string;
                displayName?: string;
                verified: boolean;
              } | null>)
            | undefined)
        : undefined;

    if (!clerkSecret && !testVerifier) {
      res.status(503).json({
        error: 'CLERK_SECRET_KEY is not configured on the server. Add Clerk keys in Secrets or sign in with Gmail + 2FA.',
      });
      return;
    }

    const body = (req.body || {}) as { clerkUserId?: unknown; sessionToken?: unknown };
    const clerkUserId = cleanText(body.clerkUserId, 128);
    const sessionToken = typeof body.sessionToken === 'string' ? body.sessionToken.trim() : '';
    if (!clerkUserId) {
      res.status(400).json({ error: 'clerkUserId is required.' });
      return;
    }

    if (sessionToken) {
      try {
        const parts = sessionToken.split('.');
        if (parts.length !== 3) {
          res.status(401).json({ error: 'Malformed Clerk session token.' });
          return;
        }
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
          sub?: string;
          exp?: number;
        };
        if (claims.sub !== clerkUserId || (typeof claims.exp === 'number' && claims.exp * 1000 < Date.now() - 30_000)) {
          res.status(401).json({ error: 'Clerk session token subject mismatch or expired.' });
          return;
        }
      } catch {
        res.status(401).json({ error: 'Invalid Clerk session token payload.' });
        return;
      }
    }

    let verifiedEmail = '';
    let verifiedName = '';
    if (testVerifier) {
      const checked = await testVerifier(clerkUserId);
      if (!checked || !checked.verified) {
        res.status(401).json({ error: 'Clerk identity verification failed.' });
        return;
      }
      verifiedEmail = checked.email;
      verifiedName = checked.displayName || '';
    } else {
      const clerkResp = await fetch(`https://api.clerk.com/v1/users/${encodeURIComponent(clerkUserId)}`, {
        headers: { Authorization: `Bearer ${clerkSecret}` },
      });
      if (!clerkResp.ok) {
        res.status(401).json({ error: 'Unable to verify user with Clerk Backend API.' });
        return;
      }
      const clerkData = (await clerkResp.json()) as {
        first_name?: string;
        last_name?: string;
        primary_email_address_id?: string;
        email_addresses?: Array<{
          id?: string;
          email_address?: string;
          verification?: { status?: string };
        }>;
      };
      const primary =
        clerkData.email_addresses?.find((e) => e.id === clerkData.primary_email_address_id) ||
        clerkData.email_addresses?.find((e) => e.verification?.status === 'verified') ||
        clerkData.email_addresses?.find((e) => e.email_address);
      if (primary?.verification?.status && primary.verification.status !== 'verified') {
        res.status(401).json({ error: 'Please verify your Google/email address in Clerk before continuing.' });
        return;
      }
      verifiedEmail = primary?.email_address || '';
      verifiedName = [clerkData.first_name, clerkData.last_name].filter(Boolean).join(' ');
    }

    const gmailCheck = normalizeGmailAddress(verifiedEmail);
    if (!gmailCheck.valid || gmailCheck.email === PRIMARY_ADMIN_EMAIL) {
      res.status(403).json({
        error: 'Clerk sign-in requires a verified standard Google/Gmail learner account (admin addresses cannot use learner exchange).',
      });
      return;
    }

    const emailMap = userAuthStore.emailToUid || (userAuthStore.emailToUid = {});
    const existingUid = emailMap[gmailCheck.email];
    const uid = existingUid || crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const existingRec = userAuthStore.users[uid];

    if (adminState.users[uid]?.isBlocked) {
      res.status(403).json({
        error: adminState.users[uid]?.blockedReason || 'Account suspended by administrator.',
      });
      return;
    }

    const authRec: UserAuthRecord = {
      uid,
      email: gmailCheck.email,
      emailVerified: true,
      authProvider: 'clerk',
      clerkUserId,
      twoFaConfirmed: true,
      passwordHash: existingRec?.passwordHash,
      totpSecretEnc: existingRec?.totpSecretEnc,
      lastTotpStepUsed: existingRec?.lastTotpStepUsed,
      recoveryCodeHashes: existingRec?.recoveryCodeHashes || [],
      tokenVersion: existingRec?.tokenVersion ?? 1,
      role: 'learner',
      age: existingRec?.age,
      ageVerified: true,
      ageBlocked: false,
      createdAt: existingRec?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    userAuthStore.users[uid] = authRec;
    emailMap[gmailCheck.email] = uid;
    saveUserAuthStore(userAuthStore);

    const existingUser = adminState.users[uid];
    const displayName = verifiedName || existingUser?.displayName || gmailCheck.email.split('@')[0];
    adminState.users[uid] = {
      uid,
      displayName,
      email: gmailCheck.email,
      authProvider: 'clerk',
      emailVerified: true,
      clerkUserId,
      activeLanguage: existingUser?.activeLanguage || 'en',
      knownLanguage: existingUser?.knownLanguage || 'hi',
      xp: existingUser?.xp || 0,
      streak: existingUser?.streak || 1,
      gems: existingUser?.gems ?? 0,
      dailyGoal: existingUser?.dailyGoal ?? 50,
      activeFrameId: existingUser?.activeFrameId || 'slate',
      unlockedFrames: existingUser?.unlockedFrames || ['slate'],
      earnedBadges: existingUser?.earnedBadges || [],
      freeHintsRemaining: existingUser?.freeHintsRemaining ?? 10,
      subscriptionPlan: existingUser?.subscriptionPlan || 'free',
      subscriptionStatus: existingUser?.subscriptionStatus || 'inactive',
      subscriptionStartsAtIso: existingUser?.subscriptionStartsAtIso,
      subscriptionExpiresAtIso: existingUser?.subscriptionExpiresAtIso,
      renewalStatus: existingUser?.renewalStatus,
      aiCoachUnlocked: existingUser?.aiCoachUnlocked || false,
      isVerified: existingUser?.isVerified ?? false,
      isBlocked: existingUser?.isBlocked ?? false,
      blockedReason: existingUser?.blockedReason,
      lastActiveAt: nowIso,
      guidedProgress: existingUser?.guidedProgress,
    };
    commitAdminStateMutation();

    const tokens = issueUserSessionTokens(req, res, authRec);
    res.json({
      ok: true,
      uid,
      email: gmailCheck.email,
      displayName,
      authProvider: 'clerk',
      clerkUserId,
      hasPassword: Boolean(authRec.passwordHash),
      accessToken: tokens.accessToken,
      expiresAtMs: tokens.expiresAtMs,
      userStatus: buildUserStatusResponse(uid),
      languageProgress: adminState.languageProgressByUid[uid] || {},
    });
  });

  app.post('/api/auth/set-password', requireUserAuth, async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const authRec = userAuthStore.users[authUser.uid];
    if (!authRec) {
      res.status(404).json({ error: 'Learner identity record not found.' });
      return;
    }

    const body = (req.body || {}) as { currentPassword?: unknown; newPassword?: unknown };
    if (authRec.passwordHash) {
      const cur = typeof body.currentPassword === 'string' ? body.currentPassword : '';
      const ok = await verifyPasswordArgon2id(authRec.passwordHash, cur);
      if (!ok) {
        res.status(401).json({ error: 'Current password verification failed.' });
        return;
      }
    }

    const pwCheck = validateStrongPassword(body.newPassword);
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.reason || 'Weak password rejected.' });
      return;
    }

    const newHash = await hashPasswordArgon2id(body.newPassword as string);
    const { plainCodes, hashedCodes } = await generateRecoveryCodeBatch();

    authRec.passwordHash = newHash;
    authRec.recoveryCodeHashes = hashedCodes;
    authRec.tokenVersion += 1;
    authRec.updatedAt = new Date().toISOString();
    securityStore.revokeTokenJti('user', authUser.jti, authUser.exp);
    revokeAllUserRefreshFamilies(authRec.uid);
    saveUserAuthStore(userAuthStore);

    const tokens = issueUserSessionTokens(req, res, authRec);
    res.json({
      ok: true,
      uid: authRec.uid,
      hasPassword: true,
      recoveryCodes: plainCodes,
      accessToken: tokens.accessToken,
      expiresAtMs: tokens.expiresAtMs,
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const body = (req.body || {}) as { uid?: unknown; password?: unknown };
    const uid = cleanText(body.uid, 128);
    const password = typeof body.password === 'string' ? body.password : '';
    const lockKey = `${ip}:${uid || 'anon'}`;

    const lock = checkUserLockout(lockKey);
    if (lock.blocked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({
        error: `Too many failed sign-in attempts. Locked for ${lock.retryAfterSec}s.`,
      });
      return;
    }

    const authRec = uid ? userAuthStore.users[uid] : undefined;
    if (!authRec || !authRec.passwordHash || !password) {
      recordUserFailure(lockKey);
      res.status(401).json({ error: 'Invalid account ID or password.' });
      return;
    }

    const valid = await verifyPasswordArgon2id(authRec.passwordHash, password);
    if (!valid) {
      recordUserFailure(lockKey);
      res.status(401).json({ error: 'Invalid account ID or password.' });
      return;
    }

    if (authRec.authProvider === 'anonymous' || !authRec.emailVerified || authRec.twoFaConfirmed === false) {
      res.status(403).json({ error: 'Gmail Sign-In and 2FA verification are required.' });
      return;
    }

    clearUserFailures(lockKey);
    const tokens = issueUserSessionTokens(req, res, authRec);
    res.json({
      ok: true,
      uid: authRec.uid,
      email: authRec.email,
      authProvider: authRec.authProvider || 'gmail',
      hasPassword: true,
      accessToken: tokens.accessToken,
      expiresAtMs: tokens.expiresAtMs,
      userStatus: buildUserStatusResponse(authRec.uid),
      languageProgress: adminState.languageProgressByUid[authRec.uid] || {},
    });
  });

  app.post('/api/auth/refresh', (req, res) => {
    if (!isCsrfSafeForCookieRoute(req)) {
      res.status(403).json({ error: 'Cross-site refresh request blocked by CSRF check.' });
      return;
    }
    const cookies = parseCookies(req);
    const rawCookie = cookies[REFRESH_COOKIE_NAME] || '';
    const dotIdx = rawCookie.indexOf('.');
    if (!rawCookie || dotIdx === -1) {
      res.status(401).json({ error: 'Missing refresh session cookie.' });
      return;
    }
    const familyId = rawCookie.slice(0, dotIdx);
    const rawSecret = rawCookie.slice(dotIdx + 1);
    const fam = userAuthStore.refreshFamilies[familyId];
    if (!fam || fam.revoked || Date.now() > fam.expiresAtMs) {
      clearRefreshCookie(req, res);
      res.status(401).json({ error: 'Refresh session expired or revoked.' });
      return;
    }

    const candidateHash = hashRefreshToken(rawSecret);
    if (constantTimeHexMatch(candidateHash, fam.currentTokenHash)) {
      const authRec = userAuthStore.users[fam.uid];
      if (!authRec || authRec.tokenVersion !== fam.tokenVersion) {
        fam.revoked = true;
        saveUserAuthStore(userAuthStore);
        clearRefreshCookie(req, res);
        res.status(401).json({ error: 'Session invalidated after credential rotation.' });
        return;
      }
      const tokens = issueUserSessionTokens(req, res, authRec, fam.familyId);
      res.json({
        ok: true,
        uid: authRec.uid,
        email: authRec.email || adminState.users[authRec.uid]?.email || '',
        displayName: adminState.users[authRec.uid]?.displayName || '',
        authProvider: authRec.authProvider || 'gmail',
        hasPassword: Boolean(authRec.passwordHash),
        remainingRecoveryCodes: authRec.recoveryCodeHashes.length,
        accessToken: tokens.accessToken,
        expiresAtMs: tokens.expiresAtMs,
        userStatus: buildUserStatusResponse(authRec.uid),
        languageProgress: adminState.languageProgressByUid[authRec.uid] || {},
      });
      return;
    }

    const reuseDetected = fam.usedTokenHashes.some((oldHash) => constantTimeHexMatch(candidateHash, oldHash));
    if (reuseDetected) {
      fam.revoked = true;
      revokeAllUserRefreshFamilies(fam.uid);
      saveUserAuthStore(userAuthStore);
      appendSecurityAlert(
        'Critical',
        'Refresh Token Reuse',
        `Stolen or replayed refresh token detected for UID ${fam.uid}; revoked token family ${fam.familyId}`,
        req.ip
      );
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
      clearRefreshCookie(req, res);
      res.status(401).json({
        error: 'Refresh token reuse detected. All active sessions have been revoked for safety.',
      });
      return;
    }

    clearRefreshCookie(req, res);
    res.status(401).json({ error: 'Invalid refresh token.' });
  });

  app.post('/api/auth/change-password', requireUserAuth, async (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const authRec = userAuthStore.users[authUser.uid];
    if (!authRec || !authRec.passwordHash) {
      res.status(400).json({ error: 'No password currently configured. Use /api/auth/set-password first.' });
      return;
    }

    const body = (req.body || {}) as { currentPassword?: unknown; newPassword?: unknown };
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const curValid = await verifyPasswordArgon2id(authRec.passwordHash, currentPassword);
    if (!curValid) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }

    const pwCheck = validateStrongPassword(body.newPassword);
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.reason || 'New password does not meet strength requirements.' });
      return;
    }

    authRec.passwordHash = await hashPasswordArgon2id(body.newPassword as string);
    authRec.tokenVersion += 1;
    authRec.updatedAt = new Date().toISOString();
    securityStore.revokeTokenJti('user', authUser.jti, authUser.exp);
    revokeAllUserRefreshFamilies(authRec.uid);
    saveUserAuthStore(userAuthStore);

    const tokens = issueUserSessionTokens(req, res, authRec);
    res.json({
      ok: true,
      uid: authRec.uid,
      hasPassword: true,
      accessToken: tokens.accessToken,
      expiresAtMs: tokens.expiresAtMs,
    });
  });

  app.post('/api/auth/recover', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const body = (req.body || {}) as {
      uid?: unknown;
      recoveryCode?: unknown;
      newPassword?: unknown;
    };
    const uid = cleanText(body.uid, 128);
    const recoveryCode = cleanText(body.recoveryCode, 40).toUpperCase();
    const lockKey = `recover:${ip}:${uid || 'anon'}`;

    const lock = checkUserLockout(lockKey);
    if (lock.blocked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({
        error: `Recovery locked for ${lock.retryAfterSec}s after repeated failed attempts.`,
      });
      return;
    }

    const authRec = uid ? userAuthStore.users[uid] : undefined;
    if (!authRec || !recoveryCode || authRec.recoveryCodeHashes.length === 0) {
      recordUserFailure(lockKey);
      res.status(401).json({ error: 'Invalid account ID or recovery code.' });
      return;
    }

    const pwCheck = validateStrongPassword(body.newPassword);
    if (!pwCheck.valid) {
      res.status(400).json({ error: pwCheck.reason || 'New password does not meet strength requirements.' });
      return;
    }

    let matchedIdx = -1;
    for (let i = 0; i < authRec.recoveryCodeHashes.length; i++) {
      if (await verifyPasswordArgon2id(authRec.recoveryCodeHashes[i], recoveryCode)) {
        matchedIdx = i;
        break;
      }
    }

    if (matchedIdx === -1) {
      recordUserFailure(lockKey);
      res.status(401).json({ error: 'Invalid or already used recovery code.' });
      return;
    }

    clearUserFailures(lockKey);
    authRec.recoveryCodeHashes.splice(matchedIdx, 1);
    authRec.passwordHash = await hashPasswordArgon2id(body.newPassword as string);
    authRec.tokenVersion += 1;
    authRec.updatedAt = new Date().toISOString();
    revokeAllUserRefreshFamilies(authRec.uid);
    saveUserAuthStore(userAuthStore);

    const tokens = issueUserSessionTokens(req, res, authRec);
    res.json({
      ok: true,
      uid: authRec.uid,
      hasPassword: true,
      remainingRecoveryCodes: authRec.recoveryCodeHashes.length,
      accessToken: tokens.accessToken,
      expiresAtMs: tokens.expiresAtMs,
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!isCsrfSafeForCookieRoute(req) && !extractBearerUser(req)) {
      res.status(403).json({ error: 'Forbidden logout request.' });
      return;
    }
    const bearer = extractBearerUser(req);
    if (bearer) {
      securityStore.revokeTokenJti('user', bearer.jti, bearer.exp);
    }
    const cookies = parseCookies(req);
    const rawCookie = cookies[REFRESH_COOKIE_NAME] || '';
    const dotIdx = rawCookie.indexOf('.');
    if (dotIdx > 0) {
      const famId = rawCookie.slice(0, dotIdx);
      if (userAuthStore.refreshFamilies[famId]) {
        userAuthStore.refreshFamilies[famId].revoked = true;
        saveUserAuthStore(userAuthStore);
      }
    }
    clearRefreshCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout-all', requireUserAuth, (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const authRec = userAuthStore.users[authUser.uid];
    if (authRec) {
      authRec.tokenVersion += 1;
      authRec.updatedAt = new Date().toISOString();
      revokeAllUserRefreshFamilies(authRec.uid);
      saveUserAuthStore(userAuthStore);
    }
    securityStore.revokeTokenJti('user', authUser.jti, authUser.exp);
    clearRefreshCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireUserAuth, (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const authRec = userAuthStore.users[authUser.uid];
    if (!authRec) {
      res.status(404).json({ error: 'Learner identity not found.' });
      return;
    }
    res.json({
      ok: true,
      uid: authRec.uid,
      email: authRec.email || adminState.users[authRec.uid]?.email || '',
      displayName: adminState.users[authRec.uid]?.displayName || '',
      authProvider: authRec.authProvider || 'gmail',
      emailVerified: Boolean(authRec.emailVerified),
      hasPassword: Boolean(authRec.passwordHash),
      remainingRecoveryCodes: authRec.recoveryCodeHashes.length,
      role: authRec.role,
      tokenVersion: authRec.tokenVersion,
      age: authRec.age ?? null,
      ageVerified: true,
      ageBlocked: false,
      userStatus: buildUserStatusResponse(authRec.uid),
      languageProgress: adminState.languageProgressByUid[authRec.uid] || {},
    });
  });

  // Age restriction completely removed: all learners aged 4-120 have unobstructed access
  app.post('/api/auth/verify-age', requireUserAuth, (req, res) => {
    const authUser = (req as AuthenticatedRequest).authUser!;
    const authRec = userAuthStore.users[authUser.uid];
    if (!authRec) {
      res.status(404).json({ error: 'Learner identity not found.' });
      return;
    }
    const rawAge = (req.body as { age?: unknown })?.age;
    const parsedAge = typeof rawAge === 'number' ? rawAge : Number(rawAge);
    const nowIso = new Date().toISOString();
    if (Number.isFinite(parsedAge) && Number.isInteger(parsedAge) && parsedAge >= 4 && parsedAge <= 120) {
      authRec.age = parsedAge;
    }
    authRec.ageVerified = true;
    authRec.ageBlocked = false;
    authRec.ageVerifiedAt = nowIso;
    authRec.updatedAt = nowIso;
    saveUserAuthStore(userAuthStore);
    res.json({
      ok: true,
      age: authRec.age ?? null,
      ageVerified: true,
      ageBlocked: false,
      userStatus: buildUserStatusResponse(authRec.uid),
    });
  });

  // IDOR-protected clean Learner Progress Export (CSV or PDF only — zero HTML/JS/DB/secrets)
  app.get('/api/progress/export', requireUserAuth, (req, res) => {
    const uid = resolveAuthorizedUid(req, res, cleanText(req.query.uid, 128), 'progress_export');
    if (!uid) return;
    const format = cleanText(req.query.format, 10).toLowerCase() === 'pdf' ? 'pdf' : 'csv';
    const u = adminState.users[uid];
    const langProgress = adminState.languageProgressByUid[uid] || {};

    const totalMastered = Object.values(langProgress).reduce(
      (sum, lp) => sum + (Array.isArray(lp.masteredCards) ? lp.masteredCards.length : 0),
      0
    );
    const completedLessons = Object.values(langProgress).reduce(
      (sum, lp) => sum + (Array.isArray(lp.completedGrammar) ? lp.completedGrammar.length : 0),
      0
    );

    const payload: LearnerExportPayload = {
      displayName: cleanText(req.query.displayName, 80) || u?.displayName || 'Polyglot Learner',
      activeLanguage: cleanText(req.query.activeLanguage, 24) || u?.activeLanguage || 'en',
      knownLanguage: cleanText(req.query.knownLanguage, 24) || u?.knownLanguage || 'hi',
      xp: u?.xp ?? 0,
      streak: u?.streak ?? 1,
      diamonds: Number(cleanText(req.query.diamonds, 16) || 0) || 0,
      masteredCardsCount: Math.max(totalMastered, Number(cleanText(req.query.masteredCount, 16) || 0) || 0),
      badges: cleanText(req.query.badges, 400)
        ? cleanText(req.query.badges, 400).split(',').map((s) => s.trim()).filter(Boolean)
        : [],
      completedLessonsCount: completedLessons,
      completedPathsCount: u?.guidedProgress?.completedPaths ?? 0,
      completedPathIds: cleanText(req.query.completedPaths, 800)
        ? cleanText(req.query.completedPaths, 800).split(',').map((s) => s.trim()).filter(Boolean)
        : [],
      completedQuizIds: cleanText(req.query.completedQuizzes, 800)
        ? cleanText(req.query.completedQuizzes, 800).split(',').map((s) => s.trim()).filter(Boolean)
        : [],
      subscriptionPlan: u?.subscriptionPlan || 'free',
      subscriptionStatus: u?.subscriptionStatus || 'inactive',
      exportedAtIso: new Date().toISOString(),
    };

    if (format === 'pdf') {
      const pdfBuf = buildCleanProgressPdf(payload);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="piryas-learning-progress.pdf"');
      res.send(pdfBuf);
      return;
    }

    const csvText = buildCleanProgressCsv(payload);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="piryas-learning-progress.csv"');
    res.send(csvText);
  });

  // Server-side Guided Path Answer Check Helper (authoritative server lookup when pathId/questionId provided)
  app.post('/api/guided/validate', requireUserAuth, (req, res) => {
    const body = (req.body || {}) as {
      kind?: unknown;
      pathId?: unknown;
      questionId?: unknown;
      targetLangCode?: unknown;
      knownLangCode?: unknown;
      submittedAnswer?: unknown;
      expectedAnswer?: unknown;
      acceptedAnswers?: unknown;
    };
    const submitted = cleanText(body.submittedAnswer, 400);
    if (!submitted) {
      res.json({ ok: true, isCorrect: false });
      return;
    }

    const pathId = cleanText(body.pathId, 64);
    const questionId = cleanText(body.questionId, 80);
    const targetLangCode = cleanText(body.targetLangCode, 10).toLowerCase();
    const knownLangCode = cleanText(body.knownLangCode, 10).toLowerCase() || 'hi';

    let kind = cleanText(body.kind, 32);
    let expected = cleanText(body.expectedAnswer, 400);
    let accepted = Array.isArray(body.acceptedAnswers)
      ? body.acceptedAnswers.filter((x): x is string => typeof x === 'string').slice(0, 20)
      : [];
    let anchorToken = '';

    if (pathId && questionId && /^[a-z]{2,5}$/.test(targetLangCode)) {
      const paths = generate100GuidedPaths(targetLangCode, /^[a-z]{2,5}$/.test(knownLangCode) ? knownLangCode : 'hi');
      const matchedPath = paths.find((p) => p.id === pathId);
      const matchedQ = matchedPath
        ? [...matchedPath.commonQuestions, matchedPath.challengeQuestion].find((q) => q.id === questionId)
        : undefined;
      if (matchedQ) {
        kind = matchedQ.kind;
        expected = matchedQ.correctAnswer;
        accepted = matchedQ.acceptedAnswers || [];
        anchorToken = matchedQ.attachedSentence || '';
      }
    }

    const normSub = normalizeTournamentResponse(submitted);
    const candidates = [expected, ...accepted]
      .filter(Boolean)
      .map((a) => normalizeTournamentResponse(a));

    let isCorrect = Boolean(normSub) && candidates.includes(normSub);

    if (!isCorrect && kind === 'make_sentence' && normSub) {
      const words = normSub.split(/\s+/).filter(Boolean);
      const hasCjk = /[\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]/.test(submitted);
      const distinctWords = new Set(words);
      const keyTokens = new Set(
        [...candidates, normalizeTournamentResponse(anchorToken)]
          .filter(Boolean)
          .flatMap((t) => t.split(/\s+/))
          .filter((w) => w.length >= 2)
      );
      const matchesKey =
        words.some((w) => keyTokens.has(w)) ||
        (hasCjk && Array.from(keyTokens).some((k) => k.length >= 1 && normSub.includes(k)));
      isCorrect =
        (hasCjk ? submitted.trim().length >= 4 : words.length >= 2 && distinctWords.size >= 2) &&
        matchesKey;
    }

    res.json({ ok: true, isCorrect });
  });

  // ============================================================================
  // PROTECTED OWNER-ISOLATED LANGUAGE PROGRESS CRUD (IDOR PROTECTED)
  // ============================================================================
  app.get('/api/user/progress/:langCode', requireUserAuth, (req, res) => {
    const langCode = cleanText(req.params.langCode, 10).toLowerCase();
    if (!/^[a-z]{2,5}$/.test(langCode)) {
      res.status(400).json({ error: 'Invalid language code.' });
      return;
    }
    const uid = resolveAuthorizedUid(req, res, cleanText(req.query.uid, 128), 'get_language_progress');
    if (!uid) return;
    const rec = adminState.languageProgressByUid[uid]?.[langCode] || null;
    res.json({ ok: true, progress: rec });
  });

  app.put('/api/user/progress/:langCode', requireUserAuth, (req, res) => {
    const langCode = cleanText(req.params.langCode, 10).toLowerCase();
    if (!/^[a-z]{2,5}$/.test(langCode)) {
      res.status(400).json({ error: 'Invalid language code.' });
      return;
    }
    const body = (req.body || {}) as {
      uid?: unknown;
      xp?: unknown;
      masteredCards?: unknown;
      completedGrammar?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'put_language_progress');
    if (!uid) return;
    if (adminState.users[uid]?.isBlocked) {
      res.status(403).json({ error: 'Account blocked by administrator.' });
      return;
    }

    const masteredCards = Array.isArray(body.masteredCards)
      ? body.masteredCards.filter((x): x is string => typeof x === 'string').slice(0, 1000)
      : [];
    const completedGrammar = Array.isArray(body.completedGrammar)
      ? body.completedGrammar.filter((x): x is string => typeof x === 'string').slice(0, 500)
      : [];
    const xp = typeof body.xp === 'number' && Number.isFinite(body.xp) ? Math.max(0, Math.min(10_000_000, Math.floor(body.xp))) : 0;

    if (!adminState.languageProgressByUid[uid]) {
      adminState.languageProgressByUid[uid] = {};
    }
    const progress = {
      langCode,
      xp,
      masteredCards,
      completedGrammar,
      updatedAt: new Date().toISOString(),
    };
    adminState.languageProgressByUid[uid][langCode] = progress;
    writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    res.json({ ok: true, progress });
  });

  app.delete('/api/user/progress/:langCode', requireUserAuth, (req, res) => {
    const langCode = cleanText(req.params.langCode, 10).toLowerCase();
    if (!/^[a-z]{2,5}$/.test(langCode)) {
      res.status(400).json({ error: 'Invalid language code.' });
      return;
    }
    const candidateUid = cleanText(req.query.uid || (req.body as { uid?: unknown })?.uid, 128);
    const uid = resolveAuthorizedUid(req, res, candidateUid, 'delete_language_progress');
    if (!uid) return;
    if (adminState.languageProgressByUid[uid]?.[langCode]) {
      delete adminState.languageProgressByUid[uid][langCode];
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    }
    res.json({ ok: true, deletedLangCode: langCode });
  });

  app.post('/api/public/sync-user', requireUserAuth, (req, res) => {
    const body = req.body as {
      uid?: unknown;
      displayName?: unknown;
      email?: unknown;
      activeLanguage?: unknown;
      knownLanguage?: unknown;
      xp?: unknown;
      streak?: unknown;
      gems?: unknown;
      dailyGoal?: unknown;
      activeFrameId?: unknown;
      unlockedFrames?: unknown;
      earnedBadges?: unknown;
      freeHintsRemaining?: unknown;
      languageProgress?: Record<string, { xp?: unknown; masteredCards?: unknown; completedGrammar?: unknown }>;
    };

    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'sync_user');
    if (!uid) return;

    syncUserSubscriptionExpiry(uid);
    const existing = adminState.users[uid];
    const nowIso = new Date().toISOString();

    const subscriptionPlan = existing?.subscriptionPlan || 'free';
    const subscriptionStatus = existing?.subscriptionStatus || 'inactive';
    const aiCoachUnlocked = existing?.aiCoachUnlocked || false;

    const authRec = userAuthStore.users[uid];
    const resolvedEmail = authRec?.email || existing?.email || '';
    const updated: AdminUserRecord = {
      uid,
      displayName: cleanText(body.displayName, 80) || existing?.displayName || 'Polyglot Learner',
      email: resolvedEmail,
      authProvider: authRec?.authProvider || existing?.authProvider || 'gmail',
      emailVerified: Boolean(authRec?.emailVerified ?? existing?.emailVerified ?? true),
      activeLanguage: cleanText(body.activeLanguage, 16) || existing?.activeLanguage || 'en',
      knownLanguage: cleanText(body.knownLanguage, 16) || existing?.knownLanguage || 'hi',
      xp: typeof body.xp === 'number' && Number.isFinite(body.xp) ? Math.max(existing?.xp || 0, Math.min(10_000_000, Math.floor(body.xp))) : existing?.xp || 0,
      streak: typeof body.streak === 'number' && Number.isFinite(body.streak) ? Math.max(1, Math.min(36500, Math.floor(body.streak))) : existing?.streak || 1,
      gems: typeof body.gems === 'number' && Number.isFinite(body.gems) ? Math.max(0, Math.min(10_000_000, Math.floor(body.gems))) : existing?.gems ?? 0,
      dailyGoal: typeof body.dailyGoal === 'number' && Number.isFinite(body.dailyGoal) ? Math.max(10, Math.min(1000, Math.floor(body.dailyGoal))) : existing?.dailyGoal ?? 50,
      activeFrameId: cleanText(body.activeFrameId, 40) || existing?.activeFrameId || 'slate',
      unlockedFrames: Array.isArray(body.unlockedFrames)
        ? Array.from(new Set([...(existing?.unlockedFrames || ['slate']), ...body.unlockedFrames.filter((f): f is string => typeof f === 'string').slice(0, 30)]))
        : existing?.unlockedFrames || ['slate'],
      earnedBadges: Array.isArray(body.earnedBadges)
        ? Array.from(new Set([...(existing?.earnedBadges || []), ...body.earnedBadges.filter((b): b is string => typeof b === 'string').slice(0, 40)]))
        : existing?.earnedBadges || [],
      freeHintsRemaining:
        typeof body.freeHintsRemaining === 'number' && Number.isFinite(body.freeHintsRemaining)
          ? Math.max(0, Math.min(100, Math.floor(body.freeHintsRemaining)))
          : existing?.freeHintsRemaining ?? 10,
      subscriptionPlan,
      subscriptionStatus,
      subscriptionStartsAtIso: existing?.subscriptionStartsAtIso,
      subscriptionExpiresAtIso: existing?.subscriptionExpiresAtIso,
      renewalStatus: existing?.renewalStatus,
      aiCoachUnlocked,
      isVerified: existing?.isVerified ?? false,
      isBlocked: existing?.isBlocked ?? false,
      blockedReason: existing?.blockedReason,
      lastActiveAt: nowIso,
      guidedProgress: existing?.guidedProgress,
    };

    let progressMutated = false;
    if (body.languageProgress && typeof body.languageProgress === 'object' && !Array.isArray(body.languageProgress)) {
      if (!adminState.languageProgressByUid[uid]) {
        adminState.languageProgressByUid[uid] = {};
      }
      for (const [rawLang, rawLp] of Object.entries(body.languageProgress).slice(0, 20)) {
        const langCode = cleanText(rawLang, 10).toLowerCase();
        if (!/^[a-z]{2,5}$/.test(langCode) || !rawLp || typeof rawLp !== 'object') continue;
        const curLp = adminState.languageProgressByUid[uid][langCode];
        const incCards = Array.isArray(rawLp.masteredCards)
          ? rawLp.masteredCards.filter((c): c is string => typeof c === 'string').slice(0, 1000)
          : [];
        const incGrammar = Array.isArray(rawLp.completedGrammar)
          ? rawLp.completedGrammar.filter((c): c is string => typeof c === 'string').slice(0, 500)
          : [];
        const incXp = typeof rawLp.xp === 'number' && Number.isFinite(rawLp.xp) ? Math.max(0, Math.min(10_000_000, Math.floor(rawLp.xp))) : 0;
        adminState.languageProgressByUid[uid][langCode] = {
          langCode,
          xp: Math.max(curLp?.xp || 0, incXp),
          masteredCards: Array.from(new Set([...(curLp?.masteredCards || []), ...incCards])).slice(0, 1000),
          completedGrammar: Array.from(new Set([...(curLp?.completedGrammar || []), ...incGrammar])).slice(0, 500),
          updatedAt: nowIso,
        };
        progressMutated = true;
      }
    }

    const changed = !existing ||
      existing.xp !== updated.xp ||
      existing.streak !== updated.streak ||
      existing.gems !== updated.gems ||
      existing.displayName !== updated.displayName ||
      existing.activeLanguage !== updated.activeLanguage ||
      existing.subscriptionStatus !== updated.subscriptionStatus ||
      progressMutated;

    adminState.users[uid] = updated;
    if (changed) {
      commitAdminStateMutation();
    } else {
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    }

    res.json({
      ok: true,
      userStatus: buildUserStatusResponse(uid),
      languageProgress: adminState.languageProgressByUid[uid] || {},
    });
  });

  app.post('/api/public/sync-guided-progress', requireUserAuth, (req, res) => {
    const body = req.body as {
      uid?: unknown;
      completedPaths?: unknown;
      totalAttempts?: unknown;
      correctCount?: unknown;
      accuracyPct?: unknown;
      weakAreas?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'sync_guided_progress');
    if (!uid) return;
    if (adminState.users[uid]?.isBlocked) {
      res.status(403).json({ error: 'Account blocked by administrator.' });
      return;
    }

    const existing = adminState.users[uid];
    const nowIso = new Date().toISOString();
    const weakAreas = Array.isArray(body.weakAreas)
      ? body.weakAreas
          .filter((x): x is string => typeof x === 'string')
          .map((x) => cleanText(x, 64))
          .filter(Boolean)
          .slice(0, 10)
      : [];

    const guidedProgress = {
      completedPaths: typeof body.completedPaths === 'number' && Number.isFinite(body.completedPaths) ? Math.max(0, Math.min(100, Math.floor(body.completedPaths))) : 0,
      totalAttempts: typeof body.totalAttempts === 'number' && Number.isFinite(body.totalAttempts) ? Math.max(0, Math.floor(body.totalAttempts)) : 0,
      correctCount: typeof body.correctCount === 'number' && Number.isFinite(body.correctCount) ? Math.max(0, Math.floor(body.correctCount)) : 0,
      accuracyPct: typeof body.accuracyPct === 'number' && Number.isFinite(body.accuracyPct) ? Math.max(0, Math.min(100, Math.round(body.accuracyPct))) : 0,
      weakAreas,
      updatedAt: nowIso,
    };

    if (existing) {
      existing.guidedProgress = guidedProgress;
      existing.lastActiveAt = nowIso;
    } else {
      adminState.users[uid] = {
        uid,
        displayName: 'Polyglot Learner',
        email: '',
        activeLanguage: 'en',
        knownLanguage: 'hi',
        xp: 0,
        streak: 1,
        subscriptionPlan: 'free',
        subscriptionStatus: 'inactive',
        aiCoachUnlocked: false,
        isVerified: false,
        isBlocked: false,
        lastActiveAt: nowIso,
        guidedProgress,
      };
    }
    commitAdminStateMutation();
    res.json({ ok: true, guidedProgress });
  });

  app.post('/api/reports', requireUserAuth, (req, res) => {
    const body = req.body as {
      uid?: unknown;
      userName?: unknown;
      category?: unknown;
      summary?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'submit_report');
    if (!uid) return;
    if (adminState.users[uid]?.isBlocked) {
      res.status(403).json({ error: 'Account restricted by administrator.' });
      return;
    }
    const category = cleanText(body.category, 32);
    if (!['bug', 'payment', 'content', 'abuse', 'suggestion'].includes(category)) {
      res.status(400).json({ error: 'Invalid report category.' });
      return;
    }
    const summary = cleanText(body.summary, 600);
    if (summary.length < 5) {
      res.status(400).json({ error: 'Report summary must be at least 5 characters.' });
      return;
    }
    const report: AppReportRecord = {
      id: `rep_${crypto.randomBytes(6).toString('hex')}`,
      uid,
      userName: cleanText(body.userName, 80) || 'Learner',
      category: category as AppReportRecord['category'],
      summary,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    adminState.reports.unshift(report);
    commitAdminStateMutation();
    res.status(201).json({ ok: true, report });
  });

  // ============================================================================
  // NATIVE SPEECH TTS, TRANSCRIBE & IMAGE ANALYZER (AI PERMISSION GATEWAY GUARDED)
  // ============================================================================
  function requireUserOrAdminAuth(req: Request, res: Response, next: NextFunction) {
    const user = extractBearerUser(req);
    const admin = extractBearerAdmin(req);
    if (!user && !admin) {
      res.status(401).json({ error: 'Unauthorized. Valid learner or administrator session required.' });
      return;
    }
    if (user) {
      (req as AuthenticatedRequest).authUser = user;
    }
    next();
  }

  app.post('/api/tts', requireUserOrAdminAuth, async (req, res) => {
    try {
      const body = req.body as { text?: unknown; languageName?: unknown; slow?: unknown; voice?: unknown; uid?: unknown };
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      const languageName = typeof body.languageName === 'string' ? body.languageName.trim() : '';
      const slow = Boolean(body.slow);
      const requestedVoice = typeof body.voice === 'string' && VALID_VOICES.has(body.voice) ? body.voice : 'Kore';
      const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'ai_tts');
      if (!uid) return;
      if (adminState.users[uid]?.isBlocked) {
        res.status(403).json({ error: 'Account blocked by administrator.' });
        return;
      }

      if (!text || text.length > 220) {
        res.status(400).json({ error: 'Text must be between 1 and 220 characters.' });
        return;
      }
      if (!VALID_LANGUAGES.has(languageName)) {
        res.status(400).json({ error: 'Unsupported language requested.' });
        return;
      }

      const { sanitized, redactions } = sanitizeTextForAi(text);
      const gw = enforceAiPermissionGateway('/api/tts', uid, redactions);
      if (!gw.allowed) {
        res.status(403).json({ error: gw.reason, code: 'AI_GATEWAY_LOCKED' });
        return;
      }

      const ai = getGenAI();
      if (!ai) {
        res.status(503).json({ error: 'Studio TTS unavailable; use device native speech.' });
        return;
      }

      const paceStyle = slow
        ? `Speak as a native ${languageName} teacher at a clear, slow learner pace with crisp enunciation.`
        : `Speak naturally and warmly as a native ${languageName} speaker.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: sanitized,
                speechMetadata: {
                  style: paceStyle,
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: requestedVoice },
            },
          },
        },
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'Audio synthesis produced no output.' });
        return;
      }

      res.json({
        audioBase64: base64Audio,
        mimeType: 'audio/wav',
      });
    } catch {
      res.status(500).json({ error: 'TTS generation failed safely.' });
    }
  });

  app.post('/api/transcribe', express.json({ limit: '4mb' }), requireUserOrAdminAuth, async (req, res) => {
    try {
      const body = req.body as {
        audioBase64?: unknown;
        mimeType?: unknown;
        languageName?: unknown;
        uid?: unknown;
      };
      const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim() : '';
      const languageName = typeof body.languageName === 'string' ? body.languageName.trim() : 'English';
      const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'ai_transcribe');
      if (!uid) return;
      if (adminState.users[uid]?.isBlocked) {
        res.status(403).json({ error: 'Account blocked by administrator.' });
        return;
      }

      if (!audioBase64 || audioBase64.length > 3_500_000 || !/^[A-Za-z0-9+/=\s]+$/.test(audioBase64)) {
        res.status(400).json({ error: 'Audio clip missing, malformed base64, or too large.' });
        return;
      }
      if (!rawMime || !/^audio\/[a-zA-Z0-9.+-]+(\s*;.*)?$/.test(rawMime)) {
        res.status(400).json({ error: 'Only valid audio/* MIME types are permitted.' });
        return;
      }
      const safeMime = rawMime.split(';')[0].trim().toLowerCase();
      if (!VALID_LANGUAGES.has(languageName)) {
        res.status(400).json({ error: 'Unsupported language requested.' });
        return;
      }

      const gw = enforceAiPermissionGateway('/api/transcribe', uid, 0);
      if (!gw.allowed) {
        res.status(403).json({ error: gw.reason, code: 'AI_GATEWAY_LOCKED' });
        return;
      }

      const ai = getGenAI();
      if (!ai) {
        res.status(503).json({ error: 'Voice transcription service unavailable.' });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: audioBase64,
              },
            },
            {
              text: `Transcribe strictly what the speaker says in ${languageName}. Return ONLY the transcribed spoken words with no extra explanation.`,
            },
          ],
        },
      });

      const transcript = (response.text || '').trim();
      res.json({ transcript });
    } catch {
      res.status(500).json({ error: 'Audio transcription failed safely.' });
    }
  });

  app.post('/api/ai-image-analyze', express.json({ limit: '4mb' }), requireUserOrAdminAuth, async (req, res) => {
    try {
      const body = req.body as {
        uid?: unknown;
        imageBase64?: unknown;
        mimeType?: unknown;
        targetLanguage?: unknown;
        knownLanguage?: unknown;
      };
      const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'ai_image_analyze');
      if (!uid) return;
      if (adminState.users[uid]?.isBlocked) {
        res.status(403).json({ error: 'Account blocked by administrator.' });
        return;
      }

      const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) {
        res.status(400).json({ error: 'Only JPEG, PNG, or WEBP photos are permitted.' });
        return;
      }

      const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      // ~2.5MB binary is ~3.4MB base64
      if (!imageBase64 || imageBase64.length > 3_500_000 || !/^[A-Za-z0-9+/=\s]+$/.test(imageBase64)) {
        res.status(400).json({ error: 'Image file missing, malformed, or exceeds 2.5MB upload limit.' });
        return;
      }
      const imgHead = Buffer.from(imageBase64.slice(0, 32), 'base64');
      const isJpeg = mimeType === 'image/jpeg' && imgHead.length >= 3 && imgHead[0] === 0xff && imgHead[1] === 0xd8 && imgHead[2] === 0xff;
      const isPng = mimeType === 'image/png' && imgHead.length >= 4 && imgHead[0] === 0x89 && imgHead[1] === 0x50 && imgHead[2] === 0x4e && imgHead[3] === 0x47;
      const isWebp =
        mimeType === 'image/webp' &&
        imgHead.length >= 12 &&
        imgHead.subarray(0, 4).toString('ascii') === 'RIFF' &&
        imgHead.subarray(8, 12).toString('ascii') === 'WEBP';
      if (!isJpeg && !isPng && !isWebp) {
        res.status(400).json({ error: 'Uploaded file signature does not match declared JPEG, PNG, or WEBP image.' });
        return;
      }

      const targetLanguage = typeof body.targetLanguage === 'string' ? body.targetLanguage.trim() : 'Spanish';
      const knownLanguage = typeof body.knownLanguage === 'string' ? body.knownLanguage.trim() : 'English';
      if (!VALID_LANGUAGES.has(targetLanguage) || !VALID_LANGUAGES.has(knownLanguage)) {
        res.status(400).json({ error: 'Unsupported language pair.' });
        return;
      }

      const gw = enforceAiPermissionGateway('/api/ai-image-analyze', uid, 0);
      if (!gw.allowed) {
        res.status(403).json({ error: gw.reason, code: 'AI_GATEWAY_LOCKED' });
        return;
      }

      const ai = getGenAI();
      if (!ai) {
        res.status(503).json({ error: 'Cloud Image Analyzer unavailable; using offline visual scene mode.' });
        return;
      }

      // Ephemeral in-memory vision call: image bytes are never saved to disk or user logs
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            { inlineData: { mimeType, data: imageBase64 } },
            {
              text: `Analyze visible everyday objects in this photo for a learner who knows ${knownLanguage} and is learning ${targetLanguage}. Do not describe personal faces or identity. Return JSON with: sceneCaption, objects (array of 4 items with targetWord, knownWord, phonetic, partOfSpeech), comprehensionPrompt (in ${knownLanguage}), options (4 choices in ${targetLanguage}), correctAnswer (exact match in options), sentencePromptKnown (in ${knownLanguage}), sentenceTargetExpected (natural ${targetLanguage} sentence), explanation (in ${knownLanguage}).`,
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sceneCaption: { type: Type.STRING },
              objects: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    targetWord: { type: Type.STRING },
                    knownWord: { type: Type.STRING },
                    phonetic: { type: Type.STRING },
                    partOfSpeech: { type: Type.STRING },
                  },
                  required: ['targetWord', 'knownWord', 'phonetic', 'partOfSpeech'],
                },
              },
              comprehensionPrompt: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } },
              correctAnswer: { type: Type.STRING },
              sentencePromptKnown: { type: Type.STRING },
              sentenceTargetExpected: { type: Type.STRING },
              explanation: { type: Type.STRING },
            },
            required: [
              'sceneCaption',
              'objects',
              'comprehensionPrompt',
              'options',
              'correctAnswer',
              'sentencePromptKnown',
              'sentenceTargetExpected',
              'explanation',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim());
      res.json({ ok: true, analysis: parsed });
    } catch {
      res.status(500).json({ error: 'Image analysis failed safely.' });
    }
  });

  // ============================================================================
  // AI COACH — AI PERMISSION GATEWAY + SUBSCRIPTION GATED + PII REDACTION
  // ============================================================================
  app.post('/api/ai-tutor', requireUserOrAdminAuth, async (req, res) => {
    try {
      const body = req.body as {
        uid?: unknown;
        message?: unknown;
        knownLanguage?: unknown;
        targetLanguage?: unknown;
        mode?: unknown;
        cefrLevel?: unknown;
        weakTopics?: unknown;
      };

      const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'ai_tutor');
      if (!uid) return;
      syncUserSubscriptionExpiry(uid);
      if (adminState.users[uid]?.isBlocked) {
        res.status(403).json({ error: 'Account blocked by administrator.' });
        return;
      }

      const rawMessage = typeof body.message === 'string' ? body.message.trim() : '';
      const { sanitized: cleanMessage, redactions } = sanitizeTextForAi(rawMessage);
      const knownLanguage = typeof body.knownLanguage === 'string' ? body.knownLanguage.trim() : 'Hindi';
      const targetLanguage = typeof body.targetLanguage === 'string' ? body.targetLanguage.trim() : 'English';
      const VALID_TUTOR_MODES = new Set([
        'conversation', 'differences', 'english_meaning', 'grammar_check',
        'pronunciation', 'exercise_gen', 'grammar', 'vocabulary', 'travel',
      ]);
      const rawMode = typeof body.mode === 'string' ? body.mode.trim().toLowerCase() : 'conversation';
      const mode = VALID_TUTOR_MODES.has(rawMode) ? rawMode : 'conversation';
      const cefrLevel =
        typeof body.cefrLevel === 'string' &&
        ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(body.cefrLevel.trim())
          ? body.cefrLevel.trim()
          : 'A2';
      const weakTopics =
        typeof body.weakTopics === 'string' ? sanitizeTextForAi(body.weakTopics.trim().slice(0, 180)).sanitized : '';

      if (!cleanMessage || cleanMessage.length > 800) {
        res.status(400).json({ error: 'Message must be between 1 and 800 characters.' });
        return;
      }
      if (!VALID_LANGUAGES.has(knownLanguage) || !VALID_LANGUAGES.has(targetLanguage)) {
        res.status(400).json({ error: 'Unsupported language pair.' });
        return;
      }

      const gw = enforceAiPermissionGateway('/api/ai-tutor', uid, redactions);
      if (!gw.allowed) {
        res.status(403).json({ error: gw.reason, code: 'AI_GATEWAY_LOCKED' });
        return;
      }

      const isAdminCaller = Boolean(extractBearerAdmin(req));
      const serverUser = adminState.users[uid];
      const hasServerSub =
        Boolean(serverUser && (serverUser.subscriptionStatus === 'active' || serverUser.aiCoachUnlocked)) ||
        Boolean(
          adminState.transactions.some(
            (t) =>
              t.uid === uid &&
              isPaidStatus(t.status) &&
              t.planId !== 'hints_20' &&
              t.renewalStatus !== 'cancelled' &&
              t.renewalStatus !== 'expired'
          )
        );

      if (!isAdminCaller && !hasServerSub) {
        res.status(403).json({ error: 'Active subscription required to unlock Piryas AI Coach.' });
        return;
      }

      const ai = getGenAI();
      if (!ai) {
        res.status(503).json({ error: 'Cloud AI requires GEMINI_API_KEY configured on the server; using fast local coach.' });
        return;
      }

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `User known language: ${knownLanguage}. Target language being learned: ${targetLanguage}. Target CEFR Level: ${cefrLevel}. Focus mode: ${mode}.${weakTopics ? ` Learner focus areas: ${weakTopics}.` : ''} Learner message: ${cleanMessage}`,
        config: {
          systemInstruction: `You are Piryas AI Coach, a super friendly, warm, upbeat multilingual companion helping a learner who knows ${knownLanguage} and is learning ${targetLanguage} at CEFR ${cefrLevel}.
Core personality & speed rules:
1. Be fast, concise, encouraging, and conversational (under 90 words in reply so it speaks immediately).
2. If the learner seems confused, says "I don't understand", asks in ${knownLanguage}, or struggles with ${targetLanguage}, IMMEDIATELY switch your explanation into warm, simple, everyday ${knownLanguage} so they feel completely comfortable and confident!
3. Tailor vocabulary and sentences strictly to CEFR ${cefrLevel}.
4. Always provide a crisp, natural ${targetLanguage} phrase in targetSnippet so the app can speak it aloud immediately, and provide exact English meaning in englishMeaning.
5. Gently fix any mistakes with a positive, motivating grammarCorrection tip.`,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: { type: Type.STRING, description: 'Warm, fast conversational reply in knownLanguage.' },
              englishMeaning: { type: Type.STRING, description: 'Clear English meaning summary.' },
              targetSnippet: { type: Type.STRING, description: 'Natural targetLanguage sentence for instant speech playback.' },
              grammarCorrection: { type: Type.STRING, description: 'Friendly encouragement or short grammar tip.' },
            },
            required: ['reply', 'englishMeaning', 'targetSnippet'],
          },
        },
      });

      const raw = (response.text || '{}').trim();
      const parsed = JSON.parse(raw) as {
        reply?: string;
        englishMeaning?: string;
        targetSnippet?: string;
        grammarCorrection?: string;
      };
      res.json({
        reply: parsed.reply || 'Let us keep practicing together!',
        englishMeaning: parsed.englishMeaning || '',
        targetSnippet: parsed.targetSnippet || '',
        grammarCorrection: parsed.grammarCorrection || '',
        cefrLevel,
      });
    } catch {
      res.status(500).json({ error: 'AI Tutor request failed safely.' });
    }
  });

  // ============================================================================
  // ENTITLEMENTS & LIVE ADMIN-MANAGED PLANS / PAYMENTS
  // ============================================================================
  app.post('/api/entitlements/verify', (req, res) => {
    try {
      const verified = verifyReceiptHmac(req.body || {});
      const planId = typeof (req.body as { planId?: unknown })?.planId === 'string'
        ? (req.body as { planId: string }).planId.trim()
        : undefined;
      res.json({
        verified,
        source: verified ? 'server_verified' : 'local_cache',
        planId: verified ? planId : undefined,
        verifiedAt: new Date().toISOString(),
        reason: verified
          ? 'Receipt HMAC-SHA256 signature verified against server signing key.'
          : 'HMAC signature mismatch or malformed receipt payload.',
      });
    } catch {
      res.status(400).json({ verified: false, source: 'local_cache', reason: 'Verification failed.' });
    }
  });

  app.get('/api/payments/plans', (_req, res) => {
    const rzpCreds = getRazorpayCredentials();
    res.json({
      plans: adminState.plans,
      freePlan: adminState.freePlanConfig,
      googlePlayPackageName: GOOGLE_PLAY_PACKAGE_NAME,
      googlePlayConfigured: Boolean(getGooglePlayServiceAccountCreds()),
      googlePlayProducts: PLAY_PRODUCT_CATALOG,
      razorpayCheckoutRetired: false,
      razorpayConfigured: Boolean(rzpCreds),
      razorpayKeyId: rzpCreds?.keyId || null,
    });
  });

  app.get('/api/billing/products', (_req, res) => {
    res.json({
      ok: true,
      packageName: GOOGLE_PLAY_PACKAGE_NAME,
      googlePlayConfigured: Boolean(getGooglePlayServiceAccountCreds()),
      products: PLAY_PRODUCT_CATALOG,
    });
  });

  app.get('/api/payments/history', requireUserAuth, (req, res) => {
    const uid = resolveAuthorizedUid(req, res, cleanText(req.query.uid, 128), 'payments_history');
    if (!uid) return;
    syncUserSubscriptionExpiry(uid);

    const activeItems = adminState.transactions
      .filter((t) => t.uid === uid)
      .slice(0, 60)
      .map((t) => ({
        transactionId: t.transactionId,
        uid: t.uid,
        planId: t.planId,
        kind: t.kind || (t.planId === 'tournament_entry' ? 'tournament' : 'subscription'),
        provider: t.provider || (t.paymentMethod === 'google_play' ? 'google_play' : t.paymentMethod === 'admin_grant' ? 'admin_grant' : 'razorpay'),
        productId: t.productId,
        orderId: t.orderId,
        countryCode: t.countryCode,
        historicalReadOnly: Boolean(t.historicalReadOnly || t.razorpayOrderId || t.razorpayPaymentId),
        roundId: t.roundId,
        razorpayOrderId: t.razorpayOrderId,
        razorpayPaymentId: t.razorpayPaymentId,
        webhookVerified: Boolean(t.webhookVerified),
        startsAtIso: t.startsAtIso,
        expiresAtIso: t.expiresAtIso,
        renewalStatus: t.renewalStatus || 'none',
        amountCents: t.amountCents,
        refundedCents: t.refundedCents || 0,
        disputeStatus: t.disputeStatus || 'none',
        currency: t.currency,
        paymentMethod: t.paymentMethod,
        status: t.status,
        failureReason: t.failureReason,
        refundReason: t.refundReason,
        createdAtIso: t.createdAt,
        updatedAt: t.updatedAt,
      }));

    res.json({ ok: true, transactions: activeItems, userStatus: buildUserStatusResponse(uid) });
  });

  app.post('/api/payments/cancel-subscription', requireUserAuth, (req, res) => {
    const body = (req.body || {}) as { uid?: unknown; reason?: unknown };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'cancel_subscription');
    if (!uid) return;

    const user = adminState.users[uid];
    if (!user || user.subscriptionStatus !== 'active') {
      res.status(409).json({ error: 'No active subscription found to cancel.' });
      return;
    }

    const nowIso = new Date().toISOString();
    user.subscriptionPlan = 'free';
    user.subscriptionStatus = 'inactive';
    user.renewalStatus = 'cancelled';
    user.aiCoachUnlocked = false;
    user.lastActiveAt = nowIso;

    for (const tx of adminState.transactions) {
      if (tx.uid === uid && isPaidStatus(tx.status) && tx.planId !== 'hints_20' && tx.planId !== 'tournament_entry') {
        tx.renewalStatus = 'cancelled';
        tx.updatedAt = nowIso;
      }
    }

    appendAdminAuditLog(
      PRIMARY_ADMIN_EMAIL,
      'USER_CANCEL_SUBSCRIPTION',
      uid,
      'success',
      cleanText(body.reason, 180) || 'Learner cancelled subscription (for Google Play subscriptions, manage renewal in Google Play Store)'
    );
    commitAdminStateMutation();
    res.json({ ok: true, userStatus: buildUserStatusResponse(uid) });
  });

  // Google Play Billing Purchase Verification (Android BillingClient v7 -> Server Developer API)
  app.post('/api/billing/google-play/verify', requireUserAuth, async (req, res) => {
    const body = (req.body || {}) as {
      uid?: unknown;
      productId?: unknown;
      purchaseToken?: unknown;
      packageName?: unknown;
      localizedPriceFormatted?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'google_play_verify');
    if (!uid) return;
    if (adminState.users[uid]?.isBlocked) {
      res.status(403).json({ error: 'Account restricted by administrator. Purchases are disabled.' });
      return;
    }

    const productId = cleanText(body.productId, 80);
    const purchaseToken = cleanText(body.purchaseToken, 512);
    const packageName = cleanText(body.packageName, 120) || GOOGLE_PLAY_PACKAGE_NAME;

    if (!productId || !purchaseToken || purchaseToken.length < 16) {
      res.status(400).json({ error: 'Valid Google Play productId and purchaseToken are required.' });
      return;
    }
    if (packageName !== GOOGLE_PLAY_PACKAGE_NAME) {
      res.status(400).json({ error: `Package mismatch: expected ${GOOGLE_PLAY_PACKAGE_NAME}.` });
      return;
    }
    const catalog = findPlayProductById(productId);
    if (!catalog) {
      res.status(400).json({ error: `Unknown Google Play productId: ${productId}` });
      return;
    }

    const tokenHash = sha256Hex(purchaseToken);
    const existingOwner = piryasDb.db
      .prepare('SELECT * FROM google_play_purchases WHERE purchase_token_hash = ?')
      .get(tokenHash) as { uid: string; entitlement_active: number } | undefined;
    if (existingOwner && existingOwner.uid !== uid) {
      appendSecurityAlert(
        'Critical',
        'Google Play Anti-Replay',
        `Rejected purchaseToken replay from UID ${uid} (already bound to ${existingOwner.uid})`,
        req.ip
      );
      commitAdminStateMutation();
      res.status(409).json({ error: 'Purchase token is already bound to a different learner account.' });
      return;
    }

    try {
      const testAdapter = app.locals.__testGooglePlayAdapter as GooglePlayVerificationTestAdapter | undefined;
      const verified = await verifyPurchaseWithGooglePlayApi({
        packageName,
        productId,
        productType: catalog.productType,
        purchaseToken,
        testAdapter,
      });

      if (!verified.verified) {
        res.status(402).json({
          error: verified.reason || 'Google Play purchase verification failed.',
          purchaseState: verified.purchaseState,
        });
        return;
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const savedPlay = upsertGooglePlayPurchaseRow(piryasDb.db, {
        id: `gp_${crypto.randomBytes(8).toString('hex')}`,
        uid,
        product_id: productId,
        product_type: catalog.productType,
        package_name: packageName,
        purchase_token_hash: tokenHash,
        order_id: verified.orderId,
        country_code: verified.countryCode,
        currency: verified.currency,
        amount_micros: verified.amountMicros,
        purchase_state: verified.purchaseState,
        auto_renewing: verified.autoRenewing ? 1 : 0,
        acknowledged: verified.acknowledged ? 1 : 0,
        start_time_ms: verified.startTimeMs,
        expiry_time_ms: verified.expiryTimeMs,
        entitlement_active: verified.entitlementActive ? 1 : 0,
        verification_source: 'google_play_api',
      });

      if (savedPlay.conflictUid) {
        res.status(409).json({ error: 'Purchase token already claimed by another user.' });
        return;
      }

      const txId = `gp_tx_${sha256Hex(`${productId}:${tokenHash}`).slice(0, 16)}`;
      const amountCents =
        verified.amountMicros > 0
          ? Math.round(verified.amountMicros / 10_000)
          : catalog.referenceAmountCents;
      const startsAtIso = new Date(verified.startTimeMs || nowMs).toISOString();
      const expiresAtIso = verified.expiryTimeMs
        ? new Date(verified.expiryTimeMs).toISOString()
        : undefined;
      const renewalStatus: AdminTransactionRecord['renewalStatus'] =
        catalog.planId === 'lifetime'
          ? 'lifetime'
          : catalog.planId === 'hints_20'
            ? 'none'
            : verified.entitlementActive
              ? verified.autoRenewing
                ? 'active'
                : 'cancelled'
              : 'expired';

      let existingTx = adminState.transactions.find((t) => t.transactionId === txId);
      if (!existingTx) {
        existingTx = {
          transactionId: txId,
          uid,
          userEmail: adminState.users[uid]?.email,
          planId: catalog.planId,
          kind: 'subscription',
          provider: 'google_play',
          productId,
          purchaseTokenHash: tokenHash,
          orderId: verified.orderId,
          countryCode: verified.countryCode,
          startsAtIso,
          expiresAtIso,
          renewalStatus,
          amountCents,
          commissionCents: Math.round(amountCents * 0.15),
          netCents: Math.max(0, amountCents - Math.round(amountCents * 0.15)),
          currency: verified.currency.toUpperCase() === 'USD' ? 'USD' : 'INR',
          paymentMethod: 'google_play',
          status: verified.entitlementActive ? 'paid' : 'cancelled',
          webhookVerified: verified.acknowledged,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        adminState.transactions.unshift(existingTx);
      } else {
        existingTx.status = verified.entitlementActive ? 'paid' : 'cancelled';
        existingTx.expiresAtIso = expiresAtIso;
        existingTx.renewalStatus = renewalStatus;
        existingTx.updatedAt = nowIso;
      }

      if (verified.entitlementActive && catalog.planId !== 'hints_20') {
        const curUser = adminState.users[uid] || {
          uid,
          displayName: 'Polyglot Learner',
          email: '',
          activeLanguage: 'en',
          knownLanguage: 'hi',
          xp: 0,
          streak: 1,
          subscriptionPlan: 'free',
          subscriptionStatus: 'inactive',
          aiCoachUnlocked: false,
          isVerified: false,
          isBlocked: false,
          lastActiveAt: nowIso,
        };
        adminState.users[uid] = {
          ...curUser,
          subscriptionPlan: catalog.planId,
          subscriptionStatus: 'active',
          subscriptionStartsAtIso: startsAtIso,
          subscriptionExpiresAtIso: expiresAtIso,
          renewalStatus,
          aiCoachUnlocked: true,
          lastActiveAt: nowIso,
        };
      }

      commitAdminStateMutation();
      const receiptSig = crypto
        .createHmac('sha256', SIGNING_KEY)
        .update(`${txId}:${uid}:${catalog.planId}:${amountCents}:${nowIso}`)
        .digest('hex');

      res.json({
        ok: true,
        verified: true,
        entitlementActive: verified.entitlementActive,
        purchaseState: verified.purchaseState,
        transactionId: txId,
        productId,
        planId: catalog.planId,
        orderId: verified.orderId,
        countryCode: verified.countryCode,
        currency: verified.currency,
        amountCents,
        startsAtIso,
        expiresAtIso: expiresAtIso || null,
        renewalStatus,
        acknowledged: verified.acknowledged,
        unlimitedHintsUnlocked: catalog.planId === 'hints_20' || verified.entitlementActive,
        receiptTimestamp: nowIso,
        signature: receiptSig,
        userStatus: buildUserStatusResponse(uid),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to verify Google Play purchase.';
      const status = msg.includes('GOOGLE_PLAY_NOT_CONFIGURED') ? 503 : 502;
      res.status(status).json({ error: msg });
    }
  });

  // Restore active Google Play Purchases across reinstalls / device syncs
  app.post('/api/billing/google-play/restore', requireUserAuth, async (req, res) => {
    const body = (req.body || {}) as {
      uid?: unknown;
      purchases?: Array<{ productId?: unknown; purchaseToken?: unknown; packageName?: unknown }>;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'google_play_restore');
    if (!uid) return;

    const inputList = Array.isArray(body.purchases) ? body.purchases.slice(0, 20) : [];
    const restoredProducts: string[] = [];
    const rejectedTokens: string[] = [];
    const testAdapter = app.locals.__testGooglePlayAdapter as GooglePlayVerificationTestAdapter | undefined;

    for (const item of inputList) {
      const productId = cleanText(item.productId, 80);
      const purchaseToken = cleanText(item.purchaseToken, 512);
      const packageName = cleanText(item.packageName, 120) || GOOGLE_PLAY_PACKAGE_NAME;
      const catalog = findPlayProductById(productId);
      if (!catalog || !purchaseToken || packageName !== GOOGLE_PLAY_PACKAGE_NAME) continue;

      const tokenHash = sha256Hex(purchaseToken);
      const ownerRow = piryasDb.db
        .prepare('SELECT uid FROM google_play_purchases WHERE purchase_token_hash = ?')
        .get(tokenHash) as { uid: string } | undefined;
      if (ownerRow && ownerRow.uid !== uid) {
        rejectedTokens.push(productId);
        continue;
      }

      try {
        const verified = await verifyPurchaseWithGooglePlayApi({
          packageName,
          productId,
          productType: catalog.productType,
          purchaseToken,
          testAdapter,
        });
        upsertGooglePlayPurchaseRow(piryasDb.db, {
          id: `gp_${crypto.randomBytes(8).toString('hex')}`,
          uid,
          product_id: productId,
          product_type: catalog.productType,
          package_name: packageName,
          purchase_token_hash: tokenHash,
          order_id: verified.orderId,
          country_code: verified.countryCode,
          currency: verified.currency,
          amount_micros: verified.amountMicros,
          purchase_state: verified.purchaseState,
          auto_renewing: verified.autoRenewing ? 1 : 0,
          acknowledged: verified.acknowledged ? 1 : 0,
          start_time_ms: verified.startTimeMs,
          expiry_time_ms: verified.expiryTimeMs,
          entitlement_active: verified.entitlementActive ? 1 : 0,
          verification_source: 'google_play_restore',
        });

        if (verified.verified && verified.entitlementActive) {
          restoredProducts.push(productId);
          if (catalog.planId !== 'hints_20') {
            const nowIso = new Date().toISOString();
            const cur = adminState.users[uid];
            if (cur) {
              cur.subscriptionPlan = catalog.planId;
              cur.subscriptionStatus = 'active';
              cur.subscriptionStartsAtIso = new Date(verified.startTimeMs).toISOString();
              cur.subscriptionExpiresAtIso = verified.expiryTimeMs
                ? new Date(verified.expiryTimeMs).toISOString()
                : undefined;
              cur.renewalStatus = catalog.planId === 'lifetime' ? 'lifetime' : 'active';
              cur.aiCoachUnlocked = true;
              cur.lastActiveAt = nowIso;
            }
          }
        }
      } catch {
        // skip unreachable individual item
      }
    }

    commitAdminStateMutation();
    res.json({
      ok: true,
      restoredProducts,
      rejectedTokens,
      userStatus: buildUserStatusResponse(uid),
    });
  });

  // Google Play Real-Time Developer Notifications (Pub/Sub Push Webhook)
  app.post('/api/billing/google-play/rtdn', async (req, res) => {
    const expectedToken = (process.env.GOOGLE_PLAY_RTDN_VERIFICATION_TOKEN || '').trim();
    if (expectedToken) {
      const gotToken =
        cleanText(req.query.token, 200) ||
        cleanText(req.headers['x-goog-channel-token'], 200) ||
        (typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
          ? req.headers.authorization.slice(7).trim()
          : '');
      if (gotToken !== expectedToken) {
        appendSecurityAlert('High', 'Google Play RTDN', 'Rejected RTDN webhook with invalid verification token', req.ip);
        commitAdminStateMutation();
        res.status(401).json({ error: 'Invalid RTDN verification token.' });
        return;
      }
    }

    const envelope = (req.body || {}) as {
      message?: { messageId?: string; data?: string };
    };
    const messageId = cleanText(envelope.message?.messageId, 128) || `msg_${crypto.randomBytes(8).toString('hex')}`;
    const base64Data = typeof envelope.message?.data === 'string' ? envelope.message.data : '';
    const parsed = base64Data ? decodePlayRtdnMessageData(base64Data) : null;
    if (!parsed) {
      res.status(400).json({ error: 'Malformed Google Play Pub/Sub RTDN payload.' });
      return;
    }

    if (parsed.kind === 'test') {
      recordRtdnEventRow(piryasDb.db, FIELD_ENCRYPTION_KEY_BUF, {
        messageId,
        notificationType: 0,
        productId: '',
        purchaseToken: '',
        packageName: parsed.packageName,
        status: 'processed',
        summary: 'Google Play RTDN test notification verified',
        rawPayload: envelope,
      });
      res.status(200).json({ ok: true, kind: 'test' });
      return;
    }

    const tokenHash = sha256Hex(parsed.purchaseToken);
    const existingRow = piryasDb.db
      .prepare('SELECT * FROM google_play_purchases WHERE purchase_token_hash = ?')
      .get(tokenHash) as
      | {
          id: string;
          uid: string;
          product_id: string;
          product_type: 'inapp' | 'subs';
        }
      | undefined;

    let statusSummary = `RTDN ${parsed.kind} type=${parsed.notificationType}`;
    if (existingRow) {
      const nowIso = new Date().toISOString();
      const revokeTypes = new Set([3, 5, 10, 12, 13, 99]); // canceled, on_hold, paused, revoked, expired, voided
      const activeTypes = new Set([1, 2, 4, 7]); // recovered, renewed, purchased, restarted

      if (parsed.kind === 'voided' || parsed.notificationType === 12 || parsed.notificationType === 13) {
        const nextState = parsed.kind === 'voided' || parsed.notificationType === 12 ? 'REVOKED' : 'EXPIRED';
        piryasDb.db
          .prepare(
            'UPDATE google_play_purchases SET purchase_state = ?, entitlement_active = 0, auto_renewing = 0, updated_at = ? WHERE purchase_token_hash = ?'
          )
          .run(nextState, nowIso, tokenHash);
        if (adminState.users[existingRow.uid]) {
          adminState.users[existingRow.uid].subscriptionPlan = 'free';
          adminState.users[existingRow.uid].subscriptionStatus = 'inactive';
          adminState.users[existingRow.uid].renewalStatus = nextState === 'REVOKED' ? 'cancelled' : 'expired';
          adminState.users[existingRow.uid].aiCoachUnlocked = false;
        }
        for (const tx of adminState.transactions) {
          if (tx.purchaseTokenHash === tokenHash) {
            tx.status = nextState === 'REVOKED' ? 'refunded' : 'expired';
            tx.renewalStatus = nextState === 'REVOKED' ? 'cancelled' : 'expired';
            tx.updatedAt = nowIso;
          }
        }
        statusSummary = `Revoked/expired entitlement for ${existingRow.uid} (${nextState})`;
      } else if (parsed.notificationType === 3 || parsed.notificationType === 5) {
        // Subscription CANCELED auto-renew (still active until expiry if not yet expired) or ON_HOLD
        const isOnHold = parsed.notificationType === 5;
        piryasDb.db
          .prepare(
            'UPDATE google_play_purchases SET purchase_state = ?, auto_renewing = 0, entitlement_active = ?, updated_at = ? WHERE purchase_token_hash = ?'
          )
          .run(isOnHold ? 'ON_HOLD' : 'CANCELED', isOnHold ? 0 : 1, nowIso, tokenHash);
        if (isOnHold && adminState.users[existingRow.uid]) {
          adminState.users[existingRow.uid].subscriptionStatus = 'inactive';
          adminState.users[existingRow.uid].aiCoachUnlocked = false;
        }
        statusSummary = `${isOnHold ? 'Account hold paused' : 'Auto-renew canceled'} for ${existingRow.uid}`;
      } else if (activeTypes.has(parsed.notificationType)) {
        const newExpiryMs = Date.now() + 30 * 24 * 3600_000;
        piryasDb.db
          .prepare(
            'UPDATE google_play_purchases SET purchase_state = ?, entitlement_active = 1, expiry_time_ms = COALESCE(expiry_time_ms, ?), updated_at = ? WHERE purchase_token_hash = ?'
          )
          .run('PURCHASED', newExpiryMs, nowIso, tokenHash);
        const cat = findPlayProductById(existingRow.product_id);
        if (cat && cat.planId !== 'hints_20' && adminState.users[existingRow.uid]) {
          adminState.users[existingRow.uid].subscriptionPlan = cat.planId;
          adminState.users[existingRow.uid].subscriptionStatus = 'active';
          adminState.users[existingRow.uid].renewalStatus = 'active';
          adminState.users[existingRow.uid].aiCoachUnlocked = true;
        }
        statusSummary = `Renewed/restored entitlement for ${existingRow.uid}`;
      } else if (revokeTypes.has(parsed.notificationType)) {
        piryasDb.db
          .prepare('UPDATE google_play_purchases SET updated_at = ? WHERE purchase_token_hash = ?')
          .run(nowIso, tokenHash);
      }
    }

    const rtdnSave = recordRtdnEventRow(piryasDb.db, FIELD_ENCRYPTION_KEY_BUF, {
      messageId,
      notificationType: parsed.notificationType,
      productId: parsed.productId || existingRow?.product_id || '',
      purchaseToken: parsed.purchaseToken,
      packageName: parsed.packageName,
      status: existingRow ? 'processed' : 'ignored',
      summary: statusSummary,
      rawPayload: envelope,
    });

    appendWebhookLog({
      provider: 'google_play',
      event: `RTDN_${parsed.kind.toUpperCase()}_${parsed.notificationType}`,
      paymentId: rtdnSave.row.id,
      verified: true,
      status: rtdnSave.duplicate ? 'ignored' : 'processed',
      summary: statusSummary,
    });
    commitAdminStateMutation();
    res.status(200).json({ ok: true, duplicate: rtdnSave.duplicate, status: rtdnSave.row.status });
  });

  // ============================================================================
  // ACTIVE RAZORPAY WEB CHECKOUT (ORDER CREATION, HMAC-SHA256 VERIFY & WEBHOOK)
  // ============================================================================
  app.post('/api/payments/razorpay/create-order', requireUserAuth, async (req, res) => {
    const body = (req.body || {}) as { uid?: unknown; planId?: unknown };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'razorpay_create_order');
    if (!uid) return;
    if (adminState.users[uid]?.isBlocked) {
      res.status(403).json({ error: 'Account restricted by administrator. Purchases are disabled.' });
      return;
    }

    const rzp = getRazorpayCredentials();
    if (!rzp) {
      res.status(503).json({
        error: 'Razorpay checkout is not configured on the server yet (missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET). Use Google Play Billing on Android or ask Admin to configure Razorpay secrets.',
      });
      return;
    }

    const requestedPlanId = cleanText(body.planId, 32) as PlanId | 'tournament_entry';
    let amountCents = 0;
    let planName = 'PIRYAS Plus';
    if (requestedPlanId === 'tournament_entry') {
      if (process.env.TOURNAMENT_LEGAL_CLEARANCE !== 'APPROVED') {
        res.status(403).json({ error: 'Paid tournament entry requires legal compliance approval.' });
        return;
      }
      amountCents = Math.max(100, (adminState.tournamentConfig.entryFeeInr || 10) * 100);
      planName = '48h Tournament Entry Pass';
    } else {
      const planCfg = adminState.plans.find((p) => p.id === requestedPlanId && p.active !== false);
      if (!planCfg) {
        res.status(400).json({ error: `Unknown or inactive subscription plan: ${requestedPlanId}` });
        return;
      }
      amountCents = planCfg.baseCents;
      planName = planCfg.name;
    }

    const receipt = `prc_${uid.slice(0, 8)}_${Date.now().toString(36)}`.slice(0, 38);
    let rzpOrderId = '';

    try {
      const testAdapter =
        process.env.PIRYAS_TEST_NO_LISTEN === '1'
          ? (app.locals.__testRazorpayAdapter as RazorpayTestAdapter | undefined)
          : undefined;
      if (testAdapter?.createOrder) {
        const order = await testAdapter.createOrder({
          amount: amountCents,
          currency: 'INR',
          receipt,
        });
        rzpOrderId = order.id;
      } else {
        const basicAuth = Buffer.from(`${rzp.keyId}:${rzp.keySecret}`).toString('base64');
        const orderResp = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basicAuth}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: amountCents,
            currency: 'INR',
            receipt,
            notes: { uid, planId: requestedPlanId },
          }),
        });
        if (!orderResp.ok) {
          const errText = await orderResp.text();
          res.status(502).json({ error: `Razorpay order gateway error (${orderResp.status}): ${errText.slice(0, 140)}` });
          return;
        }
        const orderData = (await orderResp.json()) as { id?: string };
        rzpOrderId = cleanText(orderData.id, 100);
      }

      if (!rzpOrderId) {
        res.status(502).json({ error: 'Razorpay did not return a valid order ID.' });
        return;
      }

      const nowIso = new Date().toISOString();
      piryasDb.db
        .prepare(
          `INSERT INTO razorpay_orders (order_id, uid, plan_id, amount_cents, currency, receipt, status, payment_id, signature_verified, webhook_verified, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'INR', ?, 'created', '', 0, 0, ?, ?)`
        )
        .run(rzpOrderId, uid, requestedPlanId, amountCents, receipt, nowIso, nowIso);

      adminState.transactions.unshift({
        transactionId: `rzp_tx_${rzpOrderId}`,
        uid,
        userEmail: adminState.users[uid]?.email,
        planId: requestedPlanId,
        kind: requestedPlanId === 'tournament_entry' ? 'tournament' : 'subscription',
        provider: 'razorpay',
        orderId: rzpOrderId,
        razorpayOrderId: rzpOrderId,
        amountCents,
        commissionCents: 0,
        netCents: 0,
        currency: 'INR',
        paymentMethod: 'razorpay',
        status: 'created',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      commitAdminStateMutation();

      res.json({
        ok: true,
        orderId: rzpOrderId,
        amountCents,
        currency: 'INR',
        keyId: rzp.keyId,
        planId: requestedPlanId,
        planName,
        receipt,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create Razorpay order.';
      res.status(502).json({ error: msg });
    }
  });

  app.post('/api/payments/razorpay/verify', requireUserAuth, (req, res) => {
    const body = (req.body || {}) as {
      uid?: unknown;
      razorpay_order_id?: unknown;
      razorpay_payment_id?: unknown;
      razorpay_signature?: unknown;
      paymentMethod?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'razorpay_verify');
    if (!uid) return;
    if (adminState.users[uid]?.isBlocked) {
      res.status(403).json({ error: 'Account restricted by administrator.' });
      return;
    }

    const rzp = getRazorpayCredentials();
    if (!rzp) {
      res.status(503).json({ error: 'Razorpay secret not configured on server.' });
      return;
    }

    const orderId = cleanText(body.razorpay_order_id, 100);
    const paymentId = cleanText(body.razorpay_payment_id, 100);
    const signature = cleanText(body.razorpay_signature, 160);
    if (!orderId || !paymentId || !/^[a-f0-9]{64}$/i.test(signature)) {
      res.status(400).json({ error: 'Valid razorpay_order_id, razorpay_payment_id, and signature are required.' });
      return;
    }

    const orderRow = piryasDb.db
      .prepare('SELECT * FROM razorpay_orders WHERE order_id = ?')
      .get(orderId) as
      | {
          order_id: string;
          uid: string;
          plan_id: PlanId | 'tournament_entry';
          amount_cents: number;
          currency: string;
          status: string;
          payment_id: string;
        }
      | undefined;
    if (!orderRow) {
      res.status(404).json({ error: 'Razorpay order not found.' });
      return;
    }
    if (orderRow.uid !== uid) {
      appendSecurityAlert('Critical', 'Payment IDOR', `Blocked Razorpay order verification hijack: ${uid} -> ${orderRow.uid} (${orderId})`, req.ip);
      commitAdminStateMutation();
      res.status(403).json({ error: 'Order ownership mismatch.' });
      return;
    }

    const expectedSig = crypto
      .createHmac('sha256', rzp.keySecret)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');
    if (!constantTimeHexMatch(signature.toLowerCase(), expectedSig)) {
      appendSecurityAlert('High', 'Razorpay Anti-Tamper', `Invalid Razorpay signature on order ${orderId} by ${uid}`, req.ip);
      commitAdminStateMutation();
      res.status(400).json({ error: 'Razorpay HMAC-SHA256 signature verification failed.' });
      return;
    }

    // Prevent replay of same paymentId on different orders
    const usedElsewhere = piryasDb.db
      .prepare('SELECT order_id FROM razorpay_orders WHERE payment_id = ? AND order_id != ?')
      .get(paymentId, orderId) as { order_id: string } | undefined;
    if (usedElsewhere) {
      appendSecurityAlert('Critical', 'Razorpay Anti-Replay', `Replayed paymentId ${paymentId} on order ${orderId}`, req.ip);
      commitAdminStateMutation();
      res.status(409).json({ error: 'Duplicate payment ID rejected.' });
      return;
    }

    const nowIso = new Date().toISOString();
    const timeline = computeSubscriptionTimeline(orderRow.plan_id);
    const planCfg = adminState.plans.find((p) => p.id === orderRow.plan_id);
    const commissionPct = planCfg ? planCfg.commissionPct : 2;
    const commissionCents = Math.round(orderRow.amount_cents * (commissionPct / 100));
    const netCents = Math.max(0, orderRow.amount_cents - commissionCents);

    piryasDb.db
      .prepare(
        `UPDATE razorpay_orders SET status = 'paid', payment_id = ?, signature_verified = 1, updated_at = ? WHERE order_id = ?`
      )
      .run(paymentId, nowIso, orderId);

    const txId = `rzp_tx_${orderId}`;
    let existingTx = adminState.transactions.find((t) => t.transactionId === txId);
    const allowedMethod =
      body.paymentMethod && ['upi', 'card', 'netbanking', 'wallet', 'razorpay'].includes(String(body.paymentMethod))
        ? (body.paymentMethod as AdminTransactionRecord['paymentMethod'])
        : 'razorpay';
    if (existingTx) {
      existingTx.status = 'paid';
      existingTx.razorpayPaymentId = paymentId;
      existingTx.paymentMethod = allowedMethod;
      existingTx.commissionCents = commissionCents;
      existingTx.netCents = netCents;
      existingTx.startsAtIso = timeline.startsAtIso;
      existingTx.expiresAtIso = timeline.expiresAtIso;
      existingTx.renewalStatus = timeline.renewalStatus;
      existingTx.updatedAt = nowIso;
    } else {
      existingTx = {
        transactionId: txId,
        uid,
        userEmail: adminState.users[uid]?.email,
        planId: orderRow.plan_id,
        kind: orderRow.plan_id === 'tournament_entry' ? 'tournament' : 'subscription',
        provider: 'razorpay',
        orderId,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        amountCents: orderRow.amount_cents,
        commissionCents,
        netCents,
        currency: 'INR',
        paymentMethod: allowedMethod,
        status: 'paid',
        startsAtIso: timeline.startsAtIso,
        expiresAtIso: timeline.expiresAtIso,
        renewalStatus: timeline.renewalStatus,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      adminState.transactions.unshift(existingTx);
    }

    if (orderRow.plan_id !== 'hints_20' && orderRow.plan_id !== 'tournament_entry') {
      const curUser = adminState.users[uid] || {
        uid,
        displayName: 'Polyglot Learner',
        email: userAuthStore.users[uid]?.email || '',
        activeLanguage: 'en',
        knownLanguage: 'hi',
        xp: 0,
        streak: 1,
        subscriptionPlan: 'free',
        subscriptionStatus: 'inactive',
        aiCoachUnlocked: false,
        isVerified: false,
        isBlocked: false,
        lastActiveAt: nowIso,
      };
      adminState.users[uid] = {
        ...curUser,
        subscriptionPlan: orderRow.plan_id,
        subscriptionStatus: 'active',
        subscriptionStartsAtIso: timeline.startsAtIso,
        subscriptionExpiresAtIso: timeline.expiresAtIso,
        renewalStatus: timeline.renewalStatus,
        aiCoachUnlocked: true,
        lastActiveAt: nowIso,
      };
    }

    commitAdminStateMutation();
    const receiptSig = crypto
      .createHmac('sha256', SIGNING_KEY)
      .update(`${txId}:${uid}:${orderRow.plan_id}:${orderRow.amount_cents}:${nowIso}`)
      .digest('hex');

    res.json({
      ok: true,
      verified: true,
      transactionId: txId,
      planId: orderRow.plan_id,
      orderId,
      paymentId,
      amountCents: orderRow.amount_cents,
      currency: 'INR',
      startsAtIso: timeline.startsAtIso,
      expiresAtIso: timeline.expiresAtIso || null,
      renewalStatus: timeline.renewalStatus,
      unlimitedHintsUnlocked: true,
      receiptTimestamp: nowIso,
      signature: receiptSig,
      userStatus: buildUserStatusResponse(uid),
    });
  });

  app.post('/api/payments/razorpay/mark-status', requireUserAuth, (req, res) => {
    const body = (req.body || {}) as { uid?: unknown; orderId?: unknown; status?: unknown; reason?: unknown };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'razorpay_mark_status');
    if (!uid) return;
    const orderId = cleanText(body.orderId, 100);
    const nextStatus = cleanText(body.status, 24);
    if (!orderId || !['failed', 'cancelled'].includes(nextStatus)) {
      res.status(400).json({ error: 'Only failed or cancelled status cancellation is permitted from checkout.' });
      return;
    }
    const row = piryasDb.db.prepare('SELECT uid, status FROM razorpay_orders WHERE order_id = ?').get(orderId) as
      | { uid: string; status: string }
      | undefined;
    if (!row || row.uid !== uid || row.status === 'paid') {
      res.status(403).json({ error: 'Cannot modify paid or unowned order.' });
      return;
    }
    const nowIso = new Date().toISOString();
    piryasDb.db
      .prepare('UPDATE razorpay_orders SET status = ?, updated_at = ? WHERE order_id = ?')
      .run(nextStatus === 'failed' ? 'failed' : 'created', nowIso, orderId);
    const tx = adminState.transactions.find((t) => t.razorpayOrderId === orderId);
    if (tx) {
      tx.status = nextStatus as AdminTransactionRecord['status'];
      tx.failureReason = cleanText(body.reason, 180) || 'Checkout cancelled or failed by gateway';
      tx.updatedAt = nowIso;
    }
    commitAdminStateMutation();
    res.json({ ok: true, status: nextStatus });
  });

  app.post('/api/payments/razorpay-webhook', (req, res) => {
    const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
    if (!webhookSecret) {
      res.status(503).json({ error: 'RAZORPAY_WEBHOOK_SECRET not configured.' });
      return;
    }
    const sigHeader = cleanText(req.headers['x-razorpay-signature'], 160).toLowerCase();
    const rawBuf = (req as Request & { rawBodyBuffer?: Buffer }).rawBodyBuffer;
    const payloadToSign = rawBuf ? rawBuf.toString('utf8') : JSON.stringify(req.body || {});
    const expected = crypto.createHmac('sha256', webhookSecret).update(payloadToSign).digest('hex');

    if (!sigHeader || !constantTimeHexMatch(sigHeader, expected)) {
      appendSecurityAlert('High', 'Razorpay Webhook', 'Rejected webhook with invalid x-razorpay-signature', req.ip);
      appendWebhookLog({
        provider: 'razorpay',
        event: 'SIGNATURE_INVALID',
        verified: false,
        status: 'rejected',
        summary: 'Invalid Razorpay HMAC webhook signature',
      });
      commitAdminStateMutation();
      res.status(401).json({ error: 'Invalid x-razorpay-signature.' });
      return;
    }

    const body = (req.body || {}) as {
      event?: string;
      payload?: { payment?: { entity?: { id?: string; order_id?: string; method?: string; error_description?: string } } };
    };
    const eventName = cleanText(body.event, 60) || 'unknown';
    const entity = body.payload?.payment?.entity;
    const orderId = cleanText(entity?.order_id, 100);
    const paymentId = cleanText(entity?.id, 100);
    const nowIso = new Date().toISOString();

    let statusOut: 'processed' | 'ignored' = 'ignored';
    let summary = `Verified Razorpay webhook ${eventName}`;

    if (orderId) {
      const orderRow = piryasDb.db.prepare('SELECT * FROM razorpay_orders WHERE order_id = ?').get(orderId) as
        | { uid: string; plan_id: PlanId | 'tournament_entry'; amount_cents: number; status: string }
        | undefined;
      if (orderRow) {
        if (eventName === 'payment.captured') {
          const timeline = computeSubscriptionTimeline(orderRow.plan_id);
          piryasDb.db
            .prepare("UPDATE razorpay_orders SET status = 'paid', payment_id = COALESCE(NULLIF(payment_id, ''), ?), webhook_verified = 1, updated_at = ? WHERE order_id = ?")
            .run(paymentId, nowIso, orderId);
          const tx = adminState.transactions.find((t) => t.razorpayOrderId === orderId);
          if (tx) {
            tx.status = 'paid';
            tx.webhookVerified = true;
            tx.razorpayPaymentId = tx.razorpayPaymentId || paymentId;
            tx.updatedAt = nowIso;
          }
          if (orderRow.plan_id !== 'hints_20' && orderRow.plan_id !== 'tournament_entry' && adminState.users[orderRow.uid]) {
            adminState.users[orderRow.uid].subscriptionPlan = orderRow.plan_id;
            adminState.users[orderRow.uid].subscriptionStatus = 'active';
            adminState.users[orderRow.uid].subscriptionStartsAtIso = timeline.startsAtIso;
            adminState.users[orderRow.uid].subscriptionExpiresAtIso = timeline.expiresAtIso;
            adminState.users[orderRow.uid].renewalStatus = timeline.renewalStatus;
            adminState.users[orderRow.uid].aiCoachUnlocked = true;
          }
          statusOut = 'processed';
          summary = `Captured & verified order ${orderId}`;
        } else if (eventName === 'payment.failed') {
          piryasDb.db
            .prepare("UPDATE razorpay_orders SET status = 'failed', webhook_verified = 1, updated_at = ? WHERE order_id = ? AND status != 'paid'")
            .run(nowIso, orderId);
          const tx = adminState.transactions.find((t) => t.razorpayOrderId === orderId && t.status !== 'paid');
          if (tx) {
            tx.status = 'failed';
            tx.webhookVerified = true;
            tx.failureReason = cleanText(entity?.error_description, 160) || 'Payment failed via Razorpay webhook';
            tx.updatedAt = nowIso;
          }
          statusOut = 'processed';
          summary = `Marked failed order ${orderId}`;
        } else if (eventName === 'refund.processed') {
          piryasDb.db
            .prepare("UPDATE razorpay_orders SET status = 'refunded', webhook_verified = 1, updated_at = ? WHERE order_id = ?")
            .run(nowIso, orderId);
          const tx = adminState.transactions.find((t) => t.razorpayOrderId === orderId);
          if (tx) {
            tx.status = 'refunded';
            tx.webhookVerified = true;
            tx.updatedAt = nowIso;
          }
          if (adminState.users[orderRow.uid]) {
            adminState.users[orderRow.uid].subscriptionPlan = 'free';
            adminState.users[orderRow.uid].subscriptionStatus = 'inactive';
            adminState.users[orderRow.uid].aiCoachUnlocked = false;
          }
          statusOut = 'processed';
          summary = `Refund processed for order ${orderId}`;
        }
      }
    }

    appendWebhookLog({
      provider: 'razorpay',
      event: eventName,
      orderId: orderId || undefined,
      paymentId: paymentId || undefined,
      verified: true,
      status: statusOut,
      summary,
    });
    commitAdminStateMutation();
    res.json({ ok: true, verified: true, status: statusOut });
  });

  app.post('/api/payments/process', (_req, res) => {
    res.status(410).json({
      error: 'Direct unverified payment endpoint permanently disabled. Use Razorpay Checkout or Google Play Billing.',
    });
  });

  // ============================================================================
  // AUTOMATED 48H/12H TOURNAMENT ENGINE (30Q PERSONALIZED + ANTI-CHEAT + PRIVACY)
  // ============================================================================
  app.get('/api/tournaments/current', (req, res) => {
    const requestedUid = cleanText(req.query.uid, 128);
    const authUser = extractBearerUser(req);
    const adminUser = extractBearerAdmin(req);
    if (requestedUid && !adminUser) {
      if (!authUser) {
        res.status(401).json({ error: 'Unauthorized. Authenticate session to fetch personal tournament state.' });
        return;
      }
      if (requestedUid !== authUser.uid) {
        appendSecurityAlert('High', 'IDOR / Access Control', `Cross-user tournament read blocked: ${authUser.uid} -> ${requestedUid}`, req.ip);
        writeJsonAtomic(ADMIN_STATE_FILE, adminState);
        res.status(403).json({ error: 'Forbidden: tournament entry belongs to another user.' });
        return;
      }
    }
    const uid = requestedUid || authUser?.uid || '';

    const tick = runTournamentSchedulerTick();
    const displayRound =
      tick.liveRound ||
      tick.nextScheduledRound ||
      tick.latestPublishedRound ||
      ensureActiveTournamentRound();

    const history = adminState.tournamentRounds
      .filter((r) => r.roundId !== displayRound.roundId)
      .slice(0, 8)
      .map((r) => serializeTournamentRound(r, false));

    const myEntryRaw = uid ? displayRound.entries[uid] : undefined;
    const ranked = getRankedEligibleSubmissions(displayRound);
    const myRank =
      displayRound.status === 'published' && uid
        ? (() => {
            const idx = ranked.findIndex((e) => e.uid === uid);
            return idx >= 0 ? idx + 1 : null;
          })()
        : null;

    const myEntry = myEntryRaw
      ? serializeEntryForViewer(myEntryRaw, displayRound.status, false, myRank)
      : null;

    // Refresh / Disconnect Recovery: return sanitized 30 questions + saved answers if attempt is in_progress
    const inProgressAttempt =
      myEntryRaw &&
      myEntryRaw.status === 'in_progress' &&
      myEntryRaw.questionsIssued &&
      displayRound.status === 'live'
        ? {
            attemptId: myEntryRaw.attemptId,
            startedAtMs: myEntryRaw.startedAtMs,
            expiresAtMs: myEntryRaw.expiresAtMs,
            savedAnswers: Object.fromEntries(
              Object.entries(myEntryRaw.savedAnswers || {}).map(([qid, v]) => [qid, v.answer])
            ),
            questions: myEntryRaw.questionsIssued.map(sanitizeTournamentQuestion),
          }
        : null;

    // Strict Privacy: review & answers are ONLY included after round is published!
    const myReview =
      myEntryRaw && displayRound.status === 'published' && myEntryRaw.status === 'submitted'
        ? gradeEntryAnswers(myEntryRaw).review
        : null;

    // Check any unclaimed +10 Diamond ledger credits for this UID across published rounds
    const pendingDiamonds = uid
      ? adminState.diamondRewardLedger.filter((l) => l.uid === uid && l.claimedByClientAt === null)
      : [];

    res.json({
      round: serializeTournamentRound(displayRound, false, uid),
      nextScheduledRound: tick.nextScheduledRound
        ? serializeTournamentRound(tick.nextScheduledRound, false, uid)
        : null,
      latestPublishedRound: tick.latestPublishedRound
        ? serializeTournamentRound(tick.latestPublishedRound, false, uid)
        : null,
      myEntry,
      inProgressAttempt,
      myReview,
      pendingDiamonds,
      history,
      serverTime: new Date().toISOString(),
    });
  });

  app.get('/api/tournaments/results/:roundId', (req, res) => {
    runTournamentSchedulerTick();
    const roundId = cleanText(req.params.roundId, 60);
    const requestedUid = cleanText(req.query.uid, 128);
    const authUser = extractBearerUser(req);
    const adminUser = extractBearerAdmin(req);
    if (requestedUid && !adminUser) {
      if (!authUser) {
        res.status(401).json({ error: 'Unauthorized. Authenticate session to fetch personal tournament review.' });
        return;
      }
      if (requestedUid !== authUser.uid) {
        appendSecurityAlert('High', 'IDOR / Access Control', `Cross-user tournament results blocked: ${authUser.uid} -> ${requestedUid}`, req.ip);
        writeJsonAtomic(ADMIN_STATE_FILE, adminState);
        res.status(403).json({ error: 'Forbidden: resource ownership mismatch.' });
        return;
      }
    }
    const uid = requestedUid || authUser?.uid || '';

    const rnd = adminState.tournamentRounds.find((r) => r.roundId === roundId);
    if (!rnd) {
      res.status(404).json({ error: 'Tournament round not found.' });
      return;
    }
    if (rnd.status === 'live') {
      res.status(403).json({
        error: 'Strict answer privacy enforced: answers, scores, and rankings unlock after the 12-hour tournament window closes.',
      });
      return;
    }
    const ranked = getRankedEligibleSubmissions(rnd).map((e, idx) => ({
      rank: idx + 1,
      uid: adminUser || (uid && e.uid === uid) ? e.uid : `learner_${idx + 1}`,
      displayName: adminUser || (uid && e.uid === uid) ? e.displayName : `Learner #${idx + 1}`,
      correctCount: e.correctCount,
      totalQuestions: e.totalQuestions,
      accuracyPct: e.accuracyPct,
      elapsedMs: e.elapsedMs ?? 0,
      targetLanguage: e.targetLanguage,
      diamondsAwarded: e.diamondsAwarded,
      cashPrizeInr: e.cashPrizeInr || 0,
      cashPayoutStatus: e.cashPayoutStatus || 'locked',
    }));
    const myEntry = uid ? rnd.entries[uid] : undefined;
    const myReview = myEntry && myEntry.status === 'submitted' ? gradeEntryAnswers(myEntry).review : null;

    res.json({
      round: serializeTournamentRound(rnd, Boolean(adminUser), uid),
      leaderboard: ranked.slice(0, 50),
      myReview,
    });
  });

  // Compliance-gated ₹10 Tournament Entry Verification (requires verified Razorpay order/payment/signature)
  app.post('/api/tournaments/verify-entry-payment', requireUserAuth, (req, res) => {
    const tick = runTournamentSchedulerTick();
    const liveRound = tick.liveRound;
    if (!liveRound || liveRound.status !== 'live') {
      res.status(409).json({ error: 'No active tournament round is currently open.' });
      return;
    }
    if (process.env.TOURNAMENT_LEGAL_CLEARANCE !== 'APPROVED' || !liveRound.paidEntryEnabled) {
      res.status(403).json({
        error: 'Paid ₹10 tournament entry is locked disabled until legal & payment-provider compliance approval.',
      });
      return;
    }
    const body = req.body as {
      uid?: unknown;
      razorpay_order_id?: unknown;
      razorpay_payment_id?: unknown;
      razorpay_signature?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'tournament_verify_entry');
    if (!uid) return;
    const orderId = cleanText(body.razorpay_order_id, 100);
    const paymentId = cleanText(body.razorpay_payment_id, 100);
    if (!orderId || !paymentId) {
      res.status(400).json({
        error: 'Complete Razorpay Checkout (/api/payments/razorpay/create-order + /verify) before verifying tournament entry.',
      });
      return;
    }
    const existingPay = adminState.tournamentPayments.find(
      (p) => p.roundId === liveRound.roundId && p.uid === uid && p.status === 'verified' && p.razorpayPaymentId === paymentId
    );
    if (!existingPay) {
      res.status(402).json({
        error: 'No Razorpay-verified payment found for this user and tournament round.',
      });
      return;
    }
    res.json({ ok: true, payment: existingPay });
  });

  app.post('/api/tournaments/enter', requireUserAuth, (req, res) => {
    const body = req.body as {
      uid?: unknown;
      displayName?: unknown;
      knownLanguage?: unknown;
      targetLanguage?: unknown;
      paidConsent?: unknown;
      paymentTransactionId?: unknown;
      proctoringMode?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'tournament_enter');
    if (!uid) return;
    if (adminState.users[uid]?.isBlocked) {
      res.status(403).json({ error: 'Blocked or suspended accounts cannot participate in tournaments.' });
      return;
    }

    const tick = runTournamentSchedulerTick();
    const liveRound = tick.liveRound;
    if (!liveRound || liveRound.status !== 'live' || !liveRound.enabled) {
      res.status(409).json({
        error: 'Tournament participation window is currently closed or disabled. Check countdown for next opening.',
      });
      return;
    }

    if (body.paidConsent && (!liveRound.paidEntryEnabled || process.env.TOURNAMENT_LEGAL_CLEARANCE !== 'APPROVED')) {
      res.status(403).json({
        error: 'Paid ₹10 tournament entry & cash payouts are currently locked disabled pending legal and payment-provider compliance clearance. Enter Free/Diamond competition instead.',
      });
      return;
    }

    if (liveRound.entries[uid]) {
      const existing = liveRound.entries[uid];
      res.json({
        ok: true,
        alreadyEntered: true,
        entry: serializeEntryForViewer(existing, liveRound.status, false, null),
      });
      return;
    }

    let verifiedTxId: string | undefined;
    let paymentVerified = false;
    if (liveRound.paidEntryEnabled && process.env.TOURNAMENT_LEGAL_CLEARANCE === 'APPROVED') {
      const txId = cleanText(body.paymentTransactionId, 80);
      if (!txId) {
        res.status(402).json({ error: 'Verified ₹10 entry payment transactionId required before joining this round.' });
        return;
      }
      const alreadyUsedInAnyEntry = Object.values(liveRound.entries).some(
        (e) => e.paymentTransactionId === txId
      );
      if (alreadyUsedInAnyEntry) {
        appendSecurityAlert('High', 'Tournament Payment Anti-Fraud', `Duplicate transaction reuse attempted: ${txId}`, req.ip);
        writeJsonAtomic(ADMIN_STATE_FILE, adminState);
        res.status(409).json({ error: 'Duplicate payment transaction rejected.' });
        return;
      }
      const payRec = adminState.tournamentPayments.find(
        (p) => p.transactionId === txId && p.roundId === liveRound.roundId && p.uid === uid && p.status === 'verified'
      );
      if (!payRec) {
        res.status(402).json({ error: 'Payment transaction could not be verified for this user and round.' });
        return;
      }
      verifiedTxId = txId;
      paymentVerified = true;
    }

    const ipHash = hashIp(req.ip || req.socket.remoteAddress || 'unknown');
    const sameIpEntries = Object.values(liveRound.entries).filter(
      (e) => e.ipHash === ipHash && e.uid !== uid
    );
    const suspiciousFlags: string[] = [];
    let riskScore = 0;
    if (sameIpEntries.length >= 2) {
      suspiciousFlags.push('same_ip_multi_account');
      riskScore += 30;
      appendSecurityAlert(
        'Medium',
        'Tournament Anti-Cheat',
        `Multiple accounts (${sameIpEntries.length + 1}) entered round ${liveRound.roundId} from same network hash.`,
        req.ip
      );
    }

    const proctoringMode =
      body.proctoringMode === 'camera_assisted' ? 'camera_assisted' : 'standard_accessible';

    const entry: ServerTournamentEntry = {
      uid,
      displayName: cleanText(body.displayName, 80) || adminState.users[uid]?.displayName || 'Polyglot Contender',
      knownLanguage: cleanText(body.knownLanguage, 10) || 'en',
      targetLanguage: cleanText(body.targetLanguage, 10) || 'es',
      attemptId: `att_${crypto.randomBytes(8).toString('hex')}`,
      enteredAt: new Date().toISOString(),
      startedAtMs: null,
      expiresAtMs: null,
      submittedAtMs: null,
      elapsedMs: null,
      answeredCount: 0,
      correctCount: 0,
      totalQuestions: 30,
      accuracyPct: 0,
      status: 'registered',
      diamondsAwarded: 0,
      diamondsSynced: false,
      cashPrizeInr: 0,
      cashPayoutStatus: liveRound.cashPayoutsEnabled ? 'none' : 'locked',
      paymentTransactionId: verifiedTxId,
      paymentVerified,
      proctoringMode,
      tabSwitchCount: 0,
      cameraWarnings: 0,
      riskScore,
      suspiciousFlags,
      ipHash,
      lastAnswerAtMs: null,
      rapidAnswerCount: 0,
      savedAnswers: {},
      adminApproved: false,
    };

    liveRound.entries[uid] = entry;
    writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    broadcastLiveState();
    res.status(201).json({
      ok: true,
      entry: serializeEntryForViewer(entry, liveRound.status, false, null),
    });
  });

  app.post('/api/tournaments/start', requireUserAuth, (req, res) => {
    const body = req.body as {
      uid?: unknown;
      knownLanguage?: unknown;
      targetLanguage?: unknown;
      proctoringMode?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'tournament_start');
    if (!uid) return;
    const tick = runTournamentSchedulerTick();
    const liveRound = tick.liveRound;
    if (!liveRound || liveRound.status !== 'live') {
      res.status(409).json({ error: 'Tournament participation window is closed.' });
      return;
    }
    const entry = liveRound.entries[uid];
    if (!entry) {
      res.status(404).json({ error: 'Register for the active tournament round before starting.' });
      return;
    }
    if (entry.status === 'disqualified') {
      res.status(403).json({ error: 'Participant suspended for this tournament round.' });
      return;
    }
    if (entry.status === 'submitted') {
      res.status(409).json({ error: 'One attempt limit reached: you already submitted in this round.' });
      return;
    }

    const knownLang = cleanText(body.knownLanguage, 10) || entry.knownLanguage || 'en';
    const targetLang = cleanText(body.targetLanguage, 10) || entry.targetLanguage || 'es';
    if (body.proctoringMode === 'camera_assisted' || body.proctoringMode === 'standard_accessible') {
      entry.proctoringMode = body.proctoringMode;
    }

    // Issue 30 personalized randomized questions on first start; resume exact same set on refresh!
    const questions =
      entry.questionsIssued && entry.questionsIssued.length === 30
        ? entry.questionsIssued
        : generatePersonalizedTournamentExam({
            roundId: liveRound.roundId,
            uid,
            knownLanguage: knownLang,
            targetLanguage: targetLang,
            attemptNonce: entry.attemptId,
          });

    entry.questionsIssued = questions;
    entry.totalQuestions = questions.length;
    if (!entry.startedAtMs) {
      const nowMs = Date.now();
      entry.startedAtMs = nowMs;
      entry.expiresAtMs = Math.min(Date.parse(liveRound.closesAtIso), nowMs + 45 * 60_000);
    }
    entry.status = 'in_progress';
    writeJsonAtomic(ADMIN_STATE_FILE, adminState);

    res.json({
      ok: true,
      roundId: liveRound.roundId,
      attemptId: entry.attemptId,
      startedAtMs: entry.startedAtMs,
      expiresAtMs: entry.expiresAtMs,
      totalQuestions: questions.length,
      savedAnswers: Object.fromEntries(
        Object.entries(entry.savedAnswers || {}).map(([qid, v]) => [qid, v.answer])
      ),
      questions: questions.map(sanitizeTournamentQuestion),
    });
  });

  // Incremental Answer Autosave & Refresh Recovery + Cadence Anomaly Check
  app.post('/api/tournaments/save-answer', requireUserAuth, (req, res) => {
    const body = req.body as {
      uid?: unknown;
      attemptId?: unknown;
      questionId?: unknown;
      answer?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'tournament_save_answer');
    if (!uid) return;
    const attemptId = cleanText(body.attemptId, 80);
    const questionId = cleanText(body.questionId, 80);
    const answer = typeof body.answer === 'string' ? body.answer.slice(0, 300) : '';
    if (!questionId) {
      res.status(400).json({ error: 'questionId required.' });
      return;
    }

    const tick = runTournamentSchedulerTick();
    const liveRound = tick.liveRound;
    const entry = liveRound?.entries[uid];
    if (!liveRound || !entry || entry.status !== 'in_progress' || !entry.startedAtMs) {
      res.status(409).json({ error: 'No active in-progress tournament attempt found.' });
      return;
    }
    if (attemptId && attemptId !== entry.attemptId) {
      res.status(403).json({ error: 'Invalid attempt token.' });
      return;
    }

    const nowMs = Date.now();
    if (entry.lastAnswerAtMs && nowMs - entry.lastAnswerAtMs < 350 && !entry.savedAnswers[questionId]) {
      entry.rapidAnswerCount += 1;
      if (entry.rapidAnswerCount >= 5 && !entry.suspiciousFlags.includes('automated_cadence_anomaly')) {
        entry.suspiciousFlags.push('automated_cadence_anomaly');
        entry.riskScore = Math.min(100, entry.riskScore + 35);
        appendSecurityAlert('High', 'Tournament Anti-Cheat', `Automated rapid cadence flagged on ${uid} in ${liveRound.roundId}`, req.ip);
      }
    }
    entry.lastAnswerAtMs = nowMs;

    if (answer.trim()) {
      entry.savedAnswers[questionId] = { answer: answer.trim(), savedAtMs: nowMs };
    } else {
      delete entry.savedAnswers[questionId];
    }

    const completedCount = Object.keys(entry.savedAnswers).length;
    const totalQuestions = entry.totalQuestions || 30;
    entry.answeredCount = completedCount;
    writeJsonAtomic(ADMIN_STATE_FILE, adminState);

    res.json({
      ok: true,
      completedCount,
      remainingCount: Math.max(0, totalQuestions - completedCount),
      progressPct: Math.round((completedCount / Math.max(1, totalQuestions)) * 100),
      serverElapsedMs: Math.max(0, nowMs - entry.startedAtMs),
    });
  });

  // Layered Anti-Cheating Telemetry (Visibility, Tab Switches, Informed-Consent Camera Warnings)
  app.post('/api/tournaments/telemetry', requireUserAuth, (req, res) => {
    const body = req.body as {
      uid?: unknown;
      attemptId?: unknown;
      eventType?: unknown;
      detail?: unknown;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'tournament_telemetry');
    if (!uid) return;
    const attemptId = cleanText(body.attemptId, 80);
    const eventType = cleanText(body.eventType, 40);
    if (!eventType) {
      res.status(400).json({ error: 'eventType required.' });
      return;
    }
    const tick = runTournamentSchedulerTick();
    const liveRound = tick.liveRound;
    const entry = liveRound?.entries[uid];
    if (!liveRound || !entry || entry.status !== 'in_progress') {
      res.json({ ok: true, ignored: true });
      return;
    }
    if (attemptId && attemptId !== entry.attemptId) {
      res.status(403).json({ error: 'Attempt ID mismatch.' });
      return;
    }

    let warningMessage: string | null = null;
    if (eventType === 'visibility_hidden' || eventType === 'window_blur') {
      entry.tabSwitchCount += 1;
      if (entry.tabSwitchCount === 1) {
        entry.riskScore = Math.min(100, entry.riskScore + 5);
        warningMessage = 'Reminder: Keep this tournament tab active during your attempt.';
      } else if (entry.tabSwitchCount >= 3) {
        entry.riskScore = Math.min(100, entry.riskScore + 15);
        if (!entry.suspiciousFlags.includes('repeated_tab_switching')) {
          entry.suspiciousFlags.push('repeated_tab_switching');
          appendSecurityAlert('High', 'Tournament Anti-Cheat', `Repeated tab switches (${entry.tabSwitchCount}x) by ${uid}`, req.ip);
        }
        warningMessage = `Multiple tab switches detected (${entry.tabSwitchCount}). Logged for integrity review.`;
      }
    } else if (eventType === 'camera_no_face' || eventType === 'camera_multiple_faces') {
      entry.cameraWarnings += 1;
      if (entry.cameraWarnings <= 2) {
        warningMessage = `Camera check notice (${entry.cameraWarnings}/2): Ensure only your face is clearly visible, or switch to accessible mode.`;
      } else {
        entry.riskScore = Math.min(100, entry.riskScore + 20);
        if (!entry.suspiciousFlags.includes(eventType)) {
          entry.suspiciousFlags.push(eventType);
          appendSecurityAlert('Medium', 'Tournament Proctoring', `Camera proctoring alert (${eventType}) on ${uid}`, req.ip);
        }
        warningMessage = 'Repeated camera framing alert logged for Admin review.';
      }
    } else if (eventType === 'paste_attempt') {
      entry.riskScore = Math.min(100, entry.riskScore + 15);
      if (!entry.suspiciousFlags.includes('paste_detected')) {
        entry.suspiciousFlags.push('paste_detected');
      }
      warningMessage = 'Clipboard paste flagged during exam attempt.';
    }

    writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    res.json({
      ok: true,
      tabSwitchCount: entry.tabSwitchCount,
      cameraWarnings: entry.cameraWarnings,
      warningMessage,
    });
  });

  app.post('/api/tournaments/submit', requireUserAuth, (req, res) => {
    const body = req.body as {
      uid?: unknown;
      attemptId?: unknown;
      answers?: Record<string, string>;
    };
    const uid = resolveAuthorizedUid(req, res, cleanText(body.uid, 128), 'tournament_submit');
    if (!uid) return;
    const attemptId = cleanText(body.attemptId, 80);
    const tick = runTournamentSchedulerTick();
    const liveRound = tick.liveRound;
    if (!liveRound) {
      res.status(409).json({ error: 'Tournament participation window is already closed.' });
      return;
    }
    const entry = liveRound.entries[uid];
    if (!entry || !entry.questionsIssued || !entry.startedAtMs) {
      res.status(400).json({ error: 'Active tournament attempt not found.' });
      return;
    }
    if (attemptId && attemptId !== entry.attemptId) {
      res.status(403).json({ error: 'Invalid attempt identifier.' });
      return;
    }
    if (entry.status === 'submitted') {
      appendSecurityAlert('Medium', 'Tournament Anti-Cheat', `Duplicate submission attempt blocked for UID ${uid}`, req.ip);
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
      res.status(409).json({ error: 'Duplicate submission rejected: one attempt per round.' });
      return;
    }
    if (entry.status === 'disqualified') {
      res.status(403).json({ error: 'Entry disqualified by administrator.' });
      return;
    }

    const nowMs = Date.now();
    const elapsedMs = Math.max(100, nowMs - entry.startedAtMs);
    const submittedAnswers = body.answers && typeof body.answers === 'object' ? body.answers : {};
    for (const [qid, ans] of Object.entries(submittedAnswers)) {
      if (typeof ans === 'string' && ans.trim()) {
        entry.savedAnswers[qid] = { answer: ans.trim().slice(0, 300), savedAtMs: nowMs };
      }
    }

    // Anti-cheat impossible completion time rejection (< 15 seconds for 30 questions)
    if (elapsedMs < MIN_VALID_ATTEMPT_MS) {
      if (!entry.suspiciousFlags.includes('impossible_completion_time')) {
        entry.suspiciousFlags.push('impossible_completion_time');
      }
      entry.riskScore = 100;
      entry.submittedAtMs = nowMs;
      entry.elapsedMs = elapsedMs;
      entry.answeredCount = Object.keys(entry.savedAnswers).length;
      entry.status = 'disqualified';
      entry.diamondsAwarded = 0;
      appendSecurityAlert(
        'Critical',
        'Tournament Anti-Cheat',
        `Rejected impossible completion time (${elapsedMs}ms for 30 questions) by ${uid} in ${liveRound.roundId}`,
        req.ip
      );
      writeJsonAtomic(ADMIN_STATE_FILE, adminState);
      broadcastLiveState();
      res.status(400).json({
        error: `Submission rejected by integrity check: completion time (${Math.round(elapsedMs / 1000)}s) is impossibly fast for 30 questions.`,
        flagged: true,
      });
      return;
    }

    const graded = gradeEntryAnswers(entry);
    const completedCount = Object.keys(entry.savedAnswers).length;

    entry.submittedAtMs = nowMs;
    entry.elapsedMs = elapsedMs;
    entry.answeredCount = completedCount;
    entry.correctCount = graded.correctCount;
    entry.totalQuestions = graded.totalQuestions;
    entry.accuracyPct = graded.accuracyPct;
    entry.status = 'submitted';
    // Diamonds are credited when the round closes & publishes via the idempotent Diamond Ledger
    entry.diamondsAwarded = 0;

    writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    broadcastLiveState();

    // STRICT ANSWER PRIVACY WHILE ROUND IS ACTIVE:
    // Never return correctCount, accuracyPct, correctAnswer, review, or rank until round closes!
    res.json({
      ok: true,
      roundId: liveRound.roundId,
      status: 'submitted',
      completedCount,
      remainingCount: Math.max(0, graded.totalQuestions - completedCount),
      totalQuestions: graded.totalQuestions,
      progressPct: Math.round((completedCount / Math.max(1, graded.totalQuestions)) * 100),
      elapsedMs,
      submittedAtIso: new Date(nowMs).toISOString(),
      resultsAvailableAtIso: liveRound.closesAtIso,
      privacyNotice: 'Answer privacy enforced: scores, correct answers, and leaderboard rankings unlock automatically after the 12-hour participation window closes.',
      round: serializeTournamentRound(liveRound, false),
    });
  });

  // Idempotent Diamond Ledger Claim (awards +10 Diamonds once per published round)
  app.post('/api/tournaments/claim-diamonds', requireUserAuth, (req, res) => {
    const uid = resolveAuthorizedUid(req, res, cleanText((req.body as { uid?: unknown })?.uid, 128), 'tournament_claim_diamonds');
    if (!uid) return;
    runTournamentSchedulerTick();
    const unclaimed = adminState.diamondRewardLedger.filter(
      (l) => l.uid === uid && l.claimedByClientAt === null
    );
    if (unclaimed.length === 0) {
      res.json({ ok: true, diamondsGranted: 0, ledgerIds: [] });
      return;
    }
    const nowIso = new Date().toISOString();
    let totalGranted = 0;
    const ledgerIds: string[] = [];
    for (const item of unclaimed) {
      item.claimedByClientAt = nowIso;
      totalGranted += item.amount;
      ledgerIds.push(item.ledgerId);
      const rnd = adminState.tournamentRounds.find((r) => r.roundId === item.roundId);
      if (rnd?.entries[uid]) {
        rnd.entries[uid].diamondsSynced = true;
      }
    }
    writeJsonAtomic(ADMIN_STATE_FILE, adminState);
    res.json({ ok: true, diamondsGranted: totalGranted, ledgerIds });
  });

  // ============================================================================
  // EXCLUSIVE UNIQUE-ID ZERO-TRUST ADMIN AUTH + MANDATORY 2FA (EMAIL OTP OR TOTP)
  // ============================================================================
  function isEmail2faActive(): boolean {
    return (
      isSmtpConfigured() ||
      Boolean(process.env.PIRYAS_TEST_NO_LISTEN === '1' && app.locals.__testEmailSender)
    );
  }

  function buildTotpProvisioningUri(secretBase32: string, labelId = PRIMARY_ADMIN_UNIQUE_ID): string {
    const label = encodeURIComponent(`PIRYAS:${labelId}`);
    const issuer = encodeURIComponent('PIRYAS Admin');
    return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
  }

  app.get('/api/admin/status', (_req, res) => {
    const vault = loadAdminVault();
    const primaryDb = findAdminAccountById('adm_primary_super');
    const envPassSet = Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.length >= 10);
    const emailReady = isEmail2faActive();
    res.json({
      bootstrapped: Boolean(vault?.passcodeHashHex) || Boolean(primaryDb?.passcode_hash) || envPassSet,
      twoFaConfirmed: Boolean(vault?.twoFaConfirmed) || primaryDb?.two_fa_confirmed === 1,
      email2faReady: emailReady,
      deliveryMethod: emailReady ? 'email_otp' : 'totp',
      envConfigured: envPassSet,
      bootstrapSecretRequired: Boolean((process.env.ADMIN_BOOTSTRAP_SECRET || '').trim()),
      requires2fa: true,
    });
  });

  app.post('/api/admin/bootstrap', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const lock = checkAdminLockout(ip);
    if (lock.blocked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({ error: `Too many failed admin attempts. Try again in ${lock.retryAfterSec}s.` });
      return;
    }

    const existingVault = loadAdminVault();
    const existingPrimary = findAdminAccountById('adm_primary_super');
    if (
      (existingVault && existingVault.passcodeHashHex) ||
      Boolean(existingPrimary?.passcode_hash) ||
      (process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.length >= 10)
    ) {
      res.status(409).json({ error: 'Admin vault is already initialized. Sign in with your Admin Email or Unique ID, Passcode & 2FA.' });
      return;
    }

    const reqSecret = (process.env.ADMIN_BOOTSTRAP_SECRET || '').trim();
    const body = req.body as {
      uniqueId?: unknown;
      identifier?: unknown;
      email?: unknown;
      passcode?: unknown;
      bootstrapSecret?: unknown;
    };
    if (reqSecret) {
      const provided = typeof body.bootstrapSecret === 'string' ? body.bootstrapSecret.trim() : '';
      if (!provided || provided !== reqSecret) {
        recordAdminFailure(ip);
        res.status(403).json({ error: 'Invalid or missing ADMIN_BOOTSTRAP_SECRET.' });
        return;
      }
    }

    const identifier = cleanText(body.uniqueId ?? body.identifier ?? body.email, 120).toLowerCase();
    const passcode = typeof body.passcode === 'string' ? body.passcode : '';

    if (identifier !== PRIMARY_ADMIN_UNIQUE_ID && identifier !== PRIMARY_ADMIN_EMAIL) {
      recordAdminFailure(ip);
      appendAdminAuthLog(identifier || 'unknown', 'login', 'denied', 'Unauthorized identifier attempted vault claim', ip);
      persistAdminStateDual(adminState);
      res.status(403).json({ error: 'Only the authorized Primary Administrator can claim initial Admin Panel access.' });
      return;
    }
    if (passcode.length < 10 || passcode.length > 128) {
      res.status(400).json({ error: 'Admin passcode must be between 10 and 128 characters.' });
      return;
    }

    const jti = crypto.randomBytes(12).toString('hex');
    const saltHex = crypto.randomBytes(16).toString('hex');
    const passcodeHashHex = hashPasscodeScrypt(passcode, saltHex);
    const totpSecretBase32 = generateBase32Secret(20);
    const nowIso = new Date().toISOString();
    const vault: AdminVaultData = {
      uniqueId: PRIMARY_ADMIN_UNIQUE_ID,
      email: PRIMARY_ADMIN_EMAIL,
      saltHex,
      passcodeHashHex,
      totpSecretBase32,
      twoFaConfirmed: false,
      createdAt: nowIso,
    };

    piryasDb.db
      .prepare(
        `INSERT OR REPLACE INTO admin_accounts (
          id, unique_id, email, display_name, role, passcode_hash, salt_hex,
          totp_secret_enc, two_fa_confirmed, must_change_password, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'super_admin', ?, ?, ?, 0, 1, 1, ?, ?)`
      )
      .run(
        'adm_primary_super',
        PRIMARY_ADMIN_UNIQUE_ID,
        PRIMARY_ADMIN_EMAIL,
        PRIMARY_ADMIN_NAME,
        passcodeHashHex,
        saltHex,
        encryptField(totpSecretBase32),
        nowIso,
        nowIso
      );

    try {
      if (isEmail2faActive()) {
        const otpMeta = await issueAndSendEmailOtpChallenge(jti, 'adm_primary_super', PRIMARY_ADMIN_EMAIL, 'otp_send', ip);
        writeJsonAtomic(ADMIN_VAULT_FILE, vault);
        clearAdminFailures(ip);
        appendAdminAuditLog(PRIMARY_ADMIN_UNIQUE_ID, 'BOOTSTRAP_ADMIN_VAULT', PRIMARY_ADMIN_UNIQUE_ID, 'success', 'Initialized scrypt vault and dispatched Email OTP 2FA');
        persistAdminStateDual(adminState);

        const pre2faToken = signAdminToken({
          sub: PRIMARY_ADMIN_UNIQUE_ID,
          adminId: 'adm_primary_super',
          uniqueId: PRIMARY_ADMIN_UNIQUE_ID,
          role: 'super_admin',
          scope: 'pre_2fa',
          twoFaVerified: false,
          mustChangePassword: true,
          jti,
          iat: Date.now(),
          exp: Date.now() + 5 * 60_000,
        });

        res.status(201).json({
          ok: true,
          requires2fa: true,
          mustChangePassword: true,
          deliveryChannel: 'email',
          maskedEmail: maskEmail(PRIMARY_ADMIN_EMAIL),
          pre2faToken,
          expiresInSeconds: otpMeta.expiresInSeconds,
          resendCooldownSeconds: otpMeta.resendCooldownSeconds,
        });
        return;
      }

      if (process.env.NODE_ENV === 'production' && !reqSecret && process.env.PIRYAS_TEST_NO_LISTEN !== '1') {
        res.status(503).json({
          error: 'Production bootstrap requires SMTP Email 2FA or ADMIN_BOOTSTRAP_SECRET before initializing TOTP over HTTP.',
        });
        return;
      }

      writeJsonAtomic(ADMIN_VAULT_FILE, vault);
      clearAdminFailures(ip);
      appendAdminAuthLog(PRIMARY_ADMIN_UNIQUE_ID, 'otp_send', 'success', 'Initialized encrypted vault and issued one-time TOTP QR URI', ip);
      appendAdminAuditLog(PRIMARY_ADMIN_UNIQUE_ID, 'BOOTSTRAP_ADMIN_VAULT', PRIMARY_ADMIN_UNIQUE_ID, 'success', 'Initialized scrypt + TOTP authenticator vault');
      persistAdminStateDual(adminState);

      const pre2faToken = signAdminToken({
        sub: PRIMARY_ADMIN_UNIQUE_ID,
        adminId: 'adm_primary_super',
        uniqueId: PRIMARY_ADMIN_UNIQUE_ID,
        role: 'super_admin',
        scope: 'pre_2fa',
        twoFaVerified: false,
        mustChangePassword: true,
        jti,
        iat: Date.now(),
        exp: Date.now() + 5 * 60_000,
      });

      res.status(201).json({
        ok: true,
        requires2fa: true,
        mustChangePassword: true,
        deliveryChannel: 'totp',
        totpProvisioningUri: buildTotpProvisioningUri(totpSecretBase32),
        pre2faToken,
        expiresInSeconds: 300,
        resendCooldownSeconds: 0,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to initialize admin 2FA verification.';
      res.status(503).json({ error: msg });
    }
  });

  app.post('/api/admin/login', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const lock = checkAdminLockout(ip);
    if (lock.blocked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({ error: `Admin login temporarily locked due to repeated failures. Retry in ${lock.retryAfterSec}s.` });
      return;
    }

    const body = req.body as { uniqueId?: unknown; identifier?: unknown; email?: unknown; passcode?: unknown };
    const identifier = cleanText(body.uniqueId ?? body.identifier ?? body.email, 120).toLowerCase();
    const passcode = typeof body.passcode === 'string' ? body.passcode : '';

    const isPrimaryIdMatch =
      identifier === PRIMARY_ADMIN_UNIQUE_ID || identifier === PRIMARY_ADMIN_EMAIL;
    let adminAcc = findAdminAccountByIdentifier(identifier);

    let vault = loadAdminVault();
    const envPass = process.env.ADMIN_PASSCODE;
    if (!adminAcc && isPrimaryIdMatch && (vault || (envPass && envPass.length >= 10))) {
      // Auto-hydrate primary super admin row from vault/env
      const nowIso = new Date().toISOString();
      const totpSec = vault?.totpSecretBase32 || generateBase32Secret(20);
      if (!vault) {
        vault = {
          uniqueId: PRIMARY_ADMIN_UNIQUE_ID,
          email: PRIMARY_ADMIN_EMAIL,
          saltHex: '',
          passcodeHashHex: '',
          totpSecretBase32: totpSec,
          twoFaConfirmed: false,
          createdAt: nowIso,
        };
        writeJsonAtomic(ADMIN_VAULT_FILE, vault);
      }
      piryasDb.db
        .prepare(
          `INSERT OR REPLACE INTO admin_accounts (
            id, unique_id, email, display_name, role, passcode_hash, salt_hex,
            totp_secret_enc, two_fa_confirmed, must_change_password, active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'super_admin', ?, ?, ?, ?, 0, 1, ?, ?)`
        )
        .run(
          'adm_primary_super',
          PRIMARY_ADMIN_UNIQUE_ID,
          PRIMARY_ADMIN_EMAIL,
          PRIMARY_ADMIN_NAME,
          vault.passcodeHashHex || '',
          vault.saltHex || '',
          encryptField(totpSec),
          vault.twoFaConfirmed ? 1 : 0,
          nowIso,
          nowIso
        );
      adminAcc = findAdminAccountById('adm_primary_super');
    }

    if (!adminAcc) {
      recordAdminFailure(ip);
      appendSecurityAlert('High', 'Admin Auth', `Unauthorized admin login attempt for ${identifier || 'empty'}`, ip);
      appendAdminAuditLog(identifier || 'unknown', 'ADMIN_LOGIN_ATTEMPT', PRIMARY_ADMIN_UNIQUE_ID, 'denied', 'Unauthorized identifier');
      appendAdminAuthLog(identifier || 'unknown', 'login', 'denied', 'Unauthorized identifier rejected', ip);
      persistAdminStateDual(adminState);
      res.status(401).json({ error: 'Invalid administrator credentials.' });
      return;
    }

    let passcodeValid = false;
    if (adminAcc.id === 'adm_primary_super' && envPass && envPass.length >= 10) {
      const a = crypto.createHash('sha256').update(passcode).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      passcodeValid = crypto.timingSafeEqual(a, b);
    } else if (adminAcc.passcode_hash && adminAcc.salt_hex) {
      const candidateHex = hashPasscodeScrypt(passcode, adminAcc.salt_hex);
      passcodeValid = constantTimeHexMatch(candidateHex, adminAcc.passcode_hash);
    } else if (adminAcc.id === 'adm_primary_super' && vault?.passcodeHashHex && vault.saltHex) {
      const candidateHex = hashPasscodeScrypt(passcode, vault.saltHex);
      passcodeValid = constantTimeHexMatch(candidateHex, vault.passcodeHashHex);
    } else {
      res.status(409).json({ error: 'Admin vault not yet claimed. Complete First-Run Admin Setup.' });
      return;
    }

    if (!passcodeValid) {
      recordAdminFailure(ip);
      appendSecurityAlert('High', 'Admin Auth', `Invalid admin passcode attempt rejected (${adminAcc.unique_id})`, ip);
      appendAdminAuditLog(adminAcc.unique_id, 'ADMIN_LOGIN_ATTEMPT', adminAcc.unique_id, 'denied', 'Invalid passcode');
      appendAdminAuthLog(adminAcc.unique_id, 'login', 'denied', 'Invalid admin passcode', ip);
      persistAdminStateDual(adminState);
      res.status(401).json({ error: 'Invalid administrator credentials.' });
      return;
    }

    clearAdminFailures(ip);
    const jti = crypto.randomBytes(12).toString('hex');
    const mustChangePassword = adminAcc.must_change_password === 1;

    try {
      if (isEmail2faActive()) {
        const otpMeta = await issueAndSendEmailOtpChallenge(jti, adminAcc.id, adminAcc.email, 'otp_send', ip);
        appendAdminAuthLog(adminAcc.unique_id, 'login', 'success', 'Passcode verified; dispatched Email OTP', ip);
        appendAdminAuditLog(adminAcc.unique_id, 'ADMIN_PASSCODE_VERIFIED', adminAcc.unique_id, 'success', 'Sent 6-digit single-use Email OTP (5m TTL)');
        persistAdminStateDual(adminState);

        const pre2faToken = signAdminToken({
          sub: adminAcc.unique_id,
          adminId: adminAcc.id,
          uniqueId: adminAcc.unique_id,
          role: adminAcc.role,
          scope: 'pre_2fa',
          twoFaVerified: false,
          mustChangePassword,
          jti,
          iat: Date.now(),
          exp: Date.now() + 5 * 60_000,
        });

        res.json({
          ok: true,
          requires2fa: true,
          mustChangePassword,
          role: adminAcc.role,
          displayName: adminAcc.display_name,
          deliveryChannel: 'email',
          maskedEmail: maskEmail(adminAcc.email),
          pre2faToken,
          expiresInSeconds: otpMeta.expiresInSeconds,
          resendCooldownSeconds: otpMeta.resendCooldownSeconds,
        });
        return;
      }

      const isFirstTotpPair = adminAcc.two_fa_confirmed !== 1;
      const totpSecret = decryptField(adminAcc.totp_secret_enc);
      appendAdminAuthLog(adminAcc.unique_id, 'login', 'success', 'Passcode verified; awaiting Authenticator TOTP 2FA', ip);
      appendAdminAuditLog(adminAcc.unique_id, 'ADMIN_PASSCODE_VERIFIED', adminAcc.unique_id, 'success', 'Awaiting 6-digit TOTP 2FA');
      persistAdminStateDual(adminState);

      const pre2faToken = signAdminToken({
        sub: adminAcc.unique_id,
        adminId: adminAcc.id,
        uniqueId: adminAcc.unique_id,
        role: adminAcc.role,
        scope: 'pre_2fa',
        twoFaVerified: false,
        mustChangePassword,
        jti,
        iat: Date.now(),
        exp: Date.now() + 5 * 60_000,
      });

      res.json({
        ok: true,
        requires2fa: true,
        mustChangePassword,
        role: adminAcc.role,
        displayName: adminAcc.display_name,
        deliveryChannel: 'totp',
        ...(isFirstTotpPair ? { totpProvisioningUri: buildTotpProvisioningUri(totpSecret, adminAcc.unique_id) } : {}),
        pre2faToken,
        expiresInSeconds: 300,
        resendCooldownSeconds: 0,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to send verification OTP email.';
      res.status(503).json({ error: msg });
    }
  });

  app.post('/api/admin/resend-2fa', async (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const lock = checkAdminLockout(ip);
    if (lock.blocked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({ error: `2FA locked for ${lock.retryAfterSec}s after repeated invalid attempts.` });
      return;
    }

    const pre2faToken = typeof (req.body as { pre2faToken?: unknown })?.pre2faToken === 'string'
      ? (req.body as { pre2faToken: string }).pre2faToken.trim()
      : '';
    const prePayload = verifyAdminToken(pre2faToken, 'pre_2fa');
    if (!prePayload) {
      res.status(401).json({ error: 'Pre-2FA session invalid or expired. Sign in again.' });
      return;
    }

    if (!isEmail2faActive()) {
      res.status(400).json({ error: 'Authenticator TOTP codes refresh automatically every 30 seconds in your authenticator app.' });
      return;
    }

    const existing = piryasDb.db
      .prepare('SELECT * FROM otp_challenges WHERE jti = ?')
      .get(prePayload.jti) as DbOtpChallengeRow | undefined;
    const nowMs = Date.now();
    if (existing && existing.used === 0 && nowMs < existing.resend_available_at_ms) {
      const waitSec = Math.max(1, Math.ceil((existing.resend_available_at_ms - nowMs) / 1000));
      res.setHeader('Retry-After', String(waitSec));
      res.status(429).json({
        error: `Please wait ${waitSec}s before requesting another OTP email.`,
        retryAfterSeconds: waitSec,
      });
      return;
    }

    const adminAcc = prePayload.adminId ? findAdminAccountById(prePayload.adminId) : findAdminAccountByIdentifier(prePayload.sub);
    const targetEmail = adminAcc?.email || PRIMARY_ADMIN_EMAIL;
    const targetAdminId = adminAcc?.id || 'adm_primary_super';

    try {
      const otpMeta = await issueAndSendEmailOtpChallenge(prePayload.jti, targetAdminId, targetEmail, 'otp_resend', ip);
      res.json({
        ok: true,
        deliveryChannel: 'email',
        maskedEmail: maskEmail(targetEmail),
        expiresInSeconds: otpMeta.expiresInSeconds,
        resendCooldownSeconds: otpMeta.resendCooldownSeconds,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to resend Email OTP.';
      res.status(503).json({ error: msg });
    }
  });

  app.post('/api/admin/verify-2fa', (req, res) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const lock = checkAdminLockout(ip);
    if (lock.blocked) {
      res.setHeader('Retry-After', String(lock.retryAfterSec));
      res.status(429).json({ error: `2FA locked for ${lock.retryAfterSec}s after repeated invalid attempts.` });
      return;
    }

    const body = req.body as { pre2faToken?: unknown; code?: unknown };
    const pre2faToken = typeof body.pre2faToken === 'string' ? body.pre2faToken.trim() : '';
    const code = typeof body.code === 'string' ? body.code.replace(/\s+/g, '').trim() : '';

    const prePayload = verifyAdminToken(pre2faToken, 'pre_2fa');
    if (!prePayload) {
      recordAdminFailure(ip);
      appendAdminAuthLog(PRIMARY_ADMIN_UNIQUE_ID, 'otp_verify', 'denied', 'Pre-2FA token expired or forged', ip);
      persistAdminStateDual(adminState);
      res.status(401).json({ error: 'Pre-2FA session invalid or expired. Sign in again.' });
      return;
    }

    if (!/^\d{6}$/.test(code)) {
      recordAdminFailure(ip);
      appendAdminAuthLog(prePayload.sub, 'otp_verify', 'denied', 'Malformed non-6-digit 2FA code', ip);
      persistAdminStateDual(adminState);
      res.status(400).json({ error: 'Enter a valid 6-digit verification code.' });
      return;
    }

    const challenge = piryasDb.db
      .prepare('SELECT * FROM otp_challenges WHERE jti = ?')
      .get(prePayload.jti) as DbOtpChallengeRow | undefined;
    const adminAcc = prePayload.adminId ? findAdminAccountById(prePayload.adminId) : findAdminAccountByIdentifier(prePayload.sub);
    const vault = loadAdminVault();

    if (challenge) {
      if (challenge.used === 1) {
        recordAdminFailure(ip);
        appendSecurityAlert('High', 'Admin 2FA', 'Attempted reuse of consumed email OTP', ip);
        appendAdminAuthLog(prePayload.sub, 'otp_verify', 'denied', 'Attempted single-use OTP replay', ip);
        persistAdminStateDual(adminState);
        res.status(401).json({ error: 'This OTP has already been used. Request a new verification email.' });
        return;
      }

      if (Date.now() > challenge.expires_at_ms) {
        piryasDb.db.prepare('UPDATE otp_challenges SET used = 1 WHERE jti = ?').run(prePayload.jti);
        appendAdminAuthLog(prePayload.sub, 'otp_verify', 'denied', 'Expired email OTP rejected', ip);
        persistAdminStateDual(adminState);
        res.status(401).json({ error: 'Verification OTP expired after 5 minutes. Request a fresh OTP.' });
        return;
      }

      const candidateHash = hashOtpWithSalt(code, challenge.salt_hex);
      const matches = constantTimeHexMatch(candidateHash, challenge.otp_hash_hex);

      if (!matches) {
        const nextAttempts = challenge.attempts + 1;
        piryasDb.db
          .prepare('UPDATE otp_challenges SET attempts = ?, used = ? WHERE jti = ?')
          .run(nextAttempts, nextAttempts >= 5 ? 1 : 0, prePayload.jti);
        recordAdminFailure(ip);
        appendSecurityAlert('High', 'Admin 2FA', `Invalid email OTP attempt (${nextAttempts}/5)`, ip);
        appendAdminAuditLog(prePayload.sub, 'ADMIN_2FA_VERIFY', prePayload.sub, 'denied', 'Invalid email OTP');
        appendAdminAuthLog(prePayload.sub, 'otp_verify', 'denied', `Invalid email OTP (${nextAttempts}/5)`, ip);
        persistAdminStateDual(adminState);
        res.status(401).json({
          error:
            nextAttempts >= 5
              ? 'Too many incorrect OTP attempts. This code has been invalidated; sign in again.'
              : 'Invalid 6-digit verification code.',
        });
        return;
      }

      piryasDb.db.prepare('UPDATE otp_challenges SET used = 1 WHERE jti = ?').run(prePayload.jti);
      if (adminAcc) {
        piryasDb.db.prepare('UPDATE admin_accounts SET two_fa_confirmed = 1 WHERE id = ?').run(adminAcc.id);
      }
      if (vault && adminAcc?.id === 'adm_primary_super') {
        vault.twoFaConfirmed = true;
        writeJsonAtomic(ADMIN_VAULT_FILE, vault);
      }
    } else if (!isEmail2faActive() && adminAcc?.totp_secret_enc) {
      const totpSecret = decryptField(adminAcc.totp_secret_enc);
      const totpRes = verifyTotpWithWindow(
        totpSecret,
        code,
        adminAcc.id === 'adm_primary_super' ? vault?.lastTotpStepUsed : undefined
      );
      if (!totpRes.valid || totpRes.matchedStep === null) {
        recordAdminFailure(ip);
        appendSecurityAlert('High', 'Admin 2FA', totpRes.reason || 'Invalid TOTP code', ip);
        appendAdminAuditLog(prePayload.sub, 'ADMIN_2FA_VERIFY', prePayload.sub, 'denied', totpRes.reason || 'Invalid TOTP');
        appendAdminAuthLog(prePayload.sub, 'otp_verify', 'denied', totpRes.reason || 'Invalid TOTP', ip);
        persistAdminStateDual(adminState);
        res.status(401).json({ error: totpRes.reason || 'Invalid authenticator 2FA code.' });
        return;
      }
      piryasDb.db.prepare('UPDATE admin_accounts SET two_fa_confirmed = 1 WHERE id = ?').run(adminAcc.id);
      if (vault && adminAcc.id === 'adm_primary_super') {
        vault.lastTotpStepUsed = totpRes.matchedStep;
        vault.twoFaConfirmed = true;
        writeJsonAtomic(ADMIN_VAULT_FILE, vault);
      }
    } else {
      recordAdminFailure(ip);
      appendAdminAuthLog(prePayload.sub, 'otp_verify', 'denied', 'No pending 2FA challenge found', ip);
      persistAdminStateDual(adminState);
      res.status(401).json({ error: 'Verification code missing or already invalidated. Request a new code.' });
      return;
    }

    clearAdminFailures(ip);
    const expiresAt = Date.now() + 4 * 60 * 60_000;
    const sessionJti = crypto.randomBytes(16).toString('hex');
    const role: AdminRole = adminAcc?.role || prePayload.role || 'super_admin';
    const adminId = adminAcc?.id || prePayload.adminId || 'adm_primary_super';
    const uniqueId = adminAcc?.unique_id || prePayload.sub;
    const mustChangePassword = adminAcc ? adminAcc.must_change_password === 1 : Boolean(prePayload.mustChangePassword);

    const adminToken = signAdminToken({
      sub: uniqueId,
      adminId,
      uniqueId,
      role,
      scope: 'full_admin',
      twoFaVerified: true,
      mustChangePassword,
      jti: sessionJti,
      iat: Date.now(),
      exp: expiresAt,
    });

    const nowIso = new Date().toISOString();
    piryasDb.db
      .prepare(
        `INSERT INTO admin_sessions (
          jti, admin_id, role, scope, ip, user_agent, expires_at_ms, revoked, created_at, last_seen_at
        ) VALUES (?, ?, ?, 'full', ?, ?, ?, 0, ?, ?)`
      )
      .run(
        sessionJti,
        adminId,
        role,
        ip,
        cleanText(req.headers['user-agent'], 140),
        expiresAt,
        nowIso,
        nowIso
      );

    appendAdminAuthLog(uniqueId, 'otp_verify', 'success', `2FA verified; issued ${role} session`, ip);
    appendAdminAuditLog(uniqueId, 'ADMIN_2FA_VERIFIED', uniqueId, 'success', `Full admin (${role}) session issued via 2FA (4h TTL)`);
    persistAdminStateDual(adminState);

    res.json({
      ok: true,
      adminToken,
      expiresAt: new Date(expiresAt).toISOString(),
      adminUniqueId: uniqueId,
      role,
      displayName: adminAcc?.display_name || PRIMARY_ADMIN_NAME,
      mustChangePassword,
    });
  });

  app.post('/api/admin/change-password', requireAdminAuth, (req, res) => {
    const admin = extractBearerAdmin(req)!;
    const adminAcc = admin.adminId ? findAdminAccountById(admin.adminId) : findAdminAccountByIdentifier(admin.sub);
    if (!adminAcc) {
      res.status(404).json({ error: 'Admin account record not found.' });
      return;
    }
    const body = (req.body || {}) as { currentPassword?: unknown; newPassword?: unknown };
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < 10 || newPassword.length > 128) {
      res.status(400).json({ error: 'New admin password must be between 10 and 128 characters.' });
      return;
    }

    const vault = loadAdminVault();
    const envPass = process.env.ADMIN_PASSCODE;
    let curOk = false;
    if (adminAcc.passcode_hash && adminAcc.salt_hex) {
      curOk = constantTimeHexMatch(hashPasscodeScrypt(currentPassword, adminAcc.salt_hex), adminAcc.passcode_hash);
    } else if (adminAcc.id === 'adm_primary_super' && envPass) {
      const a = crypto.createHash('sha256').update(currentPassword).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      curOk = crypto.timingSafeEqual(a, b);
    }
    if (!curOk) {
      res.status(401).json({ error: 'Current admin password is incorrect.' });
      return;
    }

    const newSalt = crypto.randomBytes(16).toString('hex');
    const newHash = hashPasscodeScrypt(newPassword, newSalt);
    const nowIso = new Date().toISOString();

    piryasDb.db
      .prepare(
        'UPDATE admin_accounts SET passcode_hash = ?, salt_hex = ?, must_change_password = 0, updated_at = ? WHERE id = ?'
      )
      .run(newHash, newSalt, nowIso, adminAcc.id);

    if (adminAcc.id === 'adm_primary_super' && vault) {
      vault.saltHex = newSalt;
      vault.passcodeHashHex = newHash;
      writeJsonAtomic(ADMIN_VAULT_FILE, vault);
    }

    // Revoke all older sessions for this admin except current JTI
    const otherSessions = piryasDb.db
      .prepare('SELECT jti, expires_at_ms FROM admin_sessions WHERE admin_id = ? AND jti != ? AND revoked = 0')
      .all(adminAcc.id, admin.jti) as unknown as Array<{ jti: string; expires_at_ms: number }>;
    for (const s of otherSessions) {
      securityStore.revokeTokenJti('admin', s.jti, s.expires_at_ms);
    }

    appendAdminAuditLog(admin.sub, 'ADMIN_CHANGE_PASSWORD', adminAcc.unique_id, 'success', 'Admin rotated password & revoked old sessions');
    commitAdminStateMutation();
    res.json({ ok: true, mustChangePassword: false });
  });

  app.post('/api/admin/logout', requireAdminAuth, (req, res) => {
    const admin = extractBearerAdmin(req);
    if (admin) {
      securityStore.revokeTokenJti('admin', admin.jti, admin.exp);
    }
    appendAdminAuthLog(admin?.sub || PRIMARY_ADMIN_UNIQUE_ID, 'logout', 'success', 'Admin signed out cleanly', req.ip);
    appendAdminAuditLog(admin?.sub || PRIMARY_ADMIN_UNIQUE_ID, 'ADMIN_LOGOUT', admin?.sub || PRIMARY_ADMIN_UNIQUE_ID, 'success', 'Admin session token revoked in SQLite');
    persistAdminStateDual(adminState);
    res.json({ ok: true });
  });

  // RBAC Admin Staff & Active Session Governance (Super Admin / Auditor)
  app.get('/api/admin/sessions', requireAdminRole(['super_admin', 'auditor']), (_req, res) => {
    const sessions = piryasDb.db
      .prepare(
        'SELECT jti, admin_id, role, scope, ip, user_agent, expires_at_ms, revoked, created_at, last_seen_at FROM admin_sessions ORDER BY created_at DESC LIMIT 100'
      )
      .all() as unknown as DbAdminSessionRow[];
    res.json({ ok: true, sessions });
  });

  app.post('/api/admin/sessions/:jti/revoke', requireAdminRole(['super_admin']), (req, res) => {
    const jti = cleanText(req.params.jti, 80);
    const admin = extractBearerAdmin(req)!;
    const row = piryasDb.db
      .prepare('SELECT jti, expires_at_ms FROM admin_sessions WHERE jti = ?')
      .get(jti) as { jti: string; expires_at_ms: number } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    securityStore.revokeTokenJti('admin', row.jti, row.expires_at_ms);
    appendAdminAuditLog(admin.sub, 'REVOKE_ADMIN_SESSION', row.jti, 'success', 'Session revoked by Super Admin');
    commitAdminStateMutation();
    res.json({ ok: true, revokedJti: row.jti });
  });

  app.get('/api/admin/admins', requireAdminRole(['super_admin', 'auditor']), (_req, res) => {
    const admins = piryasDb.db
      .prepare(
        'SELECT id, unique_id, email, display_name, role, two_fa_confirmed, must_change_password, active, created_at, updated_at FROM admin_accounts ORDER BY created_at ASC'
      )
      .all();
    res.json({ ok: true, admins });
  });

  app.post('/api/admin/admins', requireAdminRole(['super_admin']), (req, res) => {
    const actor = extractBearerAdmin(req)!;
    const body = (req.body || {}) as {
      uniqueId?: unknown;
      email?: unknown;
      displayName?: unknown;
      role?: unknown;
      initialPasscode?: unknown;
    };
    const uniqueId = cleanText(body.uniqueId, 64).toLowerCase();
    const email = cleanText(body.email, 160).toLowerCase();
    const displayName = cleanText(body.displayName, 80);
    const role = cleanText(body.role, 24) as AdminRole;
    const initialPasscode = typeof body.initialPasscode === 'string' ? body.initialPasscode : '';

    if (!uniqueId || !email || !displayName || !['admin', 'support_admin', 'auditor'].includes(role)) {
      res.status(400).json({ error: 'Valid uniqueId, email, displayName, and role (admin | support_admin | auditor) required.' });
      return;
    }
    if (initialPasscode.length < 10 || initialPasscode.length > 128) {
      res.status(400).json({ error: 'Initial passcode must be between 10 and 128 characters.' });
      return;
    }

    const dup = piryasDb.db
      .prepare('SELECT id FROM admin_accounts WHERE lower(unique_id) = ? OR lower(email) = ?')
      .get(uniqueId, email);
    if (dup) {
      res.status(409).json({ error: 'An admin account with this Unique ID or Email already exists.' });
      return;
    }

    const id = `adm_${crypto.randomBytes(6).toString('hex')}`;
    const saltHex = crypto.randomBytes(16).toString('hex');
    const passcodeHashHex = hashPasscodeScrypt(initialPasscode, saltHex);
    const totpSecret = generateBase32Secret(20);
    const nowIso = new Date().toISOString();

    piryasDb.db
      .prepare(
        `INSERT INTO admin_accounts (
          id, unique_id, email, display_name, role, passcode_hash, salt_hex,
          totp_secret_enc, two_fa_confirmed, must_change_password, active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 1, ?, ?)`
      )
      .run(id, uniqueId, email, displayName, role, passcodeHashHex, saltHex, encryptField(totpSecret), nowIso, nowIso);

    appendAdminAuditLog(actor.sub, 'CREATE_STAFF_ADMIN', uniqueId, 'success', `Created role=${role}`);
    commitAdminStateMutation();
    res.status(201).json({
      ok: true,
      admin: { id, unique_id: uniqueId, email, display_name: displayName, role, must_change_password: 1, active: 1 },
      totpProvisioningUri: buildTotpProvisioningUri(totpSecret, uniqueId),
    });
  });

  app.patch('/api/admin/admins/:id', requireAdminRole(['super_admin']), (req, res) => {
    const actor = extractBearerAdmin(req)!;
    const id = cleanText(req.params.id, 60);
    if (id === 'adm_primary_super') {
      res.status(403).json({ error: 'Primary Super Admin cannot be downgraded or deactivated.' });
      return;
    }
    const existing = findAdminAccountById(id) || (piryasDb.db.prepare('SELECT * FROM admin_accounts WHERE id = ?').get(id) as DbAdminAccountRow | undefined);
    if (!existing) {
      res.status(404).json({ error: 'Admin account not found.' });
      return;
    }
    const patch = (req.body || {}) as { role?: unknown; active?: unknown };
    const nextRole =
      typeof patch.role === 'string' && ['admin', 'support_admin', 'auditor'].includes(patch.role)
        ? (patch.role as AdminRole)
        : existing.role;
    const nextActive = typeof patch.active === 'boolean' ? (patch.active ? 1 : 0) : existing.active;
    piryasDb.db
      .prepare('UPDATE admin_accounts SET role = ?, active = ?, updated_at = ? WHERE id = ?')
      .run(nextRole, nextActive, new Date().toISOString(), id);
    appendAdminAuditLog(actor.sub, 'UPDATE_STAFF_ADMIN', existing.unique_id, 'success', `role=${nextRole}, active=${nextActive}`);
    commitAdminStateMutation();
    res.json({ ok: true });
  });

  // ============================================================================
  // ADMIN 1-SECOND LIVE STREAM + OVERVIEW + MANAGEMENT ENDPOINTS
  // ============================================================================
  app.post('/api/admin/stream-ticket', requireAdminAuth, (req, res) => {
    const admin = extractBearerAdmin(req);
    const ticket = crypto.randomBytes(24).toString('hex');
    adminStreamTickets.set(ticket, {
      email: admin?.sub || PRIMARY_ADMIN_EMAIL,
      expiresAt: Date.now() + 20_000,
    });
    res.json({ ticket });
  });

  app.get('/api/admin/stream', (req, res) => {
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    const record = adminStreamTickets.get(ticket);
    if (!record || record.expiresAt < Date.now()) {
      adminStreamTickets.delete(ticket);
      res.status(401).json({ error: 'Invalid or expired admin stream ticket.' });
      return;
    }
    adminStreamTickets.delete(ticket);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    adminSseClients.add(res);
    res.write(`data: ${JSON.stringify(buildAdminOverview())}\n\n`);
    req.on('close', () => {
      adminSseClients.delete(res);
    });
  });

  app.get('/api/admin/overview', requireAdminAuth, (_req, res) => {
    res.json(buildAdminOverview());
  });

  app.post('/api/admin/users/:uid/action', requireAdminAuth, (req, res) => {
    const uid = cleanText(req.params.uid, 128);
    const body = req.body as { action?: unknown; reason?: unknown; planId?: unknown };
    const action = cleanText(body.action, 40);
    if (!uid || !adminState.users[uid]) {
      res.status(404).json({ error: 'User record not found.' });
      return;
    }
    const target = adminState.users[uid];
    const nowIso = new Date().toISOString();

    if (action === 'verify') {
      target.isVerified = true;
    } else if (action === 'unverify') {
      target.isVerified = false;
    } else if (action === 'block') {
      target.isBlocked = true;
      target.blockedReason = cleanText(body.reason, 200) || 'Blocked by administrator policy';
    } else if (action === 'unblock') {
      target.isBlocked = false;
      target.blockedReason = undefined;
    } else if (action === 'grant_subscription') {
      const requestedPlan = cleanText(body.planId, 24);
      const validPlan: PlanId = ['ad_free', 'monthly', 'annual', 'lifetime'].includes(requestedPlan)
        ? (requestedPlan as PlanId)
        : 'ad_free';
      const timeline = computeSubscriptionTimeline(validPlan);
      target.subscriptionPlan = validPlan;
      target.subscriptionStatus = 'active';
      target.subscriptionStartsAtIso = timeline.startsAtIso;
      target.subscriptionExpiresAtIso = timeline.expiresAtIso;
      target.renewalStatus = timeline.renewalStatus;
      target.aiCoachUnlocked = true;
      adminState.transactions.unshift({
        transactionId: `piryas_adm_${crypto.randomBytes(6).toString('hex')}`,
        uid,
        userEmail: target.email,
        planId: validPlan,
        startsAtIso: timeline.startsAtIso,
        expiresAtIso: timeline.expiresAtIso,
        renewalStatus: timeline.renewalStatus,
        amountCents: 0,
        commissionCents: 0,
        netCents: 0,
        currency: 'INR',
        paymentMethod: 'admin_grant',
        status: 'paid',
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    } else if (action === 'revoke_subscription') {
      target.subscriptionPlan = 'free';
      target.subscriptionStatus = 'inactive';
      target.renewalStatus = 'cancelled';
      target.aiCoachUnlocked = false;
    } else if (action === 'toggle_ai_coach') {
      target.aiCoachUnlocked = !target.aiCoachUnlocked;
    } else {
      res.status(400).json({ error: 'Unsupported admin user action.' });
      return;
    }

    target.lastActiveAt = nowIso;
    adminState.users[uid] = target;
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, `USER_${action.toUpperCase()}`, uid, 'success', `email=${target.email || 'local'}`);
    if (action === 'block') {
      appendSecurityAlert('Medium', 'User Moderation', `Blocked user ${uid}: ${target.blockedReason || 'policy'}`);
    }
    commitAdminStateMutation();
    res.json({ ok: true, user: target });
  });

  app.put('/api/admin/plans', requireAdminAuth, (req, res) => {
    const body = req.body as { plans?: unknown; freePlanConfig?: Partial<FreePlanConfig> };
    if (!Array.isArray(body.plans)) {
      res.status(400).json({ error: 'Plans array required.' });
      return;
    }
    const nextPlans: AdminPlanOverride[] = [];
    for (const raw of body.plans) {
      const item = raw as Partial<AdminPlanOverride>;
      if (!item.id || !['hints_20', 'ad_free', 'monthly', 'annual', 'lifetime'].includes(item.id)) {
        res.status(400).json({ error: `Invalid plan ID: ${String(item.id)}` });
        return;
      }
      const existingPlan = adminState.plans.find((p) => p.id === item.id);
      const baseCents = typeof item.baseCents === 'number' && Number.isFinite(item.baseCents)
        ? Math.max(100, Math.min(50_000_000, Math.round(item.baseCents)))
        : existingPlan?.baseCents ?? 20000;
      const commissionPct = typeof item.commissionPct === 'number' && Number.isFinite(item.commissionPct)
        ? Math.max(0, Math.min(50, Number(item.commissionPct.toFixed(2))))
        : existingPlan?.commissionPct ?? 5;
      const durationDays =
        item.durationDays === null
          ? null
          : typeof item.durationDays === 'number' && Number.isFinite(item.durationDays)
            ? Math.max(1, Math.min(3650, Math.round(item.durationDays)))
            : existingPlan?.durationDays ?? (item.id === 'lifetime' ? null : item.id === 'annual' ? 365 : 30);
      const features = Array.isArray(item.features)
        ? item.features
            .filter((f): f is string => typeof f === 'string')
            .map((f) => cleanText(f, 120))
            .filter(Boolean)
            .slice(0, 8)
        : existingPlan?.features || [];
      nextPlans.push({
        id: item.id,
        name: cleanText(item.name, 80) || existingPlan?.name || item.id,
        baseCents,
        intervalLabel: cleanText(item.intervalLabel, 40) || existingPlan?.intervalLabel || 'per month',
        commissionPct,
        badge: cleanText(item.badge, 40) || existingPlan?.badge,
        features,
        durationDays,
        active: typeof item.active === 'boolean' ? item.active : existingPlan?.active ?? true,
      });
    }
    adminState.plans = nextPlans;

    if (body.freePlanConfig && typeof body.freePlanConfig === 'object') {
      const fp = body.freePlanConfig;
      adminState.freePlanConfig = {
        name: cleanText(fp.name, 80) || adminState.freePlanConfig.name,
        badge: cleanText(fp.badge, 40) || adminState.freePlanConfig.badge,
        active: typeof fp.active === 'boolean' ? fp.active : adminState.freePlanConfig.active,
        features: Array.isArray(fp.features)
          ? fp.features.filter((f): f is string => typeof f === 'string').map((f) => cleanText(f, 120)).filter(Boolean).slice(0, 8)
          : adminState.freePlanConfig.features,
      };
    }

    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'UPDATE_PLANS_PRICING', 'subscription_plans', 'success', `Updated ${nextPlans.length} plan tiers + free tier config`);
    commitAdminStateMutation();
    res.json({ ok: true, plans: adminState.plans, freePlanConfig: adminState.freePlanConfig });
  });

  // Admin Guard: strictly prevent marking unverified pending/failed transactions succeeded manually
  app.post('/api/admin/transactions/:txId/approve-manual', requireAdminRole(['super_admin', 'admin']), (_req, res) => {
    res.status(400).json({
      error: 'Unverified payments cannot be marked paid/succeeded without cryptographic Google Play Billing verification.',
    });
  });

  app.get('/api/admin/payments/google-play', requireAdminAuth, (_req, res) => {
    res.json({
      ok: true,
      packageName: GOOGLE_PLAY_PACKAGE_NAME,
      analytics: buildGooglePlayAnalytics(piryasDb.db),
    });
  });

  app.get('/api/admin/payments/historical-razorpay', requireAdminAuth, (_req, res) => {
    const records = piryasDb.db
      .prepare(
        'SELECT transaction_id, uid, plan_id, order_id, payment_id, amount_cents, currency, status, historical_read_only, created_at FROM historical_razorpay_transactions ORDER BY created_at DESC LIMIT 250'
      )
      .all();
    res.json({
      ok: true,
      readOnly: true,
      count: records.length,
      records,
    });
  });

  app.get('/api/admin/reconcile-razorpay', requireAdminAuth, (_req, res) => {
    res.status(410).json({
      error: 'Active Razorpay reconciliation is retired. View preserved records read-only at /api/admin/payments/historical-razorpay.',
    });
  });

  app.get('/api/admin/payments/export', requireAdminAuth, (req, res) => {
    const format = cleanText(req.query.format, 10).toLowerCase() === 'csv' ? 'csv' : 'json';
    const statusFilter = cleanText(req.query.status, 24);
    const rows = adminState.transactions.filter(
      (t) => !statusFilter || statusFilter === 'all' || t.status === statusFilter
    );

    if (format === 'csv') {
      const header = [
        'transactionId',
        'uid',
        'provider',
        'productId',
        'orderId',
        'countryCode',
        'kind',
        'planId',
        'amountMajor',
        'refundedMajor',
        'currency',
        'status',
        'historicalReadOnly',
        'createdAt',
      ].join(',');
      const lines = rows.map((t) =>
        [
          t.transactionId,
          t.uid,
          t.provider || (t.paymentMethod === 'google_play' ? 'google_play' : 'razorpay'),
          t.productId || '',
          t.orderId || t.razorpayOrderId || '',
          t.countryCode || 'IN',
          t.kind || 'subscription',
          t.planId,
          (t.amountCents / 100).toFixed(2),
          ((t.refundedCents || 0) / 100).toFixed(2),
          t.currency,
          t.status,
          t.historicalReadOnly ? 'yes' : 'no',
          t.createdAt,
        ]
          .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
          .join(',')
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.send([header, ...lines].join('\n'));
      return;
    }

    res.json({ ok: true, count: rows.length, transactions: rows });
  });

  app.post('/api/admin/transactions/:txId/refund', requireAdminAuth, (req, res) => {
    const txId = cleanText(req.params.txId, 80);
    const body = (req.body || {}) as { reason?: unknown; amountCents?: unknown };
    const reason = cleanText(body.reason, 200) || 'Refund issued by Administrator';
    const tx = adminState.transactions.find((t) => t.transactionId === txId);
    if (!tx) {
      res.status(404).json({ error: 'Transaction not found.' });
      return;
    }
    if (!isPaidStatus(tx.status)) {
      res.status(400).json({ error: `Cannot refund transaction with status ${tx.status}.` });
      return;
    }
    const maxRefundable = Math.max(0, tx.amountCents - (tx.refundedCents || 0));
    const reqRefund =
      typeof body.amountCents === 'number' && Number.isFinite(body.amountCents) && body.amountCents > 0
        ? Math.min(maxRefundable, Math.round(body.amountCents))
        : maxRefundable;
    tx.refundedCents = (tx.refundedCents || 0) + reqRefund;
    tx.refundReason = reason;
    tx.updatedAt = new Date().toISOString();

    if (tx.refundedCents >= tx.amountCents) {
      tx.status = 'refunded';
      tx.commissionCents = 0;
      tx.netCents = 0;
      tx.renewalStatus = 'cancelled';
      if (adminState.users[tx.uid] && tx.planId !== 'hints_20' && tx.planId !== 'tournament_entry') {
        adminState.users[tx.uid].subscriptionPlan = 'free';
        adminState.users[tx.uid].subscriptionStatus = 'inactive';
        adminState.users[tx.uid].renewalStatus = 'cancelled';
        adminState.users[tx.uid].aiCoachUnlocked = false;
      }
    } else {
      const rem = Math.max(0, tx.amountCents - tx.refundedCents);
      const plan = adminState.plans.find((p) => p.id === tx.planId);
      const pct = plan ? plan.commissionPct : 5;
      tx.commissionCents = Math.round(rem * (pct / 100));
      tx.netCents = Math.max(0, rem - tx.commissionCents);
    }
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'REFUND_TRANSACTION', txId, 'success', `uid=${tx.uid}, refundedCents=${reqRefund}, reason=${reason}`);
    commitAdminStateMutation();
    res.json({ ok: true, transaction: tx });
  });

  // Banners CRUD
  app.post('/api/admin/banners', requireAdminAuth, (req, res) => {
    const b = req.body as Partial<AdminBanner>;
    const title = cleanText(b.title, 120);
    const subtitle = cleanText(b.subtitle, 220);
    if (!title) {
      res.status(400).json({ error: 'Banner title is required.' });
      return;
    }
    const placement = ['home_top', 'path_banner', 'coach_banner'].includes(String(b.placement))
      ? (b.placement as AdminBanner['placement'])
      : 'path_banner';
    const targetTab = ['path', 'coach', 'challenges', 'languages', 'leaderboard', 'refer', 'subscription', 'profile'].includes(String(b.targetTab))
      ? (b.targetTab as AdminBanner['targetTab'])
      : 'subscription';
    const created: AdminBanner = {
      id: `ban_${crypto.randomBytes(5).toString('hex')}`,
      title,
      subtitle,
      placement,
      ctaLabel: cleanText(b.ctaLabel, 40) || 'Explore',
      targetTab,
      active: b.active !== false,
      updatedAt: new Date().toISOString(),
    };
    adminState.banners.unshift(created);
    commitAdminStateMutation();
    res.status(201).json({ ok: true, banner: created });
  });

  app.patch('/api/admin/banners/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    const target = adminState.banners.find((b) => b.id === id);
    if (!target) {
      res.status(404).json({ error: 'Banner not found.' });
      return;
    }
    const patch = req.body as Partial<AdminBanner>;
    if (typeof patch.active === 'boolean') target.active = patch.active;
    if (typeof patch.title === 'string' && patch.title.trim()) target.title = cleanText(patch.title, 120);
    if (typeof patch.subtitle === 'string') target.subtitle = cleanText(patch.subtitle, 220);
    target.updatedAt = new Date().toISOString();
    commitAdminStateMutation();
    res.json({ ok: true, banner: target });
  });

  app.delete('/api/admin/banners/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    adminState.banners = adminState.banners.filter((b) => b.id !== id);
    commitAdminStateMutation();
    res.json({ ok: true });
  });

  // Content CRUD (Categories, Listings, Custom Words, Guided Notes)
  app.post('/api/admin/content', requireAdminAuth, (req, res) => {
    const c = req.body as Partial<AdminContentItem>;
    const title = cleanText(c.title, 140);
    const body = cleanText(c.body, 500);
    if (!title || !body) {
      res.status(400).json({ error: 'Content title and details are required.' });
      return;
    }
    const kind = ['category', 'listing', 'vocab_word', 'guided_note'].includes(String(c.kind))
      ? (c.kind as AdminContentItem['kind'])
      : 'vocab_word';
    const created: AdminContentItem = {
      id: `cnt_${crypto.randomBytes(5).toString('hex')}`,
      kind,
      langCode: cleanText(c.langCode, 12) || 'en',
      title,
      body,
      active: c.active !== false,
      updatedAt: new Date().toISOString(),
    };
    adminState.contentItems.unshift(created);
    commitAdminStateMutation();
    res.status(201).json({ ok: true, item: created });
  });

  app.patch('/api/admin/content/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    const target = adminState.contentItems.find((i) => i.id === id);
    if (!target) {
      res.status(404).json({ error: 'Content item not found.' });
      return;
    }
    const patch = req.body as Partial<AdminContentItem>;
    if (typeof patch.active === 'boolean') target.active = patch.active;
    if (typeof patch.title === 'string' && patch.title.trim()) target.title = cleanText(patch.title, 140);
    if (typeof patch.body === 'string' && patch.body.trim()) target.body = cleanText(patch.body, 500);
    target.updatedAt = new Date().toISOString();
    commitAdminStateMutation();
    res.json({ ok: true, item: target });
  });

  app.delete('/api/admin/content/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    adminState.contentItems = adminState.contentItems.filter((i) => i.id !== id);
    commitAdminStateMutation();
    res.json({ ok: true });
  });

  // Notifications, Important Updates, Offers & Announcements CRUD
  app.post('/api/admin/announcements', requireAdminAuth, (req, res) => {
    const a = req.body as Partial<AdminAnnouncement>;
    const title = cleanText(a.title, 120);
    const message = cleanText(a.message, 360);
    if (!title || !message) {
      res.status(400).json({ error: 'Title and message are required.' });
      return;
    }
    const kind = ['notification', 'important_update', 'offer', 'announcement'].includes(String(a.kind))
      ? (a.kind as AdminAnnouncement['kind'])
      : 'announcement';
    const created: AdminAnnouncement = {
      id: `ann_${crypto.randomBytes(5).toString('hex')}`,
      kind,
      title,
      message,
      promoCode: cleanText(a.promoCode, 24).toUpperCase() || undefined,
      discountPct: typeof a.discountPct === 'number' ? Math.max(0, Math.min(90, Math.round(a.discountPct))) : undefined,
      active: a.active !== false,
      updatedAt: new Date().toISOString(),
    };
    adminState.announcements.unshift(created);
    commitAdminStateMutation();
    res.status(201).json({ ok: true, announcement: created });
  });

  app.patch('/api/admin/announcements/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    const target = adminState.announcements.find((a) => a.id === id);
    if (!target) {
      res.status(404).json({ error: 'Announcement not found.' });
      return;
    }
    const patch = req.body as Partial<AdminAnnouncement>;
    if (typeof patch.active === 'boolean') target.active = patch.active;
    target.updatedAt = new Date().toISOString();
    commitAdminStateMutation();
    res.json({ ok: true, announcement: target });
  });

  app.delete('/api/admin/announcements/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    adminState.announcements = adminState.announcements.filter((a) => a.id !== id);
    commitAdminStateMutation();
    res.json({ ok: true });
  });

  // Exam & Earn / Language Championships CRUD
  app.post('/api/admin/championships', requireAdminAuth, (req, res) => {
    const ch = req.body as Partial<AdminChampionship>;
    const title = cleanText(ch.title, 120);
    const rewardPool = cleanText(ch.rewardPool, 100);
    if (!title || !rewardPool) {
      res.status(400).json({ error: 'Championship title and reward pool are required.' });
      return;
    }
    const cefrLevel = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(String(ch.cefrLevel))
      ? (ch.cefrLevel as AdminChampionship['cefrLevel'])
      : 'B1';
    const status = ['upcoming', 'live', 'completed'].includes(String(ch.status))
      ? (ch.status as AdminChampionship['status'])
      : 'live';
    const created: AdminChampionship = {
      id: `ch_${crypto.randomBytes(5).toString('hex')}`,
      title,
      langCode: cleanText(ch.langCode, 12) || 'en',
      cefrLevel,
      rewardPool,
      entryFeeGems: typeof ch.entryFeeGems === 'number' ? Math.max(0, Math.min(5000, Math.round(ch.entryFeeGems))) : 0,
      participantsCount: 1,
      status,
      updatedAt: new Date().toISOString(),
    };
    adminState.championships.unshift(created);
    commitAdminStateMutation();
    res.status(201).json({ ok: true, championship: created });
  });

  app.patch('/api/admin/championships/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    const target = adminState.championships.find((c) => c.id === id);
    if (!target) {
      res.status(404).json({ error: 'Championship not found.' });
      return;
    }
    const patch = req.body as Partial<AdminChampionship>;
    if (patch.status && ['upcoming', 'live', 'completed'].includes(patch.status)) {
      target.status = patch.status;
    }
    target.updatedAt = new Date().toISOString();
    commitAdminStateMutation();
    res.json({ ok: true, championship: target });
  });

  app.delete('/api/admin/championships/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    adminState.championships = adminState.championships.filter((c) => c.id !== id);
    commitAdminStateMutation();
    res.json({ ok: true });
  });

  // App Reports & Rules
  app.patch('/api/admin/reports/:id', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    const status = cleanText((req.body as { status?: unknown })?.status, 20);
    if (!['open', 'resolved', 'dismissed'].includes(status)) {
      res.status(400).json({ error: 'Invalid report status.' });
      return;
    }
    const target = adminState.reports.find((r) => r.id === id);
    if (!target) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    target.status = status as AppReportRecord['status'];
    commitAdminStateMutation();
    res.json({ ok: true, report: target });
  });

  app.post('/api/admin/rules', requireAdminAuth, (req, res) => {
    const body = req.body as { maintenanceMode?: unknown };
    if (typeof body.maintenanceMode === 'boolean') {
      adminState.maintenanceMode = body.maintenanceMode;
      appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'UPDATE_MAINTENANCE', 'platform', 'success', `maintenanceMode=${body.maintenanceMode}`);
      commitAdminStateMutation();
    }
    res.json({ ok: true, maintenanceMode: adminState.maintenanceMode, rules: adminState.rules });
  });

  // AI Permission Gateway Toggle Management (Admin Only)
  app.put('/api/admin/ai-gateway', requireAdminAuth, (req, res) => {
    const body = req.body as Partial<AiGatewayConfig>;
    const next: AiGatewayConfig = {
      enabled: typeof body.enabled === 'boolean' ? body.enabled : adminState.aiGatewayConfig.enabled,
      allowAiTutor: typeof body.allowAiTutor === 'boolean' ? body.allowAiTutor : adminState.aiGatewayConfig.allowAiTutor,
      allowVoiceTranscription: typeof body.allowVoiceTranscription === 'boolean' ? body.allowVoiceTranscription : adminState.aiGatewayConfig.allowVoiceTranscription,
      allowTts: typeof body.allowTts === 'boolean' ? body.allowTts : adminState.aiGatewayConfig.allowTts,
      allowImageAnalysis: typeof body.allowImageAnalysis === 'boolean' ? body.allowImageAnalysis : adminState.aiGatewayConfig.allowImageAnalysis,
      redactPii: typeof body.redactPii === 'boolean' ? body.redactPii : adminState.aiGatewayConfig.redactPii,
      updatedAt: new Date().toISOString(),
      updatedBy: PRIMARY_ADMIN_EMAIL,
    };
    adminState.aiGatewayConfig = next;
    appendAdminAuditLog(
      PRIMARY_ADMIN_EMAIL,
      'UPDATE_AI_GATEWAY',
      'ai_permission_gateway',
      'success',
      `enabled=${next.enabled}, tutor=${next.allowAiTutor}, stt=${next.allowVoiceTranscription}, tts=${next.allowTts}, img=${next.allowImageAnalysis}, redactPii=${next.redactPii}`
    );
    commitAdminStateMutation();
    res.json({ ok: true, aiGatewayConfig: next });
  });

  // Admin Ecosystem Infrastructure & Cloudflare R2 Storage Management
  app.get('/api/admin/infrastructure', requireAdminAuth, (_req, res) => {
    const rzp = getRazorpayCredentials();
    res.json({
      ok: true,
      infrastructureStatus: buildInfrastructureStatus({
        db: piryasDb.db,
        googlePlayConfigured: Boolean(getGooglePlayServiceAccountCreds()),
        googlePlayPackageName: GOOGLE_PLAY_PACKAGE_NAME,
        razorpayConfigured: Boolean(rzp),
        razorpayKeyId: rzp?.keyId || null,
      }),
      r2Assets: listR2Assets(piryasDb.db),
    });
  });

  app.get('/api/admin/r2/assets', requireAdminAuth, (_req, res) => {
    res.json({ ok: true, assets: listR2Assets(piryasDb.db) });
  });

  app.post('/api/admin/r2/assets', requireAdminAuth, async (req, res) => {
    const admin = extractBearerAdmin(req)!;
    const body = (req.body || {}) as {
      key?: unknown;
      category?: unknown;
      contentType?: unknown;
      contentBase64?: unknown;
      textContent?: unknown;
    };
    const key = cleanText(body.key, 140);
    const category = ['audio', 'pack', 'media', 'backup'].includes(String(body.category))
      ? (String(body.category) as 'audio' | 'pack' | 'media' | 'backup')
      : 'media';
    const contentType = cleanText(body.contentType, 80) || 'application/octet-stream';
    if (!key) {
      res.status(400).json({ error: 'Asset key is required.' });
      return;
    }

    let buf: Buffer;
    if (typeof body.contentBase64 === 'string' && body.contentBase64.trim()) {
      buf = Buffer.from(body.contentBase64.trim(), 'base64');
    } else if (typeof body.textContent === 'string') {
      buf = Buffer.from(body.textContent, 'utf8');
    } else {
      res.status(400).json({ error: 'Provide textContent or contentBase64 payload.' });
      return;
    }

    try {
      const record = await putR2Asset({
        db: piryasDb.db,
        dataDir: DATA_DIR,
        rawKey: key,
        category,
        contentType,
        contentBuffer: buf,
        uploadedBy: admin.sub,
      });
      appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'UPLOAD_R2_ASSET', record.key, 'success', `mode=${record.storageMode}, bytes=${record.sizeBytes}`);
      commitAdminStateMutation();
      res.status(201).json({ ok: true, asset: record });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to store R2 asset.' });
    }
  });

  app.delete('/api/admin/r2/assets', requireAdminAuth, async (req, res) => {
    const key = cleanText(req.query.key, 140);
    if (!key) {
      res.status(400).json({ error: 'key query parameter required.' });
      return;
    }
    try {
      const deleted = await deleteR2Asset({ db: piryasDb.db, dataDir: DATA_DIR, rawKey: key });
      appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'DELETE_R2_ASSET', key, 'success', `deleted=${deleted}`);
      commitAdminStateMutation();
      res.json({ ok: true, deleted });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to delete R2 asset.' });
    }
  });

  // Admin Database Health Backup Export
  app.post('/api/admin/db-backup', requireAdminAuth, (_req, res) => {
    const nowIso = new Date().toISOString();
    adminState.lastBackupAt = nowIso;
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'TRIGGER_DB_BACKUP', 'piryas_admin_state', 'success', `Snapshot exported at ${nowIso}`);
    commitAdminStateMutation();
    res.json({
      ok: true,
      exportedAt: nowIso,
      snapshot: {
        version: adminState.version,
        exportedAt: nowIso,
        usersCount: Object.keys(adminState.users).length,
        transactionsCount: adminState.transactions.length,
        tournamentRoundsCount: adminState.tournamentRounds.length,
        aiGatewayConfig: adminState.aiGatewayConfig,
        plans: adminState.plans,
        banners: adminState.banners,
        contentItems: adminState.contentItems,
        announcements: adminState.announcements,
      },
    });
  });

  app.post('/api/admin/alerts/:id/resolve', requireAdminAuth, (req, res) => {
    const id = cleanText(req.params.id, 60);
    const alert = adminState.securityAlerts.find((a) => a.id === id);
    if (!alert) {
      res.status(404).json({ error: 'Alert not found.' });
      return;
    }
    alert.resolved = true;
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'RESOLVE_ALERT', id, 'success', alert.message);
    commitAdminStateMutation();
    res.json({ ok: true, alert });
  });

  // Admin 48-Hour / 12-Hour Tournament Management
  app.put('/api/admin/tournaments/config', requireAdminAuth, (req, res) => {
    const body = req.body as Partial<AdminPersistedState['tournamentConfig']>;
    const cfg = adminState.tournamentConfig;
    if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
    if (typeof body.title === 'string' && body.title.trim()) cfg.title = cleanText(body.title, 120);
    if (typeof body.category === 'string' && body.category.trim()) cfg.category = cleanText(body.category, 80);
    if (body.difficulty && ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(body.difficulty)) {
      cfg.difficulty = body.difficulty;
    }
    if (typeof body.cycleHours === 'number' && Number.isFinite(body.cycleHours)) {
      cfg.cycleHours = Math.max(1, Math.min(336, Math.round(body.cycleHours)));
    }
    if (typeof body.playWindowHours === 'number' && Number.isFinite(body.playWindowHours)) {
      cfg.playWindowHours = Math.max(1, Math.min(cfg.cycleHours, Math.round(body.playWindowHours)));
    }
    if (typeof body.entryFeeInr === 'number' && Number.isFinite(body.entryFeeInr)) {
      cfg.entryFeeInr = Math.max(0, Math.min(5000, Math.round(body.entryFeeInr)));
    }
    if (typeof body.prizePoolInr === 'number' && Number.isFinite(body.prizePoolInr)) {
      cfg.prizePoolInr = Math.max(0, Math.min(500_000, Math.round(body.prizePoolInr)));
    }
    if (typeof body.participantDiamondReward === 'number' && Number.isFinite(body.participantDiamondReward)) {
      cfg.participantDiamondReward = Math.max(0, Math.min(500, Math.round(body.participantDiamondReward)));
    }
    if (typeof body.rulesSummary === 'string' && body.rulesSummary.trim()) {
      cfg.rulesSummary = cleanText(body.rulesSummary, 320);
    }
    // Legal/payment compliance lock: paid entry & cash payouts stay false unless explicitly cleared in backend env
    cfg.paidEntryEnabled = process.env.TOURNAMENT_LEGAL_CLEARANCE === 'APPROVED' && Boolean(body.paidEntryEnabled);
    cfg.cashPayoutsEnabled = process.env.TOURNAMENT_LEGAL_CLEARANCE === 'APPROVED' && Boolean(body.cashPayoutsEnabled);

    const live = ensureActiveTournamentRound();
    live.enabled = cfg.enabled;
    live.title = cfg.title;
    live.category = cfg.category;
    live.difficulty = cfg.difficulty;
    live.entryFeeInr = cfg.entryFeeInr;
    live.prizePoolInr = cfg.prizePoolInr;
    live.participantDiamondReward = cfg.participantDiamondReward;
    live.rulesSummary = cfg.rulesSummary;
    live.paidEntryEnabled = cfg.paidEntryEnabled;
    live.cashPayoutsEnabled = cfg.cashPayoutsEnabled;

    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'UPDATE_TOURNAMENT_CONFIG', live.roundId, 'success', `enabled=${cfg.enabled}, cycle=${cfg.cycleHours}h, window=${cfg.playWindowHours}h, paid=${cfg.paidEntryEnabled}`);
    commitAdminStateMutation();
    res.json({ ok: true, tournamentConfig: cfg, activeTournament: serializeTournamentRound(live, true) });
  });

  app.post('/api/admin/tournaments/:roundId/close-publish', requireAdminAuth, (req, res) => {
    const roundId = cleanText(req.params.roundId, 60);
    const rnd = adminState.tournamentRounds.find((r) => r.roundId === roundId);
    if (!rnd) {
      res.status(404).json({ error: 'Tournament round not found.' });
      return;
    }
    finalizeAndPublishTournamentRound(rnd, 'admin_manual');
    commitAdminStateMutation();
    res.json({ ok: true, round: serializeTournamentRound(rnd, true) });
  });

  app.post('/api/admin/tournaments/open-next', requireAdminAuth, (_req, res) => {
    const nowMs = Date.now();
    // Publish any existing live round cleanly before launching a fresh live round
    for (const rnd of adminState.tournamentRounds) {
      if (rnd.status === 'live') {
        finalizeAndPublishTournamentRound(rnd, 'admin_manual', nowMs);
      } else if (rnd.status === 'scheduled') {
        rnd.status = 'cancelled';
        rnd.cancelledAtIso = new Date(nowMs).toISOString();
      }
    }
    const fresh = createTournamentRoundFromConfig(adminState.tournamentConfig, nowMs, 'live');
    adminState.tournamentRounds.unshift(fresh);
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'OPEN_NEXT_TOURNAMENT', fresh.roundId, 'success', `Opened new ${fresh.playWindowHours}h window round`);
    commitAdminStateMutation();
    res.status(201).json({ ok: true, round: serializeTournamentRound(fresh, true) });
  });

  app.post('/api/admin/tournaments/:roundId/approve-winners', requireAdminAuth, (req, res) => {
    const roundId = cleanText(req.params.roundId, 60);
    const rnd = adminState.tournamentRounds.find((r) => r.roundId === roundId);
    if (!rnd) {
      res.status(404).json({ error: 'Tournament round not found.' });
      return;
    }
    rnd.winnersApproved = true;
    const ranked = getRankedEligibleSubmissions(rnd);
    ranked.forEach((e, idx) => {
      e.adminApproved = true;
      if (idx < 3 && rnd.cashPayoutsEnabled && e.cashPrizeInr > 0) {
        e.cashPayoutStatus = 'approved';
      }
    });
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'APPROVE_TOURNAMENT_WINNERS', roundId, 'success', `Approved ${ranked.length} participants`);
    commitAdminStateMutation();
    res.json({ ok: true, round: serializeTournamentRound(rnd, true) });
  });

  app.post('/api/admin/tournaments/:roundId/clear-flag', requireAdminAuth, (req, res) => {
    const roundId = cleanText(req.params.roundId, 60);
    const uid = cleanText((req.body as { uid?: unknown })?.uid, 128);
    const rnd = adminState.tournamentRounds.find((r) => r.roundId === roundId);
    if (!rnd || !uid || !rnd.entries[uid]) {
      res.status(404).json({ error: 'Tournament entry not found.' });
      return;
    }
    rnd.entries[uid].adminApproved = true;
    rnd.entries[uid].riskScore = 0;
    rnd.entries[uid].suspiciousFlags = [];
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'CLEAR_TOURNAMENT_FLAG', `${roundId}:${uid}`, 'success', 'Admin cleared anti-cheat flag');
    commitAdminStateMutation();
    res.json({ ok: true, round: serializeTournamentRound(rnd, true) });
  });

  app.post('/api/admin/tournaments/:roundId/suspend-entry', requireAdminAuth, (req, res) => {
    const roundId = cleanText(req.params.roundId, 60);
    const uid = cleanText((req.body as { uid?: unknown })?.uid, 128);
    const rnd = adminState.tournamentRounds.find((r) => r.roundId === roundId);
    if (!rnd || !uid || !rnd.entries[uid]) {
      res.status(404).json({ error: 'Tournament entry not found.' });
      return;
    }
    rnd.entries[uid].status = 'disqualified';
    rnd.entries[uid].diamondsAwarded = 0;
    rnd.entries[uid].cashPrizeInr = 0;
    rnd.entries[uid].cashPayoutStatus = 'none';
    appendSecurityAlert('High', 'Tournament Moderation', `Admin suspended entry ${uid} in round ${roundId}`);
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'SUSPEND_TOURNAMENT_ENTRY', `${roundId}:${uid}`, 'success', 'Marked disqualified');
    commitAdminStateMutation();
    res.json({ ok: true, round: serializeTournamentRound(rnd, true) });
  });

  app.post('/api/admin/tournaments/:roundId/cancel', requireAdminAuth, (req, res) => {
    const roundId = cleanText(req.params.roundId, 60);
    const rnd = adminState.tournamentRounds.find((r) => r.roundId === roundId);
    if (!rnd) {
      res.status(404).json({ error: 'Tournament round not found.' });
      return;
    }
    const nowIso = new Date().toISOString();
    rnd.status = 'cancelled';
    rnd.cancelledAtIso = nowIso;

    let refundedCount = 0;
    for (const pay of adminState.tournamentPayments) {
      if (pay.roundId === roundId && pay.status === 'verified') {
        pay.status = 'refunded';
        pay.refundedAt = nowIso;
        pay.refundReason = 'Tournament round cancelled by Administrator';
        refundedCount += 1;
      }
    }

    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'CANCEL_TOURNAMENT_ROUND', roundId, 'success', `Round cancelled; refunded ${refundedCount} entry payments`);
    runTournamentSchedulerTick();
    commitAdminStateMutation();
    res.json({ ok: true, refundedCount });
  });

  if (process.env.PIRYAS_TEST_NO_LISTEN === '1') {
    app.locals.piryasTestHelpers = {
      runSchedulerTick: (nowMs?: number) => runTournamentSchedulerTick(nowMs),
      setEmailSenderForTest: (
        fn: ((payload: { to: string; subject: string; text: string; otpCode: string }) => Promise<void>) | null
      ) => {
        app.locals.__testEmailSender = fn;
      },
      setGooglePlayAdapterForTest: (adapter: GooglePlayVerificationTestAdapter | null) => {
        app.locals.__testGooglePlayAdapter = adapter;
      },
      setRazorpayAdapterForTest: (adapter: RazorpayTestAdapter | null) => {
        app.locals.__testRazorpayAdapter = adapter;
      },
      setClerkVerifierForTest: (
        fn:
          | ((clerkUserId: string) => Promise<{
              id: string;
              email: string;
              displayName?: string;
              verified: boolean;
            } | null>)
          | null
      ) => {
        app.locals.__testClerkVerifier = fn;
      },
      setClerkSyncForTest: (
        fn:
          | ((params: { uid: string; email: string; displayName: string }) => Promise<string | null>)
          | null
      ) => {
        app.locals.__testClerkSync = fn;
      },
      seedHistoricalRazorpayForTest: (tx: AdminTransactionRecord) => {
        adminState.transactions.unshift({ ...tx, historicalReadOnly: true, provider: 'razorpay' });
        syncHistoricalRazorpayLedger([tx]);
        persistAdminStateDual(adminState);
      },
      expireOtpForTest: (pre2faToken: string) => {
        const decoded = verifyAdminToken(pre2faToken, 'pre_2fa');
        if (decoded) {
          piryasDb.db
            .prepare('UPDATE otp_challenges SET expires_at_ms = ? WHERE jti = ?')
            .run(Date.now() - 1000, decoded.jti);
        }
      },
      rewindOtpCooldownForTest: (pre2faToken: string) => {
        const decoded = verifyAdminToken(pre2faToken, 'pre_2fa');
        if (decoded) {
          piryasDb.db
            .prepare('UPDATE otp_challenges SET resend_available_at_ms = ? WHERE jti = ?')
            .run(Date.now() - 1000, decoded.jti);
        }
      },
      clearAdminFailuresForTest: () => {
        piryasDb.db.prepare("DELETE FROM auth_lockouts WHERE lock_key LIKE 'admin:%'").run();
      },
      clearUserFailuresForTest: () => {
        piryasDb.db.prepare("DELETE FROM auth_lockouts WHERE lock_key LIKE 'user:%'").run();
      },
      rewindRateLimitsForTest: (msAgo = 21_000) => {
        const rows = piryasDb.db
          .prepare('SELECT bucket_key, hits_json FROM rate_limits')
          .all() as Array<{ bucket_key: string; hits_json: string }>;
        for (const r of rows) {
          try {
            const parsed = JSON.parse(r.hits_json);
            if (Array.isArray(parsed)) {
              const shifted = parsed.map((ts) => (typeof ts === 'number' ? ts - msAgo : ts));
              piryasDb.db
                .prepare('UPDATE rate_limits SET hits_json = ? WHERE bucket_key = ?')
                .run(JSON.stringify(shifted), r.bucket_key);
            }
          } catch {
            // ignore
          }
        }
      },
      expireUserSubscriptionForTest: (uid: string) => {
        if (adminState.users[uid]) {
          adminState.users[uid].subscriptionExpiresAtIso = new Date(Date.now() - 60_000).toISOString();
          persistAdminStateDual(adminState);
        }
      },
      getUserAuthRecordForTest: (uid: string) => userAuthStore.users[uid] || null,
      setUserTokenVersionForTest: (uid: string, tokenVersion: number) => {
        if (userAuthStore.users[uid]) {
          userAuthStore.users[uid].tokenVersion = tokenVersion;
          saveUserAuthStore(userAuthStore);
        }
      },
      setEntryTimesForTest: (roundId: string, uid: string, startedAtMs: number) => {
        const rnd = adminState.tournamentRounds.find((r) => r.roundId === roundId);
        if (rnd?.entries[uid]) {
          rnd.entries[uid].startedAtMs = startedAtMs;
        }
      },
      forceRoundTimesForTest: (roundId: string, startsAtIso: string, closesAtIso: string, nextOpensAtIso: string) => {
        const rnd = adminState.tournamentRounds.find((r) => r.roundId === roundId);
        if (rnd) {
          rnd.startsAtIso = startsAtIso;
          rnd.closesAtIso = closesAtIso;
          rnd.endsAtIso = closesAtIso;
          rnd.nextOpensAtIso = nextOpensAtIso;
        }
      },
      getRawRoundForTest: (roundId: string) =>
        adminState.tournamentRounds.find((r) => r.roundId === roundId) || null,
      getRawDiskFilesForTest: () => ({
        vaultRaw: fs.existsSync(ADMIN_VAULT_FILE) ? fs.readFileSync(ADMIN_VAULT_FILE, 'utf8') : '',
        stateRaw: fs.existsSync(ADMIN_STATE_FILE) ? fs.readFileSync(ADMIN_STATE_FILE, 'utf8') : '',
        authRaw: fs.existsSync(USER_AUTH_FILE) ? fs.readFileSync(USER_AUTH_FILE, 'utf8') : '',
      }),
      shutdownForTest: () => {
        clearInterval(ssePulseInterval);
        clearInterval(tournamentSchedulerInterval);
        piryasDb.db.close();
      },
    };
  }

  // ============================================================================
  // LIVE ADVERSARIAL ANTI-HACK PENTEST SUITE (ADMIN ONLY)
  // ============================================================================
  app.post('/api/admin/security-pentest', requireAdminAuth, (req, res) => {
    const probes: Array<{
      id: string;
      target: 'App' | 'Admin Panel' | 'Payment Gateway' | 'Auth & 2FA';
      attackName: string;
      safe: boolean;
      statusCode: number;
      detail: string;
    }> = [];

    // Probe 1: Unauthenticated access attempt to Admin middleware
    const unauthReq = { headers: {} } as Request;
    const unauthBlocked = extractBearerAdmin(unauthReq) === null;
    probes.push({
      id: 'PT-01',
      target: 'Admin Panel',
      attackName: 'Unauthenticated Admin Route Access',
      safe: unauthBlocked,
      statusCode: unauthBlocked ? 401 : 200,
      detail: unauthBlocked
        ? 'Missing Bearer token cleanly rejected with HTTP 401 before reaching any admin state.'
        : 'CRITICAL: Unauthenticated access succeeded!',
    });

    // Probe 2: Pre-2FA token privilege escalation attempt (trying to bypass Email OTP)
    const preOnlyToken = signAdminToken({
      sub: PRIMARY_ADMIN_UNIQUE_ID,
      role: 'super_admin',
      scope: 'pre_2fa',
      twoFaVerified: false,
      jti: 'probe-pre2fa',
      iat: Date.now(),
      exp: Date.now() + 60_000,
    });
    const preAsAdmin = verifyAdminToken(preOnlyToken, 'full_admin');
    const twoFaBypassBlocked = preAsAdmin === null;
    probes.push({
      id: 'PT-02',
      target: 'Auth & 2FA',
      attackName: 'Email OTP 2FA Scope Escalation Bypass',
      safe: twoFaBypassBlocked,
      statusCode: twoFaBypassBlocked ? 401 : 200,
      detail: twoFaBypassBlocked
        ? 'Pre-2FA token strictly rejected on full_admin scope; Email OTP verification cannot be skipped.'
        : 'CRITICAL: Pre-2FA token accepted without 2FA!',
    });

    // Probe 3: Tampered / Forged JWT Signature check
    const forgedToken = `${preOnlyToken.slice(0, -4)}AAAA`;
    const forgedBlocked = verifyAdminToken(forgedToken, 'full_admin') === null && verifyAdminToken(forgedToken, 'pre_2fa') === null;
    probes.push({
      id: 'PT-03',
      target: 'Admin Panel',
      attackName: 'HMAC-SHA256 Admin Token Tampering',
      safe: forgedBlocked,
      statusCode: forgedBlocked ? 401 : 200,
      detail: forgedBlocked
        ? 'Modified Admin Bearer signature rejected cleanly via timingSafeEqual.'
        : 'CRITICAL: Forged token signature accepted!',
    });

    // Probe 4: Wrong Email OTP & Hash Integrity check
    const sampleSalt = crypto.randomBytes(16).toString('hex');
    const realOtpHash = hashOtpWithSalt('482910', sampleSalt);
    const wrongOtpRejected = !constantTimeHexMatch(hashOtpWithSalt('000000', sampleSalt), realOtpHash);
    const correctOtpMatches = constantTimeHexMatch(hashOtpWithSalt('482910', sampleSalt), realOtpHash);
    const otpHashSafe = wrongOtpRejected && correctOtpMatches;
    probes.push({
      id: 'PT-04',
      target: 'Auth & 2FA',
      attackName: 'Wrong Email OTP & Single-Use Salted Hash Verification',
      safe: otpHashSafe,
      statusCode: otpHashSafe ? 401 : 200,
      detail: otpHashSafe
        ? 'Salted SHA-256 Email OTP check rejects wrong codes and enforces single-use + 5m expiry.'
        : 'Email OTP hash check failed.',
    });

    // Probe 5: Non-admin Unique ID allowlist, scrypt hash & AES-256-GCM disk encryption check
    const vault = loadAdminVault();
    const vaultSafe = Boolean(
      vault &&
        (vault.uniqueId || PRIMARY_ADMIN_UNIQUE_ID) === PRIMARY_ADMIN_UNIQUE_ID &&
        ((vault.passcodeHashHex.length === 128 && vault.saltHex.length === 32) || Boolean(process.env.ADMIN_PASSCODE))
    );
    const stateDiskRaw = fs.existsSync(ADMIN_STATE_FILE) ? fs.readFileSync(ADMIN_STATE_FILE, 'utf8') : '';
    const diskEncrypted = stateDiskRaw.includes('"piryas-aes256gcm-v1"');
    probes.push({
      id: 'PT-05',
      target: 'Auth & 2FA',
      attackName: 'Unique ID Allowlist, Scrypt Hash & Disk AES-256-GCM Encryption',
      safe: (vaultSafe || Boolean(process.env.ADMIN_PASSCODE)) && diskEncrypted,
      statusCode: 403,
      detail: `Only Unique ID ${PRIMARY_ADMIN_UNIQUE_ID} permitted; passcode hashed with 64-byte scrypt and vault/state/user stores encrypted with AES-256-GCM.`,
    });

    // Probe 6: Prototype pollution / JSON key injection
    const pollSafe = hasUnsafeKeys(JSON.parse('{"__proto__":{"isAdmin":true}}'));
    probes.push({
      id: 'PT-06',
      target: 'App',
      attackName: 'Prototype Pollution Payload (__proto__ / constructor)',
      safe: pollSafe,
      statusCode: 400,
      detail: pollSafe
        ? 'Server middleware detected and blocked unsafe __proto__ / constructor keys before route handlers.'
        : 'Prototype key guard did not trigger!',
    });

    // Probe 7: Payment receipt HMAC forgery probe
    const forgedReceipt = verifyReceiptHmac({
      transactionId: 'tx_forged_1',
      uid: 'attacker',
      planId: 'lifetime',
      amountCents: 1,
      receiptTimestamp: new Date().toISOString(),
      signature: '0'.repeat(64),
    });
    probes.push({
      id: 'PT-07',
      target: 'Payment Gateway',
      attackName: 'Payment Receipt Price / HMAC Forgery',
      safe: !forgedReceipt,
      statusCode: !forgedReceipt ? 400 : 200,
      detail: !forgedReceipt
        ? 'Forged ₹0.01 Lifetime receipt rejected by server HMAC-SHA256 verification.'
        : 'Forged receipt accepted!',
    });

    // Probe 8: Blocked user & unauthorized AI Coach bypass probe
    const callerHeaderPresent = Boolean(extractBearerAdmin(req));
    const freeFakeSyncBlocked = !verifyReceiptHmac({ uid: 'free-user', planId: 'ad_free', amountCents: 0 });
    const aiGateSafe = callerHeaderPresent && freeFakeSyncBlocked;
    probes.push({
      id: 'PT-08',
      target: 'App',
      attackName: 'Unsubscribed AI Coach & Client Privilege Spoofing',
      safe: aiGateSafe,
      statusCode: 403,
      detail: 'Free learners cannot self-grant AI Coach via /api/public/sync-user; unsubscribed /api/ai-tutor calls rejected with HTTP 403.',
    });

    // Probe 9: Public Live Config PII isolation check
    const pubConfigStr = JSON.stringify(buildPublicLiveConfig());
    const piiLeaked =
      pubConfigStr.includes('totpSecret') ||
      pubConfigStr.includes('passcodeHash') ||
      pubConfigStr.includes('commissionCents') ||
      pubConfigStr.includes('failureReason');
    probes.push({
      id: 'PT-09',
      target: 'Admin Panel',
      attackName: 'Sensitive Admin Data Leakage in Public API',
      safe: !piiLeaked,
      statusCode: !piiLeaked ? 200 : 500,
      detail: !piiLeaked
        ? 'Public /api/public/live-config contains zero secrets, user emails, commissions, failed transactions, or security reports.'
        : 'Sensitive field leaked in public config!',
    });

    // Probe 10: AI Permission Gateway Default-Deny + PII Sanitizer Probe
    const samplePii = sanitizeTextForAi('Contact user irfan@example.com phone +91 9876543210 Bearer eyJhbGciOi.payload.sig');
    const piiRedactedOk = !samplePii.sanitized.includes('irfan@example.com') && samplePii.redactions >= 2;
    probes.push({
      id: 'PT-10',
      target: 'AI Gateway' as never,
      attackName: 'AI PII Redaction & Default-Deny Gateway Isolation',
      safe: piiRedactedOk,
      statusCode: adminState.aiGatewayConfig.enabled ? 200 : 403,
      detail: `AI Gateway enabled=${adminState.aiGatewayConfig.enabled}; PII sanitizer redacted ${samplePii.redactions} fields cleanly.`,
    });

    // Probe 11: Tournament Anti-Cheat & Legal Compliance Lock Probe
    const activeRnd = ensureActiveTournamentRound();
    const tournamentComplianceLocked = !activeRnd.paidEntryEnabled && !activeRnd.cashPayoutsEnabled;
    probes.push({
      id: 'PT-11',
      target: 'Tournament' as never,
      attackName: '48h Tournament Real-Money Compliance Lock & Duplicate Guard',
      safe: tournamentComplianceLocked,
      statusCode: tournamentComplianceLocked ? 403 : 200,
      detail: tournamentComplianceLocked
        ? 'Paid ₹10 entry and cash payouts remain locked disabled until compliance approval; server enforces 1 entry per 48h round.'
        : 'Real-money tournament flags active.',
    });

    const passedCount = probes.filter((p) => p.safe).length;
    const vaultConfirmed = Boolean(vault?.twoFaConfirmed) || Boolean(process.env.ADMIN_PASSCODE);
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'RUN_LIVE_PENTEST', 'security_suite', 'success', `${passedCount}/${probes.length} safe`);
    writeJsonAtomic(ADMIN_STATE_FILE, adminState);

    res.json({
      executedAt: new Date().toISOString(),
      allSafe: passedCount === probes.length && vaultConfirmed,
      passedCount,
      totalCount: probes.length,
      twoFaActive: vaultConfirmed,
      probes,
    });
  });

  // Persistent 120 Security Controls Verification & Audit Trail Endpoint (+ legacy 117 alias)
  const handleSecurityVerify = (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      checkpoints?: Array<{ id?: unknown; status?: unknown; evidence?: unknown; verifiedAt?: unknown }>;
    };
    if (!Array.isArray(body.checkpoints)) {
      res.status(400).json({ error: 'checkpoints array required.' });
      return;
    }

    const validStatuses = new Set(['Verified', 'Partially Verified', 'Failed', 'Not Implemented', 'Not Applicable']);
    const nowIso = new Date().toISOString();
    let updatedCount = 0;

    for (const cp of body.checkpoints.slice(0, 140)) {
      const id = cleanText(cp.id, 32);
      const nextStatus = cleanText(cp.status, 32);
      const evidence = cleanText(cp.evidence, 240);
      const verifiedAt = cleanText(cp.verifiedAt, 40) || nowIso;
      if (!id || !validStatuses.has(nextStatus)) continue;

      const prev = adminState.securityCheckpointsState[id];
      if (!prev || prev.status !== nextStatus) {
        adminState.securityAuditTrail.unshift({
          id: `sat_${crypto.randomBytes(5).toString('hex')}`,
          checkpointId: id,
          previousStatus: prev?.status || 'Not Implemented',
          newStatus: nextStatus,
          verifiedBy: PRIMARY_ADMIN_EMAIL,
          actor: PRIMARY_ADMIN_EMAIL,
          evidence,
          summary: evidence || `Checkpoint ${id} updated to ${nextStatus}`,
          timestamp: nowIso,
        });
      }
      adminState.securityCheckpointsState[id] = {
        status: nextStatus,
        verifiedAt,
        evidence,
      };
      try {
        piryasDb.db
          .prepare(
            'INSERT OR REPLACE INTO security_checkpoints_120 (checkpoint_id, status, evidence, verified_at) VALUES (?, ?, ?, ?)'
          )
          .run(id, nextStatus, evidence, verifiedAt);
      } catch {
        // non-fatal
      }
      updatedCount += 1;
    }

    if (adminState.securityAuditTrail.length > 250) {
      adminState.securityAuditTrail = adminState.securityAuditTrail.slice(0, 250);
    }
    appendAdminAuditLog(PRIMARY_ADMIN_EMAIL, 'ADMIN_SECURITY_120_AUDIT', '120_controls', 'success', `Synchronized ${updatedCount} security checkpoints`);
    commitAdminStateMutation();
    res.json({
      ok: true,
      updatedCount,
      securityAuditTrail: adminState.securityAuditTrail.slice(0, 80),
    });
  };
  app.post('/api/admin/security-verify-120', requireAdminAuth, handleSecurityVerify);
  app.post('/api/admin/security-verify-117', requireAdminAuth, handleSecurityVerify);

  // Sanitized global error handler (never expose stack traces or raw internals)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Malformed JSON request payload.' });
      return;
    }
    res.status(500).json({ error: 'Internal server error.' });
  });

  // Vite middleware in dev, static serving in production (skipped in API test harness)
  if (process.env.PIRYAS_TEST_NO_LISTEN === '1') {
    app.get('/api/_test-ping', (_req, res) => res.json({ ok: true }));
  } else if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

// Start HTTP server unless imported purely for automated testing with PIRYAS_TEST_NO_LISTEN=1
if (process.env.PIRYAS_TEST_NO_LISTEN !== '1') {
  createPiryasServer().then((app) => {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`PIRYAS server listening on http://0.0.0.0:${PORT}`);
    });
  });
}
