import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Gem, Play, ShieldCheck, X } from 'lucide-react';
import { AD_WATCH_DIAMOND_REWARD } from '../data/gamification';

interface GoogleAdSlotProps {
  variant: 'bottom' | 'mystery' | 'completion' | 'rewarded_diamonds';
  isAdFree: boolean;
  onUpgradeAdFree: () => void;
  onWatchAdComplete?: (diamondsEarned: number) => void;
  currentDiamonds?: number;
}

declare global {
  interface Window {
    adsbygoogle?: Record<string, unknown>[];
  }
}

const ADSENSE_CLIENT =
  (import.meta.env.VITE_ADSENSE_CLIENT as string | undefined)?.trim() || '';
const ADSENSE_SLOT_BOTTOM =
  (import.meta.env.VITE_ADSENSE_SLOT_BOTTOM as string | undefined)?.trim() || '';
const ADSENSE_SLOT_MYSTERY =
  (import.meta.env.VITE_ADSENSE_SLOT_MYSTERY as string | undefined)?.trim() || '';

export const GoogleAdSlot: React.FC<GoogleAdSlotProps> = ({
  variant,
  isAdFree,
  onUpgradeAdFree,
  onWatchAdComplete,
  currentDiamonds,
}) => {
  const pushedRef = useRef(false);
  const [rewardedModalOpen, setRewardedModalOpen] = useState(false);
  const [adActive, setAdActive] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(5);
  const [adDone, setAdDone] = useState(false);

  const slotId =
    variant === 'mystery' || variant === 'completion' || variant === 'rewarded_diamonds'
      ? ADSENSE_SLOT_MYSTERY || ADSENSE_SLOT_BOTTOM
      : ADSENSE_SLOT_BOTTOM;
  const hasLiveAdSense = Boolean(ADSENSE_CLIENT && slotId);

  useEffect(() => {
    if ((isAdFree && variant !== 'rewarded_diamonds') || !hasLiveAdSense) return;

    const scriptId = 'piryas-google-adsense-script';
    if (!document.getElementById(scriptId)) {
      const s = document.createElement('script');
      s.id = scriptId;
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(
        ADSENSE_CLIENT
      )}`;
      document.head.appendChild(s);
    }

    if (!pushedRef.current) {
      pushedRef.current = true;
      try {
        window.adsbygoogle = window.adsbygoogle || [];
        window.adsbygoogle.push({});
      } catch {
        // Ignore preview AdSense sandbox errors
      }
    }
  }, [isAdFree, variant, hasLiveAdSense]);

  useEffect(() => {
    if (!adActive || secondsLeft <= 0) return;
    const t = setTimeout(() => {
      setSecondsLeft((prev) => {
        const next = Math.max(0, prev - 1);
        if (next === 0) {
          setAdDone(true);
          setAdActive(false);
        }
        return next;
      });
    }, 1000);
    return () => clearTimeout(t);
  }, [adActive, secondsLeft]);

  const startRewardedAd = () => {
    setSecondsLeft(5);
    setAdDone(false);
    setAdActive(true);
    setRewardedModalOpen(true);
  };

  const handleClaimWatchedDiamonds = () => {
    if (!adDone) return;
    setAdDone(false);
    setAdActive(false);
    setRewardedModalOpen(false);
    if (onWatchAdComplete) {
      onWatchAdComplete(AD_WATCH_DIAMOND_REWARD);
    }
  };

  // Rewarded Ads for Diamonds (+5 Diamonds strictly per watched ad) remain usable anytime a learner clicks Watch Ad
  if (variant === 'rewarded_diamonds') {
    return (
      <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-gradient-to-br from-sky-50 via-white to-indigo-50 dark:from-slate-900 dark:via-slate-900 dark:to-sky-950/40 p-4 space-y-3 text-left">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gem className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="text-xs font-bold text-slate-900 dark:text-white">
              Rewarded Ad · +{AD_WATCH_DIAMOND_REWARD} Diamonds per Ad
            </span>
          </div>
          {typeof currentDiamonds === 'number' && (
            <span className="font-mono text-xs font-bold tabular-nums text-sky-700 dark:text-sky-300">
              {currentDiamonds} Diamonds
            </span>
          )}
        </div>

        {!adActive && !adDone ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Diamonds unlock after finishing an ad (<strong>+{AD_WATCH_DIAMOND_REWARD} Diamonds</strong> per ad). Refill 1 Heart for 10 Diamonds.
            </p>
            <button
              type="button"
              onClick={startRewardedAd}
              className="px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Watch Ad (+{AD_WATCH_DIAMOND_REWARD} Diamonds)
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-3 space-y-2">
              <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Sponsored PIRYAS Partner Ad
              </p>
              {hasLiveAdSense ? (
                <ins
                  className="adsbygoogle block w-full min-h-[90px]"
                  style={{ display: 'block' }}
                  data-ad-client={ADSENSE_CLIENT}
                  data-ad-slot={slotId}
                  data-ad-format="auto"
                />
              ) : (
                <p className="text-xs text-slate-700 dark:text-slate-200 font-medium">
                  Master 15 world languages offline with PIRYAS — 100 Guided Paths &amp; Bilingual AI Coach.
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={!adDone}
              onClick={handleClaimWatchedDiamonds}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              {adDone
                ? `Claim +${AD_WATCH_DIAMOND_REWARD} Diamonds Now`
                : `Watching Ad... Unlocks +${AD_WATCH_DIAMOND_REWARD} Diamonds in ${secondsLeft}s`}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (isAdFree) return null;

  if (variant === 'mystery' || variant === 'completion') {
    const label =
      variant === 'completion'
        ? 'Google AdSense · Guided Path Completion Break'
        : 'Google AdSense · Rewarded Mystery Box Sponsor';

    return (
      <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-gradient-to-br from-amber-50 via-white to-sky-50 dark:from-slate-900 dark:via-slate-900 dark:to-indigo-950/60 p-4 space-y-3 text-left">
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          <span>{label}</span>
          <button
            type="button"
            onClick={onUpgradeAdFree}
            className="text-blue-700 dark:text-blue-400 hover:underline font-bold cursor-pointer"
          >
            Remove All Ads (₹200)
          </button>
        </div>

        {hasLiveAdSense ? (
          <ins
            className="adsbygoogle block w-full min-h-[120px]"
            style={{ display: 'block' }}
            data-ad-client={ADSENSE_CLIENT}
            data-ad-slot={slotId}
            data-ad-format="auto"
            data-full-width-responsive="true"
          />
        ) : (
          <div className="rounded-lg bg-white/90 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 p-4 flex items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                PIRYAS Ad-Free Subscription · +1,000 Diamonds Bonus
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                Zero ads across Guided Paths, plus AI Coach, Offline Mode, Unlimited Hearts &amp; 1,000 Diamonds for ₹200/mo.
              </p>
            </div>
            <button
              type="button"
              onClick={onUpgradeAdFree}
              className="px-3.5 py-2 rounded-lg bg-blue-700 text-white text-xs font-bold hover:bg-blue-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              No Ads ₹200
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      <aside
        aria-label="Google AdSense Advertisement"
        className="sticky bottom-0 z-20 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-950/95 backdrop-blur-xs"
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-2.5">
          {hasLiveAdSense ? (
            <div className="flex-1 min-w-0 max-h-[52px] overflow-hidden">
              <ins
                className="adsbygoogle block w-full h-[50px]"
                style={{ display: 'block' }}
                data-ad-client={ADSENSE_CLIENT}
                data-ad-slot={slotId}
                data-ad-format="horizontal"
              />
            </div>
          ) : (
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="text-[11px] font-mono font-bold text-amber-700 dark:text-amber-400 shrink-0">
                AD · AdSense
              </span>
              <p className="text-xs text-slate-700 dark:text-slate-300 truncate">
                Watch an Ad for +{AD_WATCH_DIAMOND_REWARD} Diamonds, or go Ad-Free (₹200/mo) + 1,000 Diamonds.
              </p>
            </div>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {onWatchAdComplete && (
              <button
                type="button"
                onClick={startRewardedAd}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 text-white text-xs font-bold hover:bg-sky-700 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Gem className="w-3.5 h-3.5" />
                Watch Ad (+{AD_WATCH_DIAMOND_REWARD})
              </button>
            )}
            <button
              type="button"
              onClick={onUpgradeAdFree}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-700 text-white text-xs font-bold hover:bg-indigo-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              No Ads · ₹200
            </button>
          </div>
        </div>
      </aside>

      {rewardedModalOpen && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Watch Ad for 5 Diamonds"
        >
          <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sky-700 dark:text-sky-400 font-bold text-xs">
                <Gem className="w-4 h-4" />
                <span>Rewarded Ad · +{AD_WATCH_DIAMOND_REWARD} Diamonds</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRewardedModalOpen(false);
                  setAdActive(false);
                }}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                aria-label="Close ad"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 p-4 space-y-2">
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                PIRYAS Learning Sponsor Break
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Complete this short ad view to unlock strictly{' '}
                <strong>{AD_WATCH_DIAMOND_REWARD} Diamonds</strong> for Guided Path Heart Refills (10 Diamonds = 1 Heart).
              </p>
            </div>

            <button
              type="button"
              disabled={!adDone}
              onClick={handleClaimWatchedDiamonds}
              className="w-full py-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold disabled:opacity-50 cursor-pointer"
            >
              {adDone
                ? `Claim +${AD_WATCH_DIAMOND_REWARD} Diamonds`
                : `Ad Playing... +${AD_WATCH_DIAMOND_REWARD} Diamonds in ${secondsLeft}s`}
            </button>
          </div>
        </div>
      )}
    </>
  );
};

interface FullScreenInterstitialAdProps {
  isOpen: boolean;
  isAdFree: boolean;
  onClose: () => void;
  onUpgradeAdFree: () => void;
}

const INTERSTITIAL_DURATION_SEC = 6;

export const FullScreenInterstitialAd: React.FC<FullScreenInterstitialAdProps> = ({
  isOpen,
  isAdFree,
  onClose,
  onUpgradeAdFree,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(INTERSTITIAL_DURATION_SEC);
  const pushedRef = useRef(false);
  const slotId = ADSENSE_SLOT_MYSTERY || ADSENSE_SLOT_BOTTOM;
  const hasLiveAdSense = Boolean(ADSENSE_CLIENT && slotId);

  useEffect(() => {
    if (!isOpen || isAdFree) {
      pushedRef.current = false;
      return;
    }

    setSecondsLeft(INTERSTITIAL_DURATION_SEC);

    if (hasLiveAdSense) {
      const scriptId = 'piryas-google-adsense-script';
      if (!document.getElementById(scriptId)) {
        const s = document.createElement('script');
        s.id = scriptId;
        s.async = true;
        s.crossOrigin = 'anonymous';
        s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(
          ADSENSE_CLIENT
        )}`;
        document.head.appendChild(s);
      }
      if (!pushedRef.current) {
        pushedRef.current = true;
        try {
          window.adsbygoogle = window.adsbygoogle || [];
          window.adsbygoogle.push({});
        } catch {
          // ignore preview sandbox errors
        }
      }
    }
  }, [isOpen, isAdFree, hasLiveAdSense]);

  useEffect(() => {
    if (!isOpen || isAdFree) return;
    if (secondsLeft <= 0) {
      const autoTimer = setTimeout(() => {
        onClose();
      }, 450);
      return () => clearTimeout(autoTimer);
    }
    const tick = setTimeout(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => clearTimeout(tick);
  }, [isOpen, isAdFree, secondsLeft, onClose]);

  if (!isOpen || isAdFree) return null;

  const progressPct = Math.min(
    100,
    Math.round(((INTERSTITIAL_DURATION_SEC - secondsLeft) / INTERSTITIAL_DURATION_SEC) * 100)
  );
  const canClose = secondsLeft <= 0;

  return (
    <div
      className="fixed inset-0 z-[85] bg-slate-950/95 backdrop-blur-md flex flex-col justify-between p-4 sm:p-8 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Full Screen Advertisement"
    >
      {/* Top 6-second countdown & progress header */}
      <div className="max-w-3xl w-full mx-auto space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-slate-800 border border-slate-700 text-xs font-bold text-amber-400">
            SPONSORED AD · 6s BREAK
          </span>

          {canClose ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer"
            >
              <X className="w-4 h-4" />
              Close Ad &amp; Continue
            </button>
          ) : (
            <span className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-mono font-bold text-slate-200 tabular-nums">
              Closes in {secondsLeft}s
            </span>
          )}
        </div>

        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-amber-400 via-blue-500 to-emerald-400 transition-all duration-500"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </div>

      {/* Full-screen Ad Showcase Area */}
      <div className="max-w-3xl w-full mx-auto my-6 flex-1 flex items-center justify-center">
        <div className="w-full rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 border border-slate-700/80 p-6 sm:p-10 text-center space-y-6 shadow-2xl">
          {hasLiveAdSense ? (
            <div className="space-y-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Google AdSense Sponsored Break
              </p>
              <ins
                className="adsbygoogle block w-full min-h-[260px]"
                style={{ display: 'block' }}
                data-ad-client={ADSENSE_CLIENT}
                data-ad-slot={slotId}
                data-ad-format="auto"
                data-full-width-responsive="true"
              />
            </div>
          ) : (
            <div className="space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
                <ShieldCheck className="w-8 h-8" />
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
                Learn 15 Languages Without Interruptions
              </h2>
              <p className="text-sm sm:text-base text-slate-300 max-w-xl mx-auto leading-relaxed">
                Upgrade to <strong>PIRYAS No-Ads Starter (₹200/mo)</strong> to remove all 2-minute full-screen ads, unlock <strong>AI Communication Coach</strong>, <strong>Offline Packs</strong>, <strong>Unlimited Hearts</strong>, and claim <strong>+1,000 Diamonds</strong> immediately.
              </p>
            </div>
          )}

          <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => {
                onClose();
                onUpgradeAdFree();
              }}
              className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold cursor-pointer"
            >
              Remove Ads · ₹200/mo
            </button>
            <button
              type="button"
              disabled={!canClose}
              onClick={onClose}
              className="px-6 py-3 rounded-xl border border-slate-600 bg-slate-800/80 hover:bg-slate-800 text-slate-100 text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {canClose ? 'Return to App Now' : `Please wait ${secondsLeft}s...`}
            </button>
          </div>
        </div>
      </div>

      <p className="text-center text-[11px] text-slate-400 shrink-0">
        Free accounts display a short 6-second full-screen ad every 2 minutes to support free lessons.
      </p>
    </div>
  );
};

