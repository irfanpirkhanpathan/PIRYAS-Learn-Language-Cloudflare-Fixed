import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Check,
  Compass,
  Globe,
  Headphones,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Trophy,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { formatCurrencyAmount, SUBSCRIPTION_PLANS } from '../data/gamification';
import { LANGUAGES } from '../data/languages';
import { speakNativePhrase } from '../lib/audio';
import type { LearnerSessionState } from '../lib/learnerAuth';
import type { AdminLiveConfig } from '../types/piryas';
import { GmailAuthModal } from './GmailAuthModal';

interface WebsiteLandingViewProps {
  currentEmail?: string;
  currentDisplayName?: string;
  activeLanguage: string;
  knownLanguage: string;
  darkMode: boolean;
  liveConfig: AdminLiveConfig | null;
  onToggleTheme: () => void;
  onSelectTargetLanguage: (langCode: string) => void;
  onAuthSuccess: (session: LearnerSessionState) => void;
  onOpenAdminGate: () => void;
}

const PREVIEW_SAMPLE_CODES = ['es', 'fr', 'de', 'ja', 'hi', 'ko'];

export const WebsiteLandingView: React.FC<WebsiteLandingViewProps> = ({
  currentEmail = '',
  currentDisplayName = '',
  activeLanguage,
  knownLanguage,
  darkMode,
  liveConfig,
  onToggleTheme,
  onSelectTargetLanguage,
  onAuthSuccess,
  onOpenAdminGate,
}) => {
  const [previewLangCode, setPreviewLangCode] = useState<string>(
    PREVIEW_SAMPLE_CODES.includes(activeLanguage) ? activeLanguage : 'es'
  );
  const [speakingCode, setSpeakingCode] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [failedSceneImgs, setFailedSceneImgs] = useState<Record<string, boolean>>({});

  const previewCourse = useMemo(
    () => LANGUAGES.find((l) => l.code === previewLangCode) || LANGUAGES[0],
    [previewLangCode]
  );

  const previewSampleCard = previewCourse.flashcards[0];

  const pricingPlans = useMemo(() => {
    const overrides = liveConfig?.plans || [];
    return SUBSCRIPTION_PLANS.filter((p) => {
      const ov = overrides.find((o) => o.id === p.id);
      return ov?.active !== false;
    }).map((p) => {
      const ov = overrides.find((o) => o.id === p.id);
      return {
        ...p,
        name: ov?.name || p.name,
        baseCents: typeof ov?.baseCents === 'number' ? ov.baseCents : p.cents,
        intervalLabel: ov?.intervalLabel || p.intervalLabel,
        badge: ov?.badge ?? p.badge,
        features: ov?.features && ov.features.length > 0 ? ov.features : p.features,
      };
    });
  }, [liveConfig?.plans]);

  const scrollToSection = (id: string) => {
    if (typeof document === 'undefined') return;
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handlePreviewSpeech = async (course: typeof previewCourse, text: string) => {
    setSpeakingCode(course.code);
    try {
      await speakNativePhrase({
        text,
        bcp47: course.bcp47,
        langCode: course.code,
        languageName: course.name,
        voiceHint: course.voiceHint,
        offlineOnly: true,
      });
    } finally {
      setTimeout(() => {
        setSpeakingCode((cur) => (cur === course.code ? null : cur));
      }, 900);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Website Top Header (3 crisp zones) */}
      <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-6">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection('top');
            }}
            className="flex items-center gap-2.5 shrink-0"
          >
            <span className="w-9 h-9 rounded-xl bg-blue-700 text-white flex items-center justify-center shadow-xs">
              <Compass className="w-5 h-5" />
            </span>
            <span className="font-display text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              PIRYAS
            </span>
          </a>

          <nav
            aria-label="Website sections"
            className="hidden md:flex items-center gap-8 text-sm font-semibold text-slate-600 dark:text-slate-300"
          >
            <button
              type="button"
              onClick={() => scrollToSection('languages')}
              className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
            >
              15 Languages
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('curriculum')}
              className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
            >
              Guided Paths &amp; AI
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('tournaments')}
              className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
            >
              48h Tournaments
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('plans')}
              className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap cursor-pointer"
            >
              Plans
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('auth-gate')}
              className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold whitespace-nowrap cursor-pointer"
            >
              Sign In / Start
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section: Editorial Value Proposition + Embedded Clerk & Gmail 2FA Portal */}
        <section className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-16 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            {/* Left 7 Cols */}
            <div className="lg:col-span-7 space-y-7">
              <div className="space-y-4">
                <p className="text-xs font-bold uppercase tracking-widest text-blue-700 dark:text-blue-400">
                  15 World Languages · CEFR A1–C2 · Web &amp; Android Studio
                </p>
                <h1 className="font-display font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.08] text-[clamp(2.1rem,4.1vw,3.35rem)]">
                  Master 15 languages with structured paths, AI coaching, and live tournaments.
                </h1>
                <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed">
                  Progress from first greetings to fluent conversation through 100 zero-spoiler Guided Paths per language, speaking and listening labs, offline study packs, and competitive 48-hour global tournaments.
                </p>
              </div>

              {/* Interactive Live Phrase Preview */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Try Live Audio Phrase Preview
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {PREVIEW_SAMPLE_CODES.map((code) => {
                      const lang = LANGUAGES.find((l) => l.code === code);
                      if (!lang) return null;
                      const selected = previewLangCode === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setPreviewLangCode(code)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                            selected
                              ? 'bg-blue-700 border-blue-700 text-white'
                              : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-slate-400'
                          }`}
                        >
                          {lang.name}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1 border-t border-slate-200 dark:border-slate-800">
                  <div className="space-y-1 min-w-0">
                    <p className="font-display text-xl font-bold text-slate-900 dark:text-white">
                      {previewSampleCard?.term || previewCourse.greeting}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {previewSampleCard?.romanization ? `${previewSampleCard.romanization} · ` : ''}
                      <span className="font-mono">{previewSampleCard?.ipa || previewCourse.cefrRange}</span> —{' '}
                      {previewSampleCard?.meaning || previewCourse.greeting}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void handlePreviewSpeech(
                        previewCourse,
                        previewSampleCard?.exampleTarget || previewCourse.greeting
                      )
                    }
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-bold shrink-0 cursor-pointer hover:opacity-90"
                  >
                    <Volume2 className="w-4 h-4" />
                    {speakingCode === previewCourse.code ? 'Playing...' : `Listen in ${previewCourse.name}`}
                  </button>
                </div>
              </div>

              {/* Editorial Studio Photo + Key Pillars */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
                <div className="sm:col-span-7 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 aspect-[16/10]">
                  {!heroImgFailed ? (
                    <img
                      src="/src/assets/images/hero_language_studio_1795509262842.jpg"
                      alt="Focused learner practicing spoken languages inside PIRYAS Studio"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-2">
                      <Globe className="w-8 h-8 text-blue-700 dark:text-blue-400" />
                      <p className="font-display font-bold text-sm">PIRYAS Multi-Script Studio</p>
                    </div>
                  )}
                </div>

                <div className="sm:col-span-5 grid grid-cols-1 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                    <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <BookOpen className="w-4 h-4 text-blue-700 dark:text-blue-400" />
                      100 Guided Paths / Language
                    </p>
                    <p className="text-slate-600 dark:text-slate-400 mt-1">
                      7 common steps + 1 mastery challenge, plus dedicated Listening &amp; Speaking tasks.
                    </p>
                  </div>
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900">
                    <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      Clerk Google &amp; 2FA Cloud Sync
                    </p>
                    <p className="text-slate-600 dark:text-slate-400 mt-1">
                      Every sign-in syncs your XP, streaks, hints, and entitlements across devices.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Right 5 Cols: Embedded Clerk Google + Gmail 2FA Gate */}
            <div id="auth-gate" className="lg:col-span-5 w-full scroll-mt-24">
              <GmailAuthModal
                isOpen={true}
                isStartingGate={true}
                embedded={true}
                currentEmail={currentEmail}
                currentDisplayName={currentDisplayName}
                activeLanguage={activeLanguage}
                knownLanguage={knownLanguage}
                onClose={() => undefined}
                onAuthSuccess={onAuthSuccess}
                onOpenAdminGate={onOpenAdminGate}
              />
            </div>
          </div>
        </section>

        {/* Section 01: All 15 Supported Languages */}
        <section id="languages" className="py-14 lg:py-20 border-b border-slate-200 dark:border-slate-800 scroll-mt-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-widest text-blue-700 dark:text-blue-400">
                  01 / Global Curriculum
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  15 complete language tracks — learn from any known language
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                Each track spans CEFR A1 to C2 with native scripts, IPA phonetics, and flashcards.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {LANGUAGES.map((lang) => (
                <div
                  key={lang.code}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col justify-between gap-3 hover:border-blue-600 dark:hover:border-blue-500 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-baseline gap-2">
                        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                          {lang.name}
                        </h3>
                        <span className="text-sm text-slate-500 dark:text-slate-400">
                          {lang.nativeName}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {lang.script} · {lang.cefrRange} · {lang.speakers} speakers
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handlePreviewSpeech(lang, lang.greeting)}
                      aria-label={`Listen to ${lang.name} greeting`}
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      <Volume2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate">
                      “{lang.greeting}”
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTargetLanguage(lang.code);
                        scrollToSection('auth-gate');
                      }}
                      className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap cursor-pointer shrink-0"
                    >
                      Start Track <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Section 02: Core Learning Architecture & 48h Tournaments */}
        <section
          id="curriculum"
          className="py-14 lg:py-20 bg-white dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 scroll-mt-16"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="space-y-2 max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-widest text-blue-700 dark:text-blue-400">
                02 / Platform Capabilities
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                Built for deep retention on desktop web and Android
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <article className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 overflow-hidden flex flex-col">
                <div className="aspect-[16/10] bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  {!failedSceneImgs.cafe ? (
                    <img
                      src="/src/assets/images/scene_cafe_ordering_1795512068688.jpg"
                      alt="Real-world cafe ordering dialogue practice in PIRYAS"
                      referrerPolicy="no-referrer"
                      onError={() => setFailedSceneImgs((p) => ({ ...p, cafe: true }))}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Sparkles className="w-8 h-8 text-blue-600" />
                    </div>
                  )}
                </div>
                <div className="p-5 space-y-2 flex-1">
                  <div className="flex items-center gap-2 text-xs font-bold text-indigo-700 dark:text-indigo-400">
                    <Headphones className="w-4 h-4" />
                    <span>Zero-Spoiler Paths &amp; AI Coach</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Contextual Scenarios &amp; Speech Labs
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Every path pairs everyday dialogues, grammar reconstruction, native-speed listening, and microphone speaking feedback with an optional personal AI Coach.
                  </p>
                </div>
              </article>

              <article
                id="tournaments"
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 overflow-hidden flex flex-col scroll-mt-20"
              >
                <div className="aspect-[16/10] bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  {!failedSceneImgs.station ? (
                    <img
                      src="/src/assets/images/scene_train_station_1795512070512.jpg"
                      alt="Timed travel and competitive proficiency challenges"
                      referrerPolicy="no-referrer"
                      onError={() => setFailedSceneImgs((p) => ({ ...p, station: true }))}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <Trophy className="w-8 h-8 text-amber-600" />
                    </div>
                  )}
                </div>
                <div className="p-5 space-y-2 flex-1">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-700 dark:text-amber-400">
                    <Trophy className="w-4 h-4" />
                    <span>48h Cycles · +10 Diamonds</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Live Timed 48-Hour Tournaments
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Compete in 30-question personalized exams scored server-side with strict answer privacy during the 12-hour window and automated tie-break leaderboards.
                  </p>
                </div>
              </article>

              <article className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 overflow-hidden flex flex-col">
                <div className="aspect-[16/10] bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  {!failedSceneImgs.offline ? (
                    <img
                      src="/src/assets/images/offline_travel_learning_1795509263554.jpg"
                      alt="Offline language study packs for flights and commuting"
                      referrerPolicy="no-referrer"
                      onError={() => setFailedSceneImgs((p) => ({ ...p, offline: true }))}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center">
                      <WifiOff className="w-8 h-8 text-emerald-600" />
                    </div>
                  )}
                </div>
                <div className="p-5 space-y-2 flex-1">
                  <div className="flex items-center gap-2 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                    <WifiOff className="w-4 h-4" />
                    <span>Offline Vault · Cross-Device</span>
                  </div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Study Anywhere — Online or Offline
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    Download compact audio &amp; phrase packs in IndexedDB, keep streaks going offline, and sync encrypted progress back seamlessly across Web and Android.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Section 03: Transparent Plans */}
        <section id="plans" className="py-14 lg:py-20 scroll-mt-16">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="space-y-2 max-w-2xl">
                <p className="text-xs font-bold uppercase tracking-widest text-blue-700 dark:text-blue-400">
                  03 / Plans &amp; Membership
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                  Start free, upgrade only when you want ad-free AI &amp; offline packs
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Cancel anytime. Verified Razorpay Web &amp; Google Play Billing on Android.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {/* Free Starter Plan */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col justify-between gap-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {liveConfig?.freePlanConfig?.name || 'Free Explorer'}
                    </h3>
                    <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      {liveConfig?.freePlanConfig?.badge || 'Included'}
                    </span>
                  </div>
                  <p className="font-mono tabular-nums text-3xl font-extrabold text-slate-900 dark:text-white">
                    ₹0 <span className="text-xs font-normal text-slate-500">/ forever</span>
                  </p>
                  <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                    {(
                      liveConfig?.freePlanConfig?.features || [
                        'All 15 Languages & 100 Guided Paths per language',
                        '10 Free Lesson Hints included',
                        '48-Hour Competitive Tournaments & Leaderboards',
                        'Ad-supported with optional Diamond ad rewards',
                      ]
                    ).map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  onClick={() => scrollToSection('auth-gate')}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Create Free Account
                </button>
              </div>

              {pricingPlans.map((plan) => (
                <div
                  key={plan.id}
                  className={`rounded-2xl border p-6 flex flex-col justify-between gap-5 ${
                    plan.id === 'ad_free' || plan.id === 'annual'
                      ? 'border-blue-600 dark:border-blue-500 bg-white dark:bg-slate-900 shadow-sm'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                        {plan.name}
                      </h3>
                      {plan.badge && (
                        <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                          {plan.badge}
                        </span>
                      )}
                    </div>
                    <p className="font-mono tabular-nums text-3xl font-extrabold text-slate-900 dark:text-white">
                      {formatCurrencyAmount(plan.baseCents, 'INR')}{' '}
                      <span className="text-xs font-normal text-slate-500">{plan.intervalLabel}</span>
                    </p>
                    <ul className="space-y-2 text-xs text-slate-600 dark:text-slate-300">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0 mt-0.5" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={() => scrollToSection('auth-gate')}
                    className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold cursor-pointer ${
                      plan.id === 'ad_free' || plan.id === 'annual'
                        ? 'bg-blue-700 hover:bg-blue-800 text-white'
                        : 'border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    Sign In to Unlock
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Website Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
          <p>
            &copy; {new Date().getFullYear()} PIRYAS · Learn 15 Languages · Secured by Clerk, 2FA &amp; SQLite WAL
          </p>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => scrollToSection('languages')}
              className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Languages
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('curriculum')}
              className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Curriculum
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('plans')}
              className="hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={onOpenAdminGate}
              className="font-semibold hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
            >
              Admin (/admin)
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
};
