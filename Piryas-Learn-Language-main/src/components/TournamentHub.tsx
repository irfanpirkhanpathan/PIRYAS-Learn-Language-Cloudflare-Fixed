import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  EyeOff,
  Gem,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trophy,
  Users,
  Volume2,
  XCircle,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { getLanguageByCode } from '../data/languages';
import { playFeedbackTone, speakNativePhrase } from '../lib/audio';
import { apiFetch } from '../lib/learnerAuth';
import type {
  DiamondRewardLedgerEntry,
  TournamentEntry,
  TournamentQuestion,
  TournamentRound,
  UserProfile,
} from '../types/piryas';

interface TournamentHubProps {
  profile: UserProfile;
  forcedOffline: boolean;
  verifiedTournamentTxId?: string | null;
  onOpenTournamentCheckout?: (round: TournamentRound) => void;
  onClearTournamentTx?: () => void;
  onDiamondsAwarded: (roundId: string, diamonds: number) => void;
}

interface ReviewItem {
  id: string;
  questionNumber: number;
  category: string;
  difficultyTier: string;
  promptKnown: string;
  userAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  explanation: string;
}

interface LeaderboardRow {
  rank: number;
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
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00h 00m 00s';
  const totalSec = Math.floor(msRemaining / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

function formatElapsed(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}

const TIER_STYLES: Record<string, string> = {
  Easy: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  Medium: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30',
  Hard: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
  Advanced: 'bg-fuchsia-500/15 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/30',
};

const CATEGORY_LABELS: Record<string, string> = {
  mcq: 'Multiple Choice',
  write_answer: 'Write Answer',
  sentence_builder: 'Sentence Builder',
  sentence_scramble: 'Sentence Scramble',
  sentence_correction: 'Sentence Correction',
  create_word: 'Create New Word',
  vocab_challenge: 'Vocabulary Challenge',
  grammar_challenge: 'Grammar Challenge',
  translation_challenge: 'Translation Challenge',
  advanced_challenge: 'Advanced Fluency',
};

export const TournamentHub: React.FC<TournamentHubProps> = ({
  profile,
  forcedOffline,
  verifiedTournamentTxId,
  onOpenTournamentCheckout,
  onClearTournamentTx,
  onDiamondsAwarded,
}) => {
  const shouldReduceMotion = useReducedMotion();
  const targetCourse = getLanguageByCode(profile.activeLanguage);
  const knownCourse = getLanguageByCode(profile.knownLanguage || 'hi');

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [displayRound, setDisplayRound] = useState<TournamentRound | null>(null);
  const [nextScheduledRound, setNextScheduledRound] = useState<TournamentRound | null>(null);
  const [latestPublishedRound, setLatestPublishedRound] = useState<TournamentRound | null>(null);
  const [myEntry, setMyEntry] = useState<TournamentEntry | null>(null);
  const [pastRounds, setPastRounds] = useState<TournamentRound[]>([]);

  const [roundCountdownText, setRoundCountdownText] = useState('--h --m --s');
  const [nextRoundCountdownText, setNextRoundCountdownText] = useState('--h --m --s');

  // Exam & Recovery state
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [elapsedTickerMs, setElapsedTickerMs] = useState(0);
  const [examQuestions, setExamQuestions] = useState<TournamentQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitReceipt, setSubmitReceipt] = useState<{
    completedCount: number;
    remainingCount: number;
    progressPct: number;
    elapsedMs: number;
    resultsAvailableAtIso: string;
    privacyNotice: string;
  } | null>(null);

  // Post-close results & review
  const [publishedLeaderboard, setPublishedLeaderboard] = useState<LeaderboardRow[]>([]);
  const [myReview, setMyReview] = useState<ReviewItem[] | null>(null);
  const [showReviewPanel, setShowReviewPanel] = useState(false);

  // Optional informed-consent Camera Proctoring vs Standard Accessible Mode
  const [proctoringMode, setProctoringMode] = useState<'standard_accessible' | 'camera_assisted'>('standard_accessible');
  const [cameraConsentChecked, setCameraConsentChecked] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [proctoringWarning, setProctoringWarning] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  const claimPendingDiamonds = useCallback(
    async (pending: DiamondRewardLedgerEntry[]) => {
      if (!pending || pending.length === 0) return;
      try {
        const resp = await apiFetch('/api/tournaments/claim-diamonds', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ uid: profile.uid }),
        });
        if (!resp.ok) return;
        const data = (await resp.json()) as { diamondsGranted?: number; ledgerIds?: string[] };
        if (data.diamondsGranted && data.diamondsGranted > 0) {
          onDiamondsAwarded(pending[0].roundId, data.diamondsGranted);
          setStatusNotice(`+${data.diamondsGranted} Tournament Diamonds credited automatically!`);
        }
      } catch {
        // ignore transient network failure; ledger stays safely unclaimed until next load
      }
    },
    [onDiamondsAwarded, profile.uid]
  );

  const loadPublishedResults = useCallback(
    async (roundId: string) => {
      try {
        const resp = await apiFetch(
          `/api/tournaments/results/${encodeURIComponent(roundId)}?uid=${encodeURIComponent(profile.uid)}`
        );
        if (!resp.ok) return;
        const data = (await resp.json()) as {
          leaderboard?: LeaderboardRow[];
          myReview?: ReviewItem[] | null;
        };
        if (data.leaderboard) setPublishedLeaderboard(data.leaderboard);
        if (data.myReview) setMyReview(data.myReview);
      } catch {
        // ignore
      }
    },
    [profile.uid]
  );

  const loadTournamentState = useCallback(async () => {
    if (forcedOffline || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setLoading(false);
      setErrorMsg('Tournaments require an active connection for verified server timing, answer privacy, and rankings.');
      return;
    }
    try {
      const resp = await apiFetch(`/api/tournaments/current?uid=${encodeURIComponent(profile.uid)}`);
      if (!resp.ok) {
        setErrorMsg('Unable to load tournament round.');
        setLoading(false);
        return;
      }
      const data = (await resp.json()) as {
        round: TournamentRound;
        nextScheduledRound: TournamentRound | null;
        latestPublishedRound: TournamentRound | null;
        myEntry: TournamentEntry | null;
        inProgressAttempt: {
          attemptId: string;
          startedAtMs: number;
          expiresAtMs: number;
          savedAnswers: Record<string, string>;
          questions: TournamentQuestion[];
        } | null;
        myReview: ReviewItem[] | null;
        pendingDiamonds: DiamondRewardLedgerEntry[];
        history: TournamentRound[];
      };

      setDisplayRound(data.round);
      setNextScheduledRound(data.nextScheduledRound);
      setLatestPublishedRound(data.latestPublishedRound);
      setMyEntry(data.myEntry);
      setPastRounds(data.history || []);
      setErrorMsg(null);

      // Seamless refresh / disconnect recovery
      if (data.inProgressAttempt && data.inProgressAttempt.questions.length > 0) {
        setAttemptId(data.inProgressAttempt.attemptId);
        setStartedAtMs(data.inProgressAttempt.startedAtMs);
        setAnswers(data.inProgressAttempt.savedAnswers || {});
        setExamQuestions(data.inProgressAttempt.questions);
        if (data.myEntry?.proctoringMode) {
          setProctoringMode(data.myEntry.proctoringMode);
        }
      } else if (data.myEntry?.status !== 'in_progress') {
        setExamQuestions([]);
        stopCameraStream();
      }

      if (data.myReview) {
        setMyReview(data.myReview);
      }
      if (data.round?.status === 'published') {
        void loadPublishedResults(data.round.roundId);
      } else if (data.latestPublishedRound?.status === 'published') {
        void loadPublishedResults(data.latestPublishedRound.roundId);
      }

      if (data.pendingDiamonds && data.pendingDiamonds.length > 0) {
        void claimPendingDiamonds(data.pendingDiamonds);
      }
    } catch {
      setErrorMsg('Network unreachable while loading tournament.');
    } finally {
      setLoading(false);
    }
  }, [claimPendingDiamonds, forcedOffline, loadPublishedResults, profile.uid, stopCameraStream]);

  useEffect(() => {
    void loadTournamentState();
  }, [loadTournamentState]);

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, [stopCameraStream]);

  // Live countdown ticker for active 12h participation window & next 48h round
  useEffect(() => {
    if (!displayRound) return;
    const tick = () => {
      if (displayRound.status === 'live') {
        setRoundCountdownText(formatCountdown(Date.parse(displayRound.closesAtIso) - Date.now()));
        const nextIso = nextScheduledRound?.startsAtIso || displayRound.nextOpensAtIso;
        setNextRoundCountdownText(formatCountdown(Date.parse(nextIso) - Date.now()));
      } else if (displayRound.status === 'scheduled') {
        setRoundCountdownText(formatCountdown(Date.parse(displayRound.startsAtIso) - Date.now()));
        setNextRoundCountdownText(formatCountdown(Date.parse(displayRound.startsAtIso) - Date.now()));
      } else {
        setRoundCountdownText('Window Closed');
        const nextIso = nextScheduledRound?.startsAtIso || displayRound.nextOpensAtIso;
        setNextRoundCountdownText(formatCountdown(Date.parse(nextIso) - Date.now()));
      }
      if (startedAtMs) {
        setElapsedTickerMs(Math.max(0, Date.now() - startedAtMs));
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [displayRound, nextScheduledRound, startedAtMs]);

  // Send integrity telemetry (tab switch / visibility hidden) during active exam
  const sendTelemetry = useCallback(
    async (eventType: string) => {
      if (!attemptId || examQuestions.length === 0) return;
      try {
        const resp = await apiFetch('/api/tournaments/telemetry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: profile.uid,
            attemptId,
            eventType,
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { warningMessage?: string | null };
          if (data.warningMessage) {
            setProctoringWarning(data.warningMessage);
          }
        }
      } catch {
        // ignore telemetry transport errors
      }
    },
    [attemptId, examQuestions.length, profile.uid]
  );

  useEffect(() => {
    if (examQuestions.length === 0 || !attemptId) return;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void sendTelemetry('visibility_hidden');
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [attemptId, examQuestions.length, sendTelemetry]);

  // Optional informed-consent Camera Proctoring lightweight local face check (never uploads video)
  useEffect(() => {
    if (!cameraActive || examQuestions.length === 0 || !attemptId) return;
    const detectorSupported =
      typeof window !== 'undefined' &&
      'FaceDetector' in window;
    if (!detectorSupported) return;

    const FaceDet = (window as unknown as {
      FaceDetector: new (opts?: { maxDetectedFaces?: number }) => {
        detect: (el: HTMLVideoElement) => Promise<Array<unknown>>;
      };
    }).FaceDetector;
    const detector = new FaceDet({ maxDetectedFaces: 3 });

    const interval = setInterval(async () => {
      if (!videoRef.current || videoRef.current.readyState < 2) return;
      try {
        const faces = await detector.detect(videoRef.current);
        if (faces.length === 0) {
          void sendTelemetry('camera_no_face');
        } else if (faces.length > 1) {
          void sendTelemetry('camera_multiple_faces');
        }
      } catch {
        // fallback cleanly on unsupported browser hardware
      }
    }, 10_000);

    return () => clearInterval(interval);
  }, [attemptId, cameraActive, examQuestions.length, sendTelemetry]);

  const startCameraIfConsented = async (): Promise<boolean> => {
    if (proctoringMode !== 'camera_assisted') return true;
    if (!cameraConsentChecked) {
      setErrorMsg('Confirm camera proctoring consent or switch to Standard Accessible Mode.');
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 320, height: 240, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      }, 60);
      return true;
    } catch {
      setProctoringWarning(
        'Camera permission denied or hardware unavailable. Switched cleanly to Standard Accessible Mode.'
      );
      setProctoringMode('standard_accessible');
      return true;
    }
  };

  const handleEnterTournament = useCallback(
    async (paymentTxId?: string) => {
      setErrorMsg(null);
      setStatusNotice(null);
      try {
        const resp = await apiFetch('/api/tournaments/enter', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: profile.uid,
            displayName: profile.displayName,
            knownLanguage: profile.knownLanguage || 'hi',
            targetLanguage: profile.activeLanguage,
            proctoringMode,
            ...(paymentTxId ? { paidConsent: true, paymentTransactionId: paymentTxId } : {}),
          }),
        });
        const data = (await resp.json()) as { error?: string; entry?: TournamentEntry };
        if (!resp.ok || !data.entry) {
          setErrorMsg(data.error || 'Could not enter tournament round.');
          return;
        }
        setMyEntry(data.entry);
        if (paymentTxId) {
          onClearTournamentTx?.();
        }
        playFeedbackTone('tap');
        void loadTournamentState();
      } catch {
        setErrorMsg('Network error registering for tournament.');
      }
    },
    [
      loadTournamentState,
      onClearTournamentTx,
      proctoringMode,
      profile.activeLanguage,
      profile.displayName,
      profile.knownLanguage,
      profile.uid,
    ]
  );

  useEffect(() => {
    if (verifiedTournamentTxId && displayRound?.status === 'live' && displayRound.paidEntryEnabled && !myEntry) {
      void handleEnterTournament(verifiedTournamentTxId);
    }
  }, [verifiedTournamentTxId, displayRound, myEntry, handleEnterTournament]);

  const handleStartExam = async () => {
    setErrorMsg(null);
    setProctoringWarning(null);
    const camOk = await startCameraIfConsented();
    if (!camOk) return;

    try {
      const resp = await apiFetch('/api/tournaments/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: profile.uid,
          knownLanguage: profile.knownLanguage || 'hi',
          targetLanguage: profile.activeLanguage,
          proctoringMode,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        attemptId?: string;
        startedAtMs?: number;
        savedAnswers?: Record<string, string>;
        questions?: TournamentQuestion[];
      };
      if (!resp.ok || !data.questions) {
        stopCameraStream();
        setErrorMsg(data.error || 'Could not start tournament exam.');
        return;
      }
      setAttemptId(data.attemptId || null);
      setStartedAtMs(data.startedAtMs || Date.now());
      setExamQuestions(data.questions);
      setAnswers(data.savedAnswers || {});
      setCurrentIdx(0);
      setSubmitReceipt(null);
      playFeedbackTone('tap');
    } catch {
      stopCameraStream();
      setErrorMsg('Network error starting tournament attempt.');
    }
  };

  const handleSaveQuestionAnswer = useCallback(
    async (questionId: string, val: string) => {
      setAnswers((prev) => ({ ...prev, [questionId]: val }));
      if (!attemptId) return;
      try {
        await apiFetch('/api/tournaments/save-answer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid: profile.uid,
            attemptId,
            questionId,
            answer: val,
          }),
        });
      } catch {
        // local state kept; full answer map also sent on submit
      }
    },
    [attemptId, profile.uid]
  );

  const handleSubmitExam = async () => {
    if (!displayRound || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const resp = await apiFetch('/api/tournaments/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: profile.uid,
          attemptId,
          answers,
        }),
      });
      const data = (await resp.json()) as {
        error?: string;
        completedCount?: number;
        remainingCount?: number;
        progressPct?: number;
        elapsedMs?: number;
        resultsAvailableAtIso?: string;
        privacyNotice?: string;
        round?: TournamentRound;
      };
      if (!resp.ok) {
        setErrorMsg(data.error || 'Tournament submission failed.');
        return;
      }
      stopCameraStream();
      setExamQuestions([]);
      if (data.round) setDisplayRound(data.round);
      setSubmitReceipt({
        completedCount: data.completedCount ?? answeredCount,
        remainingCount: data.remainingCount ?? 0,
        progressPct: data.progressPct ?? 100,
        elapsedMs: data.elapsedMs ?? elapsedTickerMs,
        resultsAvailableAtIso: data.resultsAvailableAtIso || displayRound.closesAtIso,
        privacyNotice:
          data.privacyNotice ||
          'Answer privacy enforced: scores, correct answers, and rankings unlock after the 12-hour window closes.',
      });
      playFeedbackTone('levelup');
      void loadTournamentState();
    } catch {
      setErrorMsg('Network error submitting tournament answers.');
    } finally {
      setSubmitting(false);
    }
  };

  const currentQuestion = examQuestions[currentIdx] || null;
  const answeredCount = useMemo(
    () => examQuestions.filter((q) => (answers[q.id] || '').trim().length > 0).length,
    [examQuestions, answers]
  );
  const progressPct = examQuestions.length > 0
    ? Math.round((answeredCount / examQuestions.length) * 100)
    : 0;

  const isLive = displayRound?.status === 'live';
  const isPublished = displayRound?.status === 'published' || latestPublishedRound?.status === 'published';
  const podiumRound =
    displayRound?.status === 'published'
      ? displayRound
      : latestPublishedRound;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-violet-50/70 via-sky-50/50 to-amber-50/50 dark:from-slate-950 dark:via-indigo-950/30 dark:to-slate-950">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6">
        {/* Vibrant Multi-Gradient Hero Banner */}
        <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-indigo-700 via-violet-700 to-cyan-600 text-white p-6 sm:p-8 shadow-xl border border-indigo-400/30">
          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-3xl">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-cyan-100">
                <Trophy className="w-4 h-4 text-amber-300" />
                <span>Automated 48h Cycle · 12h Active Window</span>
                <span aria-hidden="true">·</span>
                <span>{knownCourse.name} &rarr; {targetCourse.name}</span>
                <span aria-hidden="true">·</span>
                <span>30 Progressive Questions</span>
              </div>
              <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-white">
                {displayRound?.title || 'PIRYAS Global Language Championship'}
              </h1>
              <p className="text-xs sm:text-sm text-indigo-100 leading-relaxed">
                {displayRound?.rulesSummary}
              </p>
            </div>

            {/* Countdown Timers */}
            <div className="flex flex-wrap items-stretch gap-3 shrink-0">
              <div className="px-4 py-3 rounded-2xl bg-slate-950/35 backdrop-blur-sm border border-white/15 min-w-[165px]">
                <p className="text-[11px] font-semibold text-cyan-200 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-300" />
                  {isLive ? 'Window Closes In' : 'Next Round Opens In'}
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-white">
                  {roundCountdownText}
                </p>
              </div>
              {isLive && (
                <div className="px-4 py-3 rounded-2xl bg-slate-950/30 backdrop-blur-sm border border-white/15 min-w-[165px]">
                  <p className="text-[11px] font-semibold text-indigo-200">Next 48h Opening</p>
                  <p className="mt-1 font-mono text-lg font-bold tabular-nums text-amber-200">
                    {nextRoundCountdownText}
                  </p>
                </div>
              )}
              <button
                type="button"
                onClick={() => void loadTournamentState()}
                className="px-3.5 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/20 text-white cursor-pointer flex items-center justify-center"
                aria-label="Refresh tournament status"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* 4 Metric & Schedule Cards */}
          <div className="relative z-10 mt-6 grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl bg-white/12 backdrop-blur-xs border border-white/15 p-3.5">
              <p className="text-[11px] font-medium text-cyan-100">Schedule &amp; Closing</p>
              <p className="mt-0.5 text-xs sm:text-sm font-bold tabular-nums">
                {displayRound?.startsAtIso
                  ? `Start ${new Date(displayRound.startsAtIso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                  : 'Scheduled'}
              </p>
              <p className="text-[11px] text-cyan-100/90 font-mono tabular-nums mt-0.5">
                {displayRound?.closesAtIso
                  ? `Closes ${new Date(displayRound.closesAtIso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`
                  : ''}
              </p>
            </div>
            <div className="rounded-2xl bg-gradient-to-br from-amber-500/35 to-orange-600/35 backdrop-blur-xs border border-amber-300/30 p-3.5">
              <p className="text-[11px] font-medium text-amber-100">Reward &amp; Format</p>
              <p className="mt-0.5 text-sm sm:text-base font-bold flex items-center gap-1.5 tabular-nums">
                <Gem className="w-4 h-4 text-cyan-200" />
                +{displayRound?.participantDiamondReward ?? 10} Diamonds
              </p>
              <p className="text-[11px] text-amber-100/90 mt-0.5">
                30 Questions · 10 Formats · CEFR {displayRound?.difficulty || 'B1'}
              </p>
            </div>
            <div className="rounded-2xl bg-white/12 backdrop-blur-xs border border-white/15 p-3.5">
              <p className="text-[11px] font-medium text-cyan-100">Entry Fee</p>
              <p className="mt-0.5 text-sm sm:text-base font-bold tabular-nums">
                {displayRound?.paidEntryEnabled
                  ? `₹${displayRound.entryFeeInr ?? 10} Entry`
                  : 'Free Round (Paid Locked)'}
              </p>
              <p className="text-[11px] text-cyan-100/90 mt-0.5">
                {displayRound?.cashPayoutsEnabled && displayRound?.prizePoolInr > 0
                  ? `Prize Pool ₹${displayRound.prizePoolInr}`
                  : 'Diamond Ranking Rewards'}
              </p>
            </div>
            <div className="rounded-2xl bg-white/12 backdrop-blur-xs border border-white/15 p-3.5">
              <p className="text-[11px] font-medium text-cyan-100">Participants</p>
              <p className="mt-0.5 text-sm sm:text-base font-bold tabular-nums flex items-center gap-1.5">
                <Users className="w-4 h-4 text-cyan-200" />
                {displayRound?.entriesCount ?? 0} Joined · {displayRound?.submittedCount ?? 0} Done
              </p>
              <p className="text-[11px] text-cyan-100/90 mt-0.5 capitalize">
                Status: {displayRound?.status || 'live'}
              </p>
            </div>
          </div>
        </section>

        {/* Compliance Lock + Notices */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              <strong>Legal Compliance &amp; Privacy Guard:</strong> Paid ₹10 entry &amp; cash payouts remain locked disabled until regulatory &amp; payment-provider clearance. Answers, correctness, and ranks stay strictly private until the 12-hour window closes.
            </span>
          </div>
          {!displayRound?.paidEntryEnabled && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300 whitespace-nowrap shrink-0">
              <Lock className="w-3.5 h-3.5" />
              ₹10 Mode Locked
            </span>
          )}
        </div>

        {statusNotice && (
          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-emerald-800 dark:text-emerald-200 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{statusNotice}</span>
          </div>
        )}

        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-800 dark:text-rose-200">
            {errorMsg}
          </div>
        )}

        {loading ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-500">
            Loading 48h/12h tournament round...
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left 8 Columns: Active 30Q Exam / Waiting Privacy Card / Entry */}
            <div className="lg:col-span-8 space-y-5">
              {/* CASE 1: Active 30-Question Timed Attempt */}
              {examQuestions.length > 0 && currentQuestion ? (
                <section className="bg-white dark:bg-slate-900 border border-indigo-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5 shadow-sm">
                  {/* Top Progress Telemetry Bar (Strict Privacy: no score shown) */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        Completed {answeredCount}/{examQuestions.length} ({progressPct}%)
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                        {examQuestions.length - answeredCount} Remaining
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-300 tabular-nums">
                        Elapsed: {formatElapsed(elapsedTickerMs)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {cameraActive ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-700 text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                          <Camera className="w-3.5 h-3.5" />
                          Camera Proctoring Active (Local)
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          <EyeOff className="w-3.5 h-3.5" />
                          Accessible Mode · Answers Private
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Progress Track */}
                  <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-600 via-cyan-500 to-emerald-500 transition-all duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>

                  {proctoringWarning && (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                        {proctoringWarning}
                      </span>
                      {cameraActive && (
                        <button
                          type="button"
                          onClick={() => {
                            stopCameraStream();
                            setProctoringMode('standard_accessible');
                            setProctoringWarning('Switched to Standard Accessible Mode.');
                          }}
                          className="text-[11px] font-bold underline shrink-0 cursor-pointer"
                        >
                          Switch to Camera-Free
                        </button>
                      )}
                    </div>
                  )}

                  {/* Optional Live Camera Local Preview Strip */}
                  {cameraActive && (
                    <div className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700">
                      <video
                        ref={videoRef}
                        autoPlay
                        muted
                        playsInline
                        className="w-20 h-14 rounded-lg object-cover bg-slate-900"
                      />
                      <div className="text-[11px] text-slate-600 dark:text-slate-300">
                        <p className="font-bold text-slate-900 dark:text-white">On-Device Integrity Preview</p>
                        <p>No video is uploaded or stored. You may switch to camera-free accessible mode at any time.</p>
                      </div>
                    </div>
                  )}

                  {/* 30-Question Compact Navigator Grid */}
                  <div className="grid grid-cols-10 sm:grid-cols-15 gap-1.5">
                    {examQuestions.map((q, idx) => {
                      const answered = Boolean((answers[q.id] || '').trim());
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setCurrentIdx(idx)}
                          className={`h-7 rounded-md font-mono text-[11px] font-bold tabular-nums cursor-pointer transition-colors ${
                            idx === currentIdx
                              ? 'bg-indigo-700 text-white ring-2 ring-cyan-400'
                              : answered
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200'
                          }`}
                        >
                          {idx + 1}
                        </button>
                      );
                    })}
                  </div>

                  {/* Current Question Prompt */}
                  <div className="space-y-3 pt-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`px-2 py-0.5 rounded-md border font-semibold ${
                          TIER_STYLES[currentQuestion.difficultyTier] || TIER_STYLES.Medium
                        }`}
                      >
                        Q{currentQuestion.questionNumber}/30 · {currentQuestion.difficultyTier} ({currentQuestion.cefrLevel})
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-medium">
                        {CATEGORY_LABELS[currentQuestion.category] || currentQuestion.category}
                      </span>
                    </div>

                    <h2 className="font-display text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug">
                      {currentQuestion.promptKnown}
                    </h2>
                    {currentQuestion.helperKnown && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {currentQuestion.helperKnown}
                      </p>
                    )}

                    {currentQuestion.imagePath && (
                      <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 aspect-video max-h-52 bg-slate-100 dark:bg-slate-800">
                        <img
                          src={currentQuestion.imagePath}
                          alt="Tournament scene context"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    )}

                    {currentQuestion.audioText && (
                      <button
                        type="button"
                        onClick={() =>
                          speakNativePhrase({
                            text: currentQuestion.audioText!,
                            bcp47: targetCourse.bcp47,
                            langCode: targetCourse.code,
                            languageName: targetCourse.name,
                            voiceHint: targetCourse.voiceHint,
                            offlineOnly: forcedOffline,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-700 text-white text-xs font-semibold hover:bg-indigo-800 cursor-pointer"
                      >
                        <Volume2 className="w-4 h-4" />
                        Pronounce Audio ({targetCourse.name})
                      </button>
                    )}

                    {/* Options (MCQ / Vocab / Grammar / Advanced) */}
                    {currentQuestion.options && currentQuestion.options.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        {currentQuestion.options.map((opt, idx) => {
                          const selected = answers[currentQuestion.id] === opt;
                          return (
                            <button
                              key={`${currentQuestion.id}-opt-${idx}`}
                              type="button"
                              onClick={() => void handleSaveQuestionAnswer(currentQuestion.id, opt)}
                              className={`p-3.5 rounded-xl border text-left text-sm font-semibold cursor-pointer transition-colors ${
                                selected
                                  ? 'border-indigo-700 bg-indigo-50 dark:bg-indigo-950/50 text-slate-900 dark:text-white'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-indigo-500'
                              }`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Tile Assembly (Sentence Builder / Sentence Scramble / Create New Word) */}
                    {currentQuestion.tiles && currentQuestion.tiles.length > 0 && (
                      <div className="space-y-3 pt-1">
                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 min-h-[48px] text-sm font-semibold text-slate-900 dark:text-white">
                          {answers[currentQuestion.id] || (
                            <span className="text-slate-400 font-normal">
                              Tap tiles below in order to assemble your answer...
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {currentQuestion.tiles.map((tok, idx) => (
                            <button
                              key={`${tok}-${idx}`}
                              type="button"
                              onClick={() => {
                                const cur = (answers[currentQuestion.id] || '').trim();
                                const next = cur ? `${cur} ${tok}` : tok;
                                void handleSaveQuestionAnswer(currentQuestion.id, next);
                              }}
                              className="px-3.5 py-2 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-900 text-xs font-bold text-slate-800 dark:text-slate-100 hover:border-indigo-600 cursor-pointer"
                            >
                              {tok}
                            </button>
                          ))}
                          <button
                            type="button"
                            onClick={() => {
                              const parts = (answers[currentQuestion.id] || '').trim().split(/\s+/).filter(Boolean);
                              parts.pop();
                              void handleSaveQuestionAnswer(currentQuestion.id, parts.join(' '));
                            }}
                            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
                          >
                            Undo
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSaveQuestionAnswer(currentQuestion.id, '')}
                            className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            Clear
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Sentence Correction Prompt */}
                    {currentQuestion.incorrectSentence && (
                      <div className="p-3.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-2 text-xs">
                        <p className="font-semibold text-amber-900 dark:text-amber-200">
                          Faulty sentence to correct:
                        </p>
                        <p className="font-mono text-sm text-slate-900 dark:text-white">
                          {currentQuestion.incorrectSentence}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            void handleSaveQuestionAnswer(
                              currentQuestion.id,
                              currentQuestion.incorrectSentence || ''
                            )
                          }
                          className="px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 cursor-pointer"
                        >
                          Load Sentence to Edit
                        </button>
                      </div>
                    )}

                    {/* Write Answer / Translation / Sentence Correction */}
                    {!currentQuestion.options && !currentQuestion.tiles && (
                      <input
                        type="text"
                        value={answers[currentQuestion.id] || ''}
                        onPaste={() => void sendTelemetry('paste_attempt')}
                        onChange={(e) => void handleSaveQuestionAnswer(currentQuestion.id, e.target.value)}
                        placeholder={
                          currentQuestion.category === 'sentence_correction'
                            ? `Type the corrected ${targetCourse.name} sentence...`
                            : `Type your ${targetCourse.name} answer...`
                        }
                        className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-600"
                      />
                    )}
                  </div>

                  {/* Navigation Footer */}
                  <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={currentIdx === 0}
                      onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                      className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>

                    <div className="flex items-center gap-2">
                      {currentIdx < examQuestions.length - 1 && (
                        <button
                          type="button"
                          onClick={() => setCurrentIdx((i) => Math.min(examQuestions.length - 1, i + 1))}
                          className="px-5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold cursor-pointer"
                        >
                          Next Question
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={submitting || answeredCount === 0}
                        onClick={handleSubmitExam}
                        className="px-5 py-2.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white text-xs font-bold disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        {submitting
                          ? 'Locking Submission...'
                          : `Submit Final Attempt (${answeredCount}/${examQuestions.length})`}
                      </button>
                    </div>
                  </div>
                </section>
              ) : myEntry?.status === 'submitted' && isLive ? (
                /* CASE 2: Submitted While Round Is Still Live -> STRICT PRIVACY VIEW */
                <section className="bg-white dark:bg-slate-900 border border-indigo-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
                      <Lock className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                        Attempt Recorded · Strict Answer Privacy Active
                      </p>
                      <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                        {submitReceipt?.completedCount ?? myEntry.answeredCount}/{myEntry.totalQuestions} Questions Completed ({Math.round(((submitReceipt?.completedCount ?? myEntry.answeredCount) / Math.max(1, myEntry.totalQuestions)) * 100)}%)
                      </h2>
                      <p className="text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                        Verified Server Completion Time: {formatElapsed(submitReceipt?.elapsedMs ?? myEntry.elapsedMs ?? 0)} · Results Unlock In: {roundCountdownText}
                      </p>
                    </div>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    To protect tournament fairness while other contenders are still completing the 12-hour window, your score, correct answers, and ranking remain sealed until the round closes automatically. Once closed, your +{displayRound?.participantDiamondReward ?? 10} Diamonds credit automatically.
                  </div>
                </section>
              ) : myEntry?.status === 'disqualified' ? (
                /* CASE 3: Flagged / Disqualified */
                <section className="bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-800 rounded-2xl p-6 space-y-2">
                  <div className="flex items-center gap-2 text-rose-600 font-bold text-sm">
                    <Lock className="w-4 h-4" />
                    <span>Entry Disqualified / Under Review</span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    This entry was flagged by integrity checks or suspended by an administrator. You may participate cleanly in the next 48-hour scheduled round.
                  </p>
                </section>
              ) : isLive ? (
                /* CASE 4: Active Window -> Register or Start 30-Question Personalized Exam */
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-5 shadow-sm">
                  <div className="space-y-2">
                    <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                      {myEntry
                        ? 'Your 30-Question Personalized Exam Is Ready'
                        : 'Join the Active 12-Hour Tournament Window'}
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                      30 randomized questions tailored from {knownCourse.name} to {targetCourse.name} across progressive tiers: <strong>Q1–4 Easy</strong>, <strong>Q5–10 Medium</strong>, <strong>Q11–20 Hard</strong>, and <strong>Q21–30 Advanced</strong>. Progress autosaves continuously so a browser refresh never forfeits your attempt.
                    </p>
                  </div>

                  {/* Integrity Mode Selector (Standard Accessible vs Optional Camera Proctoring) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setProctoringMode('standard_accessible')}
                      className={`p-4 rounded-xl border text-left space-y-1 cursor-pointer transition-colors ${
                        proctoringMode === 'standard_accessible'
                          ? 'border-indigo-700 bg-indigo-50/70 dark:bg-indigo-950/40'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <CameraOff className="w-4 h-4 text-indigo-600" />
                        Standard Accessible Mode
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        No camera required. Server timer, cadence check, and tab-focus reminders active.
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setProctoringMode('camera_assisted')}
                      className={`p-4 rounded-xl border text-left space-y-1 cursor-pointer transition-colors ${
                        proctoringMode === 'camera_assisted'
                          ? 'border-cyan-700 bg-cyan-50/70 dark:bg-cyan-950/40'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Camera className="w-4 h-4 text-cyan-600" />
                        Camera-Assisted Proctoring (Optional)
                      </p>
                      <p className="text-slate-600 dark:text-slate-400">
                        On-device framing check with consent. Zero video recorded or stored on servers.
                      </p>
                    </button>
                  </div>

                  {proctoringMode === 'camera_assisted' && (
                    <label className="flex items-start gap-2.5 p-3 rounded-xl bg-cyan-50/80 dark:bg-cyan-950/30 border border-cyan-200 dark:border-cyan-800 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cameraConsentChecked}
                        onChange={(e) => setCameraConsentChecked(e.target.checked)}
                        className="mt-0.5 rounded"
                      />
                      <span>
                        I consent to optional on-device camera presence verification during my 30-question tournament attempt. A visible indicator will remain shown and no continuous video is stored.
                      </span>
                    </label>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {!myEntry ? (
                      displayRound?.paidEntryEnabled ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (verifiedTournamentTxId) {
                              void handleEnterTournament(verifiedTournamentTxId);
                            } else if (displayRound && onOpenTournamentCheckout) {
                              onOpenTournamentCheckout(displayRound);
                            }
                          }}
                          className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-600 hover:opacity-95 text-white text-sm font-bold shadow-md cursor-pointer"
                        >
                          <Trophy className="w-4 h-4" />
                          {verifiedTournamentTxId
                            ? 'Join Paid Tournament Now'
                            : `Pay ₹${displayRound.entryFeeInr ?? 10} & Join Tournament`}
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleEnterTournament()}
                            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-indigo-600 via-violet-600 to-cyan-600 hover:opacity-95 text-white text-sm font-bold shadow-md cursor-pointer"
                          >
                            <Trophy className="w-4 h-4" />
                            Enter Free Tournament Round
                          </button>
                          <button
                            type="button"
                            disabled
                            title="Paid ₹10 entry is locked pending legal and payment compliance clearance"
                            className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500 text-xs font-semibold cursor-not-allowed"
                          >
                            <Lock className="w-3.5 h-3.5" />
                            Pay ₹10 &amp; Join Tournament (Locked)
                          </button>
                        </>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={handleStartExam}
                        className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:opacity-95 text-white text-sm font-bold shadow-md cursor-pointer"
                      >
                        <Play className="w-4 h-4" />
                        Start 30-Question Timed Exam
                      </button>
                    )}
                  </div>
                </section>
              ) : null}

              {/* CASE 5: Post-Close Published Results & Question Review */}
              {isPublished && podiumRound && (
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                        Official Published Results · {podiumRound.title}
                      </p>
                      <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                        {myEntry && myEntry.status === 'submitted' && myEntry.correctCount !== null
                          ? `Your Result: ${myEntry.correctCount}/${myEntry.totalQuestions} (${myEntry.accuracyPct}%) · Rank #${myEntry.rank ?? '—'}`
                          : 'Final Tournament Standings Unlocked'}
                      </h2>
                    </div>
                    {myReview && myReview.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowReviewPanel((s) => !s)}
                        className="px-3.5 py-2 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold cursor-pointer"
                      >
                        {showReviewPanel ? 'Hide Answer Review' : `Review All ${myReview.length} Answers`}
                      </button>
                    )}
                  </div>

                  {showReviewPanel && myReview && (
                    <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                      {myReview.map((item) => (
                        <div
                          key={item.id}
                          className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                            item.isCorrect
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
                              : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800'
                          }`}
                        >
                          {item.isCorrect ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          )}
                          <div className="space-y-0.5">
                            <p className="font-bold text-slate-900 dark:text-white">
                              Q{item.questionNumber} ({item.difficultyTier}): {item.promptKnown}
                            </p>
                            <p className="text-slate-700 dark:text-slate-300">
                              Your answer: <strong>{item.userAnswer || '—'}</strong> · Correct: <strong>{item.correctAnswer}</strong>
                            </p>
                            <p className="text-slate-500 dark:text-slate-400">{item.explanation}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* Past Rounds Archive */}
              {pastRounds.length > 0 && (
                <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
                  <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Tournament Round History
                  </h3>
                  <div className="space-y-2">
                    {pastRounds.map((rnd) => (
                      <div
                        key={rnd.roundId}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900 dark:text-white">{rnd.title}</p>
                          <p className="text-slate-500">
                            {rnd.submittedCount} submitted · Opens {rnd.startsAtIso.slice(0, 16).replace('T', ' ')} UTC
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {rnd.status === 'published' && (
                            <button
                              type="button"
                              onClick={() => void loadPublishedResults(rnd.roundId)}
                              className="px-2.5 py-1 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-semibold cursor-pointer"
                            >
                              Load Standings
                            </button>
                          )}
                          <span className="font-mono text-slate-600 dark:text-slate-300 uppercase text-[11px]">
                            {rnd.status}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>

            {/* Right 4 Columns: Animated Leaderboard (Strictly Post-Close Only) */}
            <aside className="lg:col-span-4 space-y-4">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Award className="w-4 h-4 text-amber-500" />
                    {isLive ? 'Leaderboard Sealed' : 'Official Podium & Standings'}
                  </h2>
                  <Users className="w-4 h-4 text-slate-400" />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ranked by highest correct answers out of 30 first, then lowest verified server completion time.
                </p>

                {isLive ? (
                  <div className="p-5 rounded-xl bg-gradient-to-br from-indigo-50 to-cyan-50 dark:from-indigo-950/40 dark:to-cyan-950/30 border border-indigo-200 dark:border-indigo-800 text-center space-y-2">
                    <Lock className="w-5 h-5 text-indigo-600 dark:text-indigo-300 mx-auto" />
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      Rankings Reveal After 12h Window Closes
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Time remaining: <span className="font-mono font-bold tabular-nums">{roundCountdownText}</span>
                    </p>
                  </div>
                ) : publishedLeaderboard.length === 0 && (!podiumRound || podiumRound.top3.length === 0) ? (
                  <p className="text-xs text-slate-500 py-6 text-center">
                    No eligible submissions recorded in the last closed round yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {(publishedLeaderboard.length > 0 ? publishedLeaderboard.slice(0, 10) : podiumRound?.top3 || []).map((row, idx) => (
                      <motion.div
                        key={row.uid}
                        initial={shouldReduceMotion ? false : { opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.25, delay: idx * 0.04 }}
                        className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-xs ${
                          row.rank === 1
                            ? 'bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-950/50 dark:to-orange-950/30 border-amber-300 dark:border-amber-700'
                            : row.rank === 2
                              ? 'bg-slate-50 dark:bg-slate-800/80 border-slate-300 dark:border-slate-700'
                              : row.rank === 3
                                ? 'bg-orange-50/50 dark:bg-orange-950/20 border-orange-200 dark:border-orange-800'
                                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono font-bold flex items-center justify-center shrink-0">
                            #{row.rank}
                          </span>
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 dark:text-white truncate">{row.displayName}</p>
                            <p className="text-[11px] text-slate-500 uppercase">
                              {row.targetLanguage} · +{row.diamondsAwarded}◆
                            </p>
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <p className="font-bold text-emerald-700 dark:text-emerald-400">
                            {row.correctCount}/{row.totalQuestions} ({row.accuracyPct}%)
                          </p>
                          <p className="text-[11px] text-slate-500">{(row.elapsedMs / 1000).toFixed(1)}s</p>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
};
