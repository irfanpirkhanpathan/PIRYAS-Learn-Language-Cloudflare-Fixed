import { useCallback, useEffect, useRef, useState } from 'react';
import { Ban, Compass, Layers, ShieldCheck, Sparkles, Trophy, User, Wrench } from 'lucide-react';
import { App as CapApp } from '@capacitor/app';
import { Network } from '@capacitor/network';
import { AdminPanel } from './components/AdminPanel';
import { ChallengesHub, type ChallengeSubMode } from './components/ChallengesHub';
import { FullScreenInterstitialAd, GoogleAdSlot } from './components/GoogleAdSlot';
import { GmailAuthModal } from './components/GmailAuthModal';
import { GuidedLessonModal } from './components/GuidedLessonModal';
import { GuidedPathView } from './components/GuidedPathView';
import { Header } from './components/Header';
import { KnownLanguageModal } from './components/KnownLanguageModal';
import { LanguagesHub } from './components/LanguagesHub';
import { LeaderboardChatHub } from './components/LeaderboardChatHub';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PaymentGatewayModal, type PaidPlanChoice } from './components/PaymentGatewayModal';
import { PiryasAICoach } from './components/PiryasAICoach';
import { ProfileHub } from './components/ProfileHub';
import { ReferHub } from './components/ReferHub';
import { SubscriptionHub } from './components/SubscriptionHub';
import { TournamentHub } from './components/TournamentHub';
import { WebsiteLandingView } from './components/WebsiteLandingView';
import {
  AD_WATCH_DIAMOND_REWARD,
  AVATAR_FRAMES,
  getLeaderboardDiamondReward,
  HEART_REFILL_DIAMOND_COST,
  SUBSCRIPTION_DIAMOND_BONUS,
} from './data/gamification';
import { getLanguageByCode } from './data/languages';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { playFeedbackTone, setCloudTtsAllowed } from './lib/audio';
import { secureLockSession } from './lib/authSecurity';
import { isAndroidNativeApp, queryNativePlayPurchasesToRestore } from './lib/googlePlayBilling';
import {
  apiFetch,
  fetchLearnerMe,
  getOrCreateLocalAnonUid,
  logoutLearnerSession,
  restoreExistingGmailSession,
  type LearnerSessionState,
} from './lib/learnerAuth';
import { testConnection } from './lib/firebase';
import {
  getAllOfflinePacks,
  loadLocalState,
  loadPrivacySettings,
  runCrashRecoveryAndIntegrityCheck,
  saveLocalState,
  savePrivacySettings,
} from './lib/offlineDb';
import type {
  AdminLiveConfig,
  GuidedPathItem,
  IntegrityReport,
  LanguageProgressData,
  NavTab,
  OfflinePackMeta,
  PendingSyncAction,
  PrivacySettings,
  PurchaseReceipt,
  UserProfile,
} from './types/piryas';

const MAX_HEARTS = 5;
const HEART_RECOVERY_MS = 3600_000; // 1 hour per heart
const HEARTS_STORAGE_KEY = 'piryas_hearts_v1';

interface HeartStoreState {
  hearts: number;
  nextRecoveryAt: number | null;
}

function loadInitialHeartState(): HeartStoreState {
  if (typeof window === 'undefined') {
    return { hearts: MAX_HEARTS, nextRecoveryAt: null };
  }
  try {
    const raw = localStorage.getItem(HEARTS_STORAGE_KEY);
    if (!raw) return { hearts: MAX_HEARTS, nextRecoveryAt: null };
    const parsed = JSON.parse(raw) as Partial<HeartStoreState>;
    let h = typeof parsed.hearts === 'number' ? Math.max(0, Math.min(MAX_HEARTS, parsed.hearts)) : MAX_HEARTS;
    let nextAt = typeof parsed.nextRecoveryAt === 'number' ? parsed.nextRecoveryAt : null;
    if (h < MAX_HEARTS && nextAt !== null) {
      const now = Date.now();
      if (now >= nextAt) {
        const gained = 1 + Math.floor((now - nextAt) / HEART_RECOVERY_MS);
        h = Math.min(MAX_HEARTS, h + gained);
        nextAt = h >= MAX_HEARTS ? null : nextAt + gained * HEART_RECOVERY_MS;
      }
    } else if (h >= MAX_HEARTS) {
      nextAt = null;
    }
    return { hearts: h, nextRecoveryAt: nextAt };
  } catch {
    return { hearts: MAX_HEARTS, nextRecoveryAt: null };
  }
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function yesterdayIsoDate(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

function generateReferralCode(uid?: string): string {
  const seed = (uid || `${Date.now()}`).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const tail = (seed.slice(0, 5) || 'LEARN').padEnd(5, 'X');
  return `PIRYAS-${tail}`;
}

function createDefaultProfile(): UserProfile {
  const resolvedUid = getOrCreateLocalAnonUid();
  return {
    uid: resolvedUid,
    displayName: 'Polyglot Learner',
    xp: 0,
    weeklyXp: 0,
    monthlyXp: 0,
    gems: 0,
    streak: 1,
    streakFreezes: 1,
    dailyGoal: 50,
    dailyXpToday: 0,
    lastActiveDate: todayIsoDate(),
    activeLanguage: 'en',
    knownLanguage: 'hi',
    referralCode: generateReferralCode(resolvedUid),
    referralsCount: 0,
    activeFrameId: 'slate',
    unlockedFrames: ['slate'],
    earnedBadges: [],
    subscriptionPlan: 'free',
    subscriptionStatus: 'inactive',
    freeHintsRemaining: 10,
    unlimitedHints: false,
    weeklyHistory: [0, 0, 0, 0, 0, 0, 0],
  };
}

function evaluateUnlockedRewards(
  profile: UserProfile,
  progressMap: Record<string, LanguageProgressData>,
  offlinePacksCount: number,
  hasDuelActivity: boolean
): { unlockedFrames: string[]; earnedBadges: string[]; newlyEarned: boolean } {
  const frameSet = new Set(profile.unlockedFrames);
  AVATAR_FRAMES.forEach((frame) => {
    if (frame.plusOnly && profile.subscriptionStatus === 'active') frameSet.add(frame.id);
    if (!frame.plusOnly) {
      const xpOk = frame.minXp !== undefined && profile.xp >= frame.minXp;
      const streakOk = frame.minStreak !== undefined && profile.streak >= frame.minStreak;
      if (xpOk || streakOk) frameSet.add(frame.id);
    }
  });

  const badgeSet = new Set(profile.earnedBadges);
  const allMastered = Object.values(progressMap).reduce((s, p) => s + p.masteredCards.length, 0);
  const allGrammar = Object.values(progressMap).reduce((s, p) => s + p.completedGrammar.length, 0);
  const activeLanguagesCount = Object.values(progressMap).filter(
    (p) => p.xp > 0 || p.masteredCards.length > 0 || p.completedGrammar.length > 0
  ).length;

  if (allMastered >= 1) badgeSet.add('first_word');
  if (allGrammar >= 5) badgeSet.add('grammar_architect');
  if (profile.dailyXpToday >= profile.dailyGoal) badgeSet.add('daily_goal_hit');
  if (profile.streak >= 3) badgeSet.add('streak_three');
  if (profile.streak >= 7) badgeSet.add('streak_seven');
  if (activeLanguagesCount >= 3) badgeSet.add('polyglot_trio');
  if (profile.xp >= 500) badgeSet.add('xp_500');
  if (offlinePacksCount >= 1) badgeSet.add('offline_explorer');
  if (hasDuelActivity) badgeSet.add('social_duelist');
  if (profile.subscriptionStatus === 'active') badgeSet.add('plus_patron');

  const unlockedFrames = Array.from(frameSet);
  const earnedBadges = Array.from(badgeSet);
  const newlyEarned =
    unlockedFrames.length > profile.unlockedFrames.length ||
    earnedBadges.length > profile.earnedBadges.length;

  return { unlockedFrames, earnedBadges, newlyEarned };
}

export default function App() {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<NavTab>('path');
  const [challengeSubMode, setChallengeSubMode] = useState<ChallengeSubMode>('phases');
  const [forcedOffline, setForcedOffline] = useState(false);
  const [darkMode, setDarkMode] = useState(() => {
    if (typeof window !== 'undefined') {
      return localStorage.getItem('piryas_theme') === 'dark';
    }
    return false;
  });

  const [profile, setProfile] = useState<UserProfile>(() => createDefaultProfile());
  const [progressMap, setProgressMap] = useState<Record<string, LanguageProgressData>>({});
  const [receipts, setReceipts] = useState<PurchaseReceipt[]>([]);
  const [offlinePacks, setOfflinePacks] = useState<OfflinePackMeta[]>([]);
  const [pendingQueue, setPendingQueue] = useState<PendingSyncAction[]>([]);
  const [plusModalOpen, setPlusModalOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [paymentInitialPlan, setPaymentInitialPlan] = useState<PaidPlanChoice>('ad_free');
  const [knownModalOpen, setKnownModalOpen] = useState(false);
  const [privacySettings, setPrivacySettings] = useState<PrivacySettings>({
    allowOnlineAi: true,
    allowCloudSync: true,
    allowCloudTts: true,
    encryptLocalVault: true,
    autoLockMinutes: 30,
    updatedAt: new Date().toISOString(),
  });
  const [integrityReport, setIntegrityReport] = useState<IntegrityReport | null>(null);
  // Strict in-memory Admin bearer session (never stored in localStorage/sessionStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [liveConfig, setLiveConfig] = useState<AdminLiveConfig | null>(null);
  const [serverUserStatus, setServerUserStatus] = useState<{
    isBlocked: boolean;
    blockedReason: string | null;
    isVerified: boolean;
    subscriptionStatus: 'inactive' | 'active';
    subscriptionPlan: UserProfile['subscriptionPlan'];
    subscriptionStartsAtIso?: string;
    subscriptionExpiresAtIso?: string;
    renewalStatus?: UserProfile['renewalStatus'];
    aiCoachUnlocked: boolean;
    grantedByAdmin?: boolean;
  } | null>(null);

  const [authErrorBanner, setAuthErrorBanner] = useState<string | null>(null);
  const [authBootChecked, setAuthBootChecked] = useState(false);
  const [hasVerifiedLearnerSession, setHasVerifiedLearnerSession] = useState(false);
  const lastSyncFingerprintRef = useRef<string>('');
  const isAdminAuthorized = Boolean(adminToken);

  const applyHydratedServerSession = useCallback((sess: LearnerSessionState) => {
    const us = sess.userStatus;
    if (us) {
      setServerUserStatus({
        isBlocked: Boolean(us.isBlocked),
        blockedReason: us.blockedReason || null,
        isVerified: Boolean(us.isVerified),
        subscriptionStatus: us.subscriptionStatus,
        subscriptionPlan: us.subscriptionPlan,
        subscriptionStartsAtIso: us.subscriptionStartsAtIso,
        subscriptionExpiresAtIso: us.subscriptionExpiresAtIso,
        renewalStatus: us.renewalStatus,
        aiCoachUnlocked: Boolean(us.aiCoachUnlocked),
        grantedByAdmin: Boolean(us.grantedByAdmin),
      });
    }

    setProfile((prev) => {
      const next: UserProfile = {
        ...prev,
        uid: sess.uid || prev.uid,
        email: sess.email || us?.email || prev.email,
        authProvider: sess.authProvider || us?.authProvider || 'gmail',
        emailVerified: true,
        displayName:
          sess.displayName ||
          us?.displayName ||
          (prev.displayName === 'Polyglot Learner' ? (sess.email || '').split('@')[0] : prev.displayName),
        referralCode: generateReferralCode(sess.uid || prev.uid),
        activeLanguage: us?.activeLanguage || prev.activeLanguage,
        knownLanguage: us?.knownLanguage || prev.knownLanguage,
        xp: typeof us?.xp === 'number' ? Math.max(prev.uid === sess.uid ? prev.xp : 0, us.xp) : prev.xp,
        streak: typeof us?.streak === 'number' ? Math.max(prev.uid === sess.uid ? prev.streak : 1, us.streak) : prev.streak,
        gems: typeof us?.gems === 'number' ? Math.max(prev.uid === sess.uid ? prev.gems : 0, us.gems) : prev.gems,
        dailyGoal: typeof us?.dailyGoal === 'number' ? us.dailyGoal : prev.dailyGoal,
        activeFrameId: us?.activeFrameId || prev.activeFrameId,
        unlockedFrames: Array.isArray(us?.unlockedFrames) && us.unlockedFrames.length > 0 ? us.unlockedFrames : prev.unlockedFrames,
        earnedBadges: Array.isArray(us?.earnedBadges) ? us.earnedBadges : prev.earnedBadges,
        freeHintsRemaining: typeof us?.freeHintsRemaining === 'number' ? us.freeHintsRemaining : prev.freeHintsRemaining,
        subscriptionPlan: us?.subscriptionPlan || prev.subscriptionPlan,
        subscriptionStatus: us?.subscriptionStatus || prev.subscriptionStatus,
        subscriptionStartsAtIso: us?.subscriptionStartsAtIso ?? prev.subscriptionStartsAtIso,
        subscriptionExpiresAtIso: us?.subscriptionExpiresAtIso ?? prev.subscriptionExpiresAtIso,
        renewalStatus: us?.renewalStatus ?? prev.renewalStatus,
        unlimitedHints: us?.unlimitedHints ?? prev.unlimitedHints,
      };
      void saveLocalState({ profile: next });
      return next;
    });

    if (sess.languageProgress && Object.keys(sess.languageProgress).length > 0) {
      setProgressMap((prev) => {
        const merged: Record<string, LanguageProgressData> = { ...prev };
        for (const [langCode, srvLp] of Object.entries(sess.languageProgress!)) {
          const curLp = merged[langCode];
          merged[langCode] = {
            uid: sess.uid,
            langCode,
            xp: Math.max(curLp?.xp || 0, srvLp.xp || 0),
            masteredCards: Array.from(new Set([...(curLp?.masteredCards || []), ...(srvLp.masteredCards || [])])),
            completedGrammar: Array.from(new Set([...(curLp?.completedGrammar || []), ...(srvLp.completedGrammar || [])])),
            updatedAt: srvLp.updatedAt || curLp?.updatedAt || new Date().toISOString(),
          };
        }
        void saveLocalState({ progressMap: merged });
        return merged;
      });
    }

    if ((sess.authProvider === 'gmail' || sess.authProvider === 'clerk') && sess.email) {
      setHasVerifiedLearnerSession(true);
    }
  }, []);

  const [lastNonSubscriptionTab, setLastNonSubscriptionTab] = useState<NavTab>('path');
  const [interstitialAdOpen, setInterstitialAdOpen] = useState(false);

  const plusModalOpenRef = useRef(plusModalOpen);
  plusModalOpenRef.current = plusModalOpen;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const lastNonSubTabRef = useRef(lastNonSubscriptionTab);
  lastNonSubTabRef.current = lastNonSubscriptionTab;
  const ignoreNextPopRef = useRef(false);

  const openCheckout = useCallback((planId: PaidPlanChoice = 'ad_free') => {
    setPaymentInitialPlan(planId);
    setPlusModalOpen(true);
  }, []);

  const handleClosePlusModal = useCallback(() => {
    setPlusModalOpen(false);
    if (
      typeof window !== 'undefined' &&
      (window.history.state as { piryasScreen?: string } | null)?.piryasScreen === 'subscription_modal'
    ) {
      ignoreNextPopRef.current = true;
      window.history.back();
    }
  }, []);

  const handleExitSubscriptionTab = useCallback(() => {
    const target =
      lastNonSubTabRef.current === 'subscription' ? 'path' : lastNonSubTabRef.current;
    setActiveTab(target);
    if (
      typeof window !== 'undefined' &&
      (window.history.state as { piryasScreen?: string } | null)?.piryasScreen === 'subscription_tab'
    ) {
      ignoreNextPopRef.current = true;
      window.history.back();
    }
  }, []);

  const handleSelectNavTab = useCallback((nextTab: NavTab) => {
    if (
      nextTab !== 'subscription' &&
      typeof window !== 'undefined' &&
      (window.history.state as { piryasScreen?: string } | null)?.piryasScreen === 'subscription_tab'
    ) {
      window.history.replaceState(
        null,
        '',
        window.location.pathname + window.location.search + window.location.hash
      );
    }
    setActiveTab(nextTab);
  }, []);
  const [activeGuidedPath, setActiveGuidedPath] = useState<GuidedPathItem | null>(null);
  const [heartState, setHeartState] = useState<HeartStoreState>(() => loadInitialHeartState());
  const [secondsUntilNextHeart, setSecondsUntilNextHeart] = useState<number | null>(() => {
    const init = loadInitialHeartState();
    return init.hearts < MAX_HEARTS && init.nextRecoveryAt
      ? Math.max(1, Math.ceil((init.nextRecoveryAt - Date.now()) / 1000))
      : null;
  });
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [celebrateStreakKey, setCelebrateStreakKey] = useState(0);
  const [claimedLeaderboardPeriod, setClaimedLeaderboardPeriod] = useState<string | null>(null);

  useEffect(() => {
    try {
      setClaimedLeaderboardPeriod(localStorage.getItem(`piryas_lb_claim_${profile.uid}`));
    } catch {
      setClaimedLeaderboardPeriod(null);
    }
  }, [profile.uid]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage((cur) => (cur === msg ? null : cur)), 3500);
  }, []);

  const triggerStreakCelebrationIfHit = useCallback(
    (prevDailyXp: number, prevDate: string, nextDailyXp: number, goal: number, today: string) => {
      const crossedGoalToday = (prevDate !== today || prevDailyXp < goal) && nextDailyXp >= goal;
      let alreadyCelebratedToday = false;
      try {
        alreadyCelebratedToday = localStorage.getItem('piryas_streak_celebrated_date') === today;
      } catch {
        // ignore storage errors
      }
      if (crossedGoalToday && !alreadyCelebratedToday) {
        try {
          localStorage.setItem('piryas_streak_celebrated_date', today);
        } catch {
          // ignore storage errors
        }
        setCelebrateStreakKey((k) => k + 1);
        playFeedbackTone('levelup');
        showToast('Daily Streak Milestone Completed!');
      }
    },
    [showToast]
  );

  useEffect(() => {
    if (celebrateStreakKey === 0) return;
    const timer = setTimeout(() => setCelebrateStreakKey(0), 5500);
    return () => clearTimeout(timer);
  }, [celebrateStreakKey]);

  // Persist hearts + run live 1-hour heart recovery ticker
  useEffect(() => {
    try {
      localStorage.setItem(HEARTS_STORAGE_KEY, JSON.stringify(heartState));
    } catch {
      // ignore storage quota errors
    }

    if (heartState.hearts >= MAX_HEARTS || heartState.nextRecoveryAt === null) {
      setSecondsUntilNextHeart(null);
      return;
    }

    const updateTick = () => {
      const now = Date.now();
      const target = heartState.nextRecoveryAt;
      if (target === null) {
        setSecondsUntilNextHeart(null);
        return;
      }
      if (now >= target) {
        const gained = 1 + Math.floor((now - target) / HEART_RECOVERY_MS);
        const nextHearts = Math.min(MAX_HEARTS, heartState.hearts + gained);
        const nextAt = nextHearts >= MAX_HEARTS ? null : target + gained * HEART_RECOVERY_MS;
        setHeartState({ hearts: nextHearts, nextRecoveryAt: nextAt });
        showToast('+1 Heart recovered!');
      } else {
        setSecondsUntilNextHeart(Math.max(1, Math.ceil((target - now) / 1000)));
      }
    };

    updateTick();
    const id = setInterval(updateTick, 1000);
    return () => clearInterval(id);
  }, [heartState, showToast]);

  // Theme class sync
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem('piryas_theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('piryas_theme', 'light');
    }
  }, [darkMode]);

  const refreshOfflinePacks = useCallback(async () => {
    const packs = await getAllOfflinePacks();
    setOfflinePacks(packs);
  }, []);

  // Boot: load encrypted local state, run WAL crash recovery & load privacy controls
  useEffect(() => {
    void testConnection();
    refreshOfflinePacks();
    runCrashRecoveryAndIntegrityCheck().then((report) => {
      setIntegrityReport(report);
    });
    loadPrivacySettings().then((settings) => {
      setPrivacySettings(settings);
      setCloudTtsAllowed(settings.allowCloudTts);
    });
    loadLocalState().then((local) => {
      const localProfile = local.profile
        ? {
            ...local.profile,
            uid:
              local.profile.uid && local.profile.uid !== 'local-learner'
                ? local.profile.uid
                : getOrCreateLocalAnonUid(),
          }
        : null;
      if (localProfile) setProfile(localProfile);
      if (local.progressMap) setProgressMap(local.progressMap);
      if (local.receipts) setReceipts(local.receipts);
      if (local.pendingQueue) setPendingQueue(local.pendingQueue);

      if (typeof navigator === 'undefined' || navigator.onLine) {
        void restoreExistingGmailSession()
          .then((sess) => {
            if (sess) {
              applyHydratedServerSession(sess);
            } else {
              setHasVerifiedLearnerSession(false);
            }
          })
          .finally(() => {
            setAuthBootChecked(true);
          });
      } else if (localProfile?.email && (localProfile.authProvider === 'gmail' || localProfile.authProvider === 'clerk')) {
        setHasVerifiedLearnerSession(true);
        setAuthBootChecked(true);
      } else {
        setAuthBootChecked(true);
      }
    });
  }, [refreshOfflinePacks, applyHydratedServerSession]);

  // Direct /admin and #admin route detection (protected strictly inside AdminPanel by Email/UniqueID + Passcode + 2FA)
  useEffect(() => {
    const syncAdminRoute = () => {
      if (window.location.pathname === '/admin' || window.location.hash === '#admin') {
        setActiveTab('admin');
      }
    };
    syncAdminRoute();
    window.addEventListener('hashchange', syncAdminRoute);
    window.addEventListener('popstate', syncAdminRoute);
    return () => {
      window.removeEventListener('hashchange', syncAdminRoute);
      window.removeEventListener('popstate', syncAdminRoute);
    };
  }, []);

  // Guard: never allow public learners onto 'security' tab (moved strictly inside Admin Panel)
  useEffect(() => {
    if (activeTab === 'security') {
      setActiveTab(isAdminAuthorized ? 'admin' : 'path');
    }
  }, [activeTab, isAdminAuthorized]);

  // Track last non-subscription tab & wire Browser Back button cleanly for Subscription screens
  useEffect(() => {
    if (activeTab !== 'subscription') {
      setLastNonSubscriptionTab(activeTab);
    }
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (plusModalOpen) {
      const cur = (window.history.state as { piryasScreen?: string } | null)?.piryasScreen;
      if (cur !== 'subscription_modal') {
        window.history.pushState(
          { ...(window.history.state || {}), piryasScreen: 'subscription_modal' },
          ''
        );
      }
    }
  }, [plusModalOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (activeTab === 'subscription' && !plusModalOpen) {
      const cur = (window.history.state as { piryasScreen?: string } | null)?.piryasScreen;
      if (cur !== 'subscription_tab') {
        window.history.pushState(
          { ...(window.history.state || {}), piryasScreen: 'subscription_tab' },
          ''
        );
      }
    }
  }, [activeTab, plusModalOpen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSubscriptionPopState = () => {
      if (ignoreNextPopRef.current) {
        ignoreNextPopRef.current = false;
        return;
      }
      if (window.location.pathname === '/admin' || window.location.hash === '#admin') {
        return;
      }
      if (plusModalOpenRef.current) {
        setPlusModalOpen(false);
        return;
      }
      if (activeTabRef.current === 'subscription') {
        const target =
          lastNonSubTabRef.current === 'subscription' ? 'path' : lastNonSubTabRef.current;
        setActiveTab(target);
      }
    };
    window.addEventListener('popstate', handleSubscriptionPopState);
    return () => window.removeEventListener('popstate', handleSubscriptionPopState);
  }, []);

  // Live Admin -> App real-time broadcast via SSE-first (with 25s error-only fallback polling)
  useEffect(() => {
    if (!isOnline || forcedOffline) return;
    let cancelled = false;
    let es: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const pullLive = async () => {
      try {
        const resp = await fetch('/api/public/live-config');
        if (resp.ok && !cancelled) {
          const data = (await resp.json()) as AdminLiveConfig;
          setLiveConfig(data);
        }
      } catch {
        // offline
      }
    };

    const startPoll = () => {
      if (pollTimer) return;
      void pullLive();
      pollTimer = setInterval(() => {
        if (!cancelled) void pullLive();
      }, 25_000);
    };

    try {
      es = new EventSource('/api/public/stream');
      es.onmessage = (evt) => {
        if (cancelled) return;
        try {
          const parsed = JSON.parse(evt.data) as AdminLiveConfig;
          setLiveConfig(parsed);
        } catch {
          // ignore
        }
      };
      es.onerror = () => {
        es?.close();
        es = null;
        startPoll();
      };
    } catch {
      startPoll();
    }

    return () => {
      cancelled = true;
      es?.close();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [isOnline, forcedOffline]);

  // Sync active learner telemetry, language progress & server-authoritative subscription/moderation (4s debounced & deduped)
  useEffect(() => {
    if (!isOnline || forcedOffline || !profile.uid || !hasVerifiedLearnerSession) return;
    let cancelled = false;
    const latestReceipt =
      receipts.find(
        (r) =>
          r.planId !== 'hints_20' &&
          (r.status === 'paid' || r.status === 'succeeded') &&
          Boolean(r.signature)
      ) || receipts[0];

    const payloadObj = {
      uid: profile.uid,
      displayName: profile.displayName,
      email: profile.email || '',
      activeLanguage: profile.activeLanguage,
      knownLanguage: profile.knownLanguage,
      xp: profile.xp,
      streak: profile.streak,
      gems: profile.gems,
      dailyGoal: profile.dailyGoal,
      activeFrameId: profile.activeFrameId,
      unlockedFrames: profile.unlockedFrames,
      earnedBadges: profile.earnedBadges,
      freeHintsRemaining: profile.freeHintsRemaining,
      languageProgress: progressMap,
      receipt: latestReceipt
        ? {
            transactionId: latestReceipt.transactionId,
            uid: latestReceipt.uid,
            planId: latestReceipt.planId,
            amountCents: latestReceipt.amountCents,
            receiptTimestamp: latestReceipt.createdAtIso,
            signature: latestReceipt.signature,
          }
        : undefined,
    };

    const fingerprint = JSON.stringify(payloadObj);
    if (fingerprint === lastSyncFingerprintRef.current) {
      return;
    }

    const syncNow = async () => {
      try {
        const resp = await apiFetch('/api/public/sync-user', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: fingerprint,
        });
        if (!resp.ok || cancelled) return;
        lastSyncFingerprintRef.current = fingerprint;
        const data = (await resp.json()) as {
          userStatus?: {
            isVerified: boolean;
            isBlocked: boolean;
            blockedReason: string | null;
            subscriptionPlan: UserProfile['subscriptionPlan'];
            subscriptionStatus: 'inactive' | 'active';
            subscriptionStartsAtIso?: string;
            subscriptionExpiresAtIso?: string;
            renewalStatus?: UserProfile['renewalStatus'];
            aiCoachUnlocked: boolean;
            grantedByAdmin?: boolean;
          };
        };
        if (data.userStatus && !cancelled) {
          setServerUserStatus(data.userStatus);
          const us = data.userStatus;
          if (
            us.subscriptionStatus === 'inactive' &&
            (us.renewalStatus === 'cancelled' || us.renewalStatus === 'expired')
          ) {
            setProfile((prev) => {
              if (prev.subscriptionStatus === 'inactive' && prev.renewalStatus === us.renewalStatus) {
                return prev;
              }
              const next: UserProfile = {
                ...prev,
                subscriptionStatus: 'inactive',
                subscriptionPlan: 'free',
                unlimitedHints: false,
                renewalStatus: us.renewalStatus,
                subscriptionExpiresAtIso: us.subscriptionExpiresAtIso,
              };
              void saveLocalState({ profile: next });
              return next;
            });
          } else if (us.subscriptionStatus === 'active') {
            setProfile((prev) => {
              if (
                prev.subscriptionStartsAtIso === us.subscriptionStartsAtIso &&
                prev.subscriptionExpiresAtIso === us.subscriptionExpiresAtIso &&
                prev.renewalStatus === us.renewalStatus
              ) {
                return prev;
              }
              const next: UserProfile = {
                ...prev,
                subscriptionStartsAtIso: us.subscriptionStartsAtIso ?? prev.subscriptionStartsAtIso,
                subscriptionExpiresAtIso: us.subscriptionExpiresAtIso ?? prev.subscriptionExpiresAtIso,
                renewalStatus: us.renewalStatus ?? prev.renewalStatus,
              };
              void saveLocalState({ profile: next });
              return next;
            });
          }
        }
      } catch {
        // offline or transient rate-limit
      }
    };

    const timer = setTimeout(syncNow, 4000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    isOnline,
    forcedOffline,
    hasVerifiedLearnerSession,
    profile.uid,
    profile.displayName,
    profile.email,
    profile.activeLanguage,
    profile.knownLanguage,
    profile.xp,
    profile.streak,
    profile.gems,
    profile.dailyGoal,
    profile.activeFrameId,
    profile.unlockedFrames,
    profile.earnedBadges,
    profile.freeHintsRemaining,
    progressMap,
    receipts,
    liveConfig?.version,
  ]);

  // Sync offline queue status locally when online (strict cross-user isolation — zero peer queries)
  const syncPendingQueue = useCallback(async () => {
    if (!isOnline || forcedOffline || pendingQueue.length === 0) return;
    setPendingQueue([]);
    await saveLocalState({ pendingQueue: [] });
    showToast('Offline progress synced securely.');
  }, [isOnline, forcedOffline, pendingQueue.length, showToast]);

  // Core progression mutator (works both online & offline)
  const recordLearningProgress = useCallback(
    async (kind: 'card' | 'grammar', langCode: string, itemId: string, xpEarned: number) => {
      const today = todayIsoDate();
      const currentLp: LanguageProgressData = progressMap[langCode] || {
        uid: profile.uid,
        langCode,
        xp: 0,
        masteredCards: [],
        completedGrammar: [],
      };

      const nextCards =
        kind === 'card' && itemId && !currentLp.masteredCards.includes(itemId)
          ? [...currentLp.masteredCards, itemId]
          : currentLp.masteredCards;
      const nextGrammar =
        kind === 'grammar' && itemId && !currentLp.completedGrammar.includes(itemId)
          ? [...currentLp.completedGrammar, itemId]
          : currentLp.completedGrammar;

      const updatedLp: LanguageProgressData = {
        ...currentLp,
        uid: profile.uid,
        xp: currentLp.xp + xpEarned,
        masteredCards: nextCards,
        completedGrammar: nextGrammar,
      };
      const nextProgressMap = { ...progressMap, [langCode]: updatedLp };

      // Streak computation
      let nextStreak = profile.streak;
      let nextDailyXp = profile.dailyXpToday;
      if (profile.lastActiveDate !== today) {
        nextStreak = profile.lastActiveDate === yesterdayIsoDate() ? profile.streak + 1 : Math.max(1, profile.streak);
        nextDailyXp = xpEarned;
      } else {
        nextDailyXp += xpEarned;
      }

      const candidateProfile: UserProfile = {
        ...profile,
        xp: profile.xp + xpEarned,
        weeklyXp: profile.weeklyXp + xpEarned,
        monthlyXp: (profile.monthlyXp ?? profile.weeklyXp) + xpEarned,
        gems: profile.gems,
        streak: nextStreak,
        dailyXpToday: nextDailyXp,
        lastActiveDate: today,
        activeLanguage: langCode,
      };

      const rewards = evaluateUnlockedRewards(
        candidateProfile,
        nextProgressMap,
        offlinePacks.length,
        false
      );
      if (rewards.newlyEarned) {
        playFeedbackTone('levelup');
        showToast('New badge or avatar frame unlocked!');
      }

      const finalProfile: UserProfile = {
        ...candidateProfile,
        unlockedFrames: rewards.unlockedFrames,
        earnedBadges: rewards.earnedBadges,
      };

      setProgressMap(nextProgressMap);
      setProfile(finalProfile);
      triggerStreakCelebrationIfHit(
        profile.dailyXpToday,
        profile.lastActiveDate,
        finalProfile.dailyXpToday,
        finalProfile.dailyGoal,
        today
      );

      if (!isOnline || forcedOffline) {
        const queued: PendingSyncAction[] = [
          ...pendingQueue,
          {
            id: `${Date.now()}-${Math.random()}`,
            type: kind === 'card' ? 'card_mastered' : 'grammar_completed',
            langCode,
            itemId,
            xpDelta: xpEarned,
            timestamp: new Date().toISOString(),
          },
        ];
        setPendingQueue(queued);
        await saveLocalState({
          profile: finalProfile,
          progressMap: nextProgressMap,
          pendingQueue: queued,
        });
      } else {
        await saveLocalState({ profile: finalProfile, progressMap: nextProgressMap });
      }
    },
    [
      progressMap,
      profile,
      offlinePacks.length,
      isOnline,
      forcedOffline,
      pendingQueue,
      showToast,
      triggerStreakCelebrationIfHit,
    ]
  );

  // Re-evaluate offline explorer badge when packs change
  useEffect(() => {
    if (offlinePacks.length > 0 && !profile.earnedBadges.includes('offline_explorer')) {
      const nextBadges = [...profile.earnedBadges, 'offline_explorer'];
      const next = { ...profile, earnedBadges: nextBadges };
      setProfile(next);
      void saveLocalState({ profile: next });
    }
  }, [offlinePacks.length, profile]);

  const handleSignOut = async () => {
    secureLockSession();
    setAdminToken(null);
    setHasVerifiedLearnerSession(false);
    setServerUserStatus(null);
    lastSyncFingerprintRef.current = '';
    await logoutLearnerSession(false);
    const local = createDefaultProfile();
    setProfile(local);
    setProgressMap({});
    setReceipts([]);
    await saveLocalState({ profile: local, progressMap: {}, receipts: [] });
    setActiveTab('path');
    showToast('Signed out & local encrypted vault locked.');
  };

  const handleEarnCoachXp = useCallback(
    async (langCode: string, xp: number) => {
      await recordLearningProgress('grammar', langCode, '', xp);
    },
    [recordLearningProgress]
  );

  const handleUpdatePrivacySettings = useCallback(
    async (next: PrivacySettings) => {
      setPrivacySettings(next);
      setCloudTtsAllowed(next.allowCloudTts);
      await savePrivacySettings(next);
      showToast('Privacy & security preferences saved locally.');
    },
    [showToast]
  );

  const handleRestoreCompleted = useCallback(async () => {
    const [local, settings, report] = await Promise.all([
      loadLocalState(),
      loadPrivacySettings(),
      runCrashRecoveryAndIntegrityCheck(),
    ]);
    if (local.profile) setProfile(local.profile);
    if (local.progressMap) setProgressMap(local.progressMap);
    if (local.receipts) setReceipts(local.receipts);
    if (local.pendingQueue) setPendingQueue(local.pendingQueue);
    setPrivacySettings(settings);
    setCloudTtsAllowed(settings.allowCloudTts);
    setIntegrityReport(report);
    await refreshOfflinePacks();
    showToast('Encrypted backup verified & restored cleanly.');
  }, [refreshOfflinePacks, showToast]);

  const handleWipeCompleted = useCallback(async () => {
    secureLockSession();
    const fresh = createDefaultProfile();
    setProfile(fresh);
    setProgressMap({});
    setReceipts([]);
    setPendingQueue([]);
    setOfflinePacks([]);
    const defaultPrivacy: PrivacySettings = {
      allowOnlineAi: true,
      allowCloudSync: true,
      allowCloudTts: true,
      encryptLocalVault: true,
      autoLockMinutes: 30,
      updatedAt: new Date().toISOString(),
    };
    setPrivacySettings(defaultPrivacy);
    setCloudTtsAllowed(true);
    const report = await runCrashRecoveryAndIntegrityCheck();
    setIntegrityReport(report);
    showToast('All local learning records and vault keys erased.');
  }, [showToast]);

  const handleRefreshIntegrity = useCallback(async () => {
    const report = await runCrashRecoveryAndIntegrityCheck();
    setIntegrityReport(report);
    return report;
  }, []);

  const handleSelectLanguageAndOpenChallenges = (langCode: string) => {
    const next = { ...profile, activeLanguage: langCode };
    setProfile(next);
    void saveLocalState({ profile: next });
    setChallengeSubMode('phases');
    setActiveTab('challenges');
  };

  const handleSaveLanguagePair = (knownCode: string, targetCode: string) => {
    localStorage.setItem('piryas_pair_chosen', '1');
    const next = { ...profile, knownLanguage: knownCode, activeLanguage: targetCode };
    setProfile(next);
    void saveLocalState({ profile: next });
    setKnownModalOpen(false);
    showToast(`Attached ${getLanguageByCode(knownCode).name} ↔ ${getLanguageByCode(targetCode).name}`);
  };

  const handleSwapLanguages = () => {
    const nextKnown = profile.activeLanguage;
    const nextTarget = profile.knownLanguage || 'en';
    const next = { ...profile, knownLanguage: nextKnown, activeLanguage: nextTarget };
    setProfile(next);
    void saveLocalState({ profile: next });
    showToast(`Reversed bridge: ${getLanguageByCode(nextKnown).name} → ${getLanguageByCode(nextTarget).name}`);
  };

  const handleRedeemReferral = (rawCode: string): { ok: boolean; message: string } => {
    const code = rawCode.trim().toUpperCase();
    if (profile.referredBy) {
      return { ok: false, message: 'Referral bonus already claimed for this account.' };
    }
    if (code === profile.referralCode) {
      return { ok: false, message: 'You cannot redeem your own referral code.' };
    }
    if (!/^PIRYAS-[A-Z0-9]{4,12}$/.test(code)) {
      return { ok: false, message: 'Enter a valid referral code (e.g., PIRYAS-WELCOME).' };
    }
    const next: UserProfile = {
      ...profile,
      xp: profile.xp + 150,
      weeklyXp: profile.weeklyXp + 150,
      monthlyXp: (profile.monthlyXp ?? profile.weeklyXp) + 150,
      gems: profile.gems,
      referralsCount: (profile.referralsCount || 0) + 1,
      referredBy: code,
    };
    setProfile(next);
    void saveLocalState({ profile: next });
    playFeedbackTone('chest');
    showToast('Referral claimed! +150 XP earned.');
    return { ok: true, message: 'Success! +150 XP added to your account.' };
  };

  const handleToggleForcedOffline = () => {
    if (!forcedOffline && profile.subscriptionStatus !== 'active') {
      showToast('Offline App Access starts at ₹200/mo (Ad-Free + AI Coach).');
      setPlusModalOpen(true);
      return;
    }
    setForcedOffline((prev) => !prev);
  };

  const handleUpdateDisplayName = (name: string) => {
    const next = { ...profile, displayName: name };
    setProfile(next);
    void saveLocalState({ profile: next });
  };

  const handleUpdateDailyGoal = (goal: number) => {
    const next = { ...profile, dailyGoal: goal };
    setProfile(next);
    void saveLocalState({ profile: next });
  };

  const handleSelectFrame = (frameId: string) => {
    if (!profile.unlockedFrames.includes(frameId)) return;
    const next = { ...profile, activeFrameId: frameId };
    setProfile(next);
    void saveLocalState({ profile: next });
  };

  const handleSuccessPurchase = async (receipt: PurchaseReceipt) => {
    const isHintsOnly = receipt.planId === 'hints_20';
    const framesSet = isHintsOnly
      ? new Set(profile.unlockedFrames)
      : new Set([...profile.unlockedFrames, 'obsidian_crown']);
    const badgesSet = isHintsOnly
      ? new Set(profile.earnedBadges)
      : new Set([...profile.earnedBadges, 'plus_patron']);

    let diamondBonus = 0;
    if (!isHintsOnly) {
      diamondBonus = SUBSCRIPTION_DIAMOND_BONUS;
      try {
        localStorage.setItem(`piryas_sub_1k_${profile.uid}`, '1');
      } catch {
        // ignore storage restrictions
      }
    }

    const isNonSubPass = receipt.planId === 'hints_20' || receipt.planId === 'tournament_entry';
    const nextPlanId =
      receipt.planId === 'tournament_entry'
        ? profile.subscriptionPlan
        : isHintsOnly && profile.subscriptionStatus === 'active'
          ? profile.subscriptionPlan
          : receipt.planId;

    const upgraded: UserProfile = {
      ...profile,
      subscriptionPlan: nextPlanId,
      subscriptionStatus: isNonSubPass ? profile.subscriptionStatus : 'active',
      subscriptionStartsAtIso: receipt.startsAtIso ?? profile.subscriptionStartsAtIso,
      subscriptionExpiresAtIso: receipt.expiresAtIso ?? profile.subscriptionExpiresAtIso,
      renewalStatus: receipt.renewalStatus ?? (isNonSubPass ? profile.renewalStatus : 'active'),
      unlimitedHints: true,
      gems: profile.gems + diamondBonus,
      streakFreezes: isNonSubPass ? profile.streakFreezes : profile.streakFreezes + 3,
      unlockedFrames: Array.from(framesSet),
      earnedBadges: Array.from(badgesSet),
      activeFrameId: isNonSubPass ? profile.activeFrameId : 'obsidian_crown',
    };

    const nextReceipts = [receipt, ...receipts];
    setProfile(upgraded);
    setReceipts(nextReceipts);
    await saveLocalState({ profile: upgraded, receipts: nextReceipts });
    playFeedbackTone('levelup');
    showToast(
      isHintsOnly
        ? 'Unlimited Hints Pass (₹20) unlocked across all Guided Paths!'
        : `Subscription active: Zero Ads, AI Coach, Offline Packs & +${SUBSCRIPTION_DIAMOND_BONUS.toLocaleString()} Diamonds unlocked!`
    );
  };

  const refreshServerEntitlements = useCallback(async () => {
    try {
      const [me, histResp] = await Promise.all([
        fetchLearnerMe(),
        apiFetch('/api/payments/history'),
      ]);
      if (me?.userStatus) {
        const us = me.userStatus;
        setServerUserStatus({
          isBlocked: Boolean(us.isBlocked),
          blockedReason: us.blockedReason || null,
          isVerified: Boolean(us.isVerified),
          subscriptionStatus: us.subscriptionStatus,
          subscriptionPlan: us.subscriptionPlan,
          subscriptionStartsAtIso: us.subscriptionStartsAtIso,
          subscriptionExpiresAtIso: us.subscriptionExpiresAtIso,
          renewalStatus: us.renewalStatus,
          aiCoachUnlocked: Boolean(us.aiCoachUnlocked),
          grantedByAdmin: Boolean(us.grantedByAdmin),
        });
        setProfile((prev) => {
          const next: UserProfile = {
            ...prev,
            subscriptionStatus: us.subscriptionStatus,
            subscriptionPlan: us.subscriptionPlan,
            subscriptionStartsAtIso: us.subscriptionStartsAtIso,
            subscriptionExpiresAtIso: us.subscriptionExpiresAtIso,
            renewalStatus: us.renewalStatus,
            unlimitedHints: us.unlimitedHints,
          };
          void saveLocalState({ profile: next });
          return next;
        });
      }
      if (histResp.ok) {
        const data = (await histResp.json()) as { transactions?: PurchaseReceipt[] };
        if (Array.isArray(data.transactions)) {
          setReceipts(data.transactions);
          await saveLocalState({ receipts: data.transactions });
        }
      }
    } catch {
      // ignore offline
    }
  }, []);

  // Android Capacitor hardware back button + foreground/network reconnect Play restore sync
  useEffect(() => {
    if (!isAndroidNativeApp()) return;
    let backSub: { remove: () => Promise<void> } | null = null;
    let stateSub: { remove: () => Promise<void> } | null = null;
    let netSub: { remove: () => Promise<void> } | null = null;

    const syncNativePlayPurchases = async () => {
      try {
        const nativePurchases = await queryNativePlayPurchasesToRestore();
        if (nativePurchases.length > 0) {
          await apiFetch('/api/billing/google-play/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              purchases: nativePurchases.map((p) => ({
                productId: p.productId,
                productType: p.productType,
                purchaseToken: p.purchaseToken,
                packageName: p.packageName,
              })),
            }),
          });
        }
        await refreshServerEntitlements();
      } catch {
        // ignore transient network errors on resume
      }
    };

    void CapApp.addListener('backButton', () => {
      if (interstitialAdOpen) {
        return;
      } else if (activeGuidedPath) {
        setActiveGuidedPath(null);
      } else if (plusModalOpen) {
        handleClosePlusModal();
      } else if (knownModalOpen) {
        setKnownModalOpen(false);
      } else if (activeTab === 'subscription') {
        handleExitSubscriptionTab();
      } else if (activeTab !== 'path') {
        handleSelectNavTab('path');
      } else {
        void CapApp.minimizeApp();
      }
    }).then((h) => {
      backSub = h;
    });

    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        void syncNativePlayPurchases();
      }
    }).then((h) => {
      stateSub = h;
    });

    void Network.addListener('networkStatusChange', (status) => {
      if (status.connected) {
        void syncNativePlayPurchases();
      }
    }).then((h) => {
      netSub = h;
    });

    return () => {
      void backSub?.remove();
      void stateSub?.remove();
      void netSub?.remove();
    };
  }, [
    interstitialAdOpen,
    activeGuidedPath,
    plusModalOpen,
    knownModalOpen,
    activeTab,
    refreshServerEntitlements,
    handleClosePlusModal,
    handleExitSubscriptionTab,
    handleSelectNavTab,
  ]);

  const handleUseHint = useCallback((): boolean => {
    if (profile.unlimitedHints || profile.subscriptionStatus === 'active') {
      return true;
    }
    const currentRemaining = profile.freeHintsRemaining ?? 10;
    if (currentRemaining <= 0) {
      return false;
    }
    const nextRemaining = currentRemaining - 1;
    const nextProfile: UserProfile = {
      ...profile,
      freeHintsRemaining: nextRemaining,
    };
    setProfile(nextProfile);
    void saveLocalState({ profile: nextProfile });
    if (nextRemaining === 0) {
      showToast('Last free hint used! Unlock Unlimited Hints for ₹20.');
    }
    return true;
  }, [profile, showToast]);

  const handleLoseHeart = useCallback(() => {
    setHeartState((prev) => {
      const nextHearts = Math.max(0, prev.hearts - 1);
      const nextAt =
        nextHearts < MAX_HEARTS
          ? prev.nextRecoveryAt ?? Date.now() + HEART_RECOVERY_MS
          : null;
      return { hearts: nextHearts, nextRecoveryAt: nextAt };
    });
  }, []);

  const handleClaimMysteryBox = async (item: GuidedPathItem) => {
    const langCode = profile.activeLanguage;
    const currentLp: LanguageProgressData = progressMap[langCode] || {
      uid: profile.uid,
      langCode,
      xp: 0,
      masteredCards: [],
      completedGrammar: [],
    };
    if (currentLp.masteredCards.includes(item.mysteryBoxId)) return;

    const updatedLp: LanguageProgressData = {
      ...currentLp,
      uid: profile.uid,
      xp: currentLp.xp + item.mysteryReward.xp,
      masteredCards: [...currentLp.masteredCards, item.mysteryBoxId],
    };
    const nextProgressMap = { ...progressMap, [langCode]: updatedLp };
    const nextProfile: UserProfile = {
      ...profile,
      xp: profile.xp + item.mysteryReward.xp,
      weeklyXp: profile.weeklyXp + item.mysteryReward.xp,
      monthlyXp: (profile.monthlyXp ?? profile.weeklyXp) + item.mysteryReward.xp,
      gems: profile.gems + item.mysteryReward.gems,
      streakFreezes: profile.streakFreezes + (item.mysteryReward.streakFreeze ? 1 : 0),
    };

    setProgressMap(nextProgressMap);
    setProfile(nextProfile);
    await saveLocalState({ profile: nextProfile, progressMap: nextProgressMap });
    showToast(`Mystery Box Opened: ${item.mysteryReward.label}!`);
  };

  const handleCompleteLesson = async (result: {
    langCode: string;
    pathId: string;
    xpEarned: number;
    gemsEarned: number;
    accuracyPct: number;
  }) => {
    const today = todayIsoDate();
    const currentLp: LanguageProgressData = progressMap[result.langCode] || {
      uid: profile.uid,
      langCode: result.langCode,
      xp: 0,
      masteredCards: [],
      completedGrammar: [],
    };
    const mergedGrammar = Array.from(new Set([...currentLp.completedGrammar, result.pathId]));
    const updatedLp: LanguageProgressData = {
      ...currentLp,
      uid: profile.uid,
      xp: currentLp.xp + result.xpEarned,
      completedGrammar: mergedGrammar,
    };
    const nextProgressMap = { ...progressMap, [result.langCode]: updatedLp };

    let nextStreak = profile.streak;
    let nextDailyXp = profile.dailyXpToday;
    if (profile.lastActiveDate !== today) {
      nextStreak = profile.lastActiveDate === yesterdayIsoDate() ? profile.streak + 1 : Math.max(1, profile.streak);
      nextDailyXp = result.xpEarned;
    } else {
      nextDailyXp += result.xpEarned;
    }

    const candidateProfile: UserProfile = {
      ...profile,
      xp: profile.xp + result.xpEarned,
      weeklyXp: profile.weeklyXp + result.xpEarned,
      monthlyXp: (profile.monthlyXp ?? profile.weeklyXp) + result.xpEarned,
      gems: profile.gems + result.gemsEarned,
      streak: nextStreak,
      dailyXpToday: nextDailyXp,
      lastActiveDate: today,
      activeLanguage: result.langCode,
    };

    const rewards = evaluateUnlockedRewards(
      candidateProfile,
      nextProgressMap,
      offlinePacks.length,
      false
    );
    const finalProfile: UserProfile = {
      ...candidateProfile,
      unlockedFrames: rewards.unlockedFrames,
      earnedBadges: rewards.earnedBadges,
    };

    setProgressMap(nextProgressMap);
    setProfile(finalProfile);
    triggerStreakCelebrationIfHit(
      profile.dailyXpToday,
      profile.lastActiveDate,
      finalProfile.dailyXpToday,
      finalProfile.dailyGoal,
      today
    );

    if (!isOnline || forcedOffline) {
      const queued: PendingSyncAction[] = [
        ...pendingQueue,
        {
          id: `${Date.now()}-${Math.random()}`,
          type: 'xp_earned',
          langCode: result.langCode,
          xpDelta: result.xpEarned,
          timestamp: new Date().toISOString(),
        },
      ];
      setPendingQueue(queued);
      await saveLocalState({ profile: finalProfile, progressMap: nextProgressMap, pendingQueue: queued });
    } else {
      await saveLocalState({ profile: finalProfile, progressMap: nextProgressMap });
    }

    if (finalProfile.subscriptionStatus !== 'active') {
      setTimeout(() => {
        showToast('Tip: Go Ad-Free for ₹200/mo to unlock AI Coach, Offline Mode & Unlimited Hearts.');
      }, 1600);
    }
  };

  const handleWatchAdForDiamonds = useCallback(() => {
    setProfile((prev) => {
      const next = { ...prev, gems: prev.gems + AD_WATCH_DIAMOND_REWARD };
      void saveLocalState({ profile: next });
      return next;
    });
    playFeedbackTone('chest');
    showToast(`+${AD_WATCH_DIAMOND_REWARD} Diamonds unlocked from Ad!`);
  }, [showToast]);

  const handleRefillHearts = useCallback(
    (heartsToBuy = 1): boolean => {
      const missing = Math.max(0, MAX_HEARTS - heartState.hearts);
      if (missing <= 0) {
        showToast('Hearts are already full (5/5).');
        return false;
      }
      const actualAdd = Math.min(missing, Math.max(1, heartsToBuy));
      const cost = actualAdd * HEART_REFILL_DIAMOND_COST;
      if (profile.gems < cost) {
        showToast(
          `Need ${cost} Diamonds (${HEART_REFILL_DIAMOND_COST} per Heart). Watch Ads (+${AD_WATCH_DIAMOND_REWARD}◆) or place Top 10!`
        );
        return false;
      }
      const next = { ...profile, gems: profile.gems - cost };
      const nextHearts = Math.min(MAX_HEARTS, heartState.hearts + actualAdd);
      setProfile(next);
      setHeartState({
        hearts: nextHearts,
        nextRecoveryAt: nextHearts >= MAX_HEARTS ? null : heartState.nextRecoveryAt,
      });
      void saveLocalState({ profile: next });
      playFeedbackTone('chest');
      showToast(`Refilled +${actualAdd} Heart${actualAdd > 1 ? 's' : ''} for ${cost} Diamonds!`);
      return true;
    },
    [heartState.hearts, heartState.nextRecoveryAt, profile, showToast]
  );

  const handleClaimLeaderboardPrize = useCallback(
    async (rank: number): Promise<boolean> => {
      const reward = getLeaderboardDiamondReward(rank);
      if (reward <= 0) {
        showToast('Only Top 10 finalists receive Diamonds.');
        return false;
      }
      const todayKey = todayIsoDate();
      if (claimedLeaderboardPeriod === todayKey) {
        showToast('Today’s Top 10 prize is already claimed.');
        return false;
      }
      const next = { ...profile, gems: profile.gems + reward };
      try {
        localStorage.setItem(`piryas_lb_claim_${profile.uid}`, todayKey);
      } catch {
        // ignore
      }
      setClaimedLeaderboardPeriod(todayKey);
      setProfile(next);
      await saveLocalState({ profile: next });
      playFeedbackTone('chest');
      showToast(`Rank #${rank} Finalist Prize: +${reward} Diamonds unlocked!`);
      return true;
    },
    [claimedLeaderboardPeriod, profile, showToast]
  );

  const handleTournamentDiamondsAwarded = useCallback(
    (roundId: string, diamonds: number) => {
      if (diamonds <= 0 || !roundId) return;
      const claimKey = `piryas_trn_claim_${profile.uid}_${roundId}`;
      try {
        if (localStorage.getItem(claimKey) === '1') return;
        localStorage.setItem(claimKey, '1');
      } catch {
        // ignore
      }
      setProfile((prev) => {
        const next = { ...prev, gems: prev.gems + diamonds };
        void saveLocalState({ profile: next });
        return next;
      });
      showToast(`Tournament Reward: +${diamonds} Diamonds credited!`);
    },
    [profile.uid, showToast]
  );

  // Sync +1,000 Subscription Diamonds once if Admin activates subscription on server
  useEffect(() => {
    if (serverUserStatus?.subscriptionStatus !== 'active') return;
    let alreadyGranted = false;
    try {
      alreadyGranted = localStorage.getItem(`piryas_sub_1k_${profile.uid}`) === '1';
    } catch {
      alreadyGranted = false;
    }
    if (alreadyGranted) return;
    try {
      localStorage.setItem(`piryas_sub_1k_${profile.uid}`, '1');
    } catch {
      // ignore
    }
    setProfile((prev) => {
      const next: UserProfile = {
        ...prev,
        subscriptionStatus: 'active',
        subscriptionPlan: serverUserStatus.subscriptionPlan || prev.subscriptionPlan,
        unlimitedHints: true,
        gems: prev.gems + SUBSCRIPTION_DIAMOND_BONUS,
      };
      void saveLocalState({ profile: next });
      return next;
    });
    showToast(`+${SUBSCRIPTION_DIAMOND_BONUS.toLocaleString()} Diamonds unlocked with Subscription!`);
  }, [
    serverUserStatus?.subscriptionStatus,
    serverUserStatus?.subscriptionPlan,
    profile.uid,
    showToast,
  ]);

  const activePathLangProgress = progressMap[profile.activeLanguage];
  const isActiveMysteryClaimed = Boolean(
    activeGuidedPath &&
      activePathLangProgress?.masteredCards.includes(activeGuidedPath.mysteryBoxId)
  );

  const effectiveIsPlusActive =
    profile.subscriptionStatus === 'active' ||
    serverUserStatus?.subscriptionStatus === 'active' ||
    Boolean(serverUserStatus?.aiCoachUnlocked) ||
    Boolean(adminToken);

  const isUserBlocked = !adminToken && Boolean(serverUserStatus?.isBlocked);

  // Full-screen 6-second interstitial ad every 2 minutes (120,000 ms) for free users
  useEffect(() => {
    if (
      effectiveIsPlusActive ||
      activeTab === 'admin' ||
      isUserBlocked ||
      !hasVerifiedLearnerSession ||
      !authBootChecked
    ) {
      if (interstitialAdOpen) setInterstitialAdOpen(false);
      return;
    }
    if (plusModalOpen || interstitialAdOpen) {
      return;
    }
    const timer = setTimeout(() => {
      setInterstitialAdOpen(true);
    }, 120_000);
    return () => clearTimeout(timer);
  }, [
    effectiveIsPlusActive,
    activeTab,
    isUserBlocked,
    hasVerifiedLearnerSession,
    authBootChecked,
    plusModalOpen,
    interstitialAdOpen,
  ]);

  if (activeTab !== 'admin' && !authBootChecked) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 px-4">
        <div className="flex flex-col items-center gap-3 text-center">
          <ShieldCheck className="w-8 h-8 text-blue-700 dark:text-blue-400" />
          <p className="font-display text-lg font-bold">PIRYAS</p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Verifying encrypted Gmail &amp; 2FA session...
          </p>
        </div>
      </div>
    );
  }

  if (activeTab !== 'admin' && !hasVerifiedLearnerSession) {
    return (
      <WebsiteLandingView
        currentEmail={profile.email}
        currentDisplayName={profile.displayName}
        activeLanguage={profile.activeLanguage}
        knownLanguage={profile.knownLanguage || 'hi'}
        darkMode={darkMode}
        liveConfig={liveConfig}
        onToggleTheme={() => setDarkMode((prev) => !prev)}
        onSelectTargetLanguage={(langCode) => {
          setProfile((prev) => {
            const next = { ...prev, activeLanguage: langCode };
            void saveLocalState({ profile: next });
            return next;
          });
        }}
        onOpenAdminGate={() => setActiveTab('admin')}
        onAuthSuccess={(sess: LearnerSessionState) => {
          applyHydratedServerSession(sess);
          setAuthBootChecked(true);
          showToast(sess.email ? `Signed in with ${sess.email}` : 'Learner account verified!');
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <Header
        activeTab={activeTab}
        onSelectTab={handleSelectNavTab}
        isPlusActive={effectiveIsPlusActive}
        isAdminAuthorized={isAdminAuthorized}
        userEmail={profile.email}
        streak={profile.streak}
        dailyGoalReached={profile.dailyXpToday >= profile.dailyGoal}
        celebrateStreakKey={celebrateStreakKey}
        onOpenPlusModal={() => openCheckout('ad_free')}
        onOpenAuthModal={() => setAuthModalOpen(true)}
      />

      {liveConfig?.maintenanceMode && activeTab !== 'admin' && (
        <div className="bg-amber-600 text-white text-xs font-bold px-4 py-2 text-center flex items-center justify-center gap-2">
          <Wrench className="w-4 h-4" />
          <span>Scheduled platform maintenance in progress — offline local study remains fully available.</span>
        </div>
      )}

      {authErrorBanner && (
        <div
          role="alert"
          className="bg-rose-700 text-white text-xs font-semibold px-4 py-2.5 flex items-center justify-between gap-3"
        >
          <span>{authErrorBanner}</span>
          <button
            type="button"
            onClick={() => setAuthErrorBanner(null)}
            className="px-2 py-0.5 rounded bg-white/20 hover:bg-white/30 text-white text-xs cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {isUserBlocked && activeTab !== 'admin' ? (
        <main className="flex-1 flex items-center justify-center px-4 py-16">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 rounded-2xl p-8 text-center space-y-4 shadow-lg">
            <div className="w-12 h-12 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-600 mx-auto flex items-center justify-center">
              <Ban className="w-6 h-6" />
            </div>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Account Access Restricted
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {serverUserStatus?.blockedReason || 'Your account has been restricted by the PIRYAS Administrator.'}
            </p>
          </div>
        </main>
      ) : (
        <main className={`flex-1 ${!activeGuidedPath && activeTab !== 'admin' ? 'pb-20 lg:pb-0' : ''}`}>
          {activeTab === 'path' && (
            <GuidedPathView
              profile={profile}
              progressMap={progressMap}
              hearts={heartState.hearts}
              maxHearts={MAX_HEARTS}
              secondsUntilNextHeart={secondsUntilNextHeart}
              liveConfig={liveConfig}
              onSelectTab={handleSelectNavTab}
              onStartGuidedPath={(item) => setActiveGuidedPath(item)}
              onClaimMysteryBox={handleClaimMysteryBox}
              onRefillHearts={handleRefillHearts}
              onWatchAdForDiamonds={handleWatchAdForDiamonds}
              onOpenPlusModal={() => openCheckout('ad_free')}
              onOpenCoach={() => handleSelectNavTab('coach')}
            />
          )}

          {activeTab === 'coach' && (
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
              <PiryasAICoach
                knownLanguageCode={profile.knownLanguage || 'hi'}
                targetLanguageCode={profile.activeLanguage}
                isPlusActive={effectiveIsPlusActive}
                isAdminSession={Boolean(adminToken)}
                adminToken={adminToken}
                activeReceipt={
                  receipts.find(
                    (r) =>
                      r.planId !== 'hints_20' &&
                      (r.status === 'paid' || r.status === 'succeeded')
                  ) ||
                  receipts[0] ||
                  null
                }
                forcedOffline={forcedOffline}
                profile={profile}
                progressMap={progressMap}
                privacySettings={privacySettings}
                onSwapLanguages={handleSwapLanguages}
                onOpenPlusModal={() => setPlusModalOpen(true)}
                onEarnCoachXp={handleEarnCoachXp}
                onOpenSecurityPrivacy={adminToken ? () => setActiveTab('admin') : undefined}
              />
            </div>
          )}

          {activeTab === 'challenges' && (
            <ChallengesHub
              profile={profile}
              initialSubMode={challengeSubMode}
              progressMap={progressMap}
              hearts={heartState.hearts}
              forcedOffline={forcedOffline}
              privacySettings={privacySettings}
              onSavePair={handleSaveLanguagePair}
              onSwapLanguages={handleSwapLanguages}
              onOpenSubscriptionTab={() => setActiveTab('subscription')}
              onOpenPlusModal={() => setPlusModalOpen(true)}
              onCardMastered={(lang, cardId, xp) => recordLearningProgress('card', lang, cardId, xp)}
              onGrammarCompleted={(lang, gId, xp) => recordLearningProgress('grammar', lang, gId, xp)}
              onEarnCoachXp={handleEarnCoachXp}
              onOpenSecurityPrivacy={adminToken ? () => setActiveTab('admin') : undefined}
            />
          )}

          {activeTab === 'tournament' && (
            <TournamentHub
              profile={profile}
              forcedOffline={forcedOffline}
              onDiamondsAwarded={handleTournamentDiamondsAwarded}
            />
          )}

          {activeTab === 'languages' && (
            <LanguagesHub
              profile={profile}
              progressMap={progressMap}
              offlinePacks={offlinePacks}
              pendingQueue={pendingQueue}
              forcedOffline={forcedOffline}
              onSavePair={handleSaveLanguagePair}
              onSwapLanguages={handleSwapLanguages}
              onStartLanguageChallenges={handleSelectLanguageAndOpenChallenges}
              onToggleForcedOffline={handleToggleForcedOffline}
              onRefreshPacks={refreshOfflinePacks}
              onSyncPending={syncPendingQueue}
              onOpenPlusModal={() => setPlusModalOpen(true)}
            />
          )}

          {activeTab === 'leaderboard' && (
            <LeaderboardChatHub
              profile={profile}
              forcedOffline={forcedOffline}
              claimedLeaderboardPeriod={claimedLeaderboardPeriod}
              onClaimLeaderboardPrize={handleClaimLeaderboardPrize}
            />
          )}

          {activeTab === 'refer' && (
            <ReferHub
              profile={profile}
              onRedeemReferral={handleRedeemReferral}
              onOpenPlusModal={() => setPlusModalOpen(true)}
            />
          )}

          {activeTab === 'subscription' && (
            <SubscriptionHub
              profile={profile}
              receipts={receipts}
              planOverrides={liveConfig?.plans}
              freePlanConfig={liveConfig?.freePlanConfig}
              onOpenPlusModal={(planId) => openCheckout(planId || 'ad_free')}
              onGoOfflinePacks={() => handleSelectNavTab('languages')}
              onGoAICoach={() => handleSelectNavTab('coach')}
              onBackToApp={handleExitSubscriptionTab}
              onSubscriptionChanged={() => {
                void refreshServerEntitlements();
                showToast('Subscription status updated.');
              }}
            />
          )}

          {activeTab === 'admin' && (
            <AdminPanel
              profile={profile}
              adminToken={adminToken}
              privacySettings={privacySettings}
              integrityReport={integrityReport}
              onAdminAuthChange={(tok) => setAdminToken(tok)}
              onUpdatePrivacySettings={handleUpdatePrivacySettings}
              onRestoreCompleted={handleRestoreCompleted}
              onWipeCompleted={handleWipeCompleted}
              onRefreshIntegrity={handleRefreshIntegrity}
              onCloseAdminPanel={() => {
                if (window.location.pathname === '/admin' || window.location.hash === '#admin') {
                  const cleanPath = window.location.pathname === '/admin' ? '/' : window.location.pathname;
                  window.history.replaceState(null, '', cleanPath + window.location.search);
                }
                setActiveTab('path');
              }}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileHub
              profile={profile}
              progressMap={progressMap}
              darkMode={darkMode}
              receipts={receipts}
              onSignOut={handleSignOut}
              onUpdateDisplayName={handleUpdateDisplayName}
              onUpdateDailyGoal={handleUpdateDailyGoal}
              onSelectFrame={handleSelectFrame}
              onToggleTheme={() => setDarkMode((prev) => !prev)}
              onOpenPlusModal={() => setPlusModalOpen(true)}
              onOpenAuthModal={() => setAuthModalOpen(true)}
              onOpenKnownLanguageModal={() => setKnownModalOpen(true)}
              onSwapLanguages={handleSwapLanguages}
            />
          )}
        </main>
      )}

      {activeTab !== 'admin' && !isUserBlocked && (
        <footer className="hidden lg:block border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 py-6">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span>PIRYAS · Web &amp; App Studio · 15 Languages · 100 Guided Paths · 48h Tournaments</span>
            <div className="flex flex-wrap items-center gap-4">
              <button onClick={() => handleSelectNavTab('path')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
                Guided Path
              </button>
              <button onClick={() => handleSelectNavTab('coach')} className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">
                Piryas AI Coach
              </button>
              <button onClick={() => handleSelectNavTab('challenges')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
                Challenges
              </button>
              <button onClick={() => handleSelectNavTab('tournament')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
                Tournament
              </button>
              <button onClick={() => handleSelectNavTab('languages')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
                Languages
              </button>
              <button onClick={() => handleSelectNavTab('subscription')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
                Plans
              </button>
              <button onClick={() => handleSelectNavTab('profile')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
                Profile
              </button>
            </div>
          </div>
        </footer>
      )}

      {!activeGuidedPath && activeTab !== 'admin' && (
        <div className={!isUserBlocked ? 'mb-16 lg:mb-0' : ''}>
          <GoogleAdSlot
            variant="bottom"
            isAdFree={effectiveIsPlusActive}
            currentDiamonds={profile.gems}
            onUpgradeAdFree={() => openCheckout('ad_free')}
            onWatchAdComplete={() => handleWatchAdForDiamonds()}
          />
        </div>
      )}

      {/* Mobile App Bottom Navigation Bar */}
      {!activeGuidedPath && activeTab !== 'admin' && !isUserBlocked && (
        <nav
          aria-label="Mobile app navigation"
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom)]"
        >
          <div className="grid grid-cols-5 h-16 max-w-xl mx-auto">
            {(
              [
                { id: 'path' as NavTab, label: 'Path', Icon: Compass },
                { id: 'coach' as NavTab, label: 'AI Coach', Icon: Sparkles },
                { id: 'challenges' as NavTab, label: 'Practice', Icon: Layers },
                { id: 'tournament' as NavTab, label: 'Tourney', Icon: Trophy },
                { id: 'profile' as NavTab, label: 'Profile', Icon: User },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    playFeedbackTone('tap');
                    handleSelectNavTab(id);
                  }}
                  className={`flex flex-col items-center justify-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'text-blue-700 dark:text-blue-400'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${id === 'coach' && active ? 'text-violet-600 dark:text-violet-400' : ''}`} />
                  <span className="truncate">{label}</span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      {activeTab !== 'coach' && activeTab !== 'admin' && !activeGuidedPath && !plusModalOpen && !isUserBlocked && (
        <button
          type="button"
          onClick={() => {
            playFeedbackTone('tap');
            handleSelectNavTab('coach');
          }}
          className="hidden lg:inline-flex fixed bottom-16 left-4 z-40 items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 text-white text-xs font-bold shadow-lg hover:shadow-xl transition-transform active:scale-95 cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-amber-300" />
          <span>Piryas AI Coach</span>
        </button>
      )}

      <OfflineIndicator forcedOffline={forcedOffline} />

      <KnownLanguageModal
        isOpen={knownModalOpen}
        initialKnownCode={profile.knownLanguage || 'hi'}
        initialTargetCode={profile.activeLanguage}
        allowClose={true}
        onSavePair={handleSaveLanguagePair}
        onClose={() => {
          localStorage.setItem('piryas_pair_chosen', '1');
          setKnownModalOpen(false);
        }}
      />

      <PaymentGatewayModal
        isOpen={plusModalOpen}
        uid={profile.uid}
        userEmail={profile.email}
        userName={profile.displayName}
        currentPlan={profile.subscriptionPlan}
        initialPlanId={paymentInitialPlan}
        planOverrides={liveConfig?.plans}
        onClose={handleClosePlusModal}
        onSuccessPurchase={handleSuccessPurchase}
        onEntitlementRestored={refreshServerEntitlements}
      />

      <GmailAuthModal
        isOpen={authModalOpen}
        currentEmail={profile.email}
        currentDisplayName={profile.displayName}
        activeLanguage={profile.activeLanguage}
        knownLanguage={profile.knownLanguage || 'hi'}
        onClose={() => setAuthModalOpen(false)}
        onAuthSuccess={(sess: LearnerSessionState) => {
          applyHydratedServerSession(sess);
          setAuthModalOpen(false);
          void refreshServerEntitlements();
          showToast(sess.email ? `Signed in with ${sess.email}` : 'Learner account verified!');
        }}
      />

      <FullScreenInterstitialAd
        isOpen={interstitialAdOpen}
        isAdFree={effectiveIsPlusActive}
        onClose={() => setInterstitialAdOpen(false)}
        onUpgradeAdFree={() => {
          setInterstitialAdOpen(false);
          openCheckout('ad_free');
        }}
      />

      <GuidedLessonModal
        isOpen={Boolean(activeGuidedPath)}
        course={getLanguageByCode(profile.activeLanguage)}
        knownLangCode={profile.knownLanguage || 'hi'}
        guidedPath={activeGuidedPath}
        hearts={heartState.hearts}
        maxHearts={MAX_HEARTS}
        secondsUntilNextHeart={secondsUntilNextHeart}
        gems={profile.gems}
        isPlusActive={effectiveIsPlusActive}
        freeHintsRemaining={profile.freeHintsRemaining ?? 10}
        hasUnlimitedHints={Boolean(profile.unlimitedHints) || effectiveIsPlusActive}
        isMysteryClaimed={isActiveMysteryClaimed}
        forcedOffline={forcedOffline}
        onLoseHeart={handleLoseHeart}
        onRefillHearts={handleRefillHearts}
        onWatchAdForDiamonds={handleWatchAdForDiamonds}
        onUseHint={handleUseHint}
        onOpenHintsUpgradeModal={() => {
          openCheckout('hints_20');
        }}
        onOpenPlusModal={() => {
          setActiveGuidedPath(null);
          openCheckout('ad_free');
        }}
        onOpenChallenges={() => {
          setActiveGuidedPath(null);
          setChallengeSubMode('phases');
          setActiveTab('challenges');
        }}
        onCompleteLesson={handleCompleteLesson}
        onClaimMysteryBox={handleClaimMysteryBox}
        onClose={() => setActiveGuidedPath(null)}
      />

      {toastMessage && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-4 right-4 z-50 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-4 py-2.5 text-xs font-semibold shadow-lg"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
