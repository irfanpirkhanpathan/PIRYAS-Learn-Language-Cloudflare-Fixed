import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Clock,
  Flame,
  Gem,
  Gift,
  Heart,
  Layers,
  Lightbulb,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Turtle,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import { AD_WATCH_DIAMOND_REWARD, HEART_REFILL_DIAMOND_COST } from '../data/gamification';
import { getLanguageByCode } from '../data/languages';
import {
  isSpeechAvailable,
  pauseActiveSpeech,
  playFeedbackTone,
  resumeActiveSpeech,
  speakKnownLanguageFeedback,
  speakNativePhrase,
  speakQuestionPrompt,
  stopActiveSpeech,
} from '../lib/audio';
import type {
  GuidedPathItem,
  GuidedPathQuestion,
  GuidedQuestionKind,
  LanguageCourse,
} from '../types/piryas';
import { GoogleAdSlot } from './GoogleAdSlot';

interface GuidedLessonModalProps {
  isOpen: boolean;
  course: LanguageCourse;
  knownLangCode?: string;
  guidedPath: GuidedPathItem | null;
  hearts: number;
  maxHearts: number;
  secondsUntilNextHeart: number | null;
  gems: number;
  isPlusActive: boolean;
  freeHintsRemaining: number;
  hasUnlimitedHints: boolean;
  isMysteryClaimed: boolean;
  forcedOffline: boolean;
  onLoseHeart: () => void;
  onRefillHearts: (heartsToBuy?: number) => boolean;
  onWatchAdForDiamonds: () => void;
  onUseHint: () => boolean;
  onOpenHintsUpgradeModal: () => void;
  onOpenPlusModal: () => void;
  onOpenChallenges?: () => void;
  onCompleteLesson: (result: {
    langCode: string;
    pathId: string;
    xpEarned: number;
    gemsEarned: number;
    accuracyPct: number;
    weakAreas: string[];
    activityStats: Record<string, { attempts: number; wrong: number }>;
  }) => Promise<void>;
  onClaimMysteryBox: (item: GuidedPathItem) => void;
  onClose: () => void;
}

interface SpeechRecognitionResultItem {
  isFinal?: boolean;
  0?: { transcript: string };
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<SpeechRecognitionResultItem> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

import { apiFetch } from '../lib/learnerAuth';

const ACTIVITY_LABELS: Record<GuidedQuestionKind, string> = {
  mcq: 'Multiple Choice (MCQ)',
  write_answer: 'Write the Answer',
  make_sentence: 'Make Your Own Sentence',
  sentence_builder: 'Word Scramble Sentence Builder',
  sentence_correction: 'Sentence Correction',
  listening: 'Listening Comprehension',
  speaking: 'Speaking Practice',
};

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function normalizeAnswerText(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,!?।؟。、「」"'’`~:;()\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshteinRatio(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  const dist = dp[m][n];
  return 1 - dist / Math.max(m, n);
}

function isFlexibleAnswerMatch(
  input: string,
  expected: string,
  acceptedVariants: string[] = []
): boolean {
  const sNorm = normalizeAnswerText(input);
  if (!sNorm) return false;
  const targets = [expected, ...acceptedVariants].map(normalizeAnswerText).filter(Boolean);

  for (const tNorm of targets) {
    if (sNorm === tNorm) return true;
    const expectedWords = tNorm.split(' ').filter(Boolean);
    const spokenWords = new Set(sNorm.split(' ').filter(Boolean));
    if (expectedWords.length === 1) {
      if (spokenWords.has(expectedWords[0]) || levenshteinRatio(sNorm, tNorm) >= 0.78) {
        return true;
      }
    } else {
      const overlap = expectedWords.filter((w) => spokenWords.has(w)).length;
      if (overlap / expectedWords.length >= 0.72 || levenshteinRatio(sNorm, tNorm) >= 0.76) {
        return true;
      }
    }
  }
  return false;
}

function isMeaningfulLearnerSentence(input: string, step: GuidedPathQuestion): boolean {
  const sNorm = normalizeAnswerText(input);
  if (!sNorm) return false;
  const words = sNorm.split(' ').filter(Boolean);
  if (isFlexibleAnswerMatch(input, step.correctAnswer, step.acceptedAnswers)) return true;

  // Reject single-word answers or exact echo of prompt when learner should compose a sentence
  const hasCjkOrNoSpaceScript = /[\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]/.test(input);
  if (!hasCjkOrNoSpaceScript && words.length < 2) return false;
  if (hasCjkOrNoSpaceScript && input.trim().length < 4) return false;

  const targetCandidates = [step.correctAnswer, ...(step.acceptedAnswers || []), step.attachedSentence || '']
    .map(normalizeAnswerText)
    .filter(Boolean);
  const keyTokens = new Set(
    targetCandidates
      .flatMap((t) => t.split(' '))
      .filter((w) => w.length >= 3)
  );

  // Accept if the learner formed a multi-word sentence with distinct words that includes a key lexical token
  const distinctWords = new Set(words);
  if (!hasCjkOrNoSpaceScript && distinctWords.size < 2) return false;
  const matchesKeyToken =
    words.some((w) => keyTokens.has(w)) ||
    (hasCjkOrNoSpaceScript && Array.from(keyTokens).some((k) => k.length >= 1 && sNorm.includes(k)));
  return matchesKeyToken;
}

function formatCountdown(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function buildGuaranteedOptions(
  step: GuidedPathQuestion,
  guidedPath: GuidedPathItem
): string[] {
  const existing = (step.options || []).map((o) => o.trim()).filter(Boolean);
  const set = new Set<string>(existing);
  if (step.correctAnswer?.trim()) {
    set.add(step.correctAnswer.trim());
  }
  const extraPool = [
    ...(guidedPath.newWordsList || []).map((w) =>
      step.answerLangCode === guidedPath.id.split('-')[0] ? w.target : w.known
    ),
    ...(guidedPath.commonQuestions || []).map((q) => q.correctAnswer),
  ];
  for (const cand of extraPool) {
    if (set.size >= 4) break;
    if (cand && cand.trim() && !set.has(cand.trim())) {
      set.add(cand.trim());
    }
  }
  const fallbackWords = ['Greeting', 'Travel', 'Water', 'Friend'];
  let idx = 0;
  while (set.size < 4) {
    const fb = fallbackWords[idx % fallbackWords.length] || `Option ${set.size + 1}`;
    idx++;
    if (!set.has(fb)) set.add(fb);
    else set.add(`${fb} (${idx})`);
  }
  const list = Array.from(set).slice(0, 4);
  if (!list.includes(step.correctAnswer) && step.correctAnswer) {
    list[0] = step.correctAnswer;
  }
  const shift = step.questionNumber % list.length;
  return [...list.slice(shift), ...list.slice(0, shift)];
}

export const GuidedLessonModal: React.FC<GuidedLessonModalProps> = ({
  isOpen,
  course,
  knownLangCode = 'en',
  guidedPath,
  hearts,
  maxHearts,
  secondsUntilNextHeart,
  gems,
  isPlusActive,
  freeHintsRemaining,
  hasUnlimitedHints,
  isMysteryClaimed,
  forcedOffline,
  onLoseHeart,
  onRefillHearts,
  onWatchAdForDiamonds,
  onUseHint,
  onOpenHintsUpgradeModal,
  onOpenPlusModal,
  onOpenChallenges,
  onCompleteLesson,
  onClaimMysteryBox,
  onClose,
}) => {
  const steps: GuidedPathQuestion[] = useMemo(() => {
    if (!guidedPath) return [];
    return [...guidedPath.commonQuestions, guidedPath.challengeQuestion];
  }, [guidedPath]);

  const [stepIndex, setStepIndex] = useState(0);
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [writtenAnswer, setWrittenAnswer] = useState('');
  const [builtTokens, setBuiltTokens] = useState<string[]>([]);
  const [hintRevealed, setHintRevealed] = useState(false);
  const [hintExhaustedPrompt, setHintExhaustedPrompt] = useState(false);
  const [feedback, setFeedback] = useState<'correct' | 'incorrect' | null>(null);
  const [feedbackPraiseLine, setFeedbackPraiseLine] = useState<string | null>(null);
  const [combo, setCombo] = useState(0);
  const [wrongStreak, setWrongStreak] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);

  // Audio playback controls: auto once on open + Replay + Pause/Resume + graceful fallback
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speechPausedState, setSpeechPausedState] = useState(false);
  const [audioUnavailableNotice, setAudioUnavailableNotice] = useState(false);
  const [autoVoiceEnabled, setAutoVoiceEnabled] = useState(true);
  const [voiceFeedbackEnabled, setVoiceFeedbackEnabled] = useState(true);

  // Optional voice dictation helper for text-entry & speaking steps
  const [isRecording, setIsRecording] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);
  const [checkingAnswer, setCheckingAnswer] = useState(false);

  // Weak-area tracking across activities
  const [activityStats, setActivityStats] = useState<Record<string, { attempts: number; wrong: number }>>({});
  const [finished, setFinished] = useState(false);

  const [completionAdSecondsLeft, setCompletionAdSecondsLeft] = useState(0);
  const [watchingMysteryAd, setWatchingMysteryAd] = useState(false);
  const [mysteryAdSecondsLeft, setMysteryAdSecondsLeft] = useState(0);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const feedbackRef = useRef<'correct' | 'incorrect' | null>(null);
  const currentStepRef = useRef<GuidedPathQuestion | undefined>(undefined);
  const spokenQuestionKeyRef = useRef<string | null>(null);

  const adaptiveMode: 'easy' | 'normal' | 'hard' =
    wrongStreak >= 3 ? 'easy' : combo >= 5 ? 'hard' : 'normal';

  const rawStep = steps[stepIndex];

  const currentStep: GuidedPathQuestion | undefined = useMemo(() => {
    if (!rawStep || !guidedPath) return rawStep;
    if (adaptiveMode === 'easy') {
      return {
        ...rawStep,
        kind: 'mcq',
        stageLabel: `Easy Support Mode · Q${rawStep.questionNumber}/${steps.length}`,
        options: buildGuaranteedOptions(rawStep, guidedPath),
        skippable: false,
      };
    }
    if (adaptiveMode === 'hard' && rawStep.kind === 'mcq') {
      return {
        ...rawStep,
        kind: 'write_answer',
        stageLabel: `Hard Mastery Mode (${combo}x Streak!) · Q${rawStep.questionNumber}/${steps.length}`,
      };
    }
    if (rawStep.kind === 'mcq') {
      return {
        ...rawStep,
        options: buildGuaranteedOptions(rawStep, guidedPath),
      };
    }
    return rawStep;
  }, [rawStep, guidedPath, adaptiveMode, combo, steps.length]);

  currentStepRef.current = currentStep;
  feedbackRef.current = feedback;

  const stopDictation = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    setIsRecording(false);
  }, []);

  useEffect(() => {
    if (isOpen && guidedPath) {
      spokenQuestionKeyRef.current = null;
      setStepIndex(0);
      setSelectedOption(null);
      setWrittenAnswer('');
      setBuiltTokens([]);
      setHintRevealed(false);
      setHintExhaustedPrompt(false);
      setFeedback(null);
      setFeedbackPraiseLine(null);
      setCombo(0);
      setWrongStreak(0);
      setCorrectCount(0);
      setActivityStats({});
      setFinished(false);
      setCompletionAdSecondsLeft(0);
      setWatchingMysteryAd(false);
      setMysteryAdSecondsLeft(0);
      setIsSpeaking(false);
      setSpeechPausedState(false);
      setAudioUnavailableNotice(!isSpeechAvailable());
      setMicNote(null);
    }
    return () => {
      stopActiveSpeech();
      stopDictation();
    };
  }, [isOpen, guidedPath, stopDictation]);

  const hasHeartsAvailable = isPlusActive || hearts > 0;

  // Speak strictly ONCE automatically when a question opens; repeats only on Replay/Speaker click
  useEffect(() => {
    const stepSnapshot = currentStepRef.current;
    if (!isOpen || !guidedPath || !stepSnapshot || finished || !autoVoiceEnabled || !hasHeartsAvailable) {
      return;
    }

    const questionKey = `${guidedPath.id}:${stepIndex}`;
    if (spokenQuestionKeyRef.current === questionKey) {
      return;
    }
    spokenQuestionKeyRef.current = questionKey;

    const knownCourse = getLanguageByCode(knownLangCode);
    const audioLang = getLanguageByCode(stepSnapshot.voiceLangCode || course.code);
    const wouldSpoil =
      (stepSnapshot.voiceLangCode || course.code) === (stepSnapshot.answerLangCode || course.code) &&
      stepSnapshot.kind !== 'sentence_builder' &&
      stepSnapshot.kind !== 'listening';
    const unlocked = !wouldSpoil;

    let cancelled = false;
    setIsSpeaking(true);
    setSpeechPausedState(false);
    speakQuestionPrompt({
      promptText: stepSnapshot.prompt,
      knownBcp47: knownCourse.bcp47,
      audioText: stepSnapshot.audioText || stepSnapshot.prompt,
      targetBcp47: audioLang.bcp47,
      targetLangCode: audioLang.code,
      targetLangName: audioLang.name,
      targetVoiceHint: audioLang.voiceHint,
      audioUnlocked: unlocked,
      offlineOnly: forcedOffline,
    })
      .then((res) => {
        if (!cancelled && res === 'unavailable') {
          setAudioUnavailableNotice(true);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsSpeaking(false);
          setSpeechPausedState(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    stepIndex,
    guidedPath,
    autoVoiceEnabled,
    finished,
    hasHeartsAvailable,
    course.code,
    knownLangCode,
    forcedOffline,
    adaptiveMode,
  ]);

  useEffect(() => {
    if (!finished || isPlusActive || completionAdSecondsLeft <= 0) return;
    const t = setTimeout(() => setCompletionAdSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [finished, isPlusActive, completionAdSecondsLeft]);

  useEffect(() => {
    if (!watchingMysteryAd || mysteryAdSecondsLeft <= 0) return;
    const t = setTimeout(() => setMysteryAdSecondsLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [watchingMysteryAd, mysteryAdSecondsLeft]);

  const availableTokens = useMemo(() => {
    if (!currentStep || currentStep.kind !== 'sentence_builder') return [];
    const remaining = [...currentStep.options];
    builtTokens.forEach((t) => {
      const idx = remaining.indexOf(t);
      if (idx !== -1) remaining.splice(idx, 1);
    });
    return remaining;
  }, [currentStep, builtTokens]);

  const gradeAnswerWithResult = useCallback(
    (isRight: boolean, kindUsed: GuidedQuestionKind) => {
      if (feedbackRef.current !== null) return;
      feedbackRef.current = isRight ? 'correct' : 'incorrect';
      setFeedback(isRight ? 'correct' : 'incorrect');

      setActivityStats((prev) => {
        const cur = prev[kindUsed] || { attempts: 0, wrong: 0 };
        return {
          ...prev,
          [kindUsed]: {
            attempts: cur.attempts + 1,
            wrong: cur.wrong + (isRight ? 0 : 1),
          },
        };
      });

      const knownLang = getLanguageByCode(knownLangCode);
      void speakKnownLanguageFeedback({
        isCorrect: isRight,
        knownLangCode: knownLang.code,
        knownBcp47: knownLang.bcp47,
        seed: stepIndex + (isRight ? 1 : 7),
        voiceFeedbackEnabled,
      }).then((phrase) => {
        setFeedbackPraiseLine(phrase);
      });

      if (isRight) {
        playFeedbackTone(currentStepRef.current?.isChallengeQuestion ? 'combo' : 'correct');
        setCombo((c) => c + 1);
        setWrongStreak(0);
        setCorrectCount((c) => c + 1);
      } else {
        playFeedbackTone('incorrect');
        setCombo(0);
        setWrongStreak((w) => w + 1);
        if (!isPlusActive) {
          onLoseHeart();
        }
      }
    },
    [isPlusActive, knownLangCode, onLoseHeart, stepIndex, voiceFeedbackEnabled]
  );

  if (!isOpen || !guidedPath || steps.length === 0 || !currentStep) return null;

  const outOfHearts = !isPlusActive && hearts <= 0 && !finished;
  const progressPct = finished ? 100 : Math.round((stepIndex / steps.length) * 100);

  const audioLanguage = getLanguageByCode(currentStep.voiceLangCode || course.code);
  const answerLanguage = getLanguageByCode(currentStep.answerLangCode || course.code);
  const knownLanguage = getLanguageByCode(knownLangCode);

  const audioWouldSpoil =
    (currentStep.voiceLangCode || course.code) === (currentStep.answerLangCode || course.code) &&
    currentStep.kind !== 'sentence_builder' &&
    currentStep.kind !== 'listening';
  const audioUnlocked = !audioWouldSpoil || feedback !== null;

  const playAudioOnce = async (text: string, slow = false) => {
    stopDictation();
    setAudioUnavailableNotice(false);
    setSpeechPausedState(false);
    setIsSpeaking(true);
    const result = audioUnlocked
      ? await speakNativePhrase({
          text,
          bcp47: audioLanguage.bcp47,
          langCode: audioLanguage.code,
          languageName: audioLanguage.name,
          voiceHint: audioLanguage.voiceHint,
          slow,
          fast: !slow,
          offlineOnly: forcedOffline,
        })
      : await speakNativePhrase({
          text: currentStep.prompt,
          bcp47: knownLanguage.bcp47,
          langCode: knownLanguage.code,
          languageName: knownLanguage.name,
          voiceHint: knownLanguage.voiceHint,
          slow,
          fast: !slow,
          offlineOnly: forcedOffline,
        });
    if (result === 'unavailable') {
      setAudioUnavailableNotice(true);
    }
    setIsSpeaking(false);
    setSpeechPausedState(false);
  };

  const handleTogglePauseSpeech = () => {
    if (speechPausedState) {
      if (resumeActiveSpeech()) {
        setSpeechPausedState(false);
      }
    } else if (pauseActiveSpeech()) {
      setSpeechPausedState(true);
    }
  };

  const handleToggleVoiceDictation = async () => {
    if (isRecording) {
      stopDictation();
      return;
    }
    stopActiveSpeech();
    setMicNote(null);

    // Explicit microphone permission preflight before starting speech recognition
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        setMicNote(
          'Microphone permission is blocked or unavailable — type your answer below to continue cleanly.'
        );
        return;
      }
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setMicNote('Speech recognition is unavailable in this browser/device — type your answer below cleanly.');
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = answerLanguage.bcp47;
      rec.continuous = false;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i++) {
          const item = event.results[i];
          if (item?.[0]?.transcript) parts.push(item[0].transcript.trim());
        }
        const text = parts.join(' ').trim();
        if (text) setWrittenAnswer(text);
      };
      rec.onerror = (ev) => {
        setMicNote(`Mic notice (${ev.error}). Review or type your answer below before confirming.`);
        setIsRecording(false);
      };
      rec.onend = () => {
        // Never auto-submit on speech end; let learner review/edit transcript first
        setIsRecording(false);
      };
      recognitionRef.current = rec;
      setIsRecording(true);
      rec.start();
    } catch {
      setMicNote('Could not start microphone. Type your answer directly.');
      setIsRecording(false);
    }
  };

  const resetStepState = () => {
    stopActiveSpeech();
    stopDictation();
    setSelectedOption(null);
    setWrittenAnswer('');
    setBuiltTokens([]);
    setHintRevealed(false);
    setHintExhaustedPrompt(false);
    feedbackRef.current = null;
    setFeedback(null);
    setFeedbackPraiseLine(null);
    setMicNote(null);
    setCheckingAnswer(false);
    setIsSpeaking(false);
    setSpeechPausedState(false);
  };

  const computedWeakAreas = Object.entries(activityStats)
    .filter(([, st]) => st.wrong > 0)
    .map(([kind]) => ACTIVITY_LABELS[kind as GuidedQuestionKind] || kind);

  const advanceToNextStep = async (nextCorrectTotal: number) => {
    if (stepIndex + 1 >= steps.length) {
      stopActiveSpeech();
      const accuracyPct = Math.round((nextCorrectTotal / steps.length) * 100);
      const hardBonus = adaptiveMode === 'hard' ? 20 : 0;
      const xpEarned = 50 + hardBonus + Math.round((accuracyPct / 100) * 40);
      setFinished(true);
      if (!isPlusActive) {
        setCompletionAdSecondsLeft(5);
      }
      playFeedbackTone('levelup');
      await onCompleteLesson({
        langCode: course.code,
        pathId: guidedPath.id,
        xpEarned,
        gemsEarned: 0,
        accuracyPct,
        weakAreas: computedWeakAreas,
        activityStats,
      });
    } else {
      setStepIndex((i) => i + 1);
      resetStepState();
    }
  };

  const handleRequestHint = () => {
    if (hintRevealed || feedback !== null) return;
    const allowed = onUseHint();
    if (allowed) {
      playFeedbackTone('tap');
      setHintRevealed(true);
      setHintExhaustedPrompt(false);
    } else {
      playFeedbackTone('incorrect');
      setHintExhaustedPrompt(true);
    }
  };

  const handleCheck = async () => {
    if (checkingAnswer || feedbackRef.current !== null) return;
    stopDictation();

    let submittedVal = '';
    if (currentStep.kind === 'sentence_builder') {
      submittedVal = builtTokens.join(' ').trim();
      if (!submittedVal) return;
    } else if (
      currentStep.kind === 'write_answer' ||
      currentStep.kind === 'sentence_correction' ||
      currentStep.kind === 'make_sentence' ||
      currentStep.kind === 'speaking'
    ) {
      submittedVal = writtenAnswer.trim();
      if (!submittedVal) return;
    } else {
      submittedVal = selectedOption || '';
      if (!submittedVal) return;
    }

    let isRight = false;
    if (currentStep.kind === 'sentence_builder') {
      isRight = isFlexibleAnswerMatch(
        submittedVal,
        currentStep.correctAnswer,
        currentStep.acceptedAnswers
      );
    } else if (
      currentStep.kind === 'write_answer' ||
      currentStep.kind === 'sentence_correction' ||
      currentStep.kind === 'speaking'
    ) {
      isRight = isFlexibleAnswerMatch(
        submittedVal,
        currentStep.correctAnswer,
        currentStep.acceptedAnswers
      );
    } else if (currentStep.kind === 'make_sentence') {
      isRight = isMeaningfulLearnerSentence(submittedVal, currentStep);
    } else {
      isRight = submittedVal === currentStep.correctAnswer;
    }

    if (!isRight && !forcedOffline && (typeof navigator === 'undefined' || navigator.onLine)) {
      setCheckingAnswer(true);
      try {
        const resp = await apiFetch('/api/guided/validate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            kind: currentStep.kind,
            pathId: guidedPath.id,
            questionId: currentStep.id,
            targetLangCode: course.code,
            knownLangCode,
            submittedAnswer: submittedVal,
            expectedAnswer: currentStep.correctAnswer,
            acceptedAnswers: currentStep.acceptedAnswers || [],
          }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { isCorrect?: boolean };
          if (typeof data.isCorrect === 'boolean') {
            isRight = data.isCorrect;
          }
        }
      } catch {
        // offline local grading stands
      } finally {
        setCheckingAnswer(false);
      }
    }

    gradeAnswerWithResult(isRight, currentStep.kind);
  };

  const handleContinue = async () => {
    await advanceToNextStep(correctCount);
  };

  const handleStartMysteryBoxReward = () => {
    if (isPlusActive) {
      playFeedbackTone('chest');
      onClaimMysteryBox(guidedPath);
    } else {
      playFeedbackTone('tap');
      setWatchingMysteryAd(true);
      setMysteryAdSecondsLeft(5);
    }
  };

  const canCheck =
    !checkingAnswer &&
    (currentStep.kind === 'sentence_builder'
      ? builtTokens.length > 0
      : currentStep.kind === 'write_answer' ||
          currentStep.kind === 'make_sentence' ||
          currentStep.kind === 'sentence_correction' ||
          currentStep.kind === 'speaking'
        ? writtenAnswer.trim().length > 0
        : Boolean(selectedOption));

  const finalAccuracy = Math.round((correctCount / Math.max(1, steps.length)) * 100);
  const finalXp = 50 + (adaptiveMode === 'hard' ? 20 : 0) + Math.round((finalAccuracy / 100) * 40);
  const completionGateLocked = !isPlusActive && completionAdSecondsLeft > 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-gradient-to-b from-sky-50 via-white to-emerald-50/60 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/30 flex flex-col"
      role="dialog"
      aria-modal="true"
      aria-label={`${course.name} Guided Path ${guidedPath.pathNumber}`}
    >
      {/* Top Progress, Auto-Voice, Hints & Hearts Bar */}
      <div className="border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs shrink-0">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center gap-3 sm:gap-4">
          <button
            onClick={() => {
              stopActiveSpeech();
              onClose();
            }}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            aria-label="Exit guided path"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex-1 h-3.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 rounded-full ${
                adaptiveMode === 'hard'
                  ? 'bg-orange-500'
                  : currentStep.isChallengeQuestion
                    ? 'bg-amber-500'
                    : 'bg-emerald-600'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {!finished && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (autoVoiceEnabled) stopActiveSpeech();
                  setAutoVoiceEnabled((prev) => !prev);
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 ${
                  autoVoiceEnabled
                    ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                }`}
                title="Automatically pronounce each question once on open"
              >
                {autoVoiceEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{autoVoiceEnabled ? 'Auto-Voice' : 'Muted'}</span>
              </button>
              <button
                type="button"
                onClick={() => setVoiceFeedbackEnabled((prev) => !prev)}
                className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 ${
                  voiceFeedbackEnabled
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                }`}
                title="Toggle spoken encouragement in your known language"
              >
                <Sparkles className="w-3 h-3" />
                <span>{voiceFeedbackEnabled ? 'Praise Voice' : 'No Praise'}</span>
              </button>
            </div>
          )}

          {!finished && (
            <span className="hidden md:inline-flex items-center gap-1 font-mono text-xs font-semibold text-amber-700 dark:text-amber-300 tabular-nums shrink-0">
              <Lightbulb className="w-3.5 h-3.5" />
              {hasUnlimitedHints || isPlusActive ? '∞ Hints' : `${freeHintsRemaining}/10`}
            </span>
          )}

          {combo >= 2 && !finished && (
            <span className="hidden sm:inline-flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-amber-400 tabular-nums shrink-0">
              <Flame className="w-4 h-4" />
              {combo}x
            </span>
          )}

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1 font-mono text-xs font-bold text-sky-700 dark:text-sky-400 tabular-nums">
              <Gem className="w-3.5 h-3.5" />
              {gems}
            </span>
            <span className="flex items-center gap-1 font-mono text-sm font-bold text-rose-600 dark:text-rose-400 tabular-nums">
              <Heart className="w-5 h-5 fill-current" />
              {isPlusActive ? '∞' : `${hearts}/${maxHearts}`}
            </span>
            {!isPlusActive && hearts < maxHearts && !finished && (
              <button
                type="button"
                disabled={gems < HEART_REFILL_DIAMOND_COST}
                onClick={() => onRefillHearts(1)}
                title={`Refill +1 Heart for ${HEART_REFILL_DIAMOND_COST} Diamonds`}
                className="px-2 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-[11px] font-bold text-rose-700 dark:text-rose-300 disabled:opacity-45 cursor-pointer"
              >
                +1♥ ({HEART_REFILL_DIAMOND_COST}◆)
              </button>
            )}
            {!isPlusActive && hearts < maxHearts && secondsUntilNextHeart !== null && (
              <span className="hidden md:inline-flex items-center gap-1 font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                {formatCountdown(secondsUntilNextHeart)}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Stage */}
      <div className="min-h-0 flex-1 overflow-y-auto flex flex-col items-center p-4 sm:p-6">
        {outOfHearts ? (
          <div className="my-auto max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 text-center space-y-5 shadow-sm">
            <div className="w-14 h-14 mx-auto rounded-full bg-rose-100 dark:bg-rose-950 flex items-center justify-center text-rose-600">
              <Heart className="w-7 h-7 fill-current" />
            </div>
            <div>
              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                Out of Hearts (0/{maxHearts})
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
                Refill 1 Heart using <strong>{HEART_REFILL_DIAMOND_COST} Diamonds</strong>, or watch Ads (+{AD_WATCH_DIAMOND_REWARD} Diamonds per Ad).
                {secondsUntilNextHeart !== null && (
                  <>
                    {' '}
                    Free recovery in{' '}
                    <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {formatCountdown(secondsUntilNextHeart)}
                    </strong>
                    .
                  </>
                )}
              </p>
            </div>
            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={() => onRefillHearts(1)}
                disabled={gems < HEART_REFILL_DIAMOND_COST}
                className="w-full py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold border-b-4 border-rose-800 active:border-b-0 active:translate-y-[3px] disabled:opacity-40 cursor-pointer"
              >
                Refill 1 Heart ({HEART_REFILL_DIAMOND_COST} Diamonds · You have {gems})
              </button>
              {maxHearts - hearts >= 2 && gems >= (maxHearts - hearts) * HEART_REFILL_DIAMOND_COST && (
                <button
                  type="button"
                  onClick={() => onRefillHearts(maxHearts - hearts)}
                  className="w-full py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
                >
                  Refill All {maxHearts - hearts} Hearts ({(maxHearts - hearts) * HEART_REFILL_DIAMOND_COST} Diamonds)
                </button>
              )}
              <GoogleAdSlot
                variant="rewarded_diamonds"
                isAdFree={isPlusActive}
                currentDiamonds={gems}
                onUpgradeAdFree={onOpenPlusModal}
                onWatchAdComplete={() => onWatchAdForDiamonds()}
              />
              <button
                type="button"
                onClick={onOpenPlusModal}
                className="w-full py-3 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-semibold cursor-pointer"
              >
                Unlock Unlimited Hearts + 1,000 Diamonds (₹200)
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                Back to Guided Path
              </button>
            </div>
          </div>
        ) : finished ? (
          <div className="my-auto max-w-lg w-full bg-white dark:bg-slate-900 border-2 border-emerald-400/80 dark:border-emerald-700 rounded-2xl p-6 sm:p-8 text-center space-y-5 shadow-xl">
            <div className="w-16 h-16 mx-auto rounded-full bg-gradient-to-br from-emerald-500 to-amber-500 flex items-center justify-center text-white shadow-md">
              <Award className="w-8 h-8" />
            </div>
            <div>
              <p className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400 uppercase tracking-wide">
                <ShieldCheck className="w-4 h-4" />
                {course.name} · Path #{guidedPath.pathNumber} ({guidedPath.level} · {guidedPath.worldLabel})
              </p>
              <h2 className="mt-1.5 font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">
                Congratulations! You Unlocked New Challenges!
              </h2>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Amazing work completing <strong>10 new {course.name} words</strong> and{' '}
                <strong>10 practical sentences</strong>. Guided Path #
                {Math.min(100, guidedPath.pathNumber + 1)} and the next tier of{' '}
                <strong>{course.name} Challenges</strong> are now unlocked!
              </p>
            </div>

            {computedWeakAreas.length > 0 && (
              <div className="text-left p-4 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-1.5">
                <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300 uppercase">
                  Focus Areas Identified for Practice
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  {computedWeakAreas.join(' · ')}
                </p>
              </div>
            )}

            {guidedPath.newWordsList && guidedPath.newWordsList.length > 0 && (
              <div className="text-left p-4 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 space-y-2">
                <p className="text-[11px] font-bold text-emerald-800 dark:text-emerald-300 uppercase">
                  New Words Mastered in Path #{guidedPath.pathNumber}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {guidedPath.newWordsList.slice(0, 6).map((w, i) => (
                    <span
                      key={`${w.target}-${i}`}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-emerald-200 dark:border-emerald-800 text-xs font-semibold text-slate-800 dark:text-slate-200"
                    >
                      {w.target} <span className="text-slate-400">({w.known})</span>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div className="p-4 rounded-xl bg-blue-50/70 dark:bg-slate-800/70 border border-blue-200/70 dark:border-slate-700">
                <p className="text-xs text-slate-500 dark:text-slate-400">Total XP</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-blue-700 dark:text-blue-400">
                  +{finalXp}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-emerald-50/70 dark:bg-slate-800/70 border border-emerald-200/70 dark:border-slate-700">
                <p className="text-xs text-slate-500 dark:text-slate-400">Accuracy</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {finalAccuracy}%
                </p>
              </div>
              <div className="p-4 rounded-xl bg-sky-50/70 dark:bg-slate-800/70 border border-sky-200/70 dark:border-slate-700">
                <p className="text-xs text-slate-500 dark:text-slate-400">Diamonds</p>
                <p className="mt-1 font-display text-xl font-bold tabular-nums text-sky-600 dark:text-sky-400">
                  {gems} ◆
                </p>
              </div>
            </div>

            {!isPlusActive && (
              <div className="text-left space-y-2">
                <GoogleAdSlot
                  variant="completion"
                  isAdFree={isPlusActive}
                  onUpgradeAdFree={onOpenPlusModal}
                />
                {completionGateLocked && (
                  <p className="text-center font-mono text-[11px] font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                    Sponsored Path Break · Continue unlocks in {completionAdSecondsLeft}s (₹200 removes all ads)
                  </p>
                )}
              </div>
            )}

            <div className="space-y-3">
              {!isMysteryClaimed ? (
                watchingMysteryAd && !isPlusActive ? (
                  <div className="space-y-3">
                    <GoogleAdSlot
                      variant="mystery"
                      isAdFree={isPlusActive}
                      onUpgradeAdFree={onOpenPlusModal}
                    />
                    <button
                      type="button"
                      disabled={mysteryAdSecondsLeft > 0}
                      onClick={() => {
                        setWatchingMysteryAd(false);
                        playFeedbackTone('chest');
                        onWatchAdForDiamonds();
                        onClaimMysteryBox(guidedPath);
                      }}
                      className="w-full py-3 rounded-xl bg-amber-400 text-slate-950 text-sm font-bold border-b-4 border-amber-600 disabled:opacity-50 cursor-pointer"
                    >
                      {mysteryAdSecondsLeft > 0
                        ? `Opening Mystery Box in ${mysteryAdSecondsLeft}s...`
                        : `Claim Mystery Box + ${AD_WATCH_DIAMOND_REWARD} Diamonds`}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={completionGateLocked}
                    onClick={handleStartMysteryBoxReward}
                    className="w-full py-3.5 rounded-xl bg-amber-400 text-slate-950 text-sm font-bold border-b-4 border-amber-600 hover:bg-amber-300 active:border-b-0 active:translate-y-[3px] inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    <Gift className="w-5 h-5" />
                    {isPlusActive
                      ? `Open Mystery Box (${guidedPath.mysteryReward.label})`
                      : `Watch Ad to Open Mystery Box (${guidedPath.mysteryReward.label})`}
                  </button>
                )
              ) : (
                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  Mystery Box Claimed: {guidedPath.mysteryReward.label}
                </p>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {onOpenChallenges && (
                  <button
                    type="button"
                    disabled={completionGateLocked}
                    onClick={() => {
                      onClose();
                      onOpenChallenges();
                    }}
                    className="w-full py-3.5 rounded-xl bg-indigo-700 text-white text-sm font-bold border-b-4 border-indigo-900 hover:bg-indigo-800 disabled:opacity-50 cursor-pointer"
                  >
                    Open New Challenges
                  </button>
                )}
                <button
                  type="button"
                  disabled={completionGateLocked}
                  onClick={onClose}
                  className={`w-full py-3.5 rounded-xl bg-emerald-600 text-white text-sm font-bold border-b-4 border-emerald-800 hover:bg-emerald-700 active:border-b-0 active:translate-y-[3px] disabled:opacity-50 transition-all cursor-pointer ${
                    !onOpenChallenges ? 'sm:col-span-2' : ''
                  }`}
                >
                  {completionGateLocked
                    ? `Continue (${completionAdSecondsLeft}s)`
                    : 'Next Guided Path'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="my-auto max-w-2xl w-full space-y-4 pb-4">
            {adaptiveMode === 'easy' && (
              <div className="px-4 py-2.5 rounded-xl bg-sky-50 dark:bg-sky-950/50 border border-sky-300 dark:border-sky-800 text-xs font-semibold text-sky-900 dark:text-sky-200">
                Easy Support Mode Active — Guided multiple choice options enabled.
              </div>
            )}
            {adaptiveMode === 'hard' && (
              <div className="px-4 py-2.5 rounded-xl bg-orange-50 dark:bg-orange-950/50 border border-orange-300 dark:border-orange-800 flex items-center gap-1.5 text-xs font-semibold text-orange-900 dark:text-orange-200">
                <Flame className="w-4 h-4 text-orange-600" />
                <span>Hard Mastery Mode ({combo} Correct Streak!) — Active recall + Bonus XP unlocked.</span>
              </div>
            )}

            {/* Question Header Card */}
            <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border-2 border-indigo-200 dark:border-indigo-900/70 shadow-sm space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wide">
                    Path #{guidedPath.pathNumber} · {guidedPath.worldLabel} ·{' '}
                    {ACTIVITY_LABELS[currentStep.kind]} ·{' '}
                    {currentStep.stageLabel ||
                      (currentStep.isChallengeQuestion
                        ? 'Challenge Question'
                        : `Q${currentStep.questionNumber}/${steps.length}`)}
                  </p>
                  <h2 className="mt-1.5 font-display text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white leading-snug">
                    {currentStep.prompt}
                  </h2>
                </div>

                {!feedback && (
                  <button
                    type="button"
                    disabled={hintRevealed}
                    onClick={handleRequestHint}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold shrink-0 cursor-pointer transition-colors ${
                      hintRevealed
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                        : hasUnlimitedHints || isPlusActive || freeHintsRemaining > 0
                          ? 'bg-white dark:bg-slate-900 border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40'
                          : 'bg-indigo-700 border-indigo-800 text-white hover:bg-indigo-800'
                    }`}
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    {hintRevealed
                      ? 'Hint Shown'
                      : hasUnlimitedHints || isPlusActive
                        ? 'Hint (Unlimited)'
                        : freeHintsRemaining > 0
                          ? `Hint (${freeHintsRemaining}/10)`
                          : 'Unlock Hints (₹20)'}
                  </button>
                )}
              </div>

              {currentStep.attachedSentence && (
                <div className="px-4 py-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/70 flex items-center justify-between gap-3">
                  <p className="text-base sm:text-lg font-bold text-indigo-950 dark:text-indigo-100">
                    “{currentStep.attachedSentence}”
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      playAudioOnce(
                        audioUnlocked ? currentStep.audioText : currentStep.prompt,
                        false
                      )
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 text-xs font-semibold text-indigo-700 dark:text-indigo-300 cursor-pointer shrink-0"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    Replay
                  </button>
                </div>
              )}

              {currentStep.kind === 'sentence_correction' && currentStep.incorrectSentence && (
                <div className="px-4 py-3 rounded-xl bg-rose-50/80 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 space-y-1.5">
                  <p className="text-[11px] font-bold uppercase text-rose-700 dark:text-rose-300">
                    Incorrect Sentence (Fix the mistake)
                  </p>
                  <p className="text-base font-bold text-rose-950 dark:text-rose-100">
                    “{currentStep.incorrectSentence}”
                  </p>
                </div>
              )}
            </div>

            {hintRevealed && currentStep.hintClue && (
              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-start gap-2.5">
                <Lightbulb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    Clue
                  </p>
                  <p className="text-xs text-amber-800 dark:text-amber-300 mt-0.5 font-medium">
                    {currentStep.hintClue}
                  </p>
                </div>
              </div>
            )}

            {hintExhaustedPrompt && !hasUnlimitedHints && !isPlusActive && (
              <div className="p-4 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                    All 10 Free Hints Used
                  </p>
                  <p className="text-xs text-indigo-700 dark:text-indigo-300 mt-0.5">
                    Unlock Unlimited Hints across all 100 Guided Paths for just ₹20.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenHintsUpgradeModal}
                  className="px-4 py-2 rounded-lg bg-indigo-700 text-white text-xs font-bold hover:bg-indigo-800 shrink-0 cursor-pointer"
                >
                  Unlock Unlimited Hints · ₹20
                </button>
              </div>
            )}

            {/* AI Speech Bar: Speaks once automatically on open + Replay / Pause / Resume / Slow */}
            <div className="p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() =>
                    playAudioOnce(
                      audioUnlocked ? currentStep.audioText : currentStep.prompt,
                      false
                    )
                  }
                  className="w-11 h-11 rounded-2xl bg-blue-700 text-white border-b-4 border-blue-900 hover:bg-blue-800 active:border-b-0 active:translate-y-[3px] flex items-center justify-center shrink-0 cursor-pointer"
                  aria-label="Replay question voice"
                >
                  <Volume2 className={`w-5 h-5 ${isSpeaking ? 'scale-110' : ''}`} />
                </button>
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {audioUnlocked
                      ? currentStep.subHint || `${audioLanguage.name} Voice Prompt`
                      : `Question Voice (${knownLanguage.name})`}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Speaks once on open · tap Replay, Pause/Resume, or Slow anytime
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() =>
                    playAudioOnce(
                      audioUnlocked ? currentStep.audioText : currentStep.prompt,
                      false
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Replay
                </button>
                {(isSpeaking || speechPausedState) && (
                  <button
                    type="button"
                    onClick={handleTogglePauseSpeech}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-xs font-bold text-amber-800 dark:text-amber-300 cursor-pointer"
                  >
                    {speechPausedState ? (
                      <>
                        <Play className="w-3.5 h-3.5" /> Resume
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5" /> Pause
                      </>
                    )}
                  </button>
                )}
                {audioUnlocked && (
                  <button
                    type="button"
                    onClick={() => playAudioOnce(currentStep.audioText, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Turtle className="w-4 h-4" />
                    Slow 0.7x
                  </button>
                )}
              </div>
            </div>

            {audioUnavailableNotice && (
              <div className="px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Voice playback is unavailable on this browser/device — you can complete every activity seamlessly using text &amp; tiles.</span>
              </div>
            )}

            {/* 5 Focused Guided Path Interactive Stage */}
            {currentStep.kind === 'sentence_builder' ? (
              <div className="space-y-4">
                <div className="min-h-20 p-4 rounded-2xl bg-white dark:bg-slate-900 border-2 border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
                  {builtTokens.length === 0 ? (
                    <span className="text-sm text-slate-400">
                      Unscramble and tap word tiles in exact {answerLanguage.name} order...
                    </span>
                  ) : (
                    builtTokens.map((tok, idx) => (
                      <button
                        key={`${tok}-${idx}`}
                        type="button"
                        disabled={feedback !== null}
                        onClick={() => setBuiltTokens((prev) => prev.filter((_, i) => i !== idx))}
                        className="px-4 py-2 rounded-xl bg-blue-700 text-white text-sm font-semibold border-b-4 border-blue-900 cursor-pointer"
                      >
                        {tok}
                      </button>
                    ))
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  {availableTokens.map((tok, idx) => (
                    <button
                      key={`${tok}-opt-${idx}`}
                      type="button"
                      disabled={feedback !== null}
                      onClick={() => {
                        playFeedbackTone('tap');
                        setBuiltTokens((prev) => [...prev, tok]);
                      }}
                      className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-900 border-2 border-b-4 border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-900 dark:text-white hover:border-blue-500 cursor-pointer"
                    >
                      {tok}
                    </button>
                  ))}
                  {builtTokens.length > 0 && feedback === null && (
                    <button
                      type="button"
                      onClick={() => setBuiltTokens([])}
                      className="px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            ) : currentStep.kind === 'speaking' ? (
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border-2 border-indigo-200 dark:border-indigo-900/70 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300 uppercase tracking-wide">
                      Speak Aloud in {answerLanguage.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Review or edit your spoken words below, then tap <strong>Confirm &amp; Check Answer</strong>.
                    </p>
                  </div>
                  {feedback === null && (
                    <button
                      type="button"
                      onClick={() => void handleToggleVoiceDictation()}
                      className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                        isRecording
                          ? 'bg-rose-600 text-white animate-pulse'
                          : 'bg-indigo-700 hover:bg-indigo-800 text-white border-b-4 border-indigo-900'
                      }`}
                    >
                      {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                      {isRecording ? 'Stop Microphone' : 'Start Speaking'}
                    </button>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="guided-write-answer"
                    className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400 mb-1.5"
                  >
                    Captured / Editable Spoken Transcript ({answerLanguage.name})
                  </label>
                  <input
                    id="guided-write-answer"
                    type="text"
                    value={writtenAnswer}
                    disabled={feedback !== null}
                    onChange={(e) => setWrittenAnswer(e.target.value)}
                    placeholder={`Speak using the button above or type your ${answerLanguage.name} response...`}
                    className="w-full px-4 py-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-600 text-base font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-indigo-600"
                  />
                </div>

                {micNote && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">{micNote}</p>
                )}
              </div>
            ) : currentStep.kind === 'write_answer' ||
              currentStep.kind === 'make_sentence' ||
              currentStep.kind === 'sentence_correction' ? (
              <div className="p-5 rounded-2xl bg-white dark:bg-slate-900 border-2 border-blue-200 dark:border-blue-900/70 space-y-3 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="guided-write-answer"
                    className="block text-xs font-bold text-blue-800 dark:text-blue-300 uppercase tracking-wide"
                  >
                    {currentStep.kind === 'make_sentence'
                      ? `Write your own original ${answerLanguage.name} sentence`
                      : currentStep.kind === 'sentence_correction'
                        ? `Write the corrected ${answerLanguage.name} sentence`
                        : `Write your ${answerLanguage.name} answer`}
                  </label>
                  <div className="flex items-center gap-2">
                    {currentStep.kind === 'sentence_correction' &&
                      currentStep.incorrectSentence &&
                      feedback === null && (
                        <button
                          type="button"
                          onClick={() => setWrittenAnswer(currentStep.incorrectSentence || '')}
                          className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          Load Sentence to Edit
                        </button>
                      )}
                    {feedback === null && (
                      <button
                        type="button"
                        onClick={() => void handleToggleVoiceDictation()}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          isRecording
                            ? 'bg-rose-600 text-white'
                            : 'bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300'
                        }`}
                      >
                        {isRecording ? <MicOff className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
                        {isRecording ? 'Stop Mic' : 'Voice Input'}
                      </button>
                    )}
                  </div>
                </div>

                {currentStep.kind === 'make_sentence' ? (
                  <textarea
                    id="guided-write-answer"
                    rows={3}
                    autoFocus
                    value={writtenAnswer}
                    disabled={feedback !== null}
                    onChange={(e) => setWrittenAnswer(e.target.value)}
                    placeholder={`Compose a natural ${answerLanguage.name} sentence here...`}
                    className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-600 text-base font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                  />
                ) : (
                  <input
                    id="guided-write-answer"
                    type="text"
                    autoFocus
                    value={writtenAnswer}
                    disabled={feedback !== null}
                    onChange={(e) => setWrittenAnswer(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && writtenAnswer.trim() && feedback === null) {
                        void handleCheck();
                      }
                    }}
                    placeholder={
                      currentStep.kind === 'sentence_correction'
                        ? `Type the corrected ${answerLanguage.name} sentence...`
                        : `Type your ${answerLanguage.name} answer here...`
                    }
                    className="w-full px-4 py-3.5 rounded-xl bg-slate-50 dark:bg-slate-800 border-2 border-slate-300 dark:border-slate-600 text-base font-semibold text-slate-900 dark:text-white focus:outline-none focus:border-blue-600"
                  />
                )}
                {micNote && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">{micNote}</p>
                )}
              </div>
            ) : (
              /* Multiple Choice (MCQ) */
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {currentStep.options.map((opt, idx) => {
                  const selected = selectedOption === opt;
                  const isCorrect = opt === currentStep.correctAnswer;
                  let cls =
                    'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-blue-500';
                  if (feedback) {
                    if (isCorrect) cls = 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-600';
                    else if (selected) cls = 'bg-rose-50 dark:bg-rose-950/50 border-rose-500';
                  } else if (selected) {
                    cls = 'bg-blue-50 dark:bg-blue-950/50 border-blue-600';
                  }

                  return (
                    <button
                      key={`${currentStep.id}-opt-${idx}`}
                      type="button"
                      disabled={feedback !== null}
                      onClick={() => {
                        playFeedbackTone('tap');
                        setSelectedOption(opt);
                      }}
                      className={`p-4 rounded-xl border-2 border-b-4 text-left text-sm font-semibold text-slate-900 dark:text-white transition-colors cursor-pointer ${cls}`}
                    >
                      <span className="font-mono text-xs text-slate-400 mr-2.5">{idx + 1}.</span>
                      {opt}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Word Forms & Grammar Context (revealed strictly after Check) */}
            {feedback !== null && currentStep.wordForms && currentStep.wordForms.length > 0 && (
              <div className="p-4 rounded-2xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                  <Layers className="w-3.5 h-3.5" />
                  Word Forms &amp; Grammar Context
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {currentStep.wordForms.map((wf, idx) => (
                    <div
                      key={`${currentStep.id}-wf-${idx}`}
                      className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700"
                    >
                      <p className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                        {wf.label}
                      </p>
                      <p className="text-xs font-bold text-slate-900 dark:text-white mt-0.5">
                        {wf.form}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {wf.meaning}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Sticky Feedback & Check Bar (Answer + Better Phrasing revealed ONLY after submission) */}
      {!outOfHearts && !finished && (
        <div
          className={`border-t shrink-0 transition-colors ${
            feedback === 'correct'
              ? 'bg-emerald-50 dark:bg-emerald-950/80 border-emerald-200 dark:border-emerald-800'
              : feedback === 'incorrect'
                ? 'bg-rose-50 dark:bg-rose-950/80 border-rose-200 dark:border-rose-800'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
          }`}
        >
          <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {feedback ? (
              <div className="flex items-start gap-3">
                {feedback === 'correct' ? (
                  <CheckCircle2 className="w-6 h-6 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-6 h-6 text-rose-700 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  {feedbackPraiseLine && (
                    <p className="text-xs font-bold text-indigo-700 dark:text-indigo-300">
                      {feedbackPraiseLine}
                    </p>
                  )}
                  <p
                    className={`text-base font-bold ${
                      feedback === 'correct'
                        ? 'text-emerald-800 dark:text-emerald-300'
                        : 'text-rose-800 dark:text-rose-300'
                    }`}
                  >
                    {feedback === 'correct'
                      ? `Correct! Model Answer: ${currentStep.correctAnswer}`
                      : `Incorrect${!isPlusActive ? ' (-1 Heart)' : ''} — Correct Answer: ${currentStep.correctAnswer}`}
                  </p>
                  {currentStep.betterSentence && (
                    <p className="text-xs font-semibold text-indigo-700 dark:text-indigo-300">
                      Natural / Improved Phrasing: “{currentStep.betterSentence}”
                    </p>
                  )}
                  <p className="text-xs text-slate-700 dark:text-slate-300">
                    {currentStep.explanation}
                  </p>
                </div>
              </div>
            ) : (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {currentStep.isChallengeQuestion
                  ? `Question ${steps.length} of ${steps.length} · Final Challenge`
                  : `Question ${currentStep.questionNumber} of ${steps.length} · ${ACTIVITY_LABELS[currentStep.kind]}`}
              </span>
            )}

            <div className="flex items-center gap-3 self-end sm:self-auto">
              {feedback ? (
                <button
                  type="button"
                  onClick={handleContinue}
                  className={`px-8 py-3 rounded-xl text-sm font-bold text-white border-b-4 active:border-b-0 active:translate-y-[3px] transition-all cursor-pointer ${
                    feedback === 'correct'
                      ? 'bg-emerald-600 border-emerald-800 hover:bg-emerald-700'
                      : 'bg-rose-600 border-rose-800 hover:bg-rose-700'
                  }`}
                >
                  {stepIndex + 1 >= steps.length ? 'Finish Path' : 'Continue'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleCheck()}
                  disabled={!canCheck}
                  className="px-8 py-3 rounded-xl bg-emerald-600 border-b-4 border-emerald-800 text-sm font-bold text-white hover:bg-emerald-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:border-slate-300 dark:disabled:border-slate-700 disabled:text-slate-400 active:border-b-0 active:translate-y-[3px] transition-all cursor-pointer"
                >
                  {checkingAnswer
                    ? 'Checking...'
                    : currentStep.kind === 'speaking'
                      ? 'Confirm & Check Answer'
                      : 'Check'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
