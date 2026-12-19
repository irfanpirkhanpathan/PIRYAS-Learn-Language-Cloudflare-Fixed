import React, { useState } from 'react';
import { Flame, Lock, ShieldCheck, Trophy } from 'lucide-react';
import { computeLeague } from '../data/gamification';
import { LANGUAGES } from '../data/languages';
import type { UserProfile } from '../types/piryas';
import { AvatarFrame } from './AvatarFrame';

interface LeaderboardSocialProps {
  profile: UserProfile;
}

const LEAGUE_TIERS = [
  { name: 'Bronze', threshold: '0+ Weekly XP' },
  { name: 'Silver', threshold: '150+ Weekly XP' },
  { name: 'Gold', threshold: '400+ Weekly XP' },
  { name: 'Sapphire', threshold: '800+ Weekly XP' },
  { name: 'Obsidian', threshold: '1,500+ Weekly XP' },
];

export const LeaderboardSocial: React.FC<LeaderboardSocialProps> = ({ profile }) => {
  const [sortBy, setSortBy] = useState<'weekly' | 'alltime'>('weekly');
  const userLeague = computeLeague(profile.weeklyXp);
  const langObj = LANGUAGES.find((l) => l.code === profile.activeLanguage);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Private Division Standing · {userLeague} Division
          </p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Your Private League Progress
          </h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
            Cross-user data isolation is active: only your own encrypted XP, league tier, and streak milestones are displayed here.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6 shrink-0">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Weekly XP</p>
            <p className="font-display text-2xl font-bold tabular-nums text-blue-700 dark:text-blue-400">
              {profile.weeklyXp.toLocaleString()}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">All-Time XP</p>
            <p className="font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
              {profile.xp.toLocaleString()}
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {LEAGUE_TIERS.map((tier) => {
          const isCurrent = tier.name === userLeague;
          return (
            <div
              key={tier.name}
              className={`rounded-xl p-4 border ${
                isCurrent
                  ? 'bg-blue-50/70 dark:bg-blue-950/40 border-blue-600 dark:border-blue-500'
                  : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {tier.name}
                </span>
                {isCurrent && <Trophy className="w-4 h-4 text-blue-700 dark:text-blue-400" />}
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {tier.threshold}
              </p>
            </div>
          );
        })}
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Isolated Learner Record
          </h2>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              onClick={() => setSortBy('weekly')}
              className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                sortBy === 'weekly'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Weekly Sprint
            </button>
            <button
              onClick={() => setSortBy('alltime')}
              className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer ${
                sortBy === 'alltime'
                  ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              All-Time XP
            </button>
          </div>
        </div>

        <div className="px-5 py-4 flex items-center justify-between gap-4 bg-blue-50/50 dark:bg-blue-950/20">
          <div className="flex items-center gap-4 min-w-0">
            <AvatarFrame
              name={profile.displayName}
              frameId={profile.activeFrameId}
              size="sm"
              isPlus={profile.subscriptionStatus === 'active'}
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                {profile.displayName} (You)
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {langObj?.name || profile.activeLanguage} · {userLeague} · {profile.earnedBadges.length} badges
              </p>
            </div>
          </div>

          <div className="flex items-center gap-5 shrink-0 text-right">
            <div className="hidden sm:flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
              <Flame className="w-3.5 h-3.5 text-amber-500" />
              {profile.streak}d
            </div>
            <span className="font-mono text-sm font-bold text-slate-900 dark:text-white tabular-nums">
              {(sortBy === 'weekly' ? profile.weeklyXp : profile.xp).toLocaleString()} XP
            </span>
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-emerald-600" />
          <span>Peer accounts are hidden to guarantee strict zero-leak user isolation.</span>
        </div>
      </div>
    </div>
  );
};
