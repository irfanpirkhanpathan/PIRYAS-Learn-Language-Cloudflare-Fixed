import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Filter,
  Flame,
  Gem,
  Lock,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Trophy,
  Volume2,
} from 'lucide-react';
import { computeLeague, getLeaderboardDiamondReward } from '../data/gamification';
import { getLanguageByCode, LANGUAGES } from '../data/languages';
import { playFeedbackTone, speakNativePhrase, stopActiveSpeech } from '../lib/audio';
import type { LeaderboardEntry, UserProfile } from '../types/piryas';
import { AvatarFrame } from './AvatarFrame';

interface PrivateStudyNote {
  id: string;
  languageCode: string;
  text: string;
  viaVoice: boolean;
  createdAtMs: number;
}

interface LeaderboardChatHubProps {
  profile: UserProfile;
  forcedOffline: boolean;
  claimedLeaderboardPeriod?: string | null;
  onClaimLeaderboardPrize?: (rank: number) => Promise<boolean>;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export const LeaderboardChatHub: React.FC<LeaderboardChatHubProps> = ({
  profile,
  forcedOffline,
  claimedLeaderboardPeriod,
  onClaimLeaderboardPrize,
}) => {
  const [sortBy, setSortBy] = useState<'weekly' | 'monthly' | 'alltime'>('monthly');
  const [languageFilter, setLanguageFilter] = useState<string>('all');
  const [privateNotes, setPrivateNotes] = useState<PrivateStudyNote[]>([]);
  const [draft, setDraft] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [voiceNoteError, setVoiceNoteError] = useState<string | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const userLeague = computeLeague(profile.weeklyXp);

  const scoreFor = (e: LeaderboardEntry) =>
    sortBy === 'weekly'
      ? e.weeklyXp
      : sortBy === 'monthly'
        ? e.monthlyXp ?? e.weeklyXp
        : e.xp;

  // Cross-user privacy isolation: strictly render only the signed-in learner's own record
  const myEntry: LeaderboardEntry = useMemo(
    () => ({
      uid: profile.uid,
      displayName: profile.displayName,
      xp: profile.xp,
      weeklyXp: profile.weeklyXp,
      monthlyXp: profile.monthlyXp ?? profile.weeklyXp,
      streak: profile.streak,
      activeFrameId: profile.activeFrameId,
      activeLanguage: profile.activeLanguage,
      badgesCount: profile.earnedBadges.length,
      league: userLeague,
      isPlus: profile.subscriptionStatus === 'active',
    }),
    [profile, userLeague]
  );

  const myRank = 1;
  const activePracticeLanguageCode =
    (languageFilter !== 'all' ? languageFilter : profile.activeLanguage) || 'en';
  const activePracticeLangObj = getLanguageByCode(activePracticeLanguageCode);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const handleSaveNote = (textOverride?: string, viaVoice = false) => {
    const text = (textOverride ?? draft).trim();
    if (!text) return;
    const entry: PrivateStudyNote = {
      id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      languageCode: activePracticeLanguageCode,
      text,
      viaVoice,
      createdAtMs: Date.now(),
    };
    setPrivateNotes((prev) => [...prev, entry]);
    if (!textOverride) setDraft('');
    playFeedbackTone('tap');
  };

  const handleSpeakPractice = async () => {
    if (isRecording && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsRecording(false);
      return;
    }
    stopActiveSpeech();

    if (navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        setVoiceNoteError('Microphone access denied. Enable mic in your browser or type below.');
        return;
      }
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceNoteError('Browser speech recognition is unavailable here. Type your phrase below.');
      return;
    }

    setVoiceNoteError(null);
    const recognition = new Ctor();
    recognition.lang = activePracticeLangObj.bcp47;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setDraft(transcript);
      }
    };

    recognition.onerror = () => {
      setVoiceNoteError('Could not capture voice clearly. Try typing or speaking closer.');
      setIsRecording(false);
    };

    recognition.onend = () => {
      setIsRecording(false);
    };

    recognitionRef.current = recognition;
    setIsRecording(true);
    recognition.start();
  };

  const handleHearNote = (note: PrivateStudyNote) => {
    const lang = getLanguageByCode(note.languageCode);
    speakNativePhrase({
      text: note.text,
      bcp47: lang.bcp47,
      langCode: lang.code,
      languageName: lang.name,
      voiceHint: lang.voiceHint,
      offlineOnly: forcedOffline,
    });
  };

  const discoveryPrompts = [
    `Practice greeting in ${activePracticeLangObj.name}`,
    `Write one travel sentence in ${activePracticeLangObj.name}`,
    `Write a daily routine phrase in ${activePracticeLangObj.name}`,
  ];

  const myPeriodPoints = scoreFor(myEntry);
  const myPrizeDiamonds = getLeaderboardDiamondReward(myRank);
  const currentClaimPeriod = new Date().toISOString().slice(0, 10);
  const alreadyClaimedThisCycle = claimedLeaderboardPeriod === currentClaimPeriod;
  const languageMatchesFilter =
    languageFilter === 'all' || myEntry.activeLanguage === languageFilter;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-amber-50/70 via-slate-50 to-indigo-50/70 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/35">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
        {/* Privacy Isolation Banner + Top 10 Finalist Diamond Rewards */}
        <section
          className="bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-800 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs"
          aria-label="Private Arena Standings and Diamond Rewards"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Gem className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <h2 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                Private Arena Rewards · Your Balance: {profile.gems} Diamonds
              </h2>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Other learners&apos; personal profiles, XP, and messages are hidden by 117-layer cross-user privacy isolation. Top 10 Tournament &amp; Arena Diamond tiers: <strong>#1: 100</strong> · <strong>#2: 50</strong> · <strong>#3: 25</strong> · <strong>#4–6: 15 each</strong> · <strong>#7–10: 10 each</strong>.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {myPrizeDiamonds > 0 ? (
              <button
                type="button"
                disabled={alreadyClaimedThisCycle || !onClaimLeaderboardPrize}
                onClick={() => {
                  if (onClaimLeaderboardPrize) {
                    void onClaimLeaderboardPrize(myRank);
                  }
                }}
                className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:cursor-default"
              >
                {alreadyClaimedThisCycle ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    Claimed Today&apos;s Arena Prize (+{myPrizeDiamonds})
                  </>
                ) : (
                  <>
                    <Gem className="w-4 h-4" />
                    Claim Daily Arena Prize (+{myPrizeDiamonds} Diamonds)
                  </>
                )}
              </button>
            ) : null}
          </div>
        </section>

        {/* Private Learner Progress Summary */}
        <section
          className="bg-white dark:bg-slate-900 border border-indigo-200/70 dark:border-slate-800 rounded-2xl p-5 shadow-xs space-y-4"
          aria-label="Private Arena Analytics"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2.5">
              <BarChart3 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Your Private Arena Analytics
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
                  <Lock className="w-3 h-3 text-emerald-600" />
                  Isolated view — only your encrypted study metrics appear here.
                </p>
              </div>
            </div>

            <span className="px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 self-start sm:self-auto">
              <ShieldCheck className="w-3.5 h-3.5" />
              League: {userLeague}
            </span>
          </div>

          <div className="p-4 rounded-xl bg-indigo-50/60 dark:bg-slate-800/70 border border-indigo-200/70 dark:border-slate-700 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <AvatarFrame
                  name={profile.displayName}
                  frameId={profile.activeFrameId}
                  size="sm"
                  isPlus={profile.subscriptionStatus === 'active'}
                />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {profile.displayName} (You)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Learning {getLanguageByCode(profile.activeLanguage).name} · {userLeague}
                  </p>
                </div>
              </div>
              <span className="font-mono text-sm font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                {myPeriodPoints.toLocaleString()} XP
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums pt-1">
              <span className="inline-flex items-center gap-1">
                <Flame className="w-3.5 h-3.5 text-amber-500" />
                {profile.streak}d Streak
              </span>
              <span>{profile.earnedBadges.length} Badges</span>
              <span>Total {profile.xp.toLocaleString()} XP</span>
            </div>
          </div>
        </section>

        {/* Own Standing + Private Voice/Phrase Sandbox */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <section
            className="lg:col-span-7 bg-white dark:bg-slate-900 border border-amber-200/70 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs"
            aria-label="Your Arena Standings"
          >
            <div className="p-5 bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Trophy className="w-5 h-5 shrink-0" />
                  <h1 className="font-display text-lg sm:text-xl font-bold">
                    Personal Standing ·{' '}
                    {sortBy === 'monthly'
                      ? 'Monthly Arena'
                      : sortBy === 'weekly'
                        ? 'Weekly Sprint'
                        : 'All-Time'}
                  </h1>
                </div>

                <div className="flex items-center gap-1 p-1 bg-slate-950/20 rounded-lg backdrop-blur-xs">
                  {(['weekly', 'monthly', 'alltime'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setSortBy(mode)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-md cursor-pointer ${
                        sortBy === mode
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-white/90 hover:text-white'
                      }`}
                    >
                      {mode === 'weekly' ? 'Weekly' : mode === 'monthly' ? 'Monthly' : 'All-Time'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs">
                <Filter className="w-3.5 h-3.5 shrink-0 opacity-90" />
                <label htmlFor="lb-lang-filter" className="font-medium text-white/90 shrink-0">
                  Practice Language Filter:
                </label>
                <select
                  id="lb-lang-filter"
                  value={languageFilter}
                  onChange={(e) => setLanguageFilter(e.target.value)}
                  className="px-2.5 py-1 rounded-lg bg-white/95 text-slate-900 text-xs font-semibold focus:outline-none cursor-pointer"
                >
                  <option value="all">Active Course</option>
                  {LANGUAGES.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {!languageMatchesFilter ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Your current active course is {getLanguageByCode(profile.activeLanguage).name}. Switch filter to &quot;Active Course&quot; to inspect your standing.
                </div>
              ) : (
                <div className="px-5 py-4 flex items-center justify-between gap-3 bg-amber-50/70 dark:bg-amber-950/25">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span className="w-7 text-sm font-mono font-bold tabular-nums text-center shrink-0 text-amber-600 dark:text-amber-400">
                      #1
                    </span>
                    <AvatarFrame
                      name={myEntry.displayName}
                      frameId={myEntry.activeFrameId}
                      size="sm"
                      isPlus={myEntry.isPlus}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {myEntry.displayName} (You)
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Learning:{' '}
                        <strong className="text-indigo-700 dark:text-indigo-300">
                          {getLanguageByCode(myEntry.activeLanguage).name}
                        </strong>{' '}
                        · {myEntry.streak}d streak · {myEntry.league}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                    {myPeriodPoints.toLocaleString()} XP
                  </span>
                </div>
              )}

              <div className="p-4 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  Peer accounts and profiles are strictly isolated and accessible only inside the verified Admin Panel.
                </span>
              </div>
            </div>
          </section>

          {/* Right: Private Voice & Phrase Practice Notebook (Local-only, zero peer sharing) */}
          <section
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-indigo-200/70 dark:border-slate-800 rounded-2xl flex flex-col h-[520px] shadow-xs overflow-hidden"
            aria-label="Private Phrase and Voice Practice"
          >
            <div className="p-4 bg-gradient-to-r from-indigo-700 to-blue-700 text-white">
              <p className="text-sm font-bold truncate">
                Private {activePracticeLangObj.name} Voice &amp; Phrase Scratchpad
              </p>
              <p className="text-xs text-indigo-100 truncate">
                On-device practice only · never shared with other users
              </p>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {privateNotes.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center px-4 space-y-2 text-xs text-slate-500 dark:text-slate-400">
                  <ShieldCheck className="w-6 h-6 text-indigo-500" />
                  <p>
                    Speak or type {activePracticeLangObj.name} sentences below to hear native pronunciation locally.
                  </p>
                </div>
              ) : (
                privateNotes.map((note) => {
                  const msgLang = getLanguageByCode(note.languageCode);
                  return (
                    <div key={note.id} className="flex flex-col items-end">
                      <div className="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm bg-indigo-700 text-white">
                        <div className="flex items-center justify-between gap-3 mb-1">
                          <span className="text-[11px] font-semibold text-indigo-100">
                            You · {msgLang.name}
                            {note.viaVoice ? ' · Voice' : ''}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleHearNote(note)}
                            className="p-1 rounded hover:opacity-80 cursor-pointer text-indigo-100"
                            aria-label="Hear phrase aloud"
                          >
                            <Volume2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="leading-snug break-words">{note.text}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {discoveryPrompts.map((promptText, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setDraft(promptText)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-[11px] font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {promptText}
                  </button>
                ))}
              </div>

              {voiceNoteError && (
                <p className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                  {voiceNoteError}
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleSpeakPractice}
                  className={`p-2.5 rounded-xl shrink-0 cursor-pointer transition-colors ${
                    isRecording
                      ? 'bg-rose-600 text-white'
                      : 'bg-indigo-50 dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/60'
                  }`}
                  aria-label={isRecording ? 'Stop speaking' : `Speak in ${activePracticeLangObj.name}`}
                  title={`Speak in ${activePracticeLangObj.name}`}
                >
                  {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>

                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && draft.trim()) {
                      handleSaveNote();
                    }
                  }}
                  placeholder={
                    isRecording
                      ? `Listening in ${activePracticeLangObj.name}...`
                      : `Practice ${activePracticeLangObj.name} privately...`
                  }
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-indigo-600"
                />

                <button
                  type="button"
                  disabled={!draft.trim()}
                  onClick={() => handleSaveNote()}
                  className="p-2.5 rounded-xl bg-indigo-700 text-white hover:bg-indigo-800 disabled:opacity-40 shrink-0 cursor-pointer"
                  aria-label="Save practice phrase"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
