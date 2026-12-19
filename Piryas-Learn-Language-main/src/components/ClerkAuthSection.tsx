import React, { Component, useEffect, useRef, useState } from 'react';
import { ClerkProvider, useAuth, useClerk, useUser } from '@clerk/clerk-react';
import { AlertCircle, ExternalLink, ShieldCheck } from 'lucide-react';
import {
  exchangeClerkSession,
  fetchPublicAuthConfig,
  registerClerkSignOutHandler,
  type LearnerSessionState,
  type PublicAuthConfig,
} from '../lib/learnerAuth';

interface ClerkAuthSectionProps {
  onAuthSuccess: (session: LearnerSessionState) => void;
  onError: (msg: string) => void;
}

class ClerkBoundary extends Component<
  { children: React.ReactNode; onFailure: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFailure();
  }
  render() {
    if (this.state.failed) return null;
    return this.props.children;
  }
}

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      />
    </svg>
  );
}

const ClerkSignInBridge: React.FC<{
  onAuthSuccess: (session: LearnerSessionState) => void;
  onError: (msg: string) => void;
}> = ({ onAuthSuccess, onError }) => {
  const { isLoaded, isSignedIn, getToken, signOut } = useAuth();
  const { user } = useUser();
  const clerk = useClerk();
  const [exchanging, setExchanging] = useState(false);
  const attemptedClerkIdRef = useRef<string | null>(null);

  useEffect(() => {
    registerClerkSignOutHandler(async () => {
      attemptedClerkIdRef.current = null;
      await signOut();
    });
    return () => registerClerkSignOutHandler(null);
  }, [signOut]);

  useEffect(() => {
    if (!isLoaded || !isSignedIn || !user?.id) return;
    if (attemptedClerkIdRef.current === user.id) return;
    attemptedClerkIdRef.current = user.id;

    let cancelled = false;
    setExchanging(true);
    (async () => {
      try {
        const token = await getToken();
        const res = await exchangeClerkSession(user.id, token);
        if (cancelled) return;
        if (!res.ok || !res.session) {
          onError(res.error || 'Could not verify Clerk session with PIRYAS backend.');
          return;
        }
        onAuthSuccess(res.session);
      } catch {
        if (!cancelled) {
          onError('Unable to complete Clerk authentication exchange.');
        }
      } finally {
        if (!cancelled) setExchanging(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isLoaded, isSignedIn, user?.id, getToken, onAuthSuccess, onError]);

  const handleOpenClerkGoogle = () => {
    if (!isLoaded) return;
    try {
      const currentHref = typeof window !== 'undefined' ? window.location.href : '/';
      clerk.openSignIn({
        fallbackRedirectUrl: currentHref,
        signUpForceRedirectUrl: currentHref,
      });
    } catch {
      onError('Unable to open Clerk sign-in dialog. Try opening this app in a full browser tab.');
    }
  };

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;

  return (
    <div className="space-y-2">
      <button
        type="button"
        disabled={!isLoaded || exchanging}
        onClick={handleOpenClerkGoogle}
        className="w-full py-2.5 px-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-900 dark:text-white text-sm font-semibold flex items-center justify-center gap-2.5 shadow-xs disabled:opacity-60 cursor-pointer transition-colors"
      >
        <GoogleIcon />
        <span>
          {exchanging
            ? 'Syncing Clerk Google Account...'
            : !isLoaded
              ? 'Loading Clerk Security...'
              : 'Continue with Google via Clerk'}
        </span>
      </button>

      {isInIframe && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 px-1">
          <span>Google popup blocked in preview frame?</span>
          <a
            href={typeof window !== 'undefined' ? window.location.href : '/'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
          >
            Open in New Tab <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}
    </div>
  );
};

export const ClerkAuthSection: React.FC<ClerkAuthSectionProps> = ({
  onAuthSuccess,
  onError,
}) => {
  const [config, setConfig] = useState<PublicAuthConfig | null>(null);
  const [showSetupNotice, setShowSetupNotice] = useState(false);
  const [boundaryFailed, setBoundaryFailed] = useState(false);

  useEffect(() => {
    let active = true;
    void fetchPublicAuthConfig().then((cfg) => {
      if (active) setConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  const pk = config?.clerkPublishableKey || '';
  const clerkReady = Boolean(pk && pk.startsWith('pk_') && !boundaryFailed);

  if (clerkReady) {
    return (
      <ClerkBoundary onFailure={() => setBoundaryFailed(true)}>
        <ClerkProvider publishableKey={pk}>
          <ClerkSignInBridge onAuthSuccess={onAuthSuccess} onError={onError} />
        </ClerkProvider>
      </ClerkBoundary>
    );
  }

  return (
    <div className="space-y-2.5">
      <button
        type="button"
        onClick={() => setShowSetupNotice((prev) => !prev)}
        className="w-full py-2.5 px-4 rounded-xl bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700/80 text-slate-900 dark:text-white text-sm font-semibold flex items-center justify-center gap-2.5 shadow-xs cursor-pointer transition-colors"
      >
        <GoogleIcon />
        <span>Continue with Google via Clerk</span>
      </button>

      {showSetupNotice && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-100 space-y-1.5">
          <p className="font-bold flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            Clerk Keys Needed for Live Google OAuth
          </p>
          <p className="leading-relaxed">
            Add <code className="font-mono font-semibold">VITE_CLERK_PUBLISHABLE_KEY</code> and{' '}
            <code className="font-mono font-semibold">CLERK_SECRET_KEY</code> in Secrets with{' '}
            <strong>Google Social Sign-In</strong> enabled in your Clerk Dashboard. Every Google and
            Gmail+2FA learner is then synced directly into your Clerk User Directory.
          </p>
          <p className="text-emerald-800 dark:text-emerald-300 font-medium flex items-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            Gmail + 2FA below works immediately while you configure Clerk keys.
          </p>
        </div>
      )}
    </div>
  );
};
