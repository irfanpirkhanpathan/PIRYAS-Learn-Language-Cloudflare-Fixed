import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Crown,
  Heart,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { SUBSCRIPTION_PLANS, formatCurrencyAmount } from '../data/gamification';
import {
  isAndroidNativeApp,
  queryNativePlayPurchasesToRestore,
} from '../lib/googlePlayBilling';
import { apiFetch } from '../lib/learnerAuth';
import type {
  AdminPlanOverride,
  FreePlanConfig,
  PaymentStatus,
  PurchaseReceipt,
  UserProfile,
} from '../types/piryas';
import type { PaidPlanChoice } from './PaymentGatewayModal';

interface SubscriptionHubProps {
  profile: UserProfile;
  receipts: PurchaseReceipt[];
  planOverrides?: AdminPlanOverride[];
  freePlanConfig?: FreePlanConfig;
  onOpenPlusModal: (planId?: PaidPlanChoice) => void;
  onGoOfflinePacks: () => void;
  onGoAICoach: () => void;
  onBackToApp?: () => void;
  onSubscriptionChanged?: () => void;
}

const STATUS_META: Record<PaymentStatus, { label: string; badgeClass: string; Icon: React.ComponentType<{ className?: string }> }> = {
  created: {
    label: 'Created',
    badgeClass: 'text-slate-600 dark:text-slate-400',
    Icon: Clock,
  },
  pending: {
    label: 'Pending',
    badgeClass: 'text-amber-700 dark:text-amber-300',
    Icon: Clock,
  },
  paid: {
    label: 'Paid',
    badgeClass: 'text-emerald-700 dark:text-emerald-300',
    Icon: CheckCircle2,
  },
  succeeded: {
    label: 'Succeeded',
    badgeClass: 'text-emerald-700 dark:text-emerald-300',
    Icon: CheckCircle2,
  },
  failed: {
    label: 'Failed',
    badgeClass: 'text-rose-700 dark:text-rose-300',
    Icon: XCircle,
  },
  cancelled: {
    label: 'Cancelled',
    badgeClass: 'text-slate-600 dark:text-slate-400',
    Icon: AlertCircle,
  },
  refunded: {
    label: 'Refunded',
    badgeClass: 'text-indigo-700 dark:text-indigo-300',
    Icon: RotateCcw,
  },
  expired: {
    label: 'Expired',
    badgeClass: 'text-amber-800 dark:text-amber-400',
    Icon: Clock,
  },
};

export const SubscriptionHub: React.FC<SubscriptionHubProps> = ({
  profile,
  receipts,
  planOverrides,
  freePlanConfig,
  onOpenPlusModal,
  onGoOfflinePacks,
  onGoAICoach,
  onBackToApp,
  onSubscriptionChanged,
}) => {
  const [imgError, setImgError] = useState(false);
  const [serverHistory, setServerHistory] = useState<PurchaseReceipt[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [restoringPlay, setRestoringPlay] = useState(false);
  const [cancellingSub, setCancellingSub] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [subNotice, setSubNotice] = useState<string | null>(null);

  const isPlus = profile.subscriptionStatus === 'active';
  const resolvedPlans = useMemo(
    () =>
      SUBSCRIPTION_PLANS.map((base) => {
        const ov = planOverrides?.find((o) => o.id === base.id);
        if (!ov) return base;
        return {
          ...base,
          name: ov.name || base.name,
          cents: ov.baseCents,
          priceDisplay: formatCurrencyAmount(ov.baseCents, 'INR'),
          intervalLabel: ov.intervalLabel || base.intervalLabel,
          badge: ov.badge ?? base.badge,
          features: ov.features && ov.features.length > 0 ? ov.features : base.features,
          durationDays: ov.durationDays !== undefined ? ov.durationDays : base.durationDays,
          active: ov.active !== undefined ? ov.active : base.active,
        };
      }).filter((p) => p.active !== false),
    [planOverrides]
  );

  const loadHistory = async () => {
    if (!profile.uid) return;
    setHistoryLoading(true);
    try {
      const resp = await apiFetch(`/api/payments/history?uid=${encodeURIComponent(profile.uid)}`);
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        transactions?: Array<PurchaseReceipt & { failureReason?: string; refundReason?: string }>;
      };
      if (Array.isArray(data.transactions)) {
        setServerHistory(data.transactions);
      }
    } catch {
      // offline fallback uses local receipts
    } finally {
      setHistoryLoading(false);
    }
  };

  useEffect(() => {
    void loadHistory();
  }, [profile.uid, receipts.length]);

  const combinedHistory = useMemo(() => {
    const byId = new Map<string, PurchaseReceipt & { failureReason?: string; refundReason?: string }>();
    for (const r of receipts) {
      byId.set(r.transactionId, r);
    }
    for (const s of serverHistory) {
      const existing = byId.get(s.transactionId);
      byId.set(s.transactionId, {
        ...(existing || {}),
        ...s,
        signature: existing?.signature || s.signature,
      });
    }
    return Array.from(byId.values()).sort((a, b) =>
      (b.createdAtIso || '').localeCompare(a.createdAtIso || '')
    );
  }, [receipts, serverHistory]);

  const latestActiveSub = useMemo(
    () =>
      combinedHistory.find(
        (t) =>
          (t.status === 'paid' || t.status === 'succeeded') &&
          t.kind !== 'tournament' &&
          t.planId !== 'hints_20' &&
          t.planId !== 'tournament_entry'
      ) || null,
    [combinedHistory]
  );

  const handleCancelRenewal = async () => {
    setCancellingSub(true);
    setSubNotice(null);
    try {
      const resp = await apiFetch('/api/payments/cancel-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: profile.uid }),
      });
      const data = (await resp.json()) as { error?: string; message?: string; renewalStatus?: string };
      if (!resp.ok) {
        setSubNotice(data.error || 'Could not cancel subscription renewal.');
        return;
      }
      setCancelConfirm(false);
      setSubNotice(
        data.message ||
          'Local renewal record cancelled. Manage active Play Store auto-renewal inside Google Play Subscriptions.'
      );
      await loadHistory();
      onSubscriptionChanged?.();
    } catch {
      setSubNotice('Network error updating renewal status.');
    } finally {
      setCancellingSub(false);
    }
  };

  const handleRestorePlayPurchases = async () => {
    setSubNotice(null);
    if (!isAndroidNativeApp()) {
      setSubNotice('Open PIRYAS inside the Google Play Android app to restore Play Store purchases.');
      return;
    }
    setRestoringPlay(true);
    try {
      const purchases = await queryNativePlayPurchasesToRestore();
      const resp = await apiFetch('/api/billing/google-play/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: profile.uid,
          purchases: purchases.map((p) => ({
            productId: p.productId,
            purchaseToken: p.purchaseToken,
            packageName: p.packageName,
          })),
        }),
      });
      const data = (await resp.json()) as { restoredProducts?: string[]; error?: string };
      if (!resp.ok) {
        setSubNotice(data.error || 'Could not restore Google Play purchases.');
        return;
      }
      await loadHistory();
      onSubscriptionChanged?.();
      setSubNotice(
        data.restoredProducts && data.restoredProducts.length > 0
          ? `Restored Google Play purchases: ${data.restoredProducts.join(', ')}`
          : 'No active Google Play purchases found to restore.'
      );
    } catch {
      setSubNotice('Network error restoring Google Play purchases.');
    } finally {
      setRestoringPlay(false);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)] bg-gradient-to-b from-blue-50/70 via-slate-50 to-indigo-50/60 dark:from-slate-950 dark:via-slate-950 dark:to-indigo-950/25">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 space-y-6 sm:space-y-8">
        {onBackToApp && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-4 py-3">
            <button
              type="button"
              onClick={onBackToApp}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to App
            </button>
            <button
              type="button"
              onClick={onBackToApp}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-200 dark:border-rose-800/70 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
            >
              <X className="w-4 h-4" />
              Cancel · Continue Free
            </button>
          </div>
        )}

        {/* Top Hero Split */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8 flex flex-col justify-between space-y-6">
            <div>
              <p className="text-xs font-semibold text-blue-700 dark:text-blue-400 flex items-center gap-1.5">
                <Crown className="w-4 h-4 text-amber-500" />
                {isPlus
                  ? `Active Plan · ${profile.subscriptionPlan === 'ad_free' ? 'NO-ADS STARTER (₹200)' : profile.subscriptionPlan.toUpperCase()}`
                  : 'PIRYAS Ad-Free & Plus Membership (INR ₹)'}
              </p>
              <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white text-balance">
                {isPlus
                  ? 'Ad-Free Learning, AI Coach & Offline Mode Active'
                  : 'Go Ad-Free for ₹200/mo — AI Coach & Offline Included'}
              </h1>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Every subscription plan — starting at just <strong>₹200/month</strong> — unlocks <strong>+1,000 Diamonds</strong> instantly, removes all Google AdSense ads, and unlocks the AI Communication Coach, Offline App Access across all 15 languages, and Unlimited Hearts.
              </p>

              {(isPlus || latestActiveSub) && (
                <div className="mt-4 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-wrap items-center gap-4 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200 font-semibold">
                    <Calendar className="w-3.5 h-3.5 text-blue-600" />
                    Started:{' '}
                    <span className="font-mono tabular-nums">
                      {latestActiveSub?.startsAtIso
                        ? new Date(latestActiveSub.startsAtIso).toLocaleDateString()
                        : 'Active'}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="text-slate-700 dark:text-slate-200 font-semibold">
                    Expires:{' '}
                    <span className="font-mono tabular-nums">
                      {profile.subscriptionPlan === 'lifetime'
                        ? 'Lifetime Access'
                        : latestActiveSub?.expiresAtIso || profile.subscriptionExpiresAtIso
                          ? new Date(
                              latestActiveSub?.expiresAtIso || profile.subscriptionExpiresAtIso!
                            ).toLocaleDateString()
                          : 'Monthly Cycle'}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="text-emerald-700 dark:text-emerald-400 font-semibold capitalize">
                    Renewal: {latestActiveSub?.renewalStatus || (isPlus ? 'active' : 'none')}
                  </span>
                </div>
              )}

              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-slate-800/70 border border-blue-200/70 dark:border-slate-700 flex items-start gap-3">
                  <Sparkles className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      AI Communication Coach + 1,000 Diamonds
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Included in ₹200 &amp; every plan. Plus +1,000 Diamonds unlocked immediately.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-emerald-50/60 dark:bg-slate-800/70 border border-emerald-200/70 dark:border-slate-700 flex items-start gap-3">
                  <WifiOff className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      Offline App & 15 Packs
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Download all 100 Guided Paths & 500 challenges to learn anywhere.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-rose-50/60 dark:bg-slate-800/70 border border-rose-200/70 dark:border-slate-700 flex items-start gap-3">
                  <Heart className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      Unlimited Hearts + Zero Ads
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Open Mystery Boxes instantly with no ads and unlimited retries.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl bg-amber-50/60 dark:bg-slate-800/70 border border-amber-200/70 dark:border-slate-700 flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      Google Play Billing &amp; Restore
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                      Play Store regional pricing, instant entitlement verification &amp; cross-device restore.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onOpenPlusModal('ad_free')}
                className="px-6 py-3 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isPlus ? 'Manage Subscription Plan' : 'Go Ad-Free Now (From ₹200)'}
              </button>
              {!profile.unlimitedHints && !isPlus && (
                <button
                  type="button"
                  onClick={() => onOpenPlusModal('hints_20')}
                  className="px-4 py-3 rounded-xl border border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-xs font-bold text-amber-900 dark:text-amber-200 hover:bg-amber-100 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Unlock Unlimited Hints (₹20)
                </button>
              )}
              {isPlus && (
                <>
                  <button
                    type="button"
                    onClick={onGoAICoach}
                    className="px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Open AI Coach
                  </button>
                  <button
                    type="button"
                    onClick={onGoOfflinePacks}
                    className="px-4 py-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Manage Offline Packs
                  </button>
                  {profile.subscriptionPlan !== 'lifetime' &&
                    (profile.renewalStatus || latestActiveSub?.renewalStatus) !== 'cancelled' && (
                      cancelConfirm ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={cancellingSub}
                            onClick={() => void handleCancelRenewal()}
                            className="px-3.5 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 cursor-pointer"
                          >
                            {cancellingSub ? 'Cancelling...' : 'Confirm Cancel Renewal'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setCancelConfirm(false)}
                            className="px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            Keep
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCancelConfirm(true)}
                          className="px-4 py-3 rounded-xl border border-rose-300 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Cancel Subscription
                        </button>
                      )
                    )}
                </>
              )}
            </div>
            {subNotice && (
              <p className="mt-3 text-xs font-medium text-indigo-700 dark:text-indigo-300">{subNotice}</p>
            )}
          </div>

          <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="relative h-full min-h-[260px] bg-slate-100 dark:bg-slate-800">
              {!imgError ? (
                <img
                  src="/src/assets/images/plus_membership_emblem_1795509266561.jpg"
                  alt="PIRYAS Plus Sapphire and Gold Medallion"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover"
                />
              ) : null}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/30 to-transparent" />
              <div className="absolute bottom-5 left-5 right-5 text-white">
                <p className="text-xs text-slate-200">
                  Verified Google Play Store Billing · Server API &amp; RTDN Sync
                </p>
                <p className="mt-1 font-display text-xl font-bold">
                  100% Ad-Free + AI Coach Starting at ₹200/mo
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Plan Comparison Cards (Free Tier + Admin-Configured Paid Plans in INR ₹) */}
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
          {(freePlanConfig?.active !== false) && (
            <div
              className={`bg-white dark:bg-slate-900 rounded-xl p-5 border flex flex-col justify-between space-y-5 ${
                !isPlus
                  ? 'border-emerald-600 ring-1 ring-emerald-600/20'
                  : 'border-slate-200 dark:border-slate-800'
              }`}
            >
              <div>
                <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                  {freePlanConfig?.badge || 'Always Free'}
                </p>
                <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                  {freePlanConfig?.name || 'Free Offline Starter'}
                </h2>
                <div className="mt-3 flex items-baseline gap-1.5">
                  <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                    ₹0
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">zero PII · forever</span>
                </div>
                <ul className="mt-3 space-y-1 text-xs text-slate-600 dark:text-slate-400">
                  {(freePlanConfig?.features?.length
                    ? freePlanConfig.features
                    : [
                        'All 15 Languages & 100 Guided Paths',
                        '5 Hearts + 10 Free Hints per cycle',
                        'Offline-first device storage & backups',
                      ]
                  ).map((feat) => (
                    <li key={feat}>• {feat}</li>
                  ))}
                </ul>
              </div>
              <div className="py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-center text-xs font-semibold text-slate-700 dark:text-slate-300">
                {!isPlus ? 'Current Active Plan' : 'Included Base Tier'}
              </div>
            </div>
          )}

          {resolvedPlans.map((plan) => {
            const isCurrent =
              (isPlus && profile.subscriptionPlan === plan.id) ||
              (plan.id === 'hints_20' && profile.unlimitedHints && !isPlus);
            return (
              <div
                key={plan.id}
                className={`bg-white dark:bg-slate-900 rounded-xl p-5 border flex flex-col justify-between space-y-5 ${
                  plan.id === 'ad_free' || isCurrent
                    ? 'border-blue-600 ring-1 ring-blue-600/20'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div>
                  <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    {plan.badge || 'Member Tier'}
                  </p>
                  <h2 className="mt-1 font-display text-lg font-bold text-slate-900 dark:text-white">
                    {plan.name}
                  </h2>
                  <div className="mt-3 flex items-baseline gap-1.5">
                    <span className="font-mono text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                      {plan.priceDisplay}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">{plan.intervalLabel}</span>
                  </div>
                  <p className="mt-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {plan.features[0] || ''}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenPlusModal(plan.id)}
                  className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-emerald-700 text-white'
                      : 'bg-blue-700 text-white hover:bg-blue-800'
                  }`}
                >
                  {isCurrent ? (
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" /> Current Active Plan
                    </span>
                  ) : (
                    `Choose ${plan.priceDisplay}`
                  )}
                </button>
              </div>
            );
          })}
        </section>

        {/* User Payment History & Server Verification */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Receipt className="w-4 h-4 text-blue-600" />
                User Billing History &amp; Receipts ({combinedHistory.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Live server ledger paired with signed receipts. Includes verified Google Play purchases and historical read-only Razorpay records.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleRestorePlayPurchases()}
                disabled={restoringPlay}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 cursor-pointer"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${restoringPlay ? 'animate-spin' : ''}`} />
                {restoringPlay ? 'Restoring...' : 'Restore Play Purchases'}
              </button>
              <button
                type="button"
                onClick={() => void loadHistory()}
                disabled={historyLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${historyLoading ? 'animate-spin' : ''}`} />
                Refresh History
              </button>
            </div>
          </div>

          {combinedHistory.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
              No payment transactions recorded for this account yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {combinedHistory.map((rec) => (
                <ReceiptRow key={rec.transactionId} receipt={rec} />
              ))}
            </div>
          )}
        </section>

        {/* Phase 9: Entitlement Trust Boundary Transparency */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h3 className="font-display text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            Subscription Entitlement Architecture (Local vs Server vs Admin)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <p className="font-bold text-slate-900 dark:text-white">
                1. Local Offline Entitlement Cache
              </p>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Stored in IndexedDB for seamless offline access. Client flags are treated as convenience cache only — never as authoritative proof of payment.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <p className="font-bold text-slate-900 dark:text-white">
                2. Server-Verified Play Subscription
              </p>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Verified by the Express backend (<code className="font-mono">/api/billing/google-play/verify</code>) using Google Play Developer API v3 and RTDN Pub/Sub notifications.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-1.5">
              <p className="font-bold text-slate-900 dark:text-white">
                3. Administrator-Granted Access
              </p>
              <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Enterprise/admin grants require Email OTP 2FA verification so client devices cannot self-grant premium access.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};

const ReceiptRow: React.FC<{
  receipt: PurchaseReceipt & { failureReason?: string; refundReason?: string };
}> = ({ receipt }) => {
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const stMeta = STATUS_META[receipt.status] || STATUS_META.pending;
  const StatusIcon = stMeta.Icon;

  const itemTitle =
    receipt.kind === 'tournament' || receipt.planId === 'tournament_entry'
      ? `Tournament Entry${receipt.roundId ? ` (${receipt.roundId})` : ''}`
      : receipt.planId === 'hints_20'
        ? 'Unlimited Hints Pass'
        : receipt.planId === 'ad_free'
          ? 'No-Ads Starter'
          : `Plus ${receipt.planId}`;

  const handleVerifyServer = async () => {
    setVerifying(true);
    try {
      const resp = await apiFetch('/api/entitlements/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transactionId: receipt.transactionId,
          uid: receipt.uid,
          planId: receipt.planId,
          amountCents: receipt.amountCents,
          receiptTimestamp: receipt.createdAtIso || '',
          signature: receipt.signature || '',
        }),
      });
      const data = (await resp.json()) as { verified?: boolean; source?: string; reason?: string };
      setVerifyMsg(
        data.verified
          ? 'Server Verified (HMAC Valid)'
          : `Local Cache Only (${data.reason || 'Unverified'})`
      );
    } catch {
      setVerifyMsg('Offline — cannot reach verification server.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-slate-900 dark:text-white capitalize">
              {itemTitle}
            </span>
            <span aria-hidden="true" className="text-slate-400">·</span>
            <span className={`inline-flex items-center gap-1 font-semibold ${stMeta.badgeClass}`}>
              <StatusIcon className="w-3.5 h-3.5" />
              {stMeta.label}
            </span>
            {(receipt.historicalReadOnly || receipt.provider === 'razorpay') && (
              <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-[10px] font-bold text-slate-700 dark:text-slate-200">
                Historical Razorpay (Read-Only)
              </span>
            )}
          </div>
          <p className="font-mono text-[11px] text-slate-500 truncate mt-0.5">
            {receipt.transactionId}
            {receipt.orderId ? ` · Play Order: ${receipt.orderId}` : ''}
            {receipt.razorpayOrderId ? ` · Legacy Order: ${receipt.razorpayOrderId}` : ''}
          </p>
          {(receipt.productId || receipt.razorpayPaymentId) && (
            <p className="font-mono text-[11px] text-slate-500 truncate">
              {receipt.productId ? `Product: ${receipt.productId}` : `Payment ID: ${receipt.razorpayPaymentId}`}
              {receipt.webhookVerified ? ' · Server Verified' : ''}
            </p>
          )}
        </div>
        <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
          {formatCurrencyAmount(receipt.amountCents, receipt.currency)}
        </span>
      </div>

      {receipt.startsAtIso &&
        (receipt.status === 'paid' || receipt.status === 'succeeded') &&
        receipt.kind !== 'tournament' && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Start: {new Date(receipt.startsAtIso).toLocaleDateString()}
            {receipt.expiresAtIso ? ` · Expiry: ${new Date(receipt.expiresAtIso).toLocaleDateString()}` : ''}
            {receipt.renewalStatus ? ` · Renewal: ${receipt.renewalStatus}` : ''}
          </p>
        )}
      {receipt.failureReason && (
        <p className="text-[11px] text-rose-600 dark:text-rose-400">{receipt.failureReason}</p>
      )}
      {receipt.refundReason && (
        <p className="text-[11px] text-indigo-600 dark:text-indigo-300">{receipt.refundReason}</p>
      )}

      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-700">
        <span className="text-[11px] text-slate-500 dark:text-slate-400">
          {verifyMsg ||
            (receipt.createdAtIso
              ? new Date(receipt.createdAtIso).toLocaleString()
              : 'Transaction record')}
        </span>
        {(receipt.status === 'paid' || receipt.status === 'succeeded') && receipt.signature && (
          <button
            type="button"
            onClick={handleVerifyServer}
            disabled={verifying}
            className="px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-semibold hover:border-blue-600 cursor-pointer shrink-0"
          >
            {verifying ? 'Verifying...' : 'Verify HMAC'}
          </button>
        )}
      </div>
    </div>
  );
};
