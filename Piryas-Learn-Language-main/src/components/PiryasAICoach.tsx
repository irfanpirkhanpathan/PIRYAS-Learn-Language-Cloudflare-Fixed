import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Bot,
  Brain,
  CheckCircle2,
  Compass,
  Crown,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  Send,
  Sparkles,
  Volume2,
  Wand2,
  WifiOff,
  Zap,
} from 'lucide-react';
import { getLanguageByCode } from '../data/languages';
import { speakNativePhrase } from '../lib/audio';
import { apiFetch } from '../lib/learnerAuth';
import {
  buildDailyRecommendations,
  type CoachMode,
  evaluatePronunciation,
  generateLocalExercise,
  inferUserCefrLevel,
  runOfflinePiryasCoach,
  type SmartCoachResponse,
} from '../lib/piryasAiEngine';
import type {
  CEFRLevel,
  LanguageProgressData,
  PrivacySettings,
  PurchaseReceipt,
  UserProfile,
} from '../types/piryas';

interface CoachTurn {
  id: string;
  role: 'coach' | 'learner';
  text: string;
  englishMeaning?: string;
  targetSnippet?: string;
  grammarFeedback?: string;
  cefrLevel?: CEFRLevel;
  engineSource?: 'local_offline' | 'cloud_gemini';
}

interface PiryasAICoachProps {
  knownLanguageCode: string;
  targetLanguageCode: string;
  isPlusActive: boolean;
  isAdminSession?: boolean;
  adminToken?: string | null;
  activeReceipt?: PurchaseReceipt | null;
  forcedOffline: boolean;
  profile?: UserProfile;
  progressMap?: Record<string, LanguageProgressData>;
  privacySettings?: PrivacySettings;
  onSwapLanguages: () => void;
  onOpenPlusModal: () => void;
  onEarnCoachXp?: (langCode: string, xp: number) => void;
  onOpenSecurityPrivacy?: () => void;
}

const CEFR_LEVELS: CEFRLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

const CEFR_DESCRIPTIONS: Record<CEFRLevel, string> = {
  A1: 'Beginner · Essential Phrases',
  A2: 'Elementary · Everyday Stories',
  B1: 'Intermediate · Opinions & Flow',
  B2: 'Upper Intermediate · Fluency',
  C1: 'Advanced · Nuance & Register',
  C2: 'Mastery · Literary Precision',
};

export const PiryasAICoach: React.FC<PiryasAICoachProps> = ({
  knownLanguageCode,
  targetLanguageCode,
  isPlusActive,
  isAdminSession = false,
  adminToken = null,
  activeReceipt = null,
  forcedOffline,
  profile,
  progressMap = {},
  privacySettings,
  onSwapLanguages,
  onOpenPlusModal,
  onEarnCoachXp,
  onOpenSecurityPrivacy,
}) => {
  const knownCourse = getLanguageByCode(knownLanguageCode);
  const targetCourse = getLanguageByCode(targetLanguageCode);
  const targetProgress = progressMap[targetCourse.code];
  const recommendedCefr = useMemo(() => inferUserCefrLevel(targetProgress), [targetProgress]);
  const coachUnlocked = isPlusActive || isAdminSession;

  const [cefrLevel, setCefrLevel] = useState<CEFRLevel>(() => {
    try {
      const saved = sessionStorage.getItem(`piryas_cefr_${targetCourse.code}`);
      if (saved && CEFR_LEVELS.includes(saved as CEFRLevel)) return saved as CEFRLevel;
    } catch {
      // ignore
    }
    return recommendedCefr;
  });

  useEffect(() => {
    setCefrLevel(recommendedCefr);
  }, [targetCourse.code, recommendedCefr]);

  const [coachMode, setCoachMode] = useState<CoachMode>('conversation');
  const [preferOnlineCloud, setPreferOnlineCloud] = useState<boolean>(true);
  const [autoSpeakReplies, setAutoSpeakReplies] = useState<boolean>(true);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Pronunciation lab state
  const [listening, setListening] = useState(false);
  const [micPermissionError, setMicPermissionError] = useState<string | null>(null);
  const [spokenInput, setSpokenInput] = useState('');
  const [pronunciationTarget, setPronunciationTarget] = useState(targetCourse.greeting);
  const [pronunciationResult, setPronunciationResult] = useState<ReturnType<typeof evaluatePronunciation> | null>(null);

  // Adaptive exercise generator state
  const [activeDrill, setActiveDrill] = useState<ReturnType<typeof generateLocalExercise> | null>(null);
  const [selectedDrillOption, setSelectedDrillOption] = useState<string | null>(null);
  const [drillResult, setDrillResult] = useState<'correct' | 'wrong' | null>(null);

  const onlineAllowed =
    !forcedOffline &&
    (typeof navigator === 'undefined' || navigator.onLine) &&
    (privacySettings ? privacySettings.allowOnlineAi : true);

  const dailyRecommendations = useMemo(() => {
    if (!profile) return [];
    return buildDailyRecommendations(profile, progressMap);
  }, [profile, progressMap]);

  const [turns, setTurns] = useState<CoachTurn[]>([
    {
      id: 'welcome-coach',
      role: 'coach',
      cefrLevel: recommendedCefr,
      engineSource: 'local_offline',
      text: `Welcome to Piryas AI Coach! I work offline right on your device for ${knownCourse.name} ↔ ${targetCourse.name} across CEFR A1–C2. Ask me word differences, paste a sentence for grammar feedback, practice live pronunciation, or generate adaptive exercises.`,
      englishMeaning: `Your current progress in ${targetCourse.name} aligns with CEFR ${recommendedCefr}.`,
      targetSnippet: targetCourse.greeting,
    },
  ]);

  useEffect(() => {
    setPronunciationTarget(targetCourse.greeting);
    setPronunciationResult(null);
    setActiveDrill(null);
  }, [targetCourse.code, targetCourse.greeting]);

  const handleCefrChange = (lvl: CEFRLevel) => {
    setCefrLevel(lvl);
    try {
      sessionStorage.setItem(`piryas_cefr_${targetCourse.code}`, lvl);
    } catch {
      // ignore
    }
  };

  const starterPrompts = useMemo(
    () => [
      `How do I greet politely at CEFR ${cefrLevel} in ${targetCourse.name}?`,
      `Explain formal vs casual differences in ${targetCourse.name}`,
      `Give me a ${cefrLevel} grammar & vocabulary drill`,
      `Check my ${targetCourse.name} sentence structure`,
    ],
    [cefrLevel, targetCourse.name]
  );

  const handleSpeakTarget = async (phrase: string, slow = false) => {
    await speakNativePhrase({
      text: phrase,
      bcp47: targetCourse.bcp47,
      langCode: targetCourse.code,
      languageName: targetCourse.name,
      voiceHint: targetCourse.voiceHint,
      slow,
      fast: !slow,
      offlineOnly: forcedOffline || (privacySettings ? !privacySettings.allowCloudTts : false),
    });
  };

  const handleSend = async (customText?: string) => {
    if (!coachUnlocked) {
      onOpenPlusModal();
      return;
    }
    const promptText = (customText ?? input).trim();
    if (!promptText) return;

    const learnerTurn: CoachTurn = {
      id: `u-${Date.now()}`,
      role: 'learner',
      text: promptText,
    };
    setTurns((prev) => [...prev, learnerTurn]);
    if (!customText) setInput('');
    setErrorMsg(null);
    setLoading(true);

    const shouldUseCloud = preferOnlineCloud && onlineAllowed && coachUnlocked;

    if (shouldUseCloud) {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (adminToken) {
          headers.Authorization = `Bearer ${adminToken}`;
        }
        const resp = await apiFetch('/api/ai-tutor', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            uid: profile?.uid || 'local-learner',
            message: promptText,
            knownLanguage: knownCourse.name,
            targetLanguage: targetCourse.name,
            mode: coachMode,
            cefrLevel,
            weakTopics: dailyRecommendations.map((r) => r.title).join('; '),
            receipt: activeReceipt
              ? {
                  transactionId: activeReceipt.transactionId,
                  uid: activeReceipt.uid,
                  planId: activeReceipt.planId,
                  amountCents: activeReceipt.amountCents,
                  receiptTimestamp: activeReceipt.createdAtIso,
                  signature: activeReceipt.signature,
                }
              : undefined,
          }),
        });
        const data = (await resp.json()) as Partial<SmartCoachResponse> & { error?: string; code?: string };
        if (resp.ok && data.reply) {
          setTurns((prev) => [
            ...prev,
            {
              id: `a-${Date.now()}`,
              role: 'coach',
              text: data.reply || '',
              englishMeaning: data.englishMeaning,
              targetSnippet: data.targetSnippet,
              grammarFeedback: (data as { grammarCorrection?: string }).grammarCorrection,
              cefrLevel,
              engineSource: 'cloud_gemini',
            },
          ]);
          if (data.targetSnippet) {
            setPronunciationTarget(data.targetSnippet);
            if (autoSpeakReplies) {
              void handleSpeakTarget(data.targetSnippet, false);
            }
          }
          setLoading(false);
          return;
        }
        if (resp.status === 403 && data.code === 'AI_GATEWAY_LOCKED') {
          setErrorMsg('Admin AI Permission Gateway is locked (zero external AI data egress) — answered via Local Offline Engine.');
        } else {
          setErrorMsg(data.error ? `Cloud AI unavailable (${data.error}) — answered via Local Offline Engine.` : null);
        }
      } catch {
        setErrorMsg('Network unreachable — seamlessly answered via Local Offline Engine.');
      }
    }

    // Local Offline Piryas AI Engine (runs 100% on-device)
    const localReply = runOfflinePiryasCoach({
      message: promptText,
      knownLanguageCode: knownCourse.code,
      targetLanguageCode: targetCourse.code,
      mode: coachMode,
      cefrLevel,
      progress: targetProgress,
    });

    setTurns((prev) => [
      ...prev,
      {
        id: `a-${Date.now()}`,
        role: 'coach',
        text: localReply.reply,
        englishMeaning: localReply.englishMeaning,
        targetSnippet: localReply.targetSnippet,
        grammarFeedback: localReply.grammarFeedback,
        cefrLevel: localReply.cefrLevel,
        engineSource: 'local_offline',
      },
    ]);
    if (localReply.targetSnippet) {
      setPronunciationTarget(localReply.targetSnippet);
      if (autoSpeakReplies) {
        void handleSpeakTarget(localReply.targetSnippet, false);
      }
    }
    setLoading(false);
  };

  const handleStartSpeechPractice = async () => {
    setErrorMsg(null);
    setMicPermissionError(null);
    try {
      if (navigator.permissions?.query) {
        const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        if (status.state === 'denied') {
          setMicPermissionError('Microphone permission is blocked. Allow microphone access in browser settings and click Retry Mic.');
          return;
        }
      }
    } catch {
      // ignore unsupported permissions query
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;

    if (!SpeechRec) {
      setMicPermissionError('Browser speech recognition is unavailable here; type what you spoke below to score pronunciation offline.');
      return;
    }

    try {
      const recognition = new SpeechRec() as {
        lang: string;
        interimResults: boolean;
        maxAlternatives: number;
        onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
        onerror: (e: { error?: string }) => void;
        onend: () => void;
        start: () => void;
      };
      recognition.lang = targetCourse.bcp47;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      setListening(true);

      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript || '';
        setSpokenInput(transcript);
        const scored = evaluatePronunciation({
          expectedText: pronunciationTarget,
          spokenTranscript: transcript,
          targetLangCode: targetCourse.code,
        });
        setPronunciationResult(scored);
        if (scored.score >= 70 && onEarnCoachXp) {
          onEarnCoachXp(targetCourse.code, 15);
        }
      };
      recognition.onerror = (evt) => {
        setListening(false);
        setMicPermissionError(
          evt.error === 'not-allowed'
            ? 'Microphone permission was denied. Enable mic permission in browser site settings, then click Retry Mic.'
            : 'Could not capture voice cleanly. Click Retry Mic or type your transcript below.'
        );
      };
      recognition.onend = () => setListening(false);
      recognition.start();
    } catch {
      setListening(false);
      setMicPermissionError('Speech recognition could not start on this browser.');
    }
  };

  const handleScoreTypedPronunciation = (e: React.FormEvent) => {
    e.preventDefault();
    const scored = evaluatePronunciation({
      expectedText: pronunciationTarget,
      spokenTranscript: spokenInput,
      targetLangCode: targetCourse.code,
    });
    setPronunciationResult(scored);
    if (scored.score >= 75 && onEarnCoachXp) {
      onEarnCoachXp(targetCourse.code, 10);
    }
  };

  const handleGenerateExercise = () => {
    const drill = generateLocalExercise({
      targetLangCode: targetCourse.code,
      cefrLevel,
      progress: targetProgress,
    });
    setActiveDrill(drill);
    setSelectedDrillOption(null);
    setDrillResult(null);
  };

  const handleCheckDrill = (option: string) => {
    if (!activeDrill || drillResult !== null) return;
    setSelectedDrillOption(option);
    const isCorrect = option === activeDrill.correctAnswer;
    setDrillResult(isCorrect ? 'correct' : 'wrong');
    if (isCorrect && onEarnCoachXp) {
      onEarnCoachXp(targetCourse.code, 20);
    }
  };

  if (!coachUnlocked) {
    return (
      <div className="space-y-6">
        <section className="rounded-2xl bg-gradient-to-br from-indigo-700 via-violet-700 to-fuchsia-700 text-white p-8 sm:p-10 shadow-xl border border-indigo-400/30">
          <div className="max-w-3xl space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/15 border border-white/25 text-xs font-bold text-amber-200">
              <Lock className="w-4 h-4" />
              Subscription Required · Piryas AI Coach
            </div>
            <h1 className="font-display text-2xl sm:text-4xl font-extrabold tracking-tight">
              Unlock Your Friendly, Fast Voice AI Language Coach
            </h1>
            <p className="text-sm sm:text-base text-indigo-100 leading-relaxed">
              Get an active subscription (starting at <strong>₹200/month</strong>) to unlock instant, friendly AI coaching in all <strong>15 languages</strong>. If you ever get stuck learning {targetCourse.name}, your AI Coach smoothly explains right away in {knownCourse.name} and speaks naturally in under a second!
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="p-4 rounded-xl bg-white/10 border border-white/20 text-xs space-y-1">
                <p className="font-bold text-amber-200">Instant Voice &amp; Fast Replies</p>
                <p className="text-indigo-100">Speaks fast, answers quickly, and listens with pronunciation scoring.</p>
              </div>
              <div className="p-4 rounded-xl bg-white/10 border border-white/20 text-xs space-y-1">
                <p className="font-bold text-amber-200">Speaks Your Language Too</p>
                <p className="text-indigo-100">Confused in {targetCourse.name}? Friendly {knownCourse.name} explanations anytime.</p>
              </div>
              <div className="p-4 rounded-xl bg-white/10 border border-white/20 text-xs space-y-1">
                <p className="font-bold text-amber-200">Plus Zero Ads &amp; Offline</p>
                <p className="text-indigo-100">Includes Unlimited Hints, Offline Packs &amp; Unlimited Hearts.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={onOpenPlusModal}
                className="px-6 py-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-extrabold shadow-lg cursor-pointer inline-flex items-center gap-2"
              >
                <Crown className="w-4 h-4" />
                Unlock AI Coach · Subscription (₹200/mo)
              </button>
            </div>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Vibrant Highlighted Hero Banner for Piryas AI Coach */}
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-fuchsia-600 text-white p-6 sm:p-8 shadow-lg">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-2xl space-y-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-indigo-100">
              <Sparkles className="w-4 h-4 text-amber-300" />
              <span>Piryas AI Coach (Unlocked)</span>
              <span aria-hidden="true">·</span>
              <span>{knownCourse.name} ↔ {targetCourse.name}</span>
              <span aria-hidden="true">·</span>
              <span>CEFR {cefrLevel} ({CEFR_DESCRIPTIONS[cefrLevel]})</span>
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
              Fast, Friendly Multilingual Voice Coach
            </h1>
            <p className="text-sm text-indigo-100 leading-relaxed">
              Instant friendly voice replies across all 15 languages — automatically switches to {knownCourse.name} whenever you need a simpler explanation, plus CEFR A1–C2 drills &amp; pronunciation feedback.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setAutoSpeakReplies((p) => !p)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                autoSpeakReplies
                  ? 'bg-white text-indigo-700'
                  : 'bg-white/15 text-white border border-white/25'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              {autoSpeakReplies ? 'Fast Voice ON' : 'Voice Muted'}
            </button>
            <button
              type="button"
              onClick={onSwapLanguages}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Swap {knownCourse.code.toUpperCase()} ↔ {targetCourse.code.toUpperCase()}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!onlineAllowed) {
                  setErrorMsg(
                    forcedOffline
                      ? 'Offline simulation is active; Piryas AI Coach is running 100% locally.'
                      : 'Online AI is disabled in your Privacy Controls.'
                  );
                  return;
                }
                setPreferOnlineCloud((p) => !p);
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                preferOnlineCloud && onlineAllowed
                  ? 'bg-emerald-400 text-slate-950 hover:bg-emerald-300'
                  : 'bg-amber-300 text-slate-950 hover:bg-amber-200'
              }`}
            >
              {preferOnlineCloud && onlineAllowed ? (
                <>
                  <Zap className="w-3.5 h-3.5" />
                  Cloud Gemini Active
                </>
              ) : (
                <>
                  <Bot className="w-3.5 h-3.5" />
                  Local Fast Engine
                </>
              )}
            </button>
          </div>
        </div>

        {/* CEFR A1-C2 Level Selector Strip */}
        <div className="relative z-10 mt-6 pt-5 border-t border-white/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className="text-xs font-semibold text-indigo-100">
            Target CEFR Proficiency Level (Recommended: {recommendedCefr}):
          </span>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Select CEFR proficiency level">
            {CEFR_LEVELS.map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => handleCefrChange(lvl)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                  cefrLevel === lvl
                    ? 'bg-white text-indigo-700 shadow-sm'
                    : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Main Split Workspace: Left Interactive Coach (8 cols) + Right Daily Recommendations & Quick Tools (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
          {/* Colorful Mode Selector Tabs */}
          <div className="p-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap gap-2">
            {(
              [
                { id: 'conversation', label: 'Smart Dialogue', icon: MessageSquare },
                { id: 'grammar_check', label: 'Grammar Checker', icon: CheckCircle2 },
                { id: 'differences', label: 'Word Differences', icon: BookOpen },
                { id: 'pronunciation', label: 'Pronunciation Lab', icon: Mic },
                { id: 'exercise_gen', label: 'Exercise Generator', icon: Wand2 },
              ] as { id: CoachMode; label: string; icon: React.ComponentType<{ className?: string }> }[]
            ).map((m) => {
              const Icon = m.icon;
              const active = coachMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setCoachMode(m.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-indigo-500'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {m.label}
                </button>
              );
            })}
          </div>

          {/* Mode Body: Pronunciation Lab */}
          {coachMode === 'pronunciation' && (
            <div className="p-5 sm:p-6 space-y-5">
              <div className="p-5 rounded-xl bg-gradient-to-br from-cyan-50 via-indigo-50 to-violet-50 dark:from-slate-800/80 dark:via-indigo-950/30 dark:to-violet-950/30 border border-indigo-200 dark:border-indigo-800/60 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                    Target Phrase ({targetCourse.name} · CEFR {cefrLevel})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSpeakTarget(pronunciationTarget, false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
                      Normal
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSpeakTarget(pronunciationTarget, true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-emerald-600" />
                      Slow 0.72x
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={pronunciationTarget}
                  onChange={(e) => setPronunciationTarget(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-slate-700 text-base font-semibold text-slate-900 dark:text-white"
                  aria-label="Target phrase for pronunciation practice"
                />
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void handleStartSpeechPractice()}
                  disabled={listening}
                  className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-white transition-colors cursor-pointer ${
                    listening
                      ? 'bg-rose-600'
                      : 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700'
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  {listening ? 'Listening...' : 'Speak with Device Mic'}
                </button>
                {micPermissionError && (
                  <button
                    type="button"
                    onClick={() => void handleStartSpeechPractice()}
                    className="px-3 py-2 rounded-lg border border-rose-300 text-xs font-semibold text-rose-700 dark:text-rose-300 cursor-pointer"
                  >
                    Retry Mic
                  </button>
                )}
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Evaluates pronunciation locally on-device with zero audio upload required.
                </span>
              </div>
              {micPermissionError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {micPermissionError}
                </p>
              )}

              <form onSubmit={handleScoreTypedPronunciation} className="flex items-center gap-2">
                <input
                  type="text"
                  value={spokenInput}
                  onChange={(e) => setSpokenInput(e.target.value)}
                  placeholder="Captured speech transcript (or type your attempt to test scoring)..."
                  className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                />
                <button
                  type="submit"
                  className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  Score Attempt
                </button>
              </form>

              {pronunciationResult && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      Phonetic Match Score
                    </span>
                    <span
                      className={`font-mono text-lg font-extrabold tabular-nums ${
                        pronunciationResult.score >= 85
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : pronunciationResult.score >= 60
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {pronunciationResult.score}%
                    </span>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300">{pronunciationResult.feedback}</p>
                  <div className="flex flex-wrap gap-2">
                    {pronunciationResult.wordBreakdown.map((wb, idx) => (
                      <span
                        key={`${wb.word}-${idx}`}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold ${
                          wb.matched
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {wb.word}
                      </span>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-200 dark:border-slate-700">
                    <strong>Articulation Tip:</strong> {pronunciationResult.phonologyTip}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Mode Body: Exercise Generator */}
          {coachMode === 'exercise_gen' && (
            <div className="p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Adaptive Offline Exercise Generator (CEFR {cefrLevel})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Prioritizes unmastered vocabulary and grammar rules from your local progress record.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleGenerateExercise}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Wand2 className="w-4 h-4" />
                  {activeDrill ? 'Generate Fresh Exercise' : 'Generate CEFR Exercise'}
                </button>
              </div>

              {activeDrill ? (
                <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white leading-relaxed">
                      {activeDrill.prompt}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleSpeakTarget(activeDrill.targetSnippet)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-indigo-600" />
                      Listen
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeDrill.options.map((opt) => {
                      const isChosen = selectedDrillOption === opt;
                      const isRight = opt === activeDrill.correctAnswer;
                      let btnStyle =
                        'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-indigo-500';
                      if (drillResult !== null) {
                        if (isRight) {
                          btnStyle =
                            'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-900 dark:text-emerald-200';
                        } else if (isChosen) {
                          btnStyle =
                            'bg-rose-50 dark:bg-rose-950/50 border-rose-500 text-rose-900 dark:text-rose-200';
                        }
                      }
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() => handleCheckDrill(opt)}
                          className={`p-3 rounded-xl border text-left text-xs font-semibold transition-colors cursor-pointer ${btnStyle}`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                  {drillResult && (
                    <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
                      <p className="font-bold text-slate-900 dark:text-white">
                        {drillResult === 'correct' ? 'Spot on! +20 XP earned locally.' : `Correct answer: ${activeDrill.correctAnswer}`}
                      </p>
                      <p className="text-slate-600 dark:text-slate-300">{activeDrill.explanation}</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
                  <Brain className="w-7 h-7 text-indigo-600 mx-auto" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Tap "Generate CEFR Exercise" to practice {targetCourse.name} offline
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Every drill awards +20 XP directly into your local IndexedDB progress.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Mode Body: Chat (Dialogue / Grammar Check / Word Differences) */}
          {coachMode !== 'pronunciation' && coachMode !== 'exercise_gen' && (
            <>
              <div className="p-5 sm:p-6 space-y-4 max-h-[430px] overflow-y-auto">
                {turns.map((turn) => (
                  <div
                    key={turn.id}
                    className={`flex flex-col ${turn.role === 'learner' ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-2xl rounded-2xl p-4 space-y-2.5 ${
                        turn.role === 'learner'
                          ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white'
                          : 'bg-slate-50 dark:bg-slate-800/75 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {turn.role === 'coach' && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                          <span>Piryas AI Coach</span>
                          {turn.cefrLevel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>CEFR {turn.cefrLevel}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className={turn.engineSource === 'cloud_gemini' ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                            {turn.engineSource === 'cloud_gemini' ? 'Cloud Gemini AI (Online)' : 'Local Offline Engine'}
                          </span>
                        </div>
                      )}
                      <p className="text-sm leading-relaxed whitespace-pre-line">{turn.text}</p>
                      {turn.grammarFeedback && (
                        <p className="text-xs text-emerald-700 dark:text-emerald-300 pt-2 border-t border-slate-200 dark:border-slate-700">
                          <strong>Grammar Feedback: </strong>
                          {turn.grammarFeedback}
                        </p>
                      )}
                      {turn.englishMeaning && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200 dark:border-slate-700">
                          <strong className="text-slate-900 dark:text-white">English Meaning: </strong>
                          {turn.englishMeaning}
                        </p>
                      )}
                      {turn.targetSnippet && (
                        <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-700">
                          <span className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">
                            {turn.targetSnippet}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleSpeakTarget(turn.targetSnippet!)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-indigo-600 cursor-pointer"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                            Listen in {targetCourse.name}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {loading && (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Piryas AI Coach is preparing your CEFR {cefrLevel} response...
                  </p>
                )}
              </div>

              <div className="p-5 sm:p-6 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-3">
                {!onlineAllowed && (
                  <div className="flex items-center justify-between gap-3 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl px-3.5 py-2.5">
                    <span className="inline-flex items-center gap-2">
                      <WifiOff className="w-3.5 h-3.5 shrink-0" />
                      Running strictly on your Local Offline AI Engine (zero cloud data sent).
                    </span>
                    {onOpenSecurityPrivacy && (
                      <button
                        type="button"
                        onClick={onOpenSecurityPrivacy}
                        className="font-bold underline cursor-pointer shrink-0"
                      >
                        Privacy Controls
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleSend(
                        `Mujhe samajh nahi aaya / I don't understand well, please explain kindly in simple ${knownCourse.name}!`
                      )
                    }
                    className="text-left px-3 py-1.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100 cursor-pointer"
                  >
                    Confused? Explain simply in {knownCourse.name}
                  </button>
                  {starterPrompts.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => handleSend(sp)}
                      className="text-left px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 hover:border-indigo-500 cursor-pointer"
                    >
                      <MessageSquare className="w-3 h-3 inline mr-1.5 text-indigo-600" />
                      {sp}
                    </button>
                  ))}
                </div>

                {errorMsg && (
                  <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{errorMsg}</p>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleSend();
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={`Ask Piryas AI Coach about ${targetCourse.name} (${cefrLevel})...`}
                    className="flex-1 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-600"
                  />
                  <button
                    type="submit"
                    disabled={loading || !input.trim()}
                    className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white text-sm font-semibold disabled:opacity-40 cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                    Ask Coach
                  </button>
                </form>
              </div>
            </>
          )}
        </div>

        {/* Right Column: Daily Recommendations & Local Memory Snapshot */}
        <aside className="lg:col-span-4 space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Compass className="w-4 h-4 text-amber-500" />
                Daily Smart Recommendations
              </h2>
              <span className="text-xs font-mono text-slate-500 tabular-nums">{cefrLevel}</span>
            </div>

            {dailyRecommendations.length > 0 ? (
              <div className="space-y-3">
                {dailyRecommendations.map((rec) => (
                  <div
                    key={rec.id}
                    className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                      <span>CEFR {rec.cefrLevel}</span>
                      <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        +{rec.xpPotential} XP
                      </span>
                    </div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">{rec.title}</p>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{rec.reason}</p>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Complete your first lesson or flashcard to personalize daily coaching targets.
              </p>
            )}
          </div>

          <div className="bg-gradient-to-br from-emerald-50 to-teal-50 dark:from-emerald-950/30 dark:to-teal-950/30 border border-emerald-200 dark:border-emerald-800/60 rounded-2xl p-5 space-y-3">
            <h3 className="font-display text-sm font-bold text-emerald-950 dark:text-emerald-100">
              Local Progress Memory ({targetCourse.name})
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-emerald-200/70 dark:border-emerald-800/50">
                <p className="text-slate-500 dark:text-slate-400">Vocabulary</p>
                <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                  {targetProgress?.masteredCards.length || 0}/{targetCourse.flashcards.length}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-white/80 dark:bg-slate-900/70 border border-emerald-200/70 dark:border-emerald-800/50">
                <p className="text-slate-500 dark:text-slate-400">Grammar</p>
                <p className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-900 dark:text-white">
                  {targetProgress?.completedGrammar.length || 0}/{targetCourse.grammar.length}
                </p>
              </div>
            </div>
            {!isPlusActive && (
              <button
                type="button"
                onClick={onOpenPlusModal}
                className="w-full py-2.5 px-4 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold inline-flex items-center justify-center gap-1.5 hover:opacity-90 cursor-pointer"
              >
                <Crown className="w-3.5 h-3.5 text-amber-400 dark:text-amber-600" />
                Add Cloud Gemini Enhancement (₹200/mo)
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
