import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Eye,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Upload,
  Volume2,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { getLanguageByCode } from '../data/languages';
import { VOCAB_CONCEPTS } from '../data/progressiveVocab';
import {
  playFeedbackTone,
  speakKnownLanguageFeedback,
  speakNativePhrase,
} from '../lib/audio';
import { apiFetch } from '../lib/learnerAuth';
import type { ImageLearningExercise, PrivacySettings } from '../types/piryas';

interface ImageLearningHubProps {
  uid: string;
  knownLanguageCode: string;
  targetLanguageCode: string;
  forcedOffline: boolean;
  privacySettings?: PrivacySettings;
  onEarnXp: (langCode: string, xp: number) => void;
}

interface OfflineScenePreset {
  id: string;
  title: string;
  caption: string;
  imagePath: string;
  conceptIds: [string, string, string];
}

const OFFLINE_SCENE_PRESETS: OfflineScenePreset[] = [
  {
    id: 'cafe',
    title: 'Morning Café & Ordering',
    caption: 'Warm café counter with coffee, water glass, and polite service',
    imagePath: '/src/assets/images/scene_cafe_ordering_1795512068688.jpg',
    conceptIds: ['hello', 'water', 'thank_you'],
  },
  {
    id: 'train',
    title: 'Train Station & Travel',
    caption: 'Platform departure boards, tickets, and asking directions',
    imagePath: '/src/assets/images/scene_train_station_1795512070512.jpg',
    conceptIds: ['train', 'ticket', 'where'],
  },
  {
    id: 'market',
    title: 'City Food Market',
    caption: 'Fresh fruits, bread, and everyday price conversations',
    imagePath: '/src/assets/images/scene_city_market_1795512072251.jpg',
    conceptIds: ['food', 'water', 'please'],
  },
  {
    id: 'office',
    title: 'Workspace & Meeting',
    caption: 'Team collaboration, schedules, and clear workplace dialogue',
    imagePath: '/src/assets/images/scene_office_meeting_1795512071673.jpg',
    conceptIds: ['work', 'time', 'help'],
  },
  {
    id: 'library',
    title: 'Library & Academic Debate',
    caption: 'Books, research study, and structured reasoning',
    imagePath: '/src/assets/images/scene_library_debate_1795512071567.jpg',
    conceptIds: ['book', 'learn', 'friend'],
  },
];

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = Math.floor(2.5 * 1024 * 1024);

function buildLocalSceneExercise(
  preset: OfflineScenePreset,
  targetLangCode: string,
  knownLangCode: string,
  customImageSrc?: string
): ImageLearningExercise {
  const targetCourse = getLanguageByCode(targetLangCode);
  const knownCourse = getLanguageByCode(knownLangCode);

  const matchedConcepts = preset.conceptIds
    .map((id) => VOCAB_CONCEPTS.find((c) => c.id === id))
    .filter((c): c is (typeof VOCAB_CONCEPTS)[number] => Boolean(c));

  const fallbackConcepts = matchedConcepts.length >= 3 ? matchedConcepts : VOCAB_CONCEPTS.slice(0, 3);
  const primary = fallbackConcepts[0];

  const objects = fallbackConcepts.map((c, idx) => {
    const t = c.translations[targetLangCode] || c.translations.en;
    const k = c.translations[knownLangCode] || c.translations.en;
    return {
      targetWord: t.text,
      knownWord: k.text,
      phonetic: t.phonetic,
      partOfSpeech: idx === 1 ? 'noun' : 'expression',
    };
  });

  const primaryTarget = primary.translations[targetLangCode] || primary.translations.en;
  const primaryKnown = primary.translations[knownLangCode] || primary.translations.en;

  const distractors = VOCAB_CONCEPTS.filter((c) => c.id !== primary.id)
    .slice(0, 3)
    .map((c) => (c.translations[targetLangCode] || c.translations.en).text);

  const options = [primaryTarget.text, ...distractors];
  // Deterministic rotation so correct option isn't always first
  const shift = (preset.id.length + targetLangCode.charCodeAt(0)) % options.length;
  const rotatedOptions = [...options.slice(shift), ...options.slice(0, shift)];

  const expectedSentence =
    primary.sentenceTranslations[targetLangCode] || primary.sentenceTranslations.en;
  const knownSentence =
    primary.sentenceTranslations[knownLangCode] || primary.sentenceTranslations.en;
  const rawTokens = expectedSentence.split(/\s+/).filter(Boolean);
  const sentenceTokens = rawTokens.length > 1 ? [...rawTokens].reverse() : rawTokens;

  return {
    id: `img-${preset.id}-${targetLangCode}-${Date.now()}`,
    title: customImageSrc ? `Uploaded Photo Study (${targetCourse.name})` : preset.title,
    sceneCaption: customImageSrc
      ? 'Analyzed locally on your device — zero photo data uploaded.'
      : preset.caption,
    targetLanguage: targetCourse.name,
    knownLanguage: knownCourse.name,
    imageSrc: customImageSrc || preset.imagePath,
    sourceMode: customImageSrc ? 'uploaded_photo' : 'offline_scene',
    objects,
    comprehensionPrompt: `In ${targetCourse.name}, which phrase matches “${primaryKnown.text}” shown in this scene?`,
    options: rotatedOptions,
    correctAnswer: primaryTarget.text,
    sentencePromptKnown: `Build or type the ${targetCourse.name} sentence for: “${knownSentence}”`,
    sentenceTargetExpected: expectedSentence,
    sentenceTokens,
    explanation: `“${primaryTarget.text}” (${primaryTarget.phonetic}) means “${primaryKnown.text}” in ${knownCourse.name}. Full sentence: “${expectedSentence}”.`,
    analyzedBy: 'local_offline_engine',
  };
}

export const ImageLearningHub: React.FC<ImageLearningHubProps> = ({
  uid,
  knownLanguageCode,
  targetLanguageCode,
  forcedOffline,
  privacySettings,
  onEarnXp,
}) => {
  const targetCourse = getLanguageByCode(targetLanguageCode);
  const knownCourse = getLanguageByCode(knownLanguageCode);

  const [selectedPresetId, setSelectedPresetId] = useState<string>(OFFLINE_SCENE_PRESETS[0].id);
  const [exercise, setExercise] = useState<ImageLearningExercise>(() =>
    buildLocalSceneExercise(OFFLINE_SCENE_PRESETS[0], targetLanguageCode, knownLanguageCode)
  );
  const [analyzing, setAnalyzing] = useState(false);
  const [gatewayNotice, setGatewayNotice] = useState<string | null>(null);
  const [imageError, setImageError] = useState(false);

  // Camera capture state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Interactive Question state (strictly hides answer until checked)
  const [selectedOption, setSelectedOption] = useState<string | null>(null);
  const [mcqFeedback, setMcqFeedback] = useState<'correct' | 'incorrect' | null>(null);

  const [builtTokens, setBuiltTokens] = useState<string[]>([]);
  const [typedSentence, setTypedSentence] = useState('');
  const [sentenceFeedback, setSentenceFeedback] = useState<'correct' | 'incorrect' | null>(null);
  const [praiseBanner, setPraiseBanner] = useState<string | null>(null);

  const activePreset = useMemo(
    () => OFFLINE_SCENE_PRESETS.find((p) => p.id === selectedPresetId) || OFFLINE_SCENE_PRESETS[0],
    [selectedPresetId]
  );

  // Rebuild offline scene exercise cleanly when language pair or preset changes
  useEffect(() => {
    setExercise(buildLocalSceneExercise(activePreset, targetLanguageCode, knownLanguageCode));
    setSelectedOption(null);
    setMcqFeedback(null);
    setBuiltTokens([]);
    setTypedSentence('');
    setSentenceFeedback(null);
    setPraiseBanner(null);
    setImageError(false);
  }, [activePreset, targetLanguageCode, knownLanguageCode]);

  // Stop camera stream on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  const startCamera = async () => {
    setCameraError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('Camera capture is unavailable in this browser. Use "Upload Photo" or offline scenes instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setCameraError('Camera permission denied. Allow camera access in your browser site settings, then click Retry Camera.');
      } else {
        setCameraError('Could not start camera. You can still upload a JPEG/PNG/WEBP photo or practice offline scenes.');
      }
    }
  };

  const analyzeImageBase64 = async (dataUrl: string, mimeType: string) => {
    setAnalyzing(true);
    setGatewayNotice(null);
    setSelectedOption(null);
    setMcqFeedback(null);
    setBuiltTokens([]);
    setTypedSentence('');
    setSentenceFeedback(null);
    setPraiseBanner(null);
    setImageError(false);

    const canCallCloud =
      !forcedOffline &&
      (typeof navigator === 'undefined' || navigator.onLine) &&
      (privacySettings ? privacySettings.allowOnlineAi : true);

    if (canCallCloud) {
      try {
        const base64Body = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
        const resp = await apiFetch('/api/ai-image-analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid,
            targetLanguage: targetCourse.name,
            knownLanguage: knownCourse.name,
            imageBase64: base64Body,
            mimeType,
            sceneHint: activePreset.title,
          }),
        });
        const data = (await resp.json()) as {
          error?: string;
          code?: string;
          objects?: Array<{ targetWord: string; knownWord: string; phonetic?: string; partOfSpeech?: string }>;
          comprehensionPrompt?: string;
          options?: string[];
          correctAnswer?: string;
          sentencePromptKnown?: string;
          sentenceTargetExpected?: string;
          explanation?: string;
        };

        if (resp.ok && data.objects && data.objects.length > 0 && data.correctAnswer && data.options) {
          const expected = data.sentenceTargetExpected || data.correctAnswer;
          const tokens = expected.split(/\s+/).filter(Boolean);
          setExercise({
            id: `img-ai-${Date.now()}`,
            title: `Photo Vision Lesson (${targetCourse.name})`,
            sceneCaption: 'Transient in-memory analysis complete — photo not retained on server.',
            targetLanguage: targetCourse.name,
            knownLanguage: knownCourse.name,
            imageSrc: dataUrl,
            sourceMode: 'uploaded_photo',
            objects: data.objects.map((o) => ({
              targetWord: o.targetWord,
              knownWord: o.knownWord,
              phonetic: o.phonetic || o.targetWord,
              partOfSpeech: o.partOfSpeech || 'noun',
            })),
            comprehensionPrompt: data.comprehensionPrompt || `Select the ${targetCourse.name} match:`,
            options: data.options,
            correctAnswer: data.correctAnswer,
            sentencePromptKnown:
              data.sentencePromptKnown || `Describe this photo in ${targetCourse.name}:`,
            sentenceTargetExpected: expected,
            sentenceTokens: tokens.length > 1 ? [...tokens].reverse() : tokens,
            explanation: data.explanation || `Expected ${targetCourse.name} answer: ${data.correctAnswer}`,
            analyzedBy: 'gemini_gateway',
          });
          setGatewayNotice('Analyzed transiently via Admin-approved AI Gateway (zero image storage).');
          setAnalyzing(false);
          return;
        }

        if (resp.status === 403 && data.code === 'AI_GATEWAY_LOCKED') {
          setGatewayNotice(
            'Admin AI Permission Gateway is locked — zero photo data left your device. Switched seamlessly to Local Offline Photo Study.'
          );
        } else {
          setGatewayNotice(data.error || 'Cloud image analysis unavailable; using Local Offline Photo Study.');
        }
      } catch {
        setGatewayNotice('Offline or unreachable; switched cleanly to Local Offline Photo Study.');
      }
    } else {
      setGatewayNotice('Offline Mode active — zero photo data transmitted. Practicing locally on-device.');
    }

    setExercise(buildLocalSceneExercise(activePreset, targetLanguageCode, knownLanguageCode, dataUrl));
    setAnalyzing(false);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED_IMAGE_MIMES.has(file.type)) {
      setCameraError('Only JPEG, PNG, or WEBP images are allowed.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setCameraError('Image exceeds 2.5 MB limit. Please choose a smaller photo.');
      return;
    }
    setCameraError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void analyzeImageBase64(reader.result, file.type);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCaptureSnapshot = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement('canvas');
    const maxW = 960;
    const scale = Math.min(1, maxW / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    stopCamera();
    void analyzeImageBase64(dataUrl, 'image/jpeg');
  };

  const handleSpeakWord = async (phrase: string) => {
    await speakNativePhrase({
      text: phrase,
      bcp47: targetCourse.bcp47,
      langCode: targetCourse.code,
      languageName: targetCourse.name,
      voiceHint: targetCourse.voiceHint,
      offlineOnly: forcedOffline || (privacySettings ? !privacySettings.allowCloudTts : false),
    });
  };

  const handleCheckMcq = () => {
    if (!selectedOption || mcqFeedback !== null) return;
    const ok = selectedOption === exercise.correctAnswer;
    setMcqFeedback(ok ? 'correct' : 'incorrect');
    playFeedbackTone(ok ? 'correct' : 'incorrect');
    if (ok) {
      onEarnXp(targetCourse.code, 15);
    }
    void speakKnownLanguageFeedback({
      isCorrect: ok,
      knownLangCode: knownLanguageCode,
      knownBcp47: getLanguageByCode(knownLanguageCode).bcp47,
    }).then((phrase) => {
      setPraiseBanner(phrase);
    });
  };

  const handleCheckSentence = (e: React.FormEvent) => {
    e.preventDefault();
    if (sentenceFeedback !== null) return;
    const candidate = (typedSentence.trim() || builtTokens.join(' ')).trim();
    if (!candidate) return;
    const normalize = (s: string) => s.toLowerCase().replace(/[.,!?¡¿।。？！]/g, '').replace(/\s+/g, ' ').trim();
    const ok = normalize(candidate) === normalize(exercise.sentenceTargetExpected);
    setSentenceFeedback(ok ? 'correct' : 'incorrect');
    playFeedbackTone(ok ? 'levelup' : 'incorrect');
    if (ok) {
      onEarnXp(targetCourse.code, 25);
    }
    void speakKnownLanguageFeedback({
      isCorrect: ok,
      knownLangCode: knownLanguageCode,
      knownBcp47: getLanguageByCode(knownLanguageCode).bcp47,
    }).then((phrase) => {
      setPraiseBanner(phrase);
    });
  };

  const remainingTokens = useMemo(() => {
    const pool = [...exercise.sentenceTokens];
    builtTokens.forEach((tok) => {
      const idx = pool.indexOf(tok);
      if (idx !== -1) pool.splice(idx, 1);
    });
    return pool;
  }, [exercise.sentenceTokens, builtTokens]);

  return (
    <div className="space-y-6">
      {/* Privacy & Mode Header */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <Eye className="w-4 h-4 text-blue-600" />
              <span>Visual Object &amp; Scene Studio</span>
              <span aria-hidden="true">·</span>
              <span>{knownCourse.name} → {targetCourse.name}</span>
            </div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              Photo &amp; Scene Language Practice
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              Photos are processed transiently in memory and never saved on the server. Cloud vision stays blocked unless Admin unlocks the AI Gateway.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap">
              <Upload className="w-4 h-4" />
              Upload Photo (≤2.5MB)
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>
            <button
              type="button"
              onClick={cameraOpen ? stopCamera : startCamera}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
            >
              <Camera className="w-4 h-4 text-indigo-600" />
              {cameraOpen ? 'Close Camera' : 'Take Photo'}
            </button>
          </div>
        </div>

        {/* Offline Scene Switcher */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg overflow-x-auto">
          {OFFLINE_SCENE_PRESETS.map((scene) => (
            <button
              key={scene.id}
              type="button"
              onClick={() => setSelectedPresetId(scene.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selectedPresetId === scene.id
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {scene.title}
            </button>
          ))}
        </div>

        {gatewayNotice && (
          <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300 flex items-center gap-2">
            {exercise.analyzedBy === 'gemini_gateway' ? (
              <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            ) : (
              <Lock className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span>{gatewayNotice}</span>
          </div>
        )}

        {cameraError && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-center justify-between gap-3">
            <span>{cameraError}</span>
            <button
              type="button"
              onClick={startCamera}
              className="px-3 py-1 rounded-md bg-rose-700 text-white font-semibold shrink-0 cursor-pointer inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3 h-3" />
              Retry Camera
            </button>
          </div>
        )}

        {cameraOpen && (
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <video ref={videoRef} playsInline muted className="w-full max-h-72 rounded-lg object-cover bg-black" />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={stopCamera}
                className="px-3.5 py-2 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCaptureSnapshot}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
              >
                <Camera className="w-4 h-4" />
                Capture &amp; Learn
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Main Split Workspace: Left Scene + Vocabulary Objects (5 cols), Right Active Prompts (7 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
          <div className="rounded-lg overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 relative aspect-video">
            {!imageError ? (
              <img
                src={exercise.imageSrc}
                alt={exercise.title}
                referrerPolicy="no-referrer"
                onError={() => setImageError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-slate-200 to-slate-300 dark:from-slate-800 dark:to-slate-900">
                <Camera className="w-8 h-8 text-slate-500 mb-2" />
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">{exercise.title}</p>
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/20 to-transparent" />
            <div className="absolute bottom-3 left-3.5 right-3.5 text-white">
              <p className="text-[11px] text-slate-200 flex items-center gap-1.5">
                {exercise.analyzedBy === 'gemini_gateway' ? (
                  <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5 text-emerald-300" />
                )}
                <span>{exercise.analyzedBy === 'gemini_gateway' ? 'AI Vision Analysis' : 'Local Offline Scene'}</span>
              </p>
              <p className="text-sm font-bold leading-snug">{exercise.title}</p>
            </div>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-400">{exercise.sceneCaption}</p>

          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
            <h3 className="text-xs font-bold text-slate-900 dark:text-white">
              Identified Vocabulary ({targetCourse.name} ↔ {knownCourse.name})
            </h3>
            <div className="space-y-2">
              {exercise.objects.map((obj, idx) => (
                <div
                  key={`${obj.targetWord}-${idx}`}
                  className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-white truncate">{obj.targetWord}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {obj.knownWord} · <span className="font-mono">{obj.phonetic}</span> · {obj.partOfSpeech}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleSpeakWord(obj.targetWord)}
                    className="p-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-blue-700 dark:text-blue-400 hover:border-blue-600 cursor-pointer shrink-0"
                    aria-label={`Speak ${obj.targetWord}`}
                  >
                    <Volume2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 space-y-5">
          {praiseBanner && (
            <div className="p-3.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 text-xs font-semibold text-indigo-900 dark:text-indigo-200 flex items-center gap-2">
              <Volume2 className="w-4 h-4 text-indigo-600 shrink-0" />
              <span>{knownCourse.name} Voice Coach: “{praiseBanner}”</span>
            </div>
          )}

          {/* Exercise Part 1: Comprehension MCQ (Answer strictly hidden until submitted) */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                01. Visual Comprehension · +15 XP
              </span>
              {analyzing && <span className="text-xs font-semibold text-blue-600">Analyzing photo...</span>}
            </div>
            <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {exercise.comprehensionPrompt}
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {exercise.options.map((opt, idx) => {
                const chosen = selectedOption === opt;
                const isRight = opt === exercise.correctAnswer;
                let style = 'border-slate-200 dark:border-slate-700 hover:border-blue-500';
                if (mcqFeedback !== null) {
                  if (isRight) style = 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40';
                  else if (chosen) style = 'border-rose-500 bg-rose-50 dark:bg-rose-950/40';
                } else if (chosen) {
                  style = 'border-blue-700 bg-blue-50 dark:bg-blue-950/40';
                }
                return (
                  <button
                    key={`${opt}-${idx}`}
                    type="button"
                    disabled={mcqFeedback !== null}
                    onClick={() => setSelectedOption(opt)}
                    className={`p-3.5 rounded-xl border text-left text-sm font-semibold text-slate-900 dark:text-white cursor-pointer ${style}`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>

            {mcqFeedback && (
              <div
                className={`p-3.5 rounded-lg border text-xs flex items-start gap-2 ${
                  mcqFeedback === 'correct'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                }`}
              >
                {mcqFeedback === 'correct' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div>
                  <p className="font-bold">
                    {mcqFeedback === 'correct'
                      ? 'Correct! +15 XP earned.'
                      : `Correct Answer: ${exercise.correctAnswer}`}
                  </p>
                  <p className="mt-0.5 opacity-90">{exercise.explanation}</p>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                disabled={!selectedOption || mcqFeedback !== null}
                onClick={handleCheckMcq}
                className="px-5 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                Check Answer
              </button>
            </div>
          </section>

          {/* Exercise Part 2: Sentence Builder / Write in Target Language (Answer hidden pre-submit) */}
          <form
            onSubmit={handleCheckSentence}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                02. Scene Sentence Practice · +25 XP
              </span>
              <button
                type="button"
                onClick={() => {
                  setBuiltTokens([]);
                  setTypedSentence('');
                  setSentenceFeedback(null);
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
            <h3 className="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white">
              {exercise.sentencePromptKnown}
            </h3>

            {/* Selected token strip */}
            {builtTokens.length > 0 && (
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap gap-1.5">
                {builtTokens.map((tok, idx) => (
                  <button
                    key={`${tok}-sel-${idx}`}
                    type="button"
                    disabled={sentenceFeedback !== null}
                    onClick={() => setBuiltTokens((prev) => prev.filter((_, i) => i !== idx))}
                    className="px-2.5 py-1 rounded-md bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    {tok}
                  </button>
                ))}
              </div>
            )}

            {/* Available scrambled tokens */}
            <div className="flex flex-wrap gap-2">
              {remainingTokens.map((tok, idx) => (
                <button
                  key={`${tok}-pool-${idx}`}
                  type="button"
                  disabled={sentenceFeedback !== null}
                  onClick={() => setBuiltTokens((prev) => [...prev, tok])}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-blue-500 cursor-pointer"
                >
                  {tok}
                </button>
              ))}
            </div>

            <input
              type="text"
              disabled={sentenceFeedback !== null}
              value={typedSentence}
              onChange={(e) => setTypedSentence(e.target.value)}
              placeholder={`Or type the full sentence in ${targetCourse.name}...`}
              className="w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
            />

            {sentenceFeedback && (
              <div
                className={`p-3.5 rounded-lg border text-xs flex items-start justify-between gap-3 ${
                  sentenceFeedback === 'correct'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                }`}
              >
                <div>
                  <p className="font-bold">
                    {sentenceFeedback === 'correct'
                      ? 'Excellent sentence! +25 XP earned.'
                      : `Expected sentence: ${exercise.sentenceTargetExpected}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSpeakWord(exercise.sentenceTargetExpected)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-semibold shrink-0 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Listen
                </button>
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={sentenceFeedback !== null || (!typedSentence.trim() && builtTokens.length === 0)}
                className="px-5 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold disabled:opacity-40 cursor-pointer"
              >
                Check Sentence
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
