import React, { useState } from 'react';
import { Flame, Mail, Menu, Sparkles, X } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { NavTab } from '../types/piryas';

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  isPlusActive: boolean;
  isAdminAuthorized?: boolean;
  userEmail?: string;
  streak: number;
  dailyGoalReached: boolean;
  celebrateStreakKey: number;
  onOpenPlusModal: () => void;
  onOpenAuthModal: () => void;
}

const PUBLIC_NAV_ITEMS: { id: NavTab; label: string; highlight?: boolean }[] = [
  { id: 'path', label: 'Guided Path' },
  { id: 'coach', label: 'Piryas AI Coach', highlight: true },
  { id: 'challenges', label: 'Challenges' },
  { id: 'tournament', label: 'Tournament' },
  { id: 'languages', label: 'Languages' },
  { id: 'leaderboard', label: 'Leaderboard' },
  { id: 'refer', label: 'Refer' },
  { id: 'subscription', label: 'Plans' },
  { id: 'profile', label: 'Profile' },
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  isPlusActive,
  isAdminAuthorized = false,
  userEmail,
  streak,
  dailyGoalReached,
  celebrateStreakKey,
  onOpenPlusModal,
  onOpenAuthModal,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const shouldReduceMotion = useReducedMotion();
  const navItems = isAdminAuthorized
    ? [...PUBLIC_NAV_ITEMS, { id: 'admin' as NavTab, label: 'Admin' }]
    : PUBLIC_NAV_ITEMS;

  const shortGmailHandle = userEmail ? userEmail.split('@')[0] : '';

  return (
    <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-950/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 lg:gap-6">
        {/* Zone 1: Single-element brand wordmark */}
        <button
          onClick={() => onSelectTab('path')}
          className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 rounded"
        >
          PIRYAS
        </button>

        {/* Zone 2: Clean single-line text nav links with highlighted Piryas AI Coach */}
        <nav className="hidden lg:flex flex-1 min-w-0 items-center justify-center gap-2.5 xl:gap-4 overflow-x-auto no-scrollbar" aria-label="Primary navigation">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            if (item.highlight) {
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectTab(item.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 xl:px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-violet-600 ${
                    isActive
                      ? 'bg-gradient-to-r from-indigo-600 via-violet-600 to-fuchsia-600 text-white shadow-sm'
                      : 'bg-gradient-to-r from-indigo-50 via-violet-50 to-fuchsia-50 dark:from-indigo-950/70 dark:via-violet-950/70 dark:to-fuchsia-950/70 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-700/70 hover:border-violet-500'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500 dark:text-amber-300 shrink-0" />
                  {item.label}
                </button>
              );
            }
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`relative py-1 text-xs xl:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 rounded ${
                  isActive
                    ? 'text-blue-700 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {item.label}
                {isActive && (
                  <span className="absolute inset-x-0 -bottom-[19px] h-0.5 bg-blue-700 dark:bg-blue-400" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Celebratory Streak Animation + Account + Primary Action */}
        <div className="relative flex items-center gap-2.5 shrink-0">
          <AnimatePresence>
            {celebrateStreakKey > 0 && (
              <motion.div
                key={`streak-burst-${celebrateStreakKey}`}
                initial={
                  shouldReduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, scale: 0.72, y: -6 }
                }
                animate={
                  shouldReduceMotion
                    ? { opacity: 1 }
                    : { opacity: 1, scale: [0.85, 1.08, 1], y: 0 }
                }
                exit={
                  shouldReduceMotion
                    ? { opacity: 0 }
                    : { opacity: 0, scale: 0.9, y: -4 }
                }
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                role="status"
                aria-live="polite"
                className="relative flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500 text-white text-xs font-bold shadow-md whitespace-nowrap shrink-0"
              >
                <motion.span
                  animate={
                    shouldReduceMotion
                      ? undefined
                      : { rotate: [0, -14, 14, -8, 0], scale: [1, 1.25, 1] }
                  }
                  transition={{ duration: 0.8, repeat: 2, ease: 'easeInOut' }}
                  className="inline-flex"
                >
                  <Flame className="w-3.5 h-3.5 fill-current" />
                </motion.span>
                <span className="tabular-nums">{streak}d Streak Milestone!</span>
                <motion.span
                  animate={
                    shouldReduceMotion
                      ? undefined
                      : { opacity: [0.6, 1, 0.6], scale: [0.9, 1.2, 0.9] }
                  }
                  transition={{ duration: 0.9, repeat: 2 }}
                  className="inline-flex"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </motion.span>
              </motion.div>
            )}
          </AnimatePresence>

          {celebrateStreakKey === 0 && dailyGoalReached && (
            <span
              className="hidden sm:inline-flex items-center gap-1 text-xs font-bold text-amber-600 dark:text-amber-400 tabular-nums whitespace-nowrap shrink-0"
              title="Daily streak milestone completed"
            >
              <Flame className="w-4 h-4 fill-current" />
              {streak}d
            </span>
          )}

          <button
            type="button"
            onClick={onOpenAuthModal}
            title={userEmail || 'Sign Up / Sign In with Gmail'}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Mail className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="max-w-[96px] truncate">
              {shortGmailHandle ? shortGmailHandle : 'Gmail Sign In'}
            </span>
          </button>

          <button
            onClick={onOpenPlusModal}
            className={`px-3 sm:px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600 ${
              isPlusActive
                ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                : 'bg-blue-700 text-white hover:bg-blue-800'
            }`}
          >
            {isPlusActive ? 'Ad-Free Active' : 'No Ads ₹200'}
          </button>

          <button
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="lg:hidden p-2 rounded-lg text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            aria-label="Toggle navigation menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-4 py-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            {navItems.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    onSelectTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-3 py-2 text-sm font-medium rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                    item.highlight
                      ? 'bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-bold'
                      : isActive
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onOpenAuthModal();
                setMobileMenuOpen(false);
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5 text-blue-600" />
              {shortGmailHandle || 'Gmail Sign In'}
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
