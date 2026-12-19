import React, { useState } from 'react';
import {
  ArrowLeftRight,
  Award,
  Check,
  Copy,
  Crown,
  Download,
  Flame,
  KeyRound,
  LogOut,
  Mail,
  MessageSquarePlus,
  Moon,
  Receipt,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { AVATAR_FRAMES, BADGE_DEFINITIONS, formatCurrencyAmount } from '../data/gamification';
import { getLanguageByCode } from '../data/languages';
import {
  apiFetch,
  changeAccountPassword,
  fetchLearnerMe,
  getLearnerAuthSnapshot,
  loginWithUidPassword,
  logoutLearnerSession,
  recoverAccountWithCode,
  setAccountPassword,
  type LearnerSessionState,
} from '../lib/learnerAuth';
import type { LanguageProgressData, PurchaseReceipt, UserProfile } from '../types/piryas';
import { AvatarFrame } from './AvatarFrame';

interface ProfileHubProps {
  profile: UserProfile;
  progressMap: Record<string, LanguageProgressData>;
  darkMode: boolean;
  receipts: PurchaseReceipt[];
  onSignOut: () => void;
  onUpdateDisplayName: (name: string) => void;
  onUpdateDailyGoal: (goal: number) => void;
  onSelectFrame: (frameId: string) => void;
  onToggleTheme: () => void;
  onOpenPlusModal: () => void;
  onOpenAuthModal: () => void;
  onOpenKnownLanguageModal: () => void;
  onSwapLanguages: () => void;
}

const DAILY_GOALS = [30, 50, 100, 150];

export const ProfileHub: React.FC<ProfileHubProps> = ({
  profile,
  progressMap,
  darkMode,
  receipts,
  onSignOut,
  onUpdateDisplayName,
  onUpdateDailyGoal,
  onSelectFrame,
  onToggleTheme,
  onOpenPlusModal,
  onOpenAuthModal,
  onOpenKnownLanguageModal,
  onSwapLanguages,
}) => {
  const [nameInput, setNameInput] = useState(profile.displayName);
  const [exportingFormat, setExportingFormat] = useState<'pdf' | 'csv' | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);
  const [reportCategory, setReportCategory] = useState<'bug' | 'payment' | 'content' | 'abuse' | 'suggestion'>('suggestion');
  const [reportSummary, setReportSummary] = useState('');
  const [reportStatusMsg, setReportStatusMsg] = useState<string | null>(null);
  const [submittingReport, setSubmittingReport] = useState(false);

  // Zero-PII Anonymous UUID + Argon2id Password & Recovery state
  const [authSnap, setAuthSnap] = useState<LearnerSessionState>(() => getLearnerAuthSnapshot());
  const [authMode, setAuthMode] = useState<'manage' | 'signin' | 'recover'>('manage');
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [uidInput, setUidInput] = useState(profile.uid);
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [issuedRecoveryCodes, setIssuedRecoveryCodes] = useState<string[] | null>(null);
  const [acctMsg, setAcctMsg] = useState<string | null>(null);
  const [acctErr, setAcctErr] = useState<string | null>(null);
  const [acctBusy, setAcctBusy] = useState(false);
  const [copiedUid, setCopiedUid] = useState(false);

  const knownLang = getLanguageByCode(profile.knownLanguage || 'en');
  const targetLang = getLanguageByCode(profile.activeLanguage);

  const handleCopyUid = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(authSnap.uid || profile.uid);
      setCopiedUid(true);
      setTimeout(() => setCopiedUid(false), 1800);
    }
  };

  const handleSetOrChangePw = async (e: React.FormEvent) => {
    e.preventDefault();
    setAcctErr(null);
    setAcctMsg(null);
    setAcctBusy(true);
    try {
      if (authSnap.hasPassword) {
        const res = await changeAccountPassword(curPw, newPw);
        if (!res.ok) {
          setAcctErr(res.error || 'Failed to update password.');
        } else {
          setCurPw('');
          setNewPw('');
          setAuthSnap(getLearnerAuthSnapshot());
          setAcctMsg('Password rotated with Argon2id. Prior tokens invalidated.');
        }
      } else {
        const res = await setAccountPassword(newPw);
        if (!res.ok) {
          setAcctErr(res.error || 'Could not protect account with password.');
        } else {
          setNewPw('');
          setIssuedRecoveryCodes(res.recoveryCodes || null);
          setAuthSnap(getLearnerAuthSnapshot());
          setAcctMsg('Account password enabled with Argon2id! Save your 8 one-time recovery codes safely.');
        }
      }
    } finally {
      setAcctBusy(false);
    }
  };

  const handleUidPasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setAcctErr(null);
    setAcctMsg(null);
    setAcctBusy(true);
    try {
      const res = await loginWithUidPassword(uidInput, curPw);
      if (!res.ok) {
        setAcctErr(res.error || 'Sign-in failed.');
      } else {
        setCurPw('');
        setAuthSnap(res.session || getLearnerAuthSnapshot());
        setAuthMode('manage');
        setAcctMsg('Signed in with Anonymous Account ID + Argon2id password.');
      }
    } finally {
      setAcctBusy(false);
    }
  };

  const handleRecoverUidAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setAcctErr(null);
    setAcctMsg(null);
    setAcctBusy(true);
    try {
      const res = await recoverAccountWithCode(uidInput, recoveryCodeInput, newPw);
      if (!res.ok) {
        setAcctErr(res.error || 'Recovery failed.');
      } else {
        setRecoveryCodeInput('');
        setNewPw('');
        setAuthSnap(getLearnerAuthSnapshot());
        setAuthMode('manage');
        setAcctMsg(`Account recovered! ${res.remainingRecoveryCodes ?? 0} recovery codes remaining.`);
      }
    } finally {
      setAcctBusy(false);
    }
  };

  const handleRefreshMe = async () => {
    const latest = await fetchLearnerMe();
    if (latest) setAuthSnap(latest);
  };

  const handleDownloadCleanProgress = async (format: 'pdf' | 'csv') => {
    setExportingFormat(format);
    setExportNotice(null);

    const allMasteredCount = Object.values(progressMap).reduce(
      (sum, lp) => sum + (lp.masteredCards?.length || 0),
      0
    );
    const completedPathIds = Object.values(progressMap)
      .flatMap((lp) => lp.completedGrammar || [])
      .filter((id) => id.includes('-gp-'));
    const completedQuizIds = Object.values(progressMap)
      .flatMap((lp) => lp.completedGrammar || [])
      .filter((id) => !id.includes('-gp-'));

    const params = new URLSearchParams({
      uid: profile.uid,
      format,
      displayName: profile.displayName,
      activeLanguage: profile.activeLanguage,
      knownLanguage: profile.knownLanguage || 'hi',
      diamonds: String(profile.gems || 0),
      masteredCount: String(allMasteredCount),
      badges: profile.earnedBadges.join(','),
      completedPaths: completedPathIds.slice(0, 60).join(','),
      completedQuizzes: completedQuizIds.slice(0, 60).join(','),
    });

    try {
      const resp = await apiFetch(`/api/progress/export?${params.toString()}`, {
        method: 'GET',
      });
      if (resp.ok) {
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `piryas-learning-progress-${new Date().toISOString().slice(0, 10)}.${format}`;
        a.click();
        URL.revokeObjectURL(url);
        setExportNotice(`Clean ${format.toUpperCase()} learning report downloaded.`);
        return;
      }
    } catch {
      // Offline fallback below builds a sanitized CSV report cleanly from profile/progressMap only
    } finally {
      setExportingFormat(null);
    }

    const csvEscape = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows: Array<[string, string | number]> = [
      ['Report Title', 'PIRYAS Learning Progress Report'],
      ['Learner Name', profile.displayName],
      ['Known Language', profile.knownLanguage || 'hi'],
      ['Learning Language', profile.activeLanguage],
      ['Total XP', profile.xp],
      ['Streak (Days)', profile.streak],
      ['Diamonds', profile.gems],
      ['Mastered Vocabulary Count', allMasteredCount],
      ['Completed Guided Paths Count', completedPathIds.length],
      ['Completed Challenges Count', completedQuizIds.length],
      ['Earned Badges', profile.earnedBadges.join(' | ') || 'None yet'],
      ['Subscription Plan', `${profile.subscriptionPlan} (${profile.subscriptionStatus})`],
      ['Exported At', new Date().toISOString()],
    ];
    const csvContent = '\uFEFF' + rows.map((r) => `${csvEscape(r[0])},${csvEscape(r[1])}`).join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `piryas-learning-progress-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    setExportNotice(
      format === 'pdf'
        ? 'Offline mode: downloaded clean CSV learning summary instead of PDF.'
        : 'Downloaded clean CSV learning summary offline.'
    );
  };

  const handleSubmitAppReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reportSummary.trim().length < 5) return;
    setSubmittingReport(true);
    setReportStatusMsg(null);
    try {
      const resp = await apiFetch('/api/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: profile.uid,
          userName: profile.displayName,
          category: reportCategory,
          summary: reportSummary.trim(),
        }),
      });
      if (resp.ok) {
        setReportSummary('');
        setReportStatusMsg('Report submitted to PIRYAS team. Thank you!');
      } else {
        const d = (await resp.json()) as { error?: string };
        setReportStatusMsg(d.error || 'Could not submit report.');
      }
    } catch {
      setReportStatusMsg('Offline — submit report once connected.');
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nameInput.trim();
    if (!cleaned) return;
    onUpdateDisplayName(cleaned);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-indigo-50/70 via-slate-50 to-emerald-50/50 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/25">
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Top Profile Identity & Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-gradient-to-br from-white via-white to-indigo-50/50 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950/30 border border-indigo-200/70 dark:border-slate-800 rounded-xl p-6 sm:p-8 space-y-6 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <AvatarFrame
                name={profile.displayName}
                frameId={profile.activeFrameId}
                size="lg"
                isPlus={profile.subscriptionStatus === 'active'}
              />
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                  {profile.displayName}
                </h1>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {profile.email ? `Signed in with Gmail: ${profile.email} · Isolated Study Account` : 'Private Study Account · Cross-User Isolated'}
                </p>
                <p className="mt-1 text-xs font-medium text-blue-700 dark:text-blue-400">
                  {profile.subscriptionStatus === 'active'
                    ? `Ad-Free + AI Coach + ∞ Hints (${profile.subscriptionPlan === 'ad_free' ? '₹200 Starter' : profile.subscriptionPlan.toUpperCase()})`
                    : profile.unlimitedHints
                      ? 'Free Tier (Ad-Supported) · Unlimited Hints Pass Active (₹20)'
                      : `Free Learner Tier · ${profile.freeHintsRemaining ?? 10}/10 Free Hints Left`}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={onToggleTheme}
                className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                aria-label="Toggle light or dark mode"
                title="Switch Light / Dark theme"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                onClick={onSignOut}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                Lock Local Vault
              </button>
            </div>
          </div>

          <form onSubmit={handleSaveName} className="pt-5 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row gap-3">
            <div className="flex-1">
              <label htmlFor="profile-name-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Leaderboard Display Name
              </label>
              <input
                id="profile-name-input"
                type="text"
                maxLength={80}
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                className="w-full px-3.5 py-2 text-sm rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer"
              >
                {savedNotice ? 'Saved' : 'Update Name'}
              </button>
            </div>
          </form>

          {/* Known -> Learning Language Bridge Control */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Active Language Bridge
              </p>
              <p className="mt-0.5 text-sm font-bold text-slate-900 dark:text-white">
                {knownLang.name} ({knownLang.nativeName}) &rarr; {targetLang.name} ({targetLang.nativeName})
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onSwapLanguages}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                Reverse
              </button>
              <button
                type="button"
                onClick={onOpenKnownLanguageModal}
                className="px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 cursor-pointer"
              >
                Change Languages
              </button>
            </div>
          </div>

          {/* Daily XP Goal Control */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Daily XP Commitment
              </span>
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                Current: {profile.dailyGoal} XP/day
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {DAILY_GOALS.map((goal) => {
                const active = profile.dailyGoal === goal;
                return (
                  <button
                    key={goal}
                    onClick={() => onUpdateDailyGoal(goal)}
                    className={`py-2 px-3 rounded-lg border text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-700 border-blue-700 text-white'
                        : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-blue-500'
                    }`}
                  >
                    {goal} XP
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Subscription & Billing History */}
        <div className="lg:col-span-5 bg-gradient-to-br from-white via-white to-amber-50/50 dark:from-slate-900 dark:via-slate-900 dark:to-amber-950/20 border border-amber-200/70 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between space-y-5 shadow-sm">
          <div>
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Crown className="w-4 h-4 text-amber-500" />
                Membership & Receipts
              </h2>
            </div>
            <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              {profile.subscriptionStatus === 'active'
                ? 'Your Ad-Free benefits are active: zero Google ads, AI Communication Coach, Offline App Access across all 15 packs, Unlimited Hearts, and Obsidian Grandmaster frame.'
                : 'Start at just ₹200/mo for 100% Ad-Free learning + AI Communication Coach + Offline App Access + Unlimited Hearts.'}
            </p>

            {receipts.length > 0 && (
              <div className="mt-4 space-y-2.5">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Recent Payment Transactions
                </p>
                {receipts.slice(0, 3).map((rec) => (
                  <div
                    key={rec.transactionId}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Receipt className="w-4 h-4 text-blue-600 shrink-0" />
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white capitalize truncate">
                          {rec.kind === 'tournament' || rec.planId === 'tournament_entry'
                            ? 'Tournament Entry'
                            : rec.planId === 'ad_free'
                              ? 'No-Ads Starter'
                              : rec.planId === 'hints_20'
                                ? 'Unlimited Hints Pass'
                                : `Plus ${rec.planId}`}{' '}
                          · {rec.paymentMethod.toUpperCase()} · {rec.status}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500 truncate">
                          {rec.transactionId}
                        </p>
                      </div>
                    </div>
                    <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-white shrink-0">
                      {formatCurrencyAmount(rec.amountCents, rec.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <button
            onClick={onOpenPlusModal}
            className="w-full py-2.5 px-4 rounded-lg bg-indigo-700 text-white text-xs font-semibold hover:bg-indigo-800 transition-colors cursor-pointer"
          >
            {profile.subscriptionStatus === 'active' ? 'Manage Subscription Plan' : 'Go Ad-Free · Starting ₹200/mo'}
          </button>
        </div>
      </div>

      {/* Gmail Account Sync + Zero-PII Fallback, Argon2id Password & Recovery Codes */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 shadow-sm">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-600" />
              Account Identity &amp; Security (Gmail + Clerk + Argon2id)
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {profile.email
                ? `Verified Gmail linked (${profile.email}). Syncs across Web & Android with Argon2id security.`
                : 'Sign up or sign in with your Gmail address to sync progress across Desktop & Android, or keep using your local cryptographic UUID.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              {profile.email ? 'Switch / Manage Gmail' : 'Sign Up / In with Gmail'}
            </button>
            {(['manage', 'signin', 'recover'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setAuthMode(m);
                  setAcctErr(null);
                  setAcctMsg(null);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  authMode === m
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {m === 'manage' ? 'Password & Session' : m === 'signin' ? 'Sign In (ID + PW)' : 'Recover Account'}
              </button>
            ))}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="space-y-0.5 min-w-0">
            <span className="text-slate-500 dark:text-slate-400">Anonymous Account ID (CSPRNG UUID v4)</span>
            <p className="font-mono font-bold text-slate-900 dark:text-white truncate select-all">
              {authSnap.uid || profile.uid}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-semibold">
              <ShieldCheck className="w-3.5 h-3.5" />
              {authSnap.hasPassword ? 'Argon2id Protected' : 'Passwordless Anonymous'}
            </span>
            <button
              type="button"
              onClick={handleCopyUid}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold hover:bg-white dark:hover:bg-slate-900 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              {copiedUid ? 'Copied' : 'Copy ID'}
            </button>
          </div>
        </div>

        {acctMsg && (
          <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200">
            {acctMsg}
          </div>
        )}
        {acctErr && (
          <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300">
            {acctErr}
          </div>
        )}

        {authMode === 'manage' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <form onSubmit={handleSetOrChangePw} className="lg:col-span-7 space-y-3">
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                {authSnap.hasPassword
                  ? 'Change Argon2id Password (verifies current password & invalidates old tokens)'
                  : 'Protect Anonymous Account with Argon2id Password (12+ chars, upper/lower/number/symbol)'}
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                {authSnap.hasPassword && (
                  <input
                    type="password"
                    required
                    value={curPw}
                    onChange={(e) => setCurPw(e.target.value)}
                    placeholder="Current password"
                    className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                  />
                )}
                <input
                  type="password"
                  required
                  minLength={12}
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  placeholder="New strong password (12+ chars)"
                  className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
                />
                <button
                  type="submit"
                  disabled={acctBusy}
                  className="px-4 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50"
                >
                  {acctBusy ? 'Saving...' : authSnap.hasPassword ? 'Update Password' : 'Enable Password'}
                </button>
              </div>
            </form>

            <div className="lg:col-span-5 flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleRefreshMe()}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Verify Session
              </button>
              <button
                type="button"
                onClick={() => void logoutLearnerSession(false).then(() => setAuthSnap(getLearnerAuthSnapshot()))}
                className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Sign Out Session
              </button>
              <button
                type="button"
                onClick={() => void logoutLearnerSession(true).then(() => setAuthSnap(getLearnerAuthSnapshot()))}
                className="px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
              >
                Log Out All Devices
              </button>
            </div>
          </div>
        )}

        {authMode === 'signin' && (
          <form onSubmit={handleUidPasswordSignIn} className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              required
              value={uidInput}
              onChange={(e) => setUidInput(e.target.value)}
              placeholder="Account UUID"
              className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-xs"
            />
            <input
              type="password"
              required
              value={curPw}
              onChange={(e) => setCurPw(e.target.value)}
              placeholder="Password"
              className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <button
              type="submit"
              disabled={acctBusy}
              className="px-4 py-2 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold cursor-pointer"
            >
              {acctBusy ? 'Signing In...' : 'Sign In'}
            </button>
          </form>
        )}

        {authMode === 'recover' && (
          <form onSubmit={handleRecoverUidAccount} className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="text"
              required
              value={uidInput}
              onChange={(e) => setUidInput(e.target.value)}
              placeholder="Account UUID"
              className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-xs"
            />
            <input
              type="text"
              required
              value={recoveryCodeInput}
              onChange={(e) => setRecoveryCodeInput(e.target.value)}
              placeholder="One-time recovery code"
              className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-xs uppercase"
            />
            <input
              type="password"
              required
              minLength={12}
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              placeholder="New strong password (12+)"
              className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <button
              type="submit"
              disabled={acctBusy}
              className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
            >
              {acctBusy ? 'Recovering...' : 'Recover & Reset PW'}
            </button>
          </form>
        )}

        {issuedRecoveryCodes && issuedRecoveryCodes.length > 0 && (
          <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 space-y-2">
            <p className="text-xs font-bold text-amber-950 dark:text-amber-100">
              One-Time Recovery Codes (Stored hashed with Argon2id — save these offline, shown once!):
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs">
              {issuedRecoveryCodes.map((rc) => (
                <span
                  key={rc}
                  className="px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-center font-bold"
                >
                  {rc}
                </span>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Collectible Avatar Frames */}
      <section className="space-y-4">
        <div>
          <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Avatar Frames
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Unlock frames by growing your XP, sustaining streaks, or upgrading to Plus. Equipped frames appear live on the global leaderboard.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {AVATAR_FRAMES.map((frame) => {
            const unlocked = profile.unlockedFrames.includes(frame.id);
            const equipped = profile.activeFrameId === frame.id;
            return (
              <div
                key={frame.id}
                className={`bg-white dark:bg-slate-900 rounded-xl p-5 border flex items-center justify-between gap-4 ${
                  equipped
                    ? 'border-blue-600 dark:border-blue-500'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex items-center gap-4 min-w-0">
                  <AvatarFrame
                    name={profile.displayName}
                    frameId={frame.id}
                    size="md"
                    isPlus={frame.plusOnly}
                  />
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {frame.name}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {frame.unlockRequirement}
                    </p>
                  </div>
                </div>

                {unlocked ? (
                  <button
                    onClick={() => onSelectFrame(frame.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold shrink-0 cursor-pointer ${
                      equipped
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90'
                    }`}
                  >
                    {equipped ? 'Equipped' : 'Equip'}
                  </button>
                ) : frame.plusOnly ? (
                  <button
                    onClick={onOpenPlusModal}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-blue-500 shrink-0 cursor-pointer"
                  >
                    Unlock Plus
                  </button>
                ) : (
                  <span className="text-xs text-slate-400 shrink-0">Locked</span>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Achievement Badges */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              Achievement Badges
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Earned {profile.earnedBadges.length} of {BADGE_DEFINITIONS.length} milestone badges.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {BADGE_DEFINITIONS.map((badge) => {
            const earned = profile.earnedBadges.includes(badge.id);
            return (
              <div
                key={badge.id}
                className={`rounded-xl p-5 border flex flex-col justify-between ${
                  earned
                    ? 'bg-white dark:bg-slate-900 border-emerald-500/60'
                    : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 opacity-75'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {badge.category}
                    </span>
                    {earned ? (
                      <Check className="w-4 h-4 text-emerald-600" />
                    ) : badge.category === 'Streak' ? (
                      <Flame className="w-4 h-4 text-slate-400" />
                    ) : (
                      <Award className="w-4 h-4 text-slate-400" />
                    )}
                  </div>
                  <h3 className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                    {badge.title}
                  </h3>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {badge.description}
                  </p>
                </div>
                <p className="mt-4 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  {earned ? 'Unlocked' : 'In Progress'}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Personal Backup Download & App Report Submission */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Download className="w-4 h-4 text-blue-600" />
            Download Progress Report
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Export a clean learning summary with your XP, streak, diamonds, mastered vocabulary count, earned badges, and completed guided paths.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => void handleDownloadCleanProgress('pdf')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {exportingFormat === 'pdf' ? 'Preparing PDF...' : 'Download Progress (PDF)'}
            </button>
            <button
              type="button"
              disabled={exportingFormat !== null}
              onClick={() => void handleDownloadCleanProgress('csv')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {exportingFormat === 'csv' ? 'Preparing CSV...' : 'Download Progress (CSV)'}
            </button>
          </div>
          {exportNotice && (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{exportNotice}</p>
          )}
        </div>

        <form
          onSubmit={handleSubmitAppReport}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3"
        >
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <MessageSquarePlus className="w-4 h-4 text-indigo-600" />
            Report an Issue or Suggestion
          </h2>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={reportCategory}
              onChange={(e) => setReportCategory(e.target.value as typeof reportCategory)}
              className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
            >
              <option value="suggestion">Suggestion</option>
              <option value="content">Language / Word Issue</option>
              <option value="bug">App Bug</option>
              <option value="payment">Payment Help</option>
              <option value="abuse">Safety Report</option>
            </select>
            <input
              type="text"
              required
              minLength={5}
              maxLength={500}
              value={reportSummary}
              onChange={(e) => setReportSummary(e.target.value)}
              placeholder="Describe how we can improve PIRYAS..."
              className="flex-1 px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs"
            />
            <button
              type="submit"
              disabled={submittingReport}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer shrink-0"
            >
              {submittingReport ? 'Sending...' : 'Send Report'}
            </button>
          </div>
          {reportStatusMsg && (
            <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{reportStatusMsg}</p>
          )}
        </form>
      </section>
    </div>
    </div>
  );
};
