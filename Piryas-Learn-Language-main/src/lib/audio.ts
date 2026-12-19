import { getCachedAudio, saveCachedAudio } from './offlineDb';
import { apiFetch } from './learnerAuth';

let activeAudioEl: HTMLAudioElement | null = null;
let speechPaused = false;
const inflightTtsFetches = new Set<string>();

export function makeAudioCacheKey(langCode: string, text: string, slow: boolean): string {
  return `${langCode}:${slow ? 'slow' : 'norm'}:${text.trim()}`;
}

export function isSpeechAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  return 'speechSynthesis' in window || typeof Audio !== 'undefined';
}

export function isSpeechPaused(): boolean {
  return speechPaused;
}

export async function fetchAndCacheNativeAudio(params: {
  text: string;
  langCode: string;
  languageName: string;
  voiceHint: string;
  slow?: boolean;
}): Promise<string | null> {
  const slow = Boolean(params.slow);
  const cacheKey = makeAudioCacheKey(params.langCode, params.text, slow);
  const cached = await getCachedAudio(cacheKey);
  if (cached) return cached;
  if (inflightTtsFetches.has(cacheKey)) return null;

  inflightTtsFetches.add(cacheKey);
  try {
    const resp = await apiFetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text: params.text,
        languageName: params.languageName,
        voice: params.voiceHint,
        slow,
      }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { audioBase64?: string };
    if (data.audioBase64) {
      await saveCachedAudio(cacheKey, data.audioBase64);
      return data.audioBase64;
    }
    return null;
  } catch {
    return null;
  } finally {
    inflightTtsFetches.delete(cacheKey);
  }
}

export function stopActiveSpeech(): void {
  speechPaused = false;
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl = null;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export function pauseActiveSpeech(): boolean {
  if (activeAudioEl && !activeAudioEl.paused) {
    activeAudioEl.pause();
    speechPaused = true;
    return true;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.speaking) {
    window.speechSynthesis.pause();
    speechPaused = true;
    return true;
  }
  return false;
}

export function resumeActiveSpeech(): boolean {
  if (activeAudioEl && activeAudioEl.paused) {
    speechPaused = false;
    void activeAudioEl.play().catch(() => undefined);
    return true;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis.paused) {
    speechPaused = false;
    window.speechSynthesis.resume();
    return true;
  }
  return false;
}

function speakWithBrowserSpeechApi(text: string, bcp47: string, rate: number): Promise<'speech_api' | 'unavailable'> {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
    return Promise.resolve('unavailable');
  }
  return new Promise((resolve) => {
    try {
      speechPaused = false;
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = bcp47;
      utterance.rate = rate;
      utterance.pitch = 1.03;

      const voices = window.speechSynthesis.getVoices();
      const langPrefix = bcp47.split('-')[0].toLowerCase();
      const matchedVoice =
        voices.find((v) => v.lang.toLowerCase() === bcp47.toLowerCase()) ||
        voices.find((v) => v.lang.toLowerCase().startsWith(langPrefix));
      if (matchedVoice) {
        utterance.voice = matchedVoice;
      }

      let settled = false;
      const done = (outcome: 'speech_api' | 'unavailable' = 'speech_api') => {
        if (!settled) {
          settled = true;
          speechPaused = false;
          resolve(outcome);
        }
      };
      utterance.onend = () => done('speech_api');
      utterance.onerror = () => done('unavailable');
      window.speechSynthesis.speak(utterance);
      // Safety timeout so UI state never gets stuck speaking if browser fires no onend
      setTimeout(() => done('speech_api'), Math.min(8000, Math.max(1800, text.length * 95)));
    } catch {
      resolve('unavailable');
    }
  });
}

export async function speakNativePhrase(params: {
  text: string;
  bcp47: string;
  langCode: string;
  languageName: string;
  voiceHint: string;
  slow?: boolean;
  fast?: boolean;
  offlineOnly?: boolean;
}): Promise<'studio' | 'cached' | 'speech_api' | 'unavailable'> {
  stopActiveSpeech();
  const slow = Boolean(params.slow);
  const cacheKey = makeAudioCacheKey(params.langCode, params.text, slow);

  // 1. Instant local IndexedDB WAV playback (<10ms) when already cached
  const cached = await getCachedAudio(cacheKey);
  if (cached) {
    const ok = await playBase64Wav(cached);
    if (ok) return 'cached';
  }

  // 2. Prefetch studio Gemini audio in background WITHOUT blocking playback
  if (
    cloudTtsAllowed &&
    !params.offlineOnly &&
    typeof navigator !== 'undefined' &&
    navigator.onLine
  ) {
    void fetchAndCacheNativeAudio(params);
  }

  // 3. Instantaneous Web Speech Synthesis (<50ms latency)
  const rate = slow ? 0.72 : params.fast ? 1.06 : 1.0;
  const result = await speakWithBrowserSpeechApi(params.text, params.bcp47, rate);
  return result;
}

export async function speakQuestionPrompt(params: {
  promptText: string;
  knownBcp47: string;
  audioText: string;
  targetBcp47: string;
  targetLangCode: string;
  targetLangName: string;
  targetVoiceHint: string;
  audioUnlocked: boolean;
  offlineOnly?: boolean;
}): Promise<'studio' | 'cached' | 'speech_api' | 'unavailable'> {
  if (params.audioUnlocked && params.audioText.trim()) {
    return speakNativePhrase({
      text: params.audioText,
      bcp47: params.targetBcp47,
      langCode: params.targetLangCode,
      languageName: params.targetLangName,
      voiceHint: params.targetVoiceHint,
      fast: true,
      offlineOnly: params.offlineOnly,
    });
  }
  stopActiveSpeech();
  return speakWithBrowserSpeechApi(params.promptText, params.knownBcp47, 1.05);
}

const FEEDBACK_PRAISE_BY_LANG: Record<string, string[]> = {
  en: ['Great job! Spot on!', 'Awesome work! Keep going!', 'You nailed it! Well done!'],
  hi: ['शाबाश! बिल्कुल सही जवाब!', 'बहुत बढ़िया! शानदार प्रयास!', 'वाह, एकदम सही! ऐसे ही आगे बढ़ो!'],
  de: ['Super gemacht! Genau richtig!', 'Ausgezeichnet! Weiter so!', 'Perfekt geantwortet!'],
  es: ['¡Excelente trabajo! ¡Correcto!', '¡Muy bien! ¡Sigue así!', '¡Lo lograste! ¡Genial!'],
  fr: ['Bravo ! C’est tout à fait juste !', 'Excellent travail ! Continue comme ça !', 'Parfait ! Bien joué !'],
  ja: ['素晴らしい！正解です！', 'よくできました！その調子！', 'すごい！完璧です！'],
  zh: ['太棒了！完全正确！', '做得好！继续加油！', '非常出色！答对了！'],
  ar: ['أحسنت! إجابة صحيحة!', 'عمل رائع! استمر هكذا!', 'ممتاز! إجابة موفقة!'],
  ko: ['잘했어요! 정답입니다!', '훌륭해요! 계속 나아가세요!', '완벽해요! 대단합니다!'],
  it: ['Ottimo lavoro! Risposta esatta!', 'Bravissimo! Continua così!', 'Perfetto! Ben fatto!'],
  pt: ['Muito bem! Resposta certa!', 'Excelente trabalho! Continue assim!', 'Perfeito! Mandou muito bem!'],
  ru: ['Отлично! Абсолютно верно!', 'Молодец! Так держать!', 'Прекрасно! Правильный ответ!'],
  tr: ['Harika iş! Tam isabet!', 'Çok iyi! Böyle devam et!', 'Mükemmel! Doğru cevap!'],
  nl: ['Geweldig gedaan! Helemaal goed!', 'Super! Ga zo door!', 'Uitstekend antwoord!'],
  sv: ['Bra jobbat! Helt rätt!', 'Utmärkt! Fortsätt så!', 'Perfekt svarat!'],
};

const FEEDBACK_MOTIVATE_BY_LANG: Record<string, string[]> = {
  en: ['Good try! Check the answer and try the next one!', 'Almost there! Mistakes help you learn faster!'],
  hi: ['कोई बात नहीं! सही उत्तर देखें और अगली बार और बेहतर करें!', 'अच्छा प्रयास! गलती से ही हम तेज़ी से सीखते हैं!'],
  de: ['Kein Problem! Schau dir die Lösung an und mach weiter!', 'Guter Versuch! Fehler helfen beim Lernen!'],
  es: ['¡Buen intento! Mira la respuesta y sigue adelante.', '¡Casi lo tienes! Así se aprende mejor.'],
  fr: ['Pas de souci ! Regarde la bonne réponse et continue !', 'Bon essai ! On progresse à chaque étape !'],
  ja: ['大丈夫！答えを確認して次へ進みましょう！', 'いい挑戦です！間違いから学べます！'],
  zh: ['没关系！看看正确答案，继续下一题吧！', '很好的尝试！每一次练习都在进步！'],
  ar: ['محاولة جيدة! راجع الإجابة الصحيحة وأكمل!', 'لا بأس، الأخطاء تساعدنا على التعلم أسرع!'],
  ko: ['괜찮아요! 정답을 확인하고 다음 문제로 넘어가요!', '좋은 시도예요! 실수하면서 더 빨리 배워요!'],
  it: ['Buon tentativo! Guarda la risposta giusta e continua!', 'Quasi! Sbagliando si impara più in fretta!'],
  pt: ['Boa tentativa! Veja a resposta certa e siga em frente!', 'Quase lá! Errar faz parte do aprendizado!'],
  ru: ['Хорошая попытка! Посмотрите правильный ответ и вперёд!', 'Ничего страшного! Ошибки помогают учиться быстрее!'],
  tr: ['İyi deneme! Doğru cevaba bak ve devam et!', 'Sorun değil, hatalar daha hızlı öğrenmeni sağlar!'],
  nl: ['Goede poging! Bekijk het juiste antwoord en ga door!', 'Bijna! Van fouten leer je sneller!'],
  sv: ['Bra försök! Kolla rätt svar och fortsätt framåt!', 'Ingen fara! Misstag hjälper dig att lära snabbare!'],
};

export function getKnownLanguageFeedbackPhrase(
  isCorrect: boolean,
  knownLangCode: string,
  seed = 0
): string {
  const code = FEEDBACK_PRAISE_BY_LANG[knownLangCode] ? knownLangCode : 'en';
  const pool = isCorrect ? FEEDBACK_PRAISE_BY_LANG[code] : FEEDBACK_MOTIVATE_BY_LANG[code];
  return pool[Math.abs(seed) % pool.length];
}

export async function speakKnownLanguageFeedback(params: {
  isCorrect: boolean;
  knownLangCode: string;
  knownBcp47: string;
  seed?: number;
  voiceFeedbackEnabled?: boolean;
}): Promise<string> {
  const phrase = getKnownLanguageFeedbackPhrase(
    params.isCorrect,
    params.knownLangCode,
    params.seed ?? Date.now()
  );
  if (params.voiceFeedbackEnabled !== false) {
    // Immediate offline-safe speech synthesis without overwriting cached target-language audio
    void speakWithBrowserSpeechApi(phrase, params.knownBcp47, 1.04);
  }
  return phrase;
}

function playBase64Wav(base64: string): Promise<boolean> {
  return new Promise((resolve) => {
    try {
      const audio = new Audio(`data:audio/wav;base64,${base64}`);
      activeAudioEl = audio;
      speechPaused = false;
      audio.onended = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        speechPaused = false;
        resolve(true);
      };
      audio.onerror = () => {
        if (activeAudioEl === audio) activeAudioEl = null;
        speechPaused = false;
        resolve(false);
      };
      audio.play().catch(() => {
        if (activeAudioEl === audio) activeAudioEl = null;
        speechPaused = false;
        resolve(false);
      });
    } catch {
      resolve(false);
    }
  });
}

let soundEnabled = true;
let cloudTtsAllowed = true;

export function setCloudTtsAllowed(allowed: boolean): void {
  cloudTtsAllowed = allowed;
}

export function isCloudTtsAllowed(): boolean {
  return cloudTtsAllowed;
}

export function setSoundEffectsEnabled(enabled: boolean): void {
  soundEnabled = enabled;
}

export function isSoundEffectsEnabled(): boolean {
  return soundEnabled;
}

export function playFeedbackTone(
  kind: 'correct' | 'incorrect' | 'levelup' | 'tap' | 'combo' | 'chest'
): void {
  if (!soundEnabled) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes =
      kind === 'tap'
        ? [440]
        : kind === 'correct'
          ? [523.25, 659.25]
          : kind === 'combo'
            ? [587.33, 739.99, 880]
            : kind === 'chest'
              ? [523.25, 659.25, 783.99, 1046.5, 1318.5]
              : kind === 'levelup'
                ? [523.25, 659.25, 783.99, 1046.5]
                : [293.66, 246.94];

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = kind === 'tap' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.065);
      gain.gain.setValueAtTime(kind === 'tap' ? 0.04 : 0.08, now + idx * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.065 + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.065);
      osc.stop(now + idx * 0.065 + 0.18);
    });
  } catch {
    // Ignore audio context autoplay restrictions
  }
}
