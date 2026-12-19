import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import QRCode from 'qrcode';
import {
  loginWithGmail,
  registerWithGmail,
  resendLearner2fa,
  verifyLearner2fa,
  type LearnerSessionState,
} from '../lib/learnerAuth';
import { ClerkAuthSection } from './ClerkAuthSection';

interface GmailAuthModalProps {
  isOpen: boolean;
  isStartingGate?: boolean;
  embedded?: boolean;
  currentEmail?: string;
  currentDisplayName?: string;
  activeLanguage?: string;
  knownLanguage?: string;
  onClose: () => void;
  onAuthSuccess: (session: LearnerSessionState) => void;
  onOpenAdminGate?: () => void;
}

export const GmailAuthModal: React.FC<GmailAuthModalProps> = ({
  isOpen,
  isStartingGate = false,
  embedded = false,
  currentEmail = '',
  currentDisplayName = '',
  activeLanguage = 'en',
  knownLanguage = 'hi',
  onClose,
  onAuthSuccess,
  onOpenAdminGate,
}) => {
  const [mode, setMode] = useState<'signin' | 'signup'>(currentEmail ? 'signin' : 'signup');
  const [displayName, setDisplayName] = useState(
    currentDisplayName && currentDisplayName !== 'Polyglot Learner' ? currentDisplayName : ''
  );
  const [gmail, setGmail] = useState(currentEmail);
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [otpNotice, setOtpNotice] = useState<string | null>(null);

  // Step-2 2FA Verification state
  const [pre2faToken, setPre2faToken] = useState<string | null>(null);
  const [deliveryChannel, setDeliveryChannel] = useState<'email' | 'totp'>('email');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [totpProvisioningUri, setTotpProvisioningUri] = useState<string | null>(null);
  const [totpQrDataUrl, setTotpQrDataUrl] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [resending, setResending] = useState(false);

  // Recovery codes after first signup 2FA confirmation
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [signedSession, setSignedSession] = useState<LearnerSessionState | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setTimeout(() => setResendCooldown((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(t);
  }, [resendCooldown]);

  useEffect(() => {
    if (!totpProvisioningUri) {
      setTotpQrDataUrl(null);
      return;
    }
    let active = true;
    QRCode.toDataURL(totpProvisioningUri, { width: 180, margin: 1 })
      .then((url) => {
        if (active) setTotpQrDataUrl(url);
      })
      .catch(() => {
        if (active) setTotpQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [totpProvisioningUri]);

  if (!isOpen) return null;

  const hasMinLen = password.length >= 12;
  const hasLower = /[a-z]/.test(password);
  const hasUpper = /[A-Z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSymbol = /[^A-Za-z0-9]/.test(password);
  const classesMet = [hasLower, hasUpper, hasDigit, hasSymbol].filter(Boolean).length;

  const reset2faState = () => {
    setPre2faToken(null);
    setTotpProvisioningUri(null);
    setTotpQrDataUrl(null);
    setOtpCode('');
    setOtpNotice(null);
    setErrorMsg(null);
  };

  const handleClose = () => {
    if (signedSession) {
      onAuthSuccess(signedSession);
    }
    if (isStartingGate && !signedSession) {
      return;
    }
    setErrorMsg(null);
    setOtpNotice(null);
    setPassword('');
    setPre2faToken(null);
    setTotpProvisioningUri(null);
    setTotpQrDataUrl(null);
    setOtpCode('');
    setRecoveryCodes(null);
    setSignedSession(null);
    onClose();
  };

  const handleCopyRecovery = () => {
    if (!recoveryCodes || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(recoveryCodes.join('\n'));
    setCopiedCodes(true);
    setTimeout(() => setCopiedCodes(false), 1800);
  };

  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setOtpNotice(null);
    setSubmitting(true);
    try {
      const res =
        mode === 'signup'
          ? await registerWithGmail({
              gmail,
              password,
              displayName: displayName.trim() || undefined,
              activeLanguage,
              knownLanguage,
            })
          : await loginWithGmail(gmail, password);

      if (!res.ok) {
        setErrorMsg(
          res.error ||
            (mode === 'signup'
              ? 'Could not create Gmail learner account.'
              : 'Invalid Gmail address or password.')
        );
        return;
      }

      setPassword('');
      if (res.requires2fa && res.pre2faToken) {
        setPre2faToken(res.pre2faToken);
        setDeliveryChannel(res.deliveryChannel || 'email');
        setMaskedEmail(res.maskedEmail || gmail.trim());
        setTotpProvisioningUri(res.totpProvisioningUri ?? null);
        setOtpCode('');
        setResendCooldown(res.resendCooldownSeconds ?? 60);
        setOtpNotice(
          res.deliveryChannel === 'totp'
            ? 'Enter the 6-digit code from your Authenticator app.'
            : `We sent a 6-digit 2FA verification code to ${res.maskedEmail || gmail.trim()}.`
        );
        return;
      }

      if (res.session) {
        if (res.recoveryCodes && res.recoveryCodes.length > 0) {
          setRecoveryCodes(res.recoveryCodes);
          setSignedSession(res.session);
        } else {
          onAuthSuccess(res.session);
          onClose();
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerify2faSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pre2faToken) return;
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await verifyLearner2fa(pre2faToken, otpCode);
      if (!res.ok || !res.session) {
        setErrorMsg(res.error || '2FA verification failed.');
        return;
      }
      setPre2faToken(null);
      setOtpCode('');
      setOtpNotice(null);
      setTotpProvisioningUri(null);
      setTotpQrDataUrl(null);
      if (res.recoveryCodes && res.recoveryCodes.length > 0) {
        setRecoveryCodes(res.recoveryCodes);
        setSignedSession(res.session);
      } else {
        onAuthSuccess(res.session);
        onClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleResendOtp = async () => {
    if (!pre2faToken || resendCooldown > 0 || resending) return;
    setErrorMsg(null);
    setResending(true);
    try {
      const res = await resendLearner2fa(pre2faToken);
      if (!res.ok) {
        if (typeof res.retryAfterSec === 'number') {
          setResendCooldown(res.retryAfterSec);
        }
        setErrorMsg(res.error || 'Could not resend OTP right now.');
        return;
      }
      setResendCooldown(res.resendCooldownSeconds ?? 60);
      setOtpNotice(`A fresh 6-digit verification code was sent to ${res.maskedEmail || maskedEmail}.`);
    } finally {
      setResending(false);
    }
  };

  return (
    <div
      className={
        embedded
          ? 'w-full'
          : isStartingGate
            ? 'min-h-screen w-full flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 px-4 py-8'
            : 'fixed inset-0 z-[65] flex items-start sm:items-center justify-center bg-slate-950/75 backdrop-blur-xs p-2 sm:p-4 overflow-y-auto'
      }
      role={embedded ? undefined : isStartingGate ? 'main' : 'dialog'}
      aria-modal={embedded || isStartingGate ? undefined : true}
      aria-labelledby="gmail-auth-modal-title"
    >
      {isStartingGate && !embedded && (
        <div className="mb-6 text-center max-w-md space-y-1.5">
          <div className="inline-flex items-center gap-2 text-slate-900 dark:text-white">
            <ShieldCheck className="w-6 h-6 text-blue-700 dark:text-blue-400" />
            <span className="font-display text-2xl font-extrabold tracking-tight">PIRYAS</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            15 World Languages · 100 Guided Paths · 48h Tournaments · Encrypted Cloud Sync
          </p>
        </div>
      )}

      <div
        className={`relative w-full ${
          embedded ? '' : 'max-w-md my-auto'
        } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden`}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          {!isStartingGate || pre2faToken ? (
            <button
              type="button"
              onClick={pre2faToken ? reset2faState : handleClose}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
          ) : (
            <span className="w-12" />
          )}

          <span className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            {isStartingGate ? 'Clerk & Gmail 2FA Portal' : 'PIRYAS Learner Account'}
          </span>

          {!isStartingGate ? (
            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close sign in dialog"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <span className="w-12" />
          )}
        </div>

        <div className="p-6 space-y-5">
          {recoveryCodes ? (
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <div>
                  <h2 id="gmail-auth-modal-title" className="font-display text-lg font-bold text-slate-900 dark:text-white">
                    Gmail &amp; 2FA Verified!
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Save your 8 single-use recovery codes below before entering the studio.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-amber-900 dark:text-amber-100">
                    One-Time Recovery Codes (Argon2id Protected)
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyRecovery}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-[11px] font-semibold cursor-pointer"
                  >
                    {copiedCodes ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {copiedCodes ? 'Copied' : 'Copy All'}
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-xs">
                  {recoveryCodes.map((rc) => (
                    <span
                      key={rc}
                      className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 text-center font-bold"
                    >
                      {rc}
                    </span>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (signedSession) {
                    onAuthSuccess(signedSession);
                  }
                  setRecoveryCodes(null);
                  setSignedSession(null);
                  onClose();
                }}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold cursor-pointer"
              >
                Enter PIRYAS Studio
              </button>
            </div>
          ) : pre2faToken ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <h2 id="gmail-auth-modal-title" className="font-display text-xl font-bold text-slate-900 dark:text-white">
                  {deliveryChannel === 'email' ? 'Verify Gmail 2FA Code' : 'Verify Authenticator 2FA'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {deliveryChannel === 'email'
                    ? `Enter the 6-digit single-use OTP sent to ${maskedEmail}.`
                    : 'Scan the QR code below once and enter the 6-digit code from your Authenticator app.'}
                </p>
              </div>

              {otpNotice && !errorMsg && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-medium text-emerald-800 dark:text-emerald-200">
                  {otpNotice}
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              {totpQrDataUrl && (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 flex flex-col items-center gap-2">
                  <img
                    src={totpQrDataUrl}
                    alt="Scan Learner 2FA TOTP QR Code"
                    className="w-40 h-40 rounded-lg bg-white p-1.5 border border-slate-200"
                  />
                  {totpProvisioningUri && (
                    <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 break-all text-center select-all">
                      {totpProvisioningUri}
                    </p>
                  )}
                </div>
              )}

              <form onSubmit={handleVerify2faSubmit} className="space-y-4">
                <div>
                  <label htmlFor="learner-otp-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    6-Digit Verification Code
                  </label>
                  <input
                    id="learner-otp-input"
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    autoFocus
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000"
                    className="w-full px-4 py-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-lg tracking-widest text-center text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    disabled={submitting || otpCode.length !== 6}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {submitting ? 'Verifying 2FA...' : 'Verify & Continue'}
                  </button>

                  {deliveryChannel === 'email' && (
                    <button
                      type="button"
                      disabled={resendCooldown > 0 || resending}
                      onClick={() => void handleResendOtp()}
                      className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      {resending
                        ? 'Sending...'
                        : resendCooldown > 0
                          ? `Resend (${resendCooldown}s)`
                          : 'Resend OTP'}
                    </button>
                  )}
                </div>
              </form>
            </div>
          ) : (
            <>
              <div className="space-y-1">
                <h2 id="gmail-auth-modal-title" className="font-display text-xl font-bold text-slate-900 dark:text-white">
                  {mode === 'signup' ? 'Create Account or Sign In' : 'Sign In to PIRYAS'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isStartingGate
                    ? 'Sign in with Google (Clerk) or verified Gmail + 2FA — every learner is synced securely.'
                    : 'Sync your XP, subscriptions & tournaments across Web and Android with 2FA encryption.'}
                </p>
              </div>

              <ClerkAuthSection
                onAuthSuccess={(sess) => {
                  onAuthSuccess(sess);
                  onClose();
                }}
                onError={(msg) => setErrorMsg(msg)}
              />

              <div className="relative flex items-center py-0.5">
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
                <span className="shrink-0 mx-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  or Gmail + 2FA
                </span>
                <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              </div>

              {/* Mode Switcher */}
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setMode('signin');
                    setErrorMsg(null);
                  }}
                  className={`py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    mode === 'signin'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Gmail Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('signup');
                    setErrorMsg(null);
                  }}
                  className={`py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                    mode === 'signup'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Gmail Sign Up
                </button>
              </div>

              {errorMsg && (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300">
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleStep1Submit} className="space-y-3.5">
                {mode === 'signup' && (
                  <div>
                    <label htmlFor="gmail-display-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Learner Display Name
                    </label>
                    <input
                      id="gmail-display-name"
                      type="text"
                      maxLength={80}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="e.g. Aarav Sharma"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="gmail-address-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Gmail Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      id="gmail-address-input"
                      type="email"
                      required
                      autoComplete="email"
                      value={gmail}
                      onChange={(e) => setGmail(e.target.value)}
                      placeholder="yourname@gmail.com"
                      className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="gmail-password-input" className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input
                      id="gmail-password-input"
                      type="password"
                      required
                      minLength={mode === 'signup' ? 12 : 1}
                      autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'signup' ? 'Min 12 chars (Upper, lower, digit, symbol)' : 'Enter account password'}
                      className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                  {mode === 'signup' && password.length > 0 && (
                    <div className="mt-1.5 flex items-center justify-between text-[11px]">
                      <span className={hasMinLen ? 'text-emerald-600 font-semibold' : 'text-slate-500'}>
                        {hasMinLen ? '✓ 12+ characters' : `${password.length}/12 characters`}
                      </span>
                      <span className={classesMet >= 3 ? 'text-emerald-600 font-semibold' : 'text-slate-500'}>
                        {classesMet >= 3 ? '✓ Strong mix' : `${classesMet}/3 character types`}
                      </span>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 px-4 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {mode === 'signup' ? <UserPlus className="w-4 h-4" /> : <Lock className="w-4 h-4" />}
                  {submitting
                    ? 'Sending 2FA Challenge...'
                    : mode === 'signup'
                      ? 'Continue to 2FA Verification'
                      : 'Sign In & Verify 2FA'}
                </button>
              </form>

              <div className="space-y-1.5 text-center">
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Protected with 2-Factor Authentication, Argon2id hashing, and strict cross-user data isolation.
                </p>
                {onOpenAdminGate && (
                  <button
                    type="button"
                    onClick={onOpenAdminGate}
                    className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline cursor-pointer"
                  >
                    Administrator Sign-In (/admin)
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
