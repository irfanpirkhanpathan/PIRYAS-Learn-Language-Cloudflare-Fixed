import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Lock,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trophy,
  X,
} from 'lucide-react';
import { SUBSCRIPTION_PLANS, formatCurrencyAmount } from '../data/gamification';
import {
  fetchLocalizedPlayProducts,
  isAndroidNativeApp,
  launchGooglePlayPurchase,
  queryNativePlayPurchasesToRestore,
  type LocalizedPlayProduct,
  type PlayCatalogProductClient,
} from '../lib/googlePlayBilling';
import { apiFetch } from '../lib/learnerAuth';
import type { AdminPlanOverride, PurchaseReceipt, TournamentRound } from '../types/piryas';

export type PaidPlanChoice = 'hints_20' | 'ad_free' | 'monthly' | 'annual' | 'lifetime';

interface PaymentGatewayModalProps {
  isOpen: boolean;
  uid: string;
  userEmail?: string;
  userName?: string;
  currentPlan: string;
  kind?: 'subscription' | 'tournament';
  roundId?: string;
  tournamentTitle?: string;
  tournamentEntryFeeInr?: number;
  initialPlanId?: PaidPlanChoice;
  planOverrides?: AdminPlanOverride[];
  onClose: () => void;
  onSuccessPurchase: (receipt: PurchaseReceipt) => Promise<void>;
  onTournamentPaid?: (transactionId: string, roundId: string) => void;
  onEntitlementRestored?: () => Promise<void>;
}

interface RazorpayWindow extends Window {
  Razorpay?: new (options: Record<string, unknown>) => {
    open: () => void;
    on: (event: string, cb: (resp: { error?: { description?: string } }) => void) => void;
  };
}

async function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if ((window as RazorpayWindow).Razorpay) return true;
  return new Promise((resolve) => {
    const existing = document.querySelector('script[src="https://checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean((window as RazorpayWindow).Razorpay)), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean((window as RazorpayWindow).Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

const PLAN_TO_PLAY_PRODUCT_ID: Record<PaidPlanChoice, string> = {
  hints_20: 'piryas_hints_unlock_20',
  ad_free: 'piryas_ad_free_monthly',
  monthly: 'piryas_plus_monthly',
  annual: 'piryas_plus_annual',
  lifetime: 'piryas_lifetime_unlock',
};

export const PaymentGatewayModal: React.FC<PaymentGatewayModalProps> = ({
  isOpen,
  uid,
  userEmail,
  userName,
  currentPlan,
  kind = 'subscription',
  roundId,
  tournamentTitle,
  initialPlanId = 'ad_free',
  planOverrides,
  onClose,
  onSuccessPurchase,
  onEntitlementRestored,
}) => {
  const [selectedPlanId, setSelectedPlanId] = useState<PaidPlanChoice>(initialPlanId);
  const [playCatalog, setPlayCatalog] = useState<PlayCatalogProductClient[]>([]);
  const [localizedProducts, setLocalizedProducts] = useState<Record<string, LocalizedPlayProduct>>({});
  const [googlePlayConfigured, setGooglePlayConfigured] = useState<boolean | null>(null);
  const [razorpayConfigured, setRazorpayConfigured] = useState<boolean | null>(null);
  const [processing, setProcessing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [completedReceipt, setCompletedReceipt] = useState<PurchaseReceipt | null>(null);
  const [imgError, setImgError] = useState(false);

  const isTournament = kind === 'tournament';
  const androidNative = isAndroidNativeApp();

  const resolvedPlans = useMemo(
    () =>
      SUBSCRIPTION_PLANS.map((base) => {
        const ov = planOverrides?.find((o) => o.id === base.id);
        const playProductId = PLAN_TO_PLAY_PRODUCT_ID[base.id];
        const localized = localizedProducts[playProductId];
        return {
          ...base,
          name: ov?.name || base.name,
          cents: ov ? ov.baseCents : base.cents,
          priceDisplay:
            localized?.formattedPrice ||
            formatCurrencyAmount(ov ? ov.baseCents : base.cents, 'INR'),
          intervalLabel: ov?.intervalLabel || base.intervalLabel,
          badge: ov?.badge ?? base.badge,
          features: ov?.features && ov.features.length > 0 ? ov.features : base.features,
          durationDays: ov && ov.durationDays !== undefined ? ov.durationDays : base.durationDays,
          active: ov && ov.active !== undefined ? ov.active : base.active,
          playProductId,
          productType:
            base.id === 'hints_20' || base.id === 'lifetime'
              ? ('inapp' as const)
              : ('subs' as const),
        };
      }).filter((p) => p.active !== false),
    [planOverrides, localizedProducts]
  );

  useEffect(() => {
    if (!isOpen) return;
    setSelectedPlanId(initialPlanId);
    setErrorMsg(null);
    setStatusNotice(null);
    setCompletedReceipt(null);

    let active = true;
    Promise.all([
      fetch('/api/billing/products').then((r) => r.json()).catch(() => ({})),
      fetch('/api/payments/plans').then((r) => r.json()).catch(() => ({})),
    ]).then(
      async ([billingData, plansData]: [
        { googlePlayConfigured?: boolean; products?: PlayCatalogProductClient[] },
        { razorpayConfigured?: boolean }
      ]) => {
        if (!active) return;
        if (typeof billingData.googlePlayConfigured === 'boolean') {
          setGooglePlayConfigured(billingData.googlePlayConfigured);
        }
        if (typeof plansData.razorpayConfigured === 'boolean') {
          setRazorpayConfigured(plansData.razorpayConfigured);
        }
        const catalog = Array.isArray(billingData.products) ? billingData.products : [];
        setPlayCatalog(catalog);
        if (isAndroidNativeApp() && catalog.length > 0) {
          const localized = await fetchLocalizedPlayProducts(catalog);
          if (active) setLocalizedProducts(localized);
        }
      }
    );

    return () => {
      active = false;
    };
  }, [isOpen, initialPlanId]);

  const selectedPlan = useMemo(
    () => resolvedPlans.find((p) => p.id === selectedPlanId) || resolvedPlans[0],
    [resolvedPlans, selectedPlanId]
  );

  const selectedCatalogItem = useMemo(
    () => playCatalog.find((c) => c.planId === selectedPlanId),
    [playCatalog, selectedPlanId]
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setCompletedReceipt(null);
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleCloseModal = () => {
    setCompletedReceipt(null);
    onClose();
  };

  const handleRazorpayWebCheckout = async () => {
    setErrorMsg(null);
    setStatusNotice(null);
    setProcessing(true);
    try {
      const orderResp = await apiFetch('/api/payments/razorpay/create-order', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid, planId: selectedPlanId }),
      });
      const orderData = (await orderResp.json()) as {
        ok?: boolean;
        orderId?: string;
        amountCents?: number;
        currency?: string;
        keyId?: string;
        planId?: PaidPlanChoice;
        planName?: string;
        error?: string;
      };
      if (!orderResp.ok || !orderData.orderId || !orderData.keyId) {
        setErrorMsg(orderData.error || 'Could not initialize Razorpay checkout order.');
        setProcessing(false);
        return;
      }

      const loaded = await loadRazorpayCheckoutScript();
      const RazorpayCtor = (window as RazorpayWindow).Razorpay;
      if (!loaded || !RazorpayCtor) {
        setErrorMsg('Unable to load Razorpay Checkout script. Check your internet connection or ad blocker.');
        setProcessing(false);
        return;
      }

      const rzp = new RazorpayCtor({
        key: orderData.keyId,
        amount: orderData.amountCents ?? selectedPlan.cents,
        currency: orderData.currency || 'INR',
        name: 'PIRYAS Learn Language',
        description: orderData.planName || selectedPlan.name,
        order_id: orderData.orderId,
        prefill: {
          name: userName || 'PIRYAS Learner',
          email: userEmail || '',
        },
        theme: { color: '#1d4ed8' },
        modal: {
          ondismiss: () => {
            void apiFetch('/api/payments/razorpay/mark-status', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                uid,
                orderId: orderData.orderId,
                status: 'cancelled',
                reason: 'Checkout dismissed by user',
              }),
            });
            setProcessing(false);
          },
        },
        handler: async (rzpResp: {
          razorpay_order_id?: string;
          razorpay_payment_id?: string;
          razorpay_signature?: string;
        }) => {
          try {
            const verifyResp = await apiFetch('/api/payments/razorpay/verify', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                uid,
                razorpay_order_id: rzpResp.razorpay_order_id || orderData.orderId,
                razorpay_payment_id: rzpResp.razorpay_payment_id,
                razorpay_signature: rzpResp.razorpay_signature,
              }),
            });
            const verifyData = (await verifyResp.json()) as {
              verified?: boolean;
              transactionId?: string;
              planId?: PurchaseReceipt['planId'];
              orderId?: string;
              paymentId?: string;
              amountCents?: number;
              currency?: 'INR' | 'USD';
              startsAtIso?: string;
              expiresAtIso?: string | null;
              renewalStatus?: PurchaseReceipt['renewalStatus'];
              receiptTimestamp?: string;
              signature?: string;
              error?: string;
            };
            if (!verifyResp.ok || !verifyData.verified || !verifyData.transactionId) {
              setErrorMsg(verifyData.error || 'Razorpay HMAC-SHA256 payment verification failed.');
              return;
            }
            const receipt: PurchaseReceipt = {
              uid,
              transactionId: verifyData.transactionId,
              planId: verifyData.planId || selectedPlanId,
              kind: 'subscription',
              provider: 'razorpay',
              orderId: verifyData.orderId || orderData.orderId,
              razorpayOrderId: verifyData.orderId || orderData.orderId,
              razorpayPaymentId: verifyData.paymentId || rzpResp.razorpay_payment_id,
              amountCents: verifyData.amountCents ?? selectedPlan.cents,
              currency: 'INR',
              paymentMethod: 'razorpay',
              status: 'paid',
              startsAtIso: verifyData.startsAtIso,
              expiresAtIso: verifyData.expiresAtIso || undefined,
              renewalStatus: verifyData.renewalStatus,
              webhookVerified: true,
              createdAtIso: verifyData.receiptTimestamp || new Date().toISOString(),
              signature: verifyData.signature,
            };
            await onSuccessPurchase(receipt);
            setCompletedReceipt(receipt);
          } catch {
            setErrorMsg('Network error verifying Razorpay signature.');
          } finally {
            setProcessing(false);
          }
        },
      });

      rzp.on('payment.failed', (failEvt) => {
        void apiFetch('/api/payments/razorpay/mark-status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uid,
            orderId: orderData.orderId,
            status: 'failed',
            reason: failEvt.error?.description || 'Payment failed in Razorpay modal',
          }),
        });
        setErrorMsg(failEvt.error?.description || 'Razorpay payment failed.');
        setProcessing(false);
      });

      rzp.open();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to start Razorpay checkout.');
      setProcessing(false);
    }
  };

  const handleCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isTournament) {
      setErrorMsg('Paid tournament entry remains disabled pending legal compliance review.');
      return;
    }

    setErrorMsg(null);
    setStatusNotice(null);

    if (!androidNative) {
      await handleRazorpayWebCheckout();
      return;
    }

    setProcessing(true);
    try {
      const productId = selectedCatalogItem?.productId || selectedPlan.playProductId;
      const productType = selectedCatalogItem?.productType || selectedPlan.productType;
      const basePlanId = selectedCatalogItem?.basePlanId;

      const purchaseRes = await launchGooglePlayPurchase({
        productId,
        productType,
        basePlanId,
        uid,
      });

      const verifyResp = await apiFetch('/api/billing/google-play/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid,
          productId: purchaseRes.productId || productId,
          purchaseToken: purchaseRes.purchaseToken,
          packageName: purchaseRes.packageName || 'com.piryas.learn',
          localizedPriceFormatted: selectedPlan.priceDisplay,
        }),
      });

      const verifyData = (await verifyResp.json()) as {
        error?: string;
        verified?: boolean;
        transactionId?: string;
        productId?: string;
        planId?: PurchaseReceipt['planId'];
        orderId?: string;
        countryCode?: string;
        currency?: 'INR' | 'USD';
        amountCents?: number;
        startsAtIso?: string;
        expiresAtIso?: string | null;
        renewalStatus?: PurchaseReceipt['renewalStatus'];
        receiptTimestamp?: string;
        signature?: string;
      };

      if (!verifyResp.ok || !verifyData.verified || !verifyData.transactionId) {
        setErrorMsg(verifyData.error || 'Google Play purchase verification failed on server.');
        return;
      }

      const receipt: PurchaseReceipt = {
        uid,
        transactionId: verifyData.transactionId,
        planId: verifyData.planId || selectedPlanId,
        kind: 'subscription',
        provider: 'google_play',
        productId: verifyData.productId || productId,
        orderId: verifyData.orderId || purchaseRes.orderId,
        countryCode: verifyData.countryCode,
        amountCents: verifyData.amountCents ?? selectedPlan.cents,
        currency: verifyData.currency === 'USD' ? 'USD' : 'INR',
        paymentMethod: 'google_play',
        status: 'paid',
        startsAtIso: verifyData.startsAtIso,
        expiresAtIso: verifyData.expiresAtIso || undefined,
        renewalStatus: verifyData.renewalStatus,
        webhookVerified: true,
        createdAtIso: verifyData.receiptTimestamp || new Date().toISOString(),
        signature: verifyData.signature,
      };

      await onSuccessPurchase(receipt);
      setCompletedReceipt(receipt);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to complete Google Play purchase.'
      );
    } finally {
      setProcessing(false);
    }
  };

  const handleRestorePlayPurchases = async () => {
    setErrorMsg(null);
    setStatusNotice(null);
    if (!androidNative) {
      setStatusNotice('Install or open PIRYAS on Android with your Google Play account to restore Play Store purchases.');
      return;
    }

    setRestoring(true);
    try {
      const nativePurchases = await queryNativePlayPurchasesToRestore();
      if (nativePurchases.length === 0) {
        setStatusNotice('No active Google Play purchases found on this device account.');
        return;
      }
      const resp = await apiFetch('/api/billing/google-play/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid,
          purchases: nativePurchases.map((p) => ({
            productId: p.productId,
            purchaseToken: p.purchaseToken,
            packageName: p.packageName,
          })),
        }),
      });
      const data = (await resp.json()) as {
        restoredProducts?: string[];
        rejectedTokens?: string[];
        error?: string;
      };
      if (!resp.ok) {
        setErrorMsg(data.error || 'Could not restore Google Play purchases.');
        return;
      }
      await onEntitlementRestored?.();
      if (data.restoredProducts && data.restoredProducts.length > 0) {
        setStatusNotice(`Restored Google Play entitlements: ${data.restoredProducts.join(', ')}`);
      } else {
        setStatusNotice('No new active purchases needed restoration.');
      }
    } catch {
      setErrorMsg('Network error restoring Google Play purchases.');
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start sm:items-center justify-center bg-slate-950/75 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="plus-checkout-title"
    >
      <div className="relative w-full max-w-4xl max-h-[calc(100dvh-1rem)] sm:max-h-[90dvh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden my-auto flex flex-col shadow-2xl">
        {/* Persistent Top Header with Back & Cancel */}
        <div className="shrink-0 flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <button
            type="button"
            onClick={handleCloseModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Back
          </button>

          <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
            {completedReceipt
              ? 'Purchase Confirmed'
              : isTournament
                ? 'Tournament Notice'
                : 'PIRYAS Plans & Subscription'}
          </span>

          <button
            type="button"
            onClick={handleCloseModal}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800/70 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
            aria-label="Cancel and return to app"
          >
            <X className="w-4 h-4" />
            Cancel
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">
          {completedReceipt ? (
            <div className="p-6 sm:p-10 text-center space-y-5">
              <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 dark:bg-emerald-950 flex items-center justify-center text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <div>
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
                  {completedReceipt.planId === 'hints_20'
                    ? 'Unlimited Hints Activated!'
                    : `${completedReceipt.provider === 'razorpay' ? 'Razorpay' : 'Google Play'} Subscription & +1,000 Diamonds Unlocked!`}
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  {completedReceipt.planId === 'hints_20'
                    ? 'Your purchase is verified server-side. Unlimited Hints are now unlocked across all 100 Guided Paths.'
                    : '+1,000 Diamonds credited! Ads are removed and AI Coach, Offline Packs, Unlimited Hearts & Hints are active.'}
                </p>
              </div>

              <div className="max-w-md mx-auto p-5 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-left space-y-2 text-xs">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Transaction ID</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                    {completedReceipt.transactionId}
                  </span>
                </div>
                {completedReceipt.productId && (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Play Product</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                      {completedReceipt.productId}
                    </span>
                  </div>
                )}
                {completedReceipt.orderId && (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Play Order ID</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                      {completedReceipt.orderId}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-700">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">Verified</span>
                  <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatCurrencyAmount(completedReceipt.amountCents, completedReceipt.currency)}{' '}
                    {completedReceipt.currency}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCloseModal}
                className="px-6 py-2.5 rounded-lg bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 cursor-pointer"
              >
                Return to PIRYAS
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Left Summary Column */}
            <div className="lg:col-span-5 bg-slate-50 dark:bg-slate-950 p-6 sm:p-8 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between space-y-6">
              <div>
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 shrink-0 bg-slate-200 dark:bg-slate-800 flex items-center justify-center">
                    {isTournament ? (
                      <Trophy className="w-7 h-7 text-amber-500" />
                    ) : !imgError ? (
                      <img
                        src="/src/assets/images/plus_membership_emblem_1795509266561.jpg"
                        alt="PIRYAS Plus Emblem"
                        referrerPolicy="no-referrer"
                        onError={() => setImgError(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ShieldCheck className="w-7 h-7 text-blue-600" />
                    )}
                  </div>
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {isTournament ? 'Tournament Notice' : `Current tier: ${currentPlan}`}
                    </p>
                    <h2
                      id="plus-checkout-title"
                      className="font-display text-xl font-bold text-slate-900 dark:text-white"
                    >
                      {isTournament
                        ? 'Tournament Entry Locked'
                        : androidNative
                          ? 'Google Play Billing'
                          : 'Razorpay Web Checkout'}
                    </h2>
                  </div>
                </div>

                {isTournament ? (
                  <div className="mt-5 p-4 rounded-xl bg-white dark:bg-slate-900 border border-amber-500/40 space-y-2 text-xs">
                    <p className="font-bold text-sm text-slate-900 dark:text-white">
                      {tournamentTitle || 'PIRYAS Language Championship'}
                    </p>
                    <p className="font-mono text-slate-500 dark:text-slate-400">
                      Round ID: {roundId || 'Active Round'}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                      Paid ₹10 tournament entries &amp; cash payouts remain locked disabled pending legal clearance. Participate free to earn Tournament Diamonds.
                    </p>
                  </div>
                ) : (
                  <div className="mt-5 space-y-2.5">
                    {resolvedPlans.map((plan) => {
                      const active = plan.id === selectedPlanId;
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => setSelectedPlanId(plan.id)}
                          className={`w-full text-left p-3.5 rounded-xl border transition-colors cursor-pointer ${
                            active
                              ? 'bg-white dark:bg-slate-900 border-blue-600 ring-1 ring-blue-600/20'
                              : 'bg-white/60 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-bold text-slate-900 dark:text-white">
                              {plan.name}
                            </span>
                            <span className="font-mono text-sm font-bold tabular-nums text-blue-700 dark:text-blue-400">
                              {plan.priceDisplay}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            {plan.badge || 'Google Play Plan'} · {plan.intervalLabel}
                          </p>
                          <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                            {plan.features[0] || ''}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {!isTournament && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <div className="flex justify-between text-slate-600 dark:text-slate-400">
                    <span>{androidNative ? 'Play Store Product ID' : 'Razorpay Plan Code'}</span>
                    <span className="font-mono text-[11px]">
                      {androidNative ? selectedPlan.playProductId : selectedPlan.id}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-slate-900 dark:text-white pt-1">
                    <span>Total Payable</span>
                    <span className="font-mono tabular-nums">{selectedPlan.priceDisplay}</span>
                  </div>
                </div>
              )}
            </div>

            {/* Right Payment Gateway Form */}
            <form
              onSubmit={handleCheckoutSubmit}
              className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between space-y-5"
            >
              <div className="space-y-4">
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    {androidNative
                      ? 'Google Play Store In-App Purchase & Subscription'
                      : 'Razorpay Checkout (UPI, Cards, Netbanking & Wallets)'}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    {androidNative
                      ? 'Server-verified via Google Play Developer API v3 · Localized Play pricing · Anti-replay token binding'
                      : 'Server-created Razorpay Order · HMAC-SHA256 signature verification · Anti-replay webhook sync'}
                  </p>
                </div>

                {!androidNative && razorpayConfigured === false && (
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                    <strong>Razorpay Keys Pending:</strong> Configure{' '}
                    <span className="font-mono">RAZORPAY_KEY_ID</span> and{' '}
                    <span className="font-mono">RAZORPAY_KEY_SECRET</span> in backend environment secrets to open live Razorpay Web Checkout, or use the PIRYAS Android app for Google Play Billing.
                  </div>
                )}

                {androidNative && googlePlayConfigured === false && (
                  <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                    <strong>Server Setup Required:</strong> Configure{' '}
                    <span className="font-mono">GOOGLE_PLAY_SERVICE_ACCOUNT_EMAIL</span> and{' '}
                    <span className="font-mono">GOOGLE_PLAY_PRIVATE_KEY</span> in backend secrets before live Play purchase verification.
                  </div>
                )}

                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs">
                  <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                    {androidNative ? (
                      <Smartphone className="w-4 h-4 text-blue-600" />
                    ) : (
                      <CreditCard className="w-4 h-4 text-blue-600" />
                    )}
                    <span>
                      {androidNative ? 'How Google Play Verification Works' : 'How Razorpay Web Verification Works'}
                    </span>
                  </div>
                  {androidNative ? (
                    <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                      <li>Android BillingClient launches Google Play checkout with your localized Play Store currency.</li>
                      <li>Backend exchanges signed OAuth2 JWT to verify your <span className="font-mono">purchaseToken</span> and acknowledges purchase.</li>
                      <li>Anti-replay checks ensure a token cannot be claimed across different accounts, with automatic RTDN renewal sync.</li>
                    </ol>
                  ) : (
                    <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                      <li>PIRYAS Common Backend creates a server-priced Razorpay Order (client amounts cannot be altered).</li>
                      <li>Pay securely using UPI (GPay / PhonePe / Paytm), Visa / Mastercard / RuPay, or Netbanking inside Razorpay Checkout.</li>
                      <li>Backend validates the HMAC-SHA256 signature and unlocks Ad-Free + AI Coach + 1,000 Diamonds instantaneously.</li>
                    </ol>
                  )}
                </div>

                {statusNotice && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs font-medium text-amber-800 dark:text-amber-200">
                    {statusNotice}
                  </div>
                )}

                {errorMsg && (
                  <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs font-medium text-red-700 dark:text-red-300">
                    {errorMsg}
                  </div>
                )}
              </div>

              <div className="space-y-3 pt-2">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <button
                    type="submit"
                    disabled={processing || isTournament}
                    className="flex-1 py-3.5 px-5 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {processing
                      ? androidNative
                        ? 'Verifying with Google Play...'
                        : 'Opening Razorpay Checkout...'
                      : androidNative
                        ? `Continue with Google Play · ${selectedPlan.priceDisplay}`
                        : `Pay ${selectedPlan.priceDisplay} with Razorpay`}
                  </button>
                  {androidNative && (
                    <button
                      type="button"
                      disabled={restoring}
                      onClick={() => void handleRestorePlayPurchases()}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-3.5 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${restoring ? 'animate-spin' : ''}`} />
                      {restoring ? 'Restoring...' : 'Restore Purchases'}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleCloseModal}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cancel &amp; Return to App (Continue Free)
                </button>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-center gap-1.5 text-center">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  Every subscription unlocks +1,000 Diamonds, Ad-Free App, AI Coach &amp; Offline Mode.
                </p>
              </div>
            </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export type TournamentRoundRef = TournamentRound;
