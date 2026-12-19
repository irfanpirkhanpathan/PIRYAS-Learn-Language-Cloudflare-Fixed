import React, { useState } from 'react';
import { Gift, ShieldCheck, Target } from 'lucide-react';
import { LANGUAGES } from '../data/languages';
import type { UserProfile } from '../types/piryas';
import { ReferEarnCard } from './ReferEarnCard';

interface ReferHubProps {
  profile: UserProfile;
  onRedeemReferral: (code: string) => { ok: boolean; message: string };
  onOpenPlusModal: () => void;
}

export const ReferHub: React.FC<ReferHubProps> = ({
  profile,
  onRedeemReferral,
  onOpenPlusModal,
}) => {
  const [sprintLang, setSprintLang] = useState(profile.activeLanguage);
  const [sprintTargetXp, setSprintTargetXp] = useState(100);
  const [activeSprint, setActiveSprint] = useState<{
    lang: string;
    targetXp: number;
    baselineXp: number;
  } | null>(null);

  const earnedSinceStart = activeSprint ? Math.max(0, profile.xp - activeSprint.baselineXp) : 0;
  const sprintPct = activeSprint
    ? Math.min(100, Math.round((earnedSinceStart / Math.max(1, activeSprint.targetXp)) * 100))
    : 0;

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-emerald-50/75 via-slate-50 to-amber-50/65 dark:from-slate-950 dark:via-emerald-950/20 dark:to-slate-950">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
        <div>
          <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
            <Gift className="w-4 h-4" />
            Refer &amp; Earn + Personal XP Sprint Goals
          </p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Invite Friends &amp; Track Personal XP Sprints
          </h1>
        </div>

        <ReferEarnCard
          profile={profile}
          onRedeemReferral={onRedeemReferral}
          onOpenPlusModal={onOpenPlusModal}
        />

        <div className="pt-4 border-t border-emerald-200/70 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 bg-gradient-to-br from-white to-emerald-50/60 dark:from-slate-900 dark:to-emerald-950/25 border border-emerald-200/80 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-sm">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Target className="w-4 h-4 text-blue-600" />
              Start a Private XP Sprint Goal
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Set a solo sprint target in your chosen language. Other learners cannot view your progress or identity.
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Language
                </label>
                <select
                  value={sprintLang}
                  onChange={(e) => setSprintLang(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Target Sprint
                </label>
                <select
                  value={sprintTargetXp}
                  onChange={(e) => setSprintTargetXp(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-medium rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                >
                  <option value={50}>50 XP Quick Sprint</option>
                  <option value={100}>100 XP Classic Sprint</option>
                  <option value={250}>250 XP Marathon</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                setActiveSprint({
                  lang: sprintLang,
                  targetXp: sprintTargetXp,
                  baselineXp: profile.xp,
                })
              }
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
            >
              Start Personal Sprint
            </button>
          </div>

          <div className="lg:col-span-7 bg-gradient-to-br from-white to-amber-50/60 dark:from-slate-900 dark:to-amber-950/20 border border-amber-200/80 dark:border-slate-800 rounded-xl p-6 space-y-4 shadow-sm">
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              Private Sprint Progress (Cross-User Isolated)
            </h3>

            {!activeSprint ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                No personal sprint active yet. Start a sprint on the left to track your own XP milestone privately.
              </p>
            ) : (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-slate-900 dark:text-white">
                    {LANGUAGES.find((l) => l.code === activeSprint.lang)?.name || activeSprint.lang} ·{' '}
                    {activeSprint.targetXp} XP Goal
                  </span>
                  <span className="font-mono text-emerald-700 dark:text-emerald-300">
                    {earnedSinceStart} / {activeSprint.targetXp} XP ({sprintPct}%)
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all"
                    style={{ width: `${Math.max(4, sprintPct)}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
