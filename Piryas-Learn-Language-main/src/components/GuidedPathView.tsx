import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Flame,
  Gem,
  Gift,
  Globe2,
  Heart,
  Lock,
  Play,
  Sparkles,
  Star,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { AD_WATCH_DIAMOND_REWARD, HEART_REFILL_DIAMOND_COST } from '../data/gamification';
import { GUIDED_LEVEL_SECTIONS, generate100GuidedPaths } from '../data/guidedPaths';
import { getLanguageByCode } from '../data/languages';
import { playFeedbackTone, speakNativePhrase } from '../lib/audio';
import { apiFetch } from '../lib/learnerAuth';
import type {
  AdminLiveConfig,
  CEFRLevel,
  GuidedPathItem,
  LanguageProgressData,
  NavTab,
  TournamentEntry,
  TournamentRound,
  UserProfile,
} from '../types/piryas';
import { GoogleAdSlot } from './GoogleAdSlot';

interface GuidedPathViewProps {
  profile: UserProfile;
  progressMap: Record<string, LanguageProgressData>;
  hearts: number;
  maxHearts: number;
  secondsUntilNextHeart: number | null;
  liveConfig?: AdminLiveConfig | null;
  onSelectTab?: (tab: NavTab) => void;
  onStartGuidedPath: (item: GuidedPathItem) => void;
  onClaimMysteryBox: (item: GuidedPathItem) => void;
  onRefillHearts: (heartsToBuy?: number) => boolean;
  onWatchAdForDiamonds: () => void;
  onOpenPlusModal: () => void;
  onOpenCoach?: () => void;
}

const SECTION_BANNER_PALETTE: Record<CEFRLevel, string> = {
  A1: 'from-emerald-600 via-teal-600 to-cyan-600 border-emerald-500',
  A2: 'from-sky-600 via-blue-600 to-indigo-600 border-sky-500',
  B1: 'from-indigo-600 via-violet-600 to-purple-600 border-indigo-500',
  B2: 'from-amber-600 via-orange-600 to-rose-600 border-amber-500',
  C1: 'from-rose-600 via-pink-600 to-fuchsia-600 border-rose-500',
  C2: 'from-slate-900 via-indigo-900 to-violet-900 border-indigo-600',
};

function formatCountdown(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const GuidedPathView: React.FC<GuidedPathViewProps> = ({
  profile,
  progressMap,
  hearts,
  maxHearts,
  secondsUntilNextHeart,
  liveConfig,
  onSelectTab,
  onStartGuidedPath,
  onClaimMysteryBox,
  onRefillHearts,
  onWatchAdForDiamonds,
  onOpenPlusModal,
  onOpenCoach,
}) => {
  const [selectedLevel, setSelectedLevel] = useState<CEFRLevel>('A1');
  const [openedRewardModal, setOpenedRewardModal] = useState<GuidedPathItem | null>(null);
  const [adGateBox, setAdGateBox] = useState<GuidedPathItem | null>(null);
  const [adSecondsLeft, setAdSecondsLeft] = useState(0);
  const [lockedNoticeId, setLockedNoticeId] = useState<string | null>(null);
  const [lockedPathNotice, setLockedPathNotice] = useState<{ id: string; text: string } | null>(null);
  const [spotlightRound, setSpotlightRound] = useState<TournamentRound | null>(null);
  const [spotlightEntry, setSpotlightEntry] = useState<TournamentEntry | null>(null);
  const [spotlightCountdown, setSpotlightCountdown] = useState('--h --m');

  const isPlusActive = profile.subscriptionStatus === 'active';
  const langProgress = progressMap[profile.activeLanguage] || {
    uid: profile.uid,
    langCode: profile.activeLanguage,
    xp: 0,
    masteredCards: [],
    completedGrammar: [],
  };

  useEffect(() => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    let cancelled = false;
    apiFetch(`/api/tournaments/current?uid=${encodeURIComponent(profile.uid)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { round?: TournamentRound; myEntry?: TournamentEntry | null } | null) => {
        if (!cancelled && d?.round) {
          setSpotlightRound(d.round);
          setSpotlightEntry(d.myEntry || null);
        }
      })
      .catch(() => {
        // non-blocking offline-safe fetch
      });
    return () => {
      cancelled = true;
    };
  }, [profile.uid]);

  useEffect(() => {
    if (!spotlightRound) return;
    const updateClock = () => {
      const targetIso =
        spotlightRound.status === 'live' ? spotlightRound.closesAtIso : spotlightRound.startsAtIso;
      const ms = Math.max(0, Date.parse(targetIso) - Date.now());
      const h = Math.floor(ms / 3600_000);
      const m = Math.floor((ms % 3600_000) / 60_000);
      const s = Math.floor((ms % 60_000) / 1000);
      setSpotlightCountdown(`${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`);
    };
    updateClock();
    const id = setInterval(updateClock, 1000);
    return () => clearInterval(id);
  }, [spotlightRound]);

  useEffect(() => {
    if (!adGateBox || adSecondsLeft <= 0) return;
    const t = setTimeout(() => setAdSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [adGateBox, adSecondsLeft]);

  const completedSet = useMemo(
    () => new Set(langProgress.completedGrammar),
    [langProgress.completedGrammar]
  );
  const claimedMysterySet = useMemo(
    () => new Set(langProgress.masteredCards),
    [langProgress.masteredCards]
  );

  const all100Paths = useMemo(
    () => generate100GuidedPaths(profile.activeLanguage, profile.knownLanguage || 'hi'),
    [profile.activeLanguage, profile.knownLanguage]
  );

  const unlockedPathSet = useMemo(() => {
    const unlocked = new Set<string>();
    all100Paths.forEach((item) => {
      if (item.pathNumber === 1) {
        unlocked.add(item.id);
      } else {
        const prevId = `${profile.activeLanguage}-gp-${item.pathNumber - 1}`;
        if (completedSet.has(prevId)) {
          unlocked.add(item.id);
        }
      }
    });
    return unlocked;
  }, [all100Paths, completedSet, profile.activeLanguage]);

  const activeSectionMeta = useMemo(
    () => GUIDED_LEVEL_SECTIONS.find((s) => s.level === selectedLevel) || GUIDED_LEVEL_SECTIONS[0],
    [selectedLevel]
  );

  const visiblePaths = useMemo(
    () => all100Paths.filter((p) => p.level === selectedLevel),
    [all100Paths, selectedLevel]
  );

  const activeFrontierIndex = useMemo(
    () =>
      visiblePaths.findIndex(
        (p) => unlockedPathSet.has(p.id) && !completedSet.has(p.id)
      ),
    [visiblePaths, unlockedPathSet, completedSet]
  );

  const handleTapPathNode = (pathItem: GuidedPathItem, isUnlocked: boolean) => {
    if (!isUnlocked) {
      playFeedbackTone('incorrect');
      const notice = {
        id: pathItem.id,
        text: `Complete Guided Path #${pathItem.pathNumber - 1} first to unlock Path #${pathItem.pathNumber}.`,
      };
      setLockedPathNotice(notice);
      setTimeout(() => {
        setLockedPathNotice((cur) => (cur?.id === pathItem.id ? null : cur));
      }, 2800);
      return;
    }
    playFeedbackTone('tap');
    onStartGuidedPath(pathItem);
  };

  const handleTapMysteryBox = (pathItem: GuidedPathItem) => {
    const isCompleted = completedSet.has(pathItem.id);
    const isClaimed = claimedMysterySet.has(pathItem.mysteryBoxId);

    if (!isCompleted) {
      playFeedbackTone('tap');
      setLockedNoticeId(pathItem.id);
      setTimeout(() => {
        setLockedNoticeId((cur) => (cur === pathItem.id ? null : cur));
      }, 2400);
      return;
    }

    if (isClaimed) {
      playFeedbackTone('tap');
      setOpenedRewardModal(pathItem);
      return;
    }

    if (isPlusActive) {
      playFeedbackTone('chest');
      onClaimMysteryBox(pathItem);
      setOpenedRewardModal(pathItem);
    } else {
      playFeedbackTone('tap');
      setAdGateBox(pathItem);
      setAdSecondsLeft(5);
    }
  };

  const unlockedInSection = visiblePaths.filter((p) => unlockedPathSet.has(p.id)).length;
  const completedInSection = visiblePaths.filter((p) => completedSet.has(p.id)).length;

  const activeTargetLang = getLanguageByCode(profile.activeLanguage);
  const activeKnownLang = getLanguageByCode(profile.knownLanguage || 'hi');
  const dailyGoalPct = Math.min(100, Math.round((profile.dailyXpToday / Math.max(1, profile.dailyGoal)) * 100));

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-sky-100/80 via-emerald-50/80 to-amber-100/70 dark:from-slate-950 dark:via-indigo-950/35 dark:to-emerald-950/25 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Right Sticky Desktop Overview & App Controls (first in DOM on mobile, right column on Desktop) */}
          <aside className="lg:col-span-5 xl:col-span-4 lg:order-2 lg:sticky lg:top-20 space-y-4">
            {/* Live Hearts (10 Diamonds = 1 Heart) + Diamonds Balance */}
            <div
              className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-rose-200 dark:border-slate-800 shadow-xs"
              aria-label="Hearts, recovery timer, and Diamonds"
            >
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-1 text-rose-600 dark:text-rose-400 font-mono text-sm font-bold tabular-nums">
                  <Heart className="w-4 h-4 fill-current" />
                  <span>{isPlusActive ? '∞' : `${hearts}/${maxHearts}`}</span>
                </div>
                <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">|</span>
                <div className="flex items-center gap-1 text-sky-700 dark:text-sky-300 font-mono text-sm font-bold tabular-nums">
                  <Gem className="w-4 h-4" />
                  <span>{profile.gems}</span>
                </div>
              </div>
              {!isPlusActive && hearts < maxHearts && (
                <div className="flex items-center gap-2">
                  {secondsUntilNextHeart !== null && (
                    <span className="inline-flex items-center gap-1 text-xs font-mono font-medium tabular-nums text-slate-600 dark:text-slate-300">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {formatCountdown(secondsUntilNextHeart)}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={profile.gems < HEART_REFILL_DIAMOND_COST}
                    onClick={() => onRefillHearts(1)}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-45 text-white text-[11px] font-bold cursor-pointer"
                    title="Refill 1 Heart using 10 Diamonds"
                  >
                    +1 Heart ({HEART_REFILL_DIAMOND_COST}◆)
                  </button>
                </div>
              )}
            </div>

            {/* Desktop Website Quick-Overview & Management Card */}
            <div className="hidden lg:block rounded-2xl bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-800 p-4 space-y-3.5 shadow-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <Globe2 className="w-3.5 h-3.5 text-blue-600" />
                    Active Study Bridge
                  </p>
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {activeKnownLang.name} &rarr; {activeTargetLang.name}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs font-bold text-amber-700 dark:text-amber-300 tabular-nums shrink-0">
                  <Flame className="w-3.5 h-3.5 fill-current" />
                  {profile.streak}d Streak
                </span>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400 font-medium">
                    Daily Goal ({profile.dailyXpToday}/{profile.dailyGoal} XP)
                  </span>
                  <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300 tabular-nums">
                    Total: {profile.xp.toLocaleString()} XP
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-blue-600 transition-all"
                    style={{ width: `${dailyGoalPct}%` }}
                  />
                </div>
              </div>

              {onSelectTab && (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onSelectTab('languages')}
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Languages
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('challenges')}
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Challenges
                  </button>
                  <button
                    type="button"
                    onClick={() => onSelectTab('subscription')}
                    className="px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    Plans
                  </button>
                </div>
              )}

              {onSelectTab && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectTab('profile')}
                    className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    Profile &amp; Backups &rarr;
                  </button>
                </div>
              )}
            </div>

            {/* Watch Ad for +5 Diamonds & Heart Refill Strip */}
            {!isPlusActive && (
              <GoogleAdSlot
                variant="rewarded_diamonds"
                isAdFree={isPlusActive}
                currentDiamonds={profile.gems}
                onUpgradeAdFree={onOpenPlusModal}
                onWatchAdComplete={() => onWatchAdForDiamonds()}
              />
            )}

            {/* Home Screen Tournament Spotlight Card */}
            {spotlightRound && (
              <div className="rounded-2xl bg-gradient-to-r from-violet-700 via-indigo-700 to-cyan-600 text-white p-4 sm:p-5 shadow-md border border-indigo-400/40 flex flex-col gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-cyan-100">
                    <Trophy className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <span>
                      {spotlightRound.status === 'live'
                        ? 'LIVE 12h Tournament Window'
                        : spotlightRound.status === 'published'
                          ? 'Results Published'
                          : 'Scheduled 48h Tournament'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-amber-200">
                      {spotlightRound.status === 'live' ? `Closes in ${spotlightCountdown}` : `Next in ${spotlightCountdown}`}
                    </span>
                  </div>
                  <h2 className="font-display text-base font-bold truncate">
                    {spotlightRound.title}
                  </h2>
                  <p className="text-xs text-indigo-100 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-cyan-200" />
                      {spotlightRound.entriesCount} Participants
                    </span>
                    <span>Entry: {spotlightRound.paidEntryEnabled ? `₹${spotlightRound.entryFeeInr}` : 'Free'}</span>
                    <span className="inline-flex items-center gap-1 font-semibold text-amber-200">
                      <Gem className="w-3.5 h-3.5 text-cyan-200" />
                      +{spotlightRound.participantDiamondReward} Diamonds
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectTab?.('tournament')}
                  className="w-full px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 text-xs font-extrabold hover:brightness-105 transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
                >
                  {spotlightEntry?.status === 'in_progress'
                    ? 'Continue Attempt'
                    : spotlightEntry?.status === 'submitted'
                      ? 'View Round Status'
                      : 'Enter 30Q Tournament'}
                </button>
              </div>
            )}

            {onOpenCoach && (
              <div className="rounded-2xl bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 p-4 text-white shadow-md border border-indigo-400/40 space-y-3">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-xs flex items-center justify-center shrink-0">
                    <Sparkles className="w-5 h-5 text-amber-300" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-amber-200 uppercase tracking-wider">
                      Piryas AI Coach
                    </div>
                    <h2 className="font-display text-sm sm:text-base font-bold">
                      {selectedLevel} Conversation &amp; Grammar Tutor
                    </h2>
                    <p className="text-xs text-white/85 mt-0.5">
                      Explains warmly in {activeKnownLang.name} whenever you get stuck.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    playFeedbackTone('tap');
                    onOpenCoach();
                  }}
                  className="w-full px-4 py-2.5 rounded-xl bg-white text-indigo-700 hover:bg-indigo-50 text-xs font-bold shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isPlusActive ? 'Launch Piryas AI Coach' : 'Unlock AI Coach (Sub)'}
                </button>
              </div>
            )}
          </aside>

          {/* Main Left Learning Path Column */}
          <div className="lg:col-span-7 xl:col-span-8 lg:order-1 space-y-6">
            {/* CEFR Level Tabs */}
            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white/85 dark:bg-slate-900/90 backdrop-blur-xs border border-slate-200 dark:border-slate-800 overflow-x-auto shadow-xs">
              {GUIDED_LEVEL_SECTIONS.map((sec) => {
                const active = selectedLevel === sec.level;
                const levelPaths = all100Paths.filter((p) => p.level === sec.level);
                const doneCount = levelPaths.filter((p) => completedSet.has(p.id)).length;
                return (
                  <button
                    key={sec.level}
                    type="button"
                    onClick={() => {
                      playFeedbackTone('tap');
                      setSelectedLevel(sec.level);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-indigo-700 text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {sec.level} · {sec.difficultyLabel} ({doneCount}/{sec.pathCount})
                  </button>
                );
              })}
            </div>



        {/* Vibrant CEFR Section Banner */}
        <div
          className={`rounded-2xl bg-gradient-to-r ${SECTION_BANNER_PALETTE[selectedLevel]} border text-white px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 sm:gap-4 shadow-sm`}
        >
          <div>
            <p className="text-xs font-medium text-white/90">
              {activeSectionMeta.title} · {unlockedInSection}/{activeSectionMeta.pathCount} Unlocked · {completedInSection} Completed
            </p>
            <h1 className="mt-0.5 font-display text-lg sm:text-xl font-bold text-balance">
              Paths {activeSectionMeta.startPath}–{activeSectionMeta.endPath}
            </h1>
          </div>
          <div className="text-left sm:text-right font-mono text-xs text-white/90 tabular-nums shrink-0">
            New Word + World Every Path · Mystery Box
          </div>
        </div>

        {/* Active Guided Path New Words Showcase */}
        {(() => {
          const targetLang = getLanguageByCode(profile.activeLanguage);
          const spotlightPath =
            visiblePaths[activeFrontierIndex >= 0 ? activeFrontierIndex : 0] || visiblePaths[0];
          if (!spotlightPath?.newWordsList?.length) return null;
          return (
            <div className="rounded-2xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-3 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                    Path #{spotlightPath.pathNumber} New Vocabulary · {targetLang.name}
                  </p>
                  <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                    Tap any new word to hear native pronunciation before starting
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => handleTapPathNode(spotlightPath, true)}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
                >
                  Start Path #{spotlightPath.pathNumber}
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {spotlightPath.newWordsList.map((nw, i) => (
                  <button
                    key={`${nw.target}-${i}`}
                    type="button"
                    onClick={() => {
                      void speakNativePhrase({
                        text: nw.target,
                        bcp47: targetLang.bcp47,
                        langCode: targetLang.code,
                        languageName: targetLang.name,
                        voiceHint: targetLang.voiceHint,
                        fast: true,
                      });
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-blue-500 text-left transition-colors cursor-pointer"
                  >
                    <span className="text-xs font-bold text-slate-900 dark:text-white">{nw.target}</span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 ml-1.5">({nw.known})</span>
                  </button>
                ))}
              </div>
            </div>
          );
        })()}

        {/* Live Admin Banners, Offers, Announcements & Language Championships */}
        {liveConfig && (liveConfig.banners.some((b) => b.active) || liveConfig.announcements.some((a) => a.active) || liveConfig.championships.some((c) => c.status !== 'completed')) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {liveConfig.banners
              .filter((b) => b.active)
              .slice(0, 2)
              .map((banner) => (
                <div
                  key={banner.id}
                  className="rounded-2xl bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 p-4 text-white shadow-sm flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-amber-100">
                      Featured Highlight
                    </p>
                    <p className="text-sm font-extrabold truncate">{banner.title}</p>
                    <p className="text-xs text-white/90 line-clamp-2">{banner.subtitle}</p>
                  </div>
                  {onSelectTab && (
                    <button
                      type="button"
                      onClick={() => onSelectTab(banner.targetTab || 'subscription')}
                      className="px-3 py-2 rounded-xl bg-white text-slate-900 text-xs font-bold shrink-0 cursor-pointer"
                    >
                      {banner.ctaLabel || 'Explore'}
                    </button>
                  )}
                </div>
              ))}
            {liveConfig.announcements
              .filter((a) => a.active)
              .slice(0, 2)
              .map((ann) => (
                <div
                  key={ann.id}
                  className="rounded-2xl bg-white/95 dark:bg-slate-900 border border-indigo-200 dark:border-indigo-800/70 p-4 flex flex-col justify-between gap-2 shadow-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">
                      {ann.kind.replace('_', ' ')}
                    </span>
                    {ann.promoCode && (
                      <span className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                        Code: {ann.promoCode} {ann.discountPct ? `(${ann.discountPct}% OFF)` : ''}
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">{ann.title}</p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{ann.message}</p>
                </div>
              ))}
            {liveConfig.championships
              .filter((c) => c.status !== 'completed')
              .slice(0, 2)
              .map((champ) => (
                <div
                  key={champ.id}
                  className="rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-700 p-4 text-white flex items-center justify-between gap-3 shadow-xs"
                >
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-100">
                      Exam &amp; Earn · {champ.langCode.toUpperCase()} {champ.cefrLevel} ({champ.status})
                    </p>
                    <p className="text-sm font-bold">{champ.title}</p>
                    <p className="text-xs text-emerald-100">Reward Pool: {champ.rewardPool}</p>
                  </div>
                  {onSelectTab && (
                    <button
                      type="button"
                      onClick={() => onSelectTab('challenges')}
                      className="px-3 py-2 rounded-xl bg-white text-emerald-800 text-xs font-bold shrink-0 cursor-pointer"
                    >
                      Compete
                    </button>
                  )}
                </div>
              ))}
          </div>
        )}

        {/* Winding Multi-Color Guided Path Nodes + Per-Path Mystery Boxes */}
        <div className="py-4 flex flex-col items-center space-y-8">
          {visiblePaths.map((pathItem, idx) => {
            const isCompleted = completedSet.has(pathItem.id);
            const isUnlocked = unlockedPathSet.has(pathItem.id);
            const isCurrent = idx === activeFrontierIndex;
            const isMysteryClaimed = claimedMysterySet.has(pathItem.mysteryBoxId);

            const curvePos = idx % 4;
            const offsetClass =
              curvePos === 1
                ? '-translate-x-10 sm:-translate-x-14'
                : curvePos === 3
                  ? 'translate-x-10 sm:translate-x-14'
                  : 'translate-x-0';

            return (
              <div key={pathItem.id} className={`flex flex-col items-center ${offsetClass}`}>
                {isCurrent && (
                  <div className="mb-2 px-3 py-1 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-bold tracking-wide shadow-xs">
                    START
                  </div>
                )}

                <div className="flex items-center gap-5">
                  <button
                    type="button"
                    onClick={() => handleTapPathNode(pathItem, isUnlocked)}
                    aria-label={
                      isUnlocked
                        ? `Open Guided Path ${pathItem.pathNumber}: ${pathItem.title}`
                        : `Locked Guided Path ${pathItem.pathNumber}: Complete Path ${pathItem.pathNumber - 1} first`
                    }
                    className={`relative w-20 h-20 rounded-full flex flex-col items-center justify-center border-b-[6px] transition-transform cursor-pointer shadow-sm ${
                      isUnlocked
                        ? `${pathItem.colorTheme.circleClass} hover:scale-105 active:border-b-0 active:translate-y-[4px] ${
                            isCurrent ? `ring-4 ${pathItem.colorTheme.ringClass}` : ''
                          }`
                        : 'bg-white/75 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {!isUnlocked ? (
                      <Lock className="w-6 h-6" />
                    ) : isCompleted ? (
                      <Check className="w-7 h-7 stroke-[3]" />
                    ) : isCurrent ? (
                      <Star className="w-7 h-7 fill-current" />
                    ) : (
                      <Play className="w-6 h-6 fill-current ml-0.5" />
                    )}
                    <span className="mt-0.5 font-mono text-[10px] font-bold tabular-nums opacity-95">
                      #{pathItem.pathNumber}
                    </span>
                  </button>

                  {/* Mystery Box paired with every Guided Path */}
                  <button
                    type="button"
                    onClick={() => handleTapMysteryBox(pathItem)}
                    aria-label={`Mystery Box for Path ${pathItem.pathNumber}`}
                    title={
                      isMysteryClaimed
                        ? 'Mystery Box Claimed'
                        : isCompleted
                          ? isPlusActive
                            ? 'Open Unlocked Mystery Box!'
                            : 'Watch Ad & Open Mystery Box!'
                          : `Complete Path #${pathItem.pathNumber} to open Mystery Box`
                    }
                    className={`w-14 h-14 rounded-2xl flex flex-col items-center justify-center border-b-4 transition-transform active:border-b-0 active:translate-y-[3px] cursor-pointer shadow-xs ${
                      isMysteryClaimed
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-400 text-emerald-700 dark:text-emerald-300'
                        : isCompleted
                          ? 'bg-amber-400 border-amber-600 text-slate-950 hover:scale-105 ring-4 ring-amber-400/35'
                          : 'bg-white/85 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {isMysteryClaimed ? (
                      <CheckCircle2 className="w-5 h-5" />
                    ) : (
                      <Gift className="w-5 h-5" />
                    )}
                    <span className="mt-0.5 text-[9px] font-bold">
                      {isMysteryClaimed ? 'Opened' : isCompleted ? (isPlusActive ? 'Open' : 'Ad+Box') : 'Box'}
                    </span>
                  </button>
                </div>

                <div className="mt-2.5 text-center max-w-[250px] px-3 py-1.5 rounded-xl bg-white/75 dark:bg-slate-900/75 backdrop-blur-xs border border-white/60 dark:border-slate-800/80">
                  <p
                    className={`text-sm font-bold leading-tight ${
                      isUnlocked
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {pathItem.pathNumber}. {pathItem.title}
                  </p>
                  <p
                    className={`mt-0.5 text-[11px] font-medium ${
                      isUnlocked
                        ? pathItem.colorTheme.badgeTextClass
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  >
                    {isUnlocked
                      ? `${pathItem.worldLabel} · 5 Interactive Activities · 20 Qs`
                      : `Locked · Finish Path #${pathItem.pathNumber - 1}`}
                  </p>
                  {lockedPathNotice?.id === pathItem.id && (
                    <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                      {lockedPathNotice.text}
                    </p>
                  )}
                  {lockedNoticeId === pathItem.id && (
                    <p className="mt-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                      Finish Path #{pathItem.pathNumber} to unlock this Mystery Box
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
          </div>
        </div>
      </div>

      {/* Rewarded Google AdSense Gate for Mystery Box (Free Tier Only) */}
      {adGateBox && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Sponsored Mystery Box Ad"
        >
          <div className="max-w-md w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto my-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-amber-700 dark:text-amber-400">
                Path #{adGateBox.pathNumber} · Sponsored Mystery Box
              </p>
              <button
                type="button"
                onClick={() => setAdGateBox(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close ad popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <GoogleAdSlot
              variant="mystery"
              isAdFree={isPlusActive}
              onUpgradeAdFree={() => {
                setAdGateBox(null);
                onOpenPlusModal();
              }}
            />

            <button
              type="button"
              disabled={adSecondsLeft > 0}
              onClick={() => {
                const target = adGateBox;
                setAdGateBox(null);
                playFeedbackTone('chest');
                onWatchAdForDiamonds();
                onClaimMysteryBox(target);
                setOpenedRewardModal(target);
              }}
              className="w-full py-3 rounded-xl bg-amber-400 text-slate-950 text-sm font-bold border-b-4 border-amber-600 disabled:opacity-50 cursor-pointer"
            >
              {adSecondsLeft > 0
                ? `Unlocking Mystery Box + ${AD_WATCH_DIAMOND_REWARD} Diamonds in ${adSecondsLeft}s...`
                : `Claim Reward: ${adGateBox.mysteryReward.label} + ${AD_WATCH_DIAMOND_REWARD} Diamonds`}
            </button>
          </div>
        </div>
      )}

      {/* Mystery Box Reward Modal */}
      {openedRewardModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-start sm:items-center justify-center p-3 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Mystery Box Reward"
        >
          <div className="max-w-sm w-full max-h-[calc(100dvh-1.5rem)] overflow-y-auto my-auto rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-5 shadow-xl">
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setOpenedRewardModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close reward popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="w-16 h-16 mx-auto rounded-2xl bg-amber-100 dark:bg-amber-950/70 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Sparkles className="w-8 h-8" />
            </div>
            <div>
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                Path #{openedRewardModal.pathNumber} · Mystery Box Opened
              </p>
              <h2 className="mt-1 font-display text-xl font-bold text-slate-900 dark:text-white">
                {openedRewardModal.mysteryReward.label}
              </h2>
              <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                Rewards credited for completing “{openedRewardModal.title}”.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOpenedRewardModal(null)}
              className="w-full py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold hover:opacity-90 cursor-pointer"
            >
              Back to Guided Path
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
