export type NavTab =
  | 'path'
  | 'coach'
  | 'challenges'
  | 'tournament'
  | 'languages'
  | 'leaderboard'
  | 'refer'
  | 'subscription'
  | 'security'
  | 'admin'
  | 'profile';

export type CEFRLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';

export type CEFRDifficulty = 'Foundation' | 'Intermediate' | 'Hard';

export type GuidedLevelDifficulty =
  | 'Easy'
  | 'Medium Easy'
  | 'Mediumly Hard'
  | 'Harder than B1'
  | 'Harder'
  | 'More Harder & Accurate';

export interface GuidedPathColorTheme {
  name: string;
  circleClass: string;
  ringClass: string;
  badgeTextClass: string;
}

export interface WordMeaningPair {
  word: string;
  meaning: string;
}

export interface WordFormItem {
  label: string;
  form: string;
  meaning: string;
}

export type GuidedQuestionKind =
  | 'mcq'
  | 'listening'
  | 'speaking'
  | 'write_answer'
  | 'make_sentence'
  | 'sentence_builder'
  | 'sentence_correction';

export interface GuidedPathQuestion {
  id: string;
  questionNumber: number;
  isChallengeQuestion: boolean;
  kind: GuidedQuestionKind;
  stageLabel?: string;
  prompt: string;
  attachedSentence: string;
  attachedSentenceKnown: string;
  incorrectSentence?: string;
  betterSentence?: string;
  wordMeanings: WordMeaningPair[];
  wordForms?: WordFormItem[];
  hintClue?: string;
  answerLangCode?: string;
  skippable: boolean;
  audioText: string;
  voiceLangCode: string;
  subHint?: string;
  phoneticHint?: string;
  options: string[];
  correctAnswer: string;
  acceptedAnswers?: string[];
  explanation: string;
}

export interface GuidedPathItem {
  id: string;
  pathNumber: number;
  level: CEFRLevel;
  difficultyLabel: GuidedLevelDifficulty;
  title: string;
  subtitle: string;
  newWordTarget: string;
  newWordKnown: string;
  newWordsList?: Array<{ target: string; known: string; phonetic: string }>;
  worldLabel: string;
  colorTheme: GuidedPathColorTheme;
  commonQuestions: GuidedPathQuestion[];
  challengeQuestion: GuidedPathQuestion;
  mysteryBoxId: string;
  mysteryReward: {
    gems: number;
    xp: number;
    streakFreeze: boolean;
    label: string;
  };
}

export interface GuidedProgressSummary {
  completedPaths: number;
  totalAttempts: number;
  correctCount: number;
  accuracyPct: number;
  weakAreas: string[];
  updatedAt: string;
}

export interface RealLifeEvidence {
  sourceType: string;
  contextLabel: string;
  targetExcerpt: string;
  knownExcerpt: string;
  usageTip: string;
}

export interface CEFRChallenge {
  id: string;
  index: number;
  phase: number;
  questionInPhase: number;
  phaseTitle: string;
  level: CEFRLevel;
  difficulty: CEFRDifficulty;
  category: string;
  direction: 'known_to_target' | 'target_to_known';
  promptQuestion: string;
  voiceText: string;
  voiceLangCode: string;
  options: string[];
  correctAnswer: string;
  englishReference: string;
  explanation: string;
  xpReward: number;
  imagePath: string;
  imageCaption: string;
  realLifeEvidence: RealLifeEvidence;
}

export type LanguageFamily = 'European' | 'East Asian' | 'Middle East & South Asia';

export interface FlashcardItem {
  id: string;
  term: string;
  romanization?: string;
  ipa: string;
  meaning: string;
  partOfSpeech: string;
  exampleTarget: string;
  exampleRomanization?: string;
  exampleEnglish: string;
  culturalNote: string;
}

export type GrammarExerciseType = 'fill_blank' | 'sentence_builder' | 'multiple_choice';

export interface GrammarExercise {
  id: string;
  type: GrammarExerciseType;
  topic: string;
  prompt: string;
  targetTemplate?: string;
  options: string[];
  correctAnswer: string;
  orderedTokens?: string[];
  explanation: string;
  audioSentence: string;
}

export interface LanguageCourse {
  code: string;
  bcp47: string;
  name: string;
  nativeName: string;
  family: LanguageFamily;
  script: string;
  cefrRange: string;
  speakers: string;
  greeting: string;
  voiceHint: 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Zephyr';
  flashcards: FlashcardItem[];
  grammar: GrammarExercise[];
}

export type LeagueTier = 'Bronze' | 'Silver' | 'Gold' | 'Sapphire' | 'Obsidian';

export type SubscriptionPlanId = 'free' | 'hints_20' | 'ad_free' | 'monthly' | 'annual' | 'lifetime';

export interface AvatarFrame {
  id: string;
  name: string;
  description: string;
  unlockRequirement: string;
  ringClass: string;
  accentHex: string;
  minXp?: number;
  minStreak?: number;
  plusOnly?: boolean;
}

export interface BadgeDefinition {
  id: string;
  title: string;
  description: string;
  category: 'Study' | 'Streak' | 'Social' | 'Offline' | 'Plus';
  targetValue: number;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  xp: number;
  weeklyXp: number;
  monthlyXp: number;
  gems: number;
  streak: number;
  streakFreezes: number;
  dailyGoal: number;
  dailyXpToday: number;
  lastActiveDate: string;
  activeLanguage: string;
  knownLanguage: string;
  referralCode: string;
  referralsCount: number;
  referredBy?: string;
  activeFrameId: string;
  unlockedFrames: string[];
  earnedBadges: string[];
  subscriptionPlan: SubscriptionPlanId;
  subscriptionStatus: 'inactive' | 'active';
  subscriptionStartsAtIso?: string;
  subscriptionExpiresAtIso?: string;
  renewalStatus?: 'active' | 'expired' | 'cancelled' | 'lifetime' | 'none';
  freeHintsRemaining: number;
  unlimitedHints: boolean;
  weeklyHistory?: number[];
  isVerified?: boolean;
  isBlocked?: boolean;
  grantedByAdmin?: boolean;
  blockedReason?: string;
  authProvider?: 'anonymous' | 'gmail' | 'clerk';
  emailVerified?: boolean;
  clerkUserId?: string;
}

export interface LanguageProgressData {
  uid: string;
  langCode: string;
  xp: number;
  masteredCards: string[];
  completedGrammar: string[];
  updatedAt?: string;
}

export interface LeaderboardEntry {
  uid: string;
  displayName: string;
  xp: number;
  weeklyXp: number;
  monthlyXp?: number;
  streak: number;
  activeFrameId: string;
  activeLanguage: string;
  badgesCount: number;
  league: LeagueTier;
  isPlus: boolean;
  isCoachBot?: boolean;
}

export interface XpDuel {
  id: string;
  challengerUid: string;
  challengerName: string;
  challengerFrame: string;
  opponentUid: string;
  opponentName: string;
  languageCode: string;
  targetXp: number;
  challengerXp: number;
  opponentXp: number;
  status: 'open' | 'active' | 'completed';
  winnerUid?: string;
}

export type PaymentStatus =
  | 'created'
  | 'pending'
  | 'paid'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'refunded'
  | 'expired';

export interface PurchaseReceipt {
  id?: string;
  uid: string;
  transactionId: string;
  planId: 'hints_20' | 'ad_free' | 'monthly' | 'annual' | 'lifetime' | 'tournament_entry';
  kind?: 'subscription' | 'tournament';
  provider?: 'google_play' | 'razorpay' | 'admin_grant';
  productId?: string;
  orderId?: string;
  countryCode?: string;
  historicalReadOnly?: boolean;
  roundId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  amountCents: number;
  currency: 'INR' | 'USD' | string;
  paymentMethod: 'google_play' | 'razorpay' | 'card' | 'upi' | 'wallet' | 'netbanking' | 'admin_grant';
  cardLast4?: string;
  status: PaymentStatus;
  startsAtIso?: string;
  expiresAtIso?: string;
  renewalStatus?: 'active' | 'expired' | 'cancelled' | 'lifetime' | 'none';
  webhookVerified?: boolean;
  createdAtIso?: string;
  signature?: string;
}

export interface OfflinePackMeta {
  langCode: string;
  downloadedAt: string;
  flashcardCount: number;
  grammarCount: number;
  audioClipsCount: number;
  sizeBytes: number;
}

export interface PendingSyncAction {
  id: string;
  type: 'xp_earned' | 'card_mastered' | 'grammar_completed';
  langCode: string;
  itemId?: string;
  xpDelta: number;
  timestamp: string;
}

export interface ChatMessage {
  id: string;
  senderUid: string;
  senderName: string;
  senderLanguage: string;
  recipientUid: string;
  recipientName: string;
  languageCode: string;
  text: string;
  viaVoice: boolean;
  createdAtMs?: number;
}

export interface PrivacySettings {
  allowOnlineAi: boolean;
  allowCloudSync: boolean;
  allowCloudTts: boolean;
  encryptLocalVault: boolean;
  autoLockMinutes: number;
  updatedAt: string;
}

export interface AuthorizedDevice {
  id: string;
  label: string;
  platform: string;
  createdAt: string;
  lastVerifiedAt: string;
  isCurrent: boolean;
}

export interface LocalAuthStatus {
  hasPassphrase: boolean;
  isUnlocked: boolean;
  totpEnabled: boolean;
  biometricEnabled: boolean;
  biometricSupported: boolean;
  recoveryCodesRemaining: number;
  failedAttempts: number;
  lockoutUntilMs: number | null;
  sessionExpiresAtMs: number | null;
  authorizedDevices: AuthorizedDevice[];
}

export interface WalEntry {
  id: string;
  operation: string;
  store: string;
  checksum: string;
  status: 'pending' | 'committed' | 'rolled_back';
  timestamp: string;
}

export interface IntegrityReport {
  healthy: boolean;
  checkedAt: string;
  recordsVerified: number;
  walRecovered: number;
  walRolledBack: number;
  tamperedKeys: string[];
  migrationVersion: number;
}

export type SecurityCheckpointStatus =
  | 'Verified'
  | 'Partially Verified'
  | 'Failed'
  | 'Not Implemented'
  | 'Not Applicable';

export type SecuritySeverity = 'Critical' | 'High' | 'Medium' | 'Low';

export type SecurityCategory =
  | 'Authentication & Identity Security'
  | 'Authorization & Access Control'
  | 'Database & RLS Security'
  | 'Input Validation & Injection Defense'
  | 'Session, Cookie & Token Security'
  | 'Network, Transport & API Hardening'
  | 'Data Privacy & Anonymity Protection'
  | 'Secrets & Key Management'
  | 'Payment & Subscription Integrity'
  | 'Offline/Client Security & Integrity'
  | 'Logging, Monitoring & Incident Readiness'
  | 'CI/CD, Testing & Release Gate';

export interface SecurityCheckpoint {
  number: number;
  id: string;
  category: SecurityCategory;
  description: string;
  testProcedure: string;
  expectedResult: string;
  actualResult: string;
  status: SecurityCheckpointStatus;
  severity: SecuritySeverity;
  evidence: string;
  recommendedFix: string;
  automatedCheckId?: string;
  verifiedAt?: string;
}

export interface SecurityAuditTrailEntry {
  id: string;
  checkpointId: string;
  previousStatus: SecurityCheckpointStatus | null;
  newStatus: SecurityCheckpointStatus;
  verifiedBy?: string;
  actor?: string;
  evidence?: string;
  timestamp: string;
  summary?: string;
}

export interface DeviceBenchmarkResult {
  deviceTier: 'High-End' | 'Mid-Range' | 'Low-End';
  hardwareConcurrency: number;
  deviceMemoryGb: number | null;
  idbWriteMs: number;
  idbReadMs: number;
  aesEncryptMs: number;
  aesDecryptMs: number;
  historyFilterMs: number;
  startupMs: number;
  storageQuotaMb: number | null;
  storageUsedMb: number | null;
  measuredAt: string;
}

export type EntitlementSource = 'local_cache' | 'server_verified' | 'admin_granted';

export interface EntitlementVerification {
  tier: SubscriptionPlanId;
  active: boolean;
  source: EntitlementSource;
  signatureValid: boolean;
  verifiedAt: string;
  note: string;
}

export interface AdminUserRecord {
  uid: string;
  displayName: string;
  email: string;
  activeLanguage: string;
  knownLanguage: string;
  xp: number;
  streak: number;
  subscriptionPlan: SubscriptionPlanId;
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
  lastActiveAt: string;
  guidedProgress?: GuidedProgressSummary;
}

export interface AdminPlanOverride {
  id: 'hints_20' | 'ad_free' | 'monthly' | 'annual' | 'lifetime';
  name: string;
  baseCents: number;
  intervalLabel: string;
  commissionPct: number;
  badge?: string;
  features?: string[];
  durationDays?: number | null;
  active?: boolean;
}

export interface FreePlanConfig {
  name: string;
  badge: string;
  features: string[];
  active: boolean;
}

export interface AdminTransactionRecord {
  transactionId: string;
  uid: string;
  userEmail?: string;
  planId: 'hints_20' | 'ad_free' | 'monthly' | 'annual' | 'lifetime' | 'tournament_entry';
  kind?: 'subscription' | 'tournament';
  provider?: 'google_play' | 'razorpay' | 'admin_grant';
  productId?: string;
  orderId?: string;
  countryCode?: string;
  historicalReadOnly?: boolean;
  roundId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  webhookVerified?: boolean;
  startsAtIso?: string;
  expiresAtIso?: string;
  renewalStatus?: 'active' | 'expired' | 'cancelled' | 'lifetime' | 'none';
  amountCents: number;
  commissionCents: number;
  netCents: number;
  currency: 'INR' | 'USD';
  paymentMethod: 'google_play' | 'razorpay' | 'card' | 'upi' | 'wallet' | 'netbanking' | 'admin_grant';
  status: PaymentStatus;
  refundedCents?: number;
  razorpayRefundId?: string;
  failureReason?: string;
  refundReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdminWebhookLogEntry {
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

export interface AdminAuthLogEntry {
  id: string;
  email: string;
  stage: 'login' | 'otp_send' | 'otp_resend' | 'otp_verify' | 'logout';
  result: 'success' | 'denied' | 'error';
  detail: string;
  ip?: string;
  timestamp: string;
}

export interface AdminBanner {
  id: string;
  title: string;
  subtitle: string;
  placement: 'home_top' | 'path_banner' | 'coach_banner';
  ctaLabel: string;
  targetTab: NavTab;
  active: boolean;
  updatedAt: string;
}

export interface AdminContentItem {
  id: string;
  kind: 'category' | 'listing' | 'vocab_word' | 'guided_note';
  langCode: string;
  title: string;
  body: string;
  active: boolean;
  updatedAt: string;
}

export interface AdminAnnouncement {
  id: string;
  kind: 'notification' | 'important_update' | 'offer' | 'announcement';
  title: string;
  message: string;
  promoCode?: string;
  discountPct?: number;
  active: boolean;
  updatedAt: string;
}

export interface AdminChampionship {
  id: string;
  title: string;
  langCode: string;
  cefrLevel: CEFRLevel;
  rewardPool: string;
  entryFeeGems: number;
  participantsCount: number;
  status: 'upcoming' | 'live' | 'completed';
  updatedAt: string;
}

export interface AppReportRecord {
  id: string;
  uid: string;
  userName: string;
  category: 'bug' | 'payment' | 'content' | 'abuse' | 'suggestion';
  summary: string;
  status: 'open' | 'resolved' | 'dismissed';
  createdAt: string;
}

export interface AdminRulePermission {
  id: string;
  role: 'admin' | 'verified_learner' | 'free_learner' | 'blocked_user';
  scope: string;
  permissions: string[];
  enforcedAt: 'firestore_rules_and_server' | 'server_middleware' | 'client_vault';
}

export interface AiGatewayConfig {
  enabled: boolean;
  allowAiTutor: boolean;
  allowVoiceTranscription: boolean;
  allowTts: boolean;
  allowImageAnalysis: boolean;
  redactPii: boolean;
  updatedAt: string;
  updatedBy: string;
}

export interface AiAccessLogEntry {
  id: string;
  endpoint: '/api/ai-tutor' | '/api/transcribe' | '/api/tts' | '/api/ai-image-analyze';
  allowed: boolean;
  reason: string;
  redactedFieldCount: number;
  uid?: string;
  timestamp: string;
}

export interface AdminAuditLogEntry {
  id: string;
  adminEmail: string;
  action: string;
  targetId: string;
  result: 'success' | 'denied' | 'error';
  details: string;
  timestamp: string;
}

export interface SecurityAlertRecord {
  id: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  category: string;
  message: string;
  actorIp?: string;
  timestamp: string;
  resolved: boolean;
}

export type AdminRoleType = 'super_admin' | 'admin' | 'support_admin' | 'auditor';
export type AdminRole = AdminRoleType;

export interface GooglePlayAnalyticsSummary {
  totalPlayPurchases: number;
  activeSubscriptions: number;
  activeOneTimeUnlocks: number;
  revokedOrRefundedCount: number;
  byCountry: Record<string, { count: number; currencies: Record<string, number> }>;
  byProduct: Record<string, { count: number; activeCount: number }>;
  purchases?: Array<Record<string, unknown>>;
  rtdnEvents?: Array<Record<string, unknown>>;
}

export interface AdminAccountSummary {
  id: string;
  unique_id: string;
  email: string;
  display_name: string;
  role: AdminRoleType;
  two_fa_confirmed: number;
  must_change_password: number;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface AdminSessionRecord {
  jti: string;
  admin_id: string;
  role: AdminRoleType;
  scope: 'pre_2fa' | 'full';
  ip: string;
  user_agent: string;
  expires_at_ms: number;
  revoked: number;
  created_at: string;
  last_seen_at: string;
}

export interface HistoricalRazorpayRecord {
  transaction_id: string;
  uid: string;
  plan_id: string;
  order_id: string;
  payment_id: string;
  amount_cents: number;
  currency: string;
  status: string;
  historical_read_only: number;
  created_at: string;
}

export interface DbHealthStatus {
  healthy: boolean;
  sqliteWalActive?: boolean;
  sqliteDbPath?: string;
  rateLimiterBackend?: string;
  secretsSource?: string;
  stateFileSizeBytes: number;
  vaultConfigured: boolean;
  totalAuditLogs: number;
  totalAiLogs: number;
  totalTournamentRounds: number;
  lastBackupAt: string | null;
  checkedAt: string;
}

export type TournamentQuestionKind =
  | 'mcq'
  | 'write_answer'
  | 'sentence_builder'
  | 'sentence_scramble'
  | 'sentence_correction'
  | 'create_word'
  | 'vocab_challenge'
  | 'grammar_challenge'
  | 'translation_challenge'
  | 'advanced_challenge';

export type TournamentDifficultyTier = 'Easy' | 'Medium' | 'Hard' | 'Advanced';

export interface TournamentQuestion {
  id: string;
  questionNumber: number;
  category: TournamentQuestionKind;
  difficultyTier: TournamentDifficultyTier;
  cefrLevel: CEFRLevel;
  promptKnown: string;
  helperKnown?: string;
  incorrectSentence?: string;
  targetLangCode: string;
  knownLangCode: string;
  audioText?: string;
  imagePath?: string;
  options?: string[];
  tiles?: string[];
  correctAnswer?: string;
  explanation?: string;
}

export interface TournamentEntry {
  uid: string;
  displayName: string;
  knownLanguage: string;
  targetLanguage: string;
  attemptId?: string;
  enteredAt: string;
  startedAtMs: number | null;
  expiresAtMs?: number | null;
  submittedAtMs: number | null;
  elapsedMs: number | null;
  answeredCount: number;
  correctCount: number | null; // null while round is still live (strict answer privacy)
  totalQuestions: number;
  accuracyPct: number | null; // null while round is still live
  rank?: number | null; // revealed only after round closes/publishes
  status: 'registered' | 'in_progress' | 'submitted' | 'disqualified';
  diamondsAwarded: number;
  diamondsSynced?: boolean;
  cashPrizeInr?: number;
  cashPayoutStatus?: 'none' | 'pending_approval' | 'approved' | 'paid' | 'locked';
  paymentTransactionId?: string;
  paymentVerified?: boolean;
  proctoringMode?: 'camera_assisted' | 'standard_accessible';
  tabSwitchCount?: number;
  cameraWarnings?: number;
  riskScore?: number;
  suspiciousFlags?: string[];
  adminApproved: boolean;
}

export interface DiamondRewardLedgerEntry {
  ledgerId: string;
  roundId: string;
  uid: string;
  amount: number;
  reason: string;
  createdAt: string;
  claimedByClientAt: string | null;
}

export interface TournamentRound {
  roundId: string;
  title: string;
  cycleHours: number;
  playWindowHours: number;
  startsAtIso: string;
  closesAtIso: string;
  endsAtIso: string;
  nextOpensAtIso: string;
  publishedAtIso?: string | null;
  cancelledAtIso?: string | null;
  status: 'scheduled' | 'live' | 'published' | 'cancelled';
  enabled: boolean;
  category: string;
  difficulty: CEFRLevel;
  paidEntryEnabled: boolean;
  cashPayoutsEnabled: boolean;
  entryFeeInr: number;
  prizePoolInr: number;
  participantDiamondReward: number;
  rulesSummary: string;
  entriesCount: number;
  submittedCount: number;
  totalCollectedInr: number;
  winnersApproved: boolean;
  flaggedCount?: number;
  top3: Array<{
    rank: 1 | 2 | 3;
    uid: string;
    displayName: string;
    correctCount: number;
    totalQuestions: number;
    accuracyPct: number;
    elapsedMs: number;
    targetLanguage: string;
    diamondsAwarded: number;
    cashPrizeInr?: number;
    cashPayoutStatus?: string;
  }>;
  entries?: TournamentEntry[];
}

export interface ImageLearningObject {
  targetWord: string;
  knownWord: string;
  phonetic: string;
  partOfSpeech: string;
}

export interface ImageLearningExercise {
  id: string;
  title: string;
  sceneCaption: string;
  targetLanguage: string;
  knownLanguage: string;
  imageSrc: string;
  sourceMode: 'offline_scene' | 'uploaded_photo';
  objects: ImageLearningObject[];
  comprehensionPrompt: string;
  options: string[];
  correctAnswer: string;
  sentencePromptKnown: string;
  sentenceTargetExpected: string;
  sentenceTokens: string[];
  explanation: string;
  analyzedBy: 'local_offline_engine' | 'gemini_gateway';
}

export interface AdminLiveConfig {
  version: number;
  updatedAt: string;
  maintenanceMode: boolean;
  aiGatewayEnabled?: boolean;
  plans: AdminPlanOverride[];
  freePlanConfig?: FreePlanConfig;
  banners: AdminBanner[];
  contentItems: AdminContentItem[];
  announcements: AdminAnnouncement[];
  championships: AdminChampionship[];
}

export interface PentestProbeResult {
  id: string;
  target: 'App' | 'Admin Panel' | 'Payment Gateway' | 'Auth & 2FA' | 'AI Gateway' | 'Tournament';
  attackName: string;
  safe: boolean;
  statusCode: number;
  detail: string;
}

export interface R2AssetRecord {
  key: string;
  category: 'audio' | 'pack' | 'media' | 'backup';
  contentType: string;
  sizeBytes: number;
  sha256: string;
  storageMode: 'cloudflare_r2' | 'local_encrypted_mirror';
  uploadedBy: string;
  createdAt: string;
}

export interface EcosystemInfrastructureStatus {
  securityLayersCount: number;
  platforms: {
    androidApp: boolean;
    desktopWebsite: boolean;
    commonBackend: boolean;
  };
  cloudflareWorkers: {
    entryPath: string;
    wranglerConfigPath: string;
    d1SchemaPath: string;
    d1Configured: boolean;
    d1DatabaseId: string | null;
    accountConfigured: boolean;
  };
  cloudflareR2: {
    configured: boolean;
    bucketName: string | null;
    publicUrl: string | null;
    assetsCount: number;
    mode: 'cloudflare_r2' | 'local_encrypted_mirror';
  };
  clerkAuth: {
    configured: boolean;
    gmailAuthEnabled: boolean;
    anonymousFallbackEnabled: boolean;
  };
  payments: {
    razorpayWebEnabled: boolean;
    razorpayConfigured: boolean;
    razorpayKeyId: string | null;
    googlePlayAndroidEnabled: boolean;
    googlePlayConfigured: boolean;
    googlePlayPackageName: string;
  };
}
