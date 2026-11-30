'use client';

import React, { useEffect, useRef, useState } from 'react';

type GoogleAccountsId = {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      width?: number;
      locale?: string;
    },
  ) => void;
};

type AppleAuthResponse = {
  authorization?: {
    id_token?: string;
    code?: string;
  };
  user?: {
    email?: string;
    name?: {
      firstName?: string;
      lastName?: string;
    };
  };
};

type AppleIDAuth = {
  init: (config: {
    clientId: string;
    scope: string;
    redirectURI: string;
    usePopup: boolean;
  }) => void;
  signIn: () => Promise<AppleAuthResponse>;
};

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
    AppleID?: {
      auth?: AppleIDAuth;
    };
  }
}

const GIS_SCRIPT_ID = 'sapakerja-google-gsi';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

const APPLE_SCRIPT_ID = 'sapakerja-apple-auth';
const APPLE_SCRIPT_SRC =
  'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js';

function loadScriptOnce(id: string, src: string, isReady: () => boolean, errLabel: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new Error('Browser tidak tersedia'));
      return;
    }
    if (isReady()) {
      resolve();
      return;
    }
    const existing = document.getElementById(id) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(errLabel)), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.id = id;
    script.src = src;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(errLabel));
    document.head.appendChild(script);
  });
}

function loadGisScript(): Promise<void> {
  return loadScriptOnce(
    GIS_SCRIPT_ID,
    GIS_SCRIPT_SRC,
    () => Boolean(window.google?.accounts?.id),
    'Gagal memuat Google Identity Services',
  );
}

function loadAppleScript(): Promise<void> {
  return loadScriptOnce(
    APPLE_SCRIPT_ID,
    APPLE_SCRIPT_SRC,
    () => Boolean(window.AppleID?.auth),
    'Gagal memuat Sign in with Apple SDK',
  );
}

type GoogleProps = {
  mode: 'login' | 'register';
  disabled?: boolean;
  onCredential: (idToken: string) => void;
  onError?: (message: string) => void;
  showDivider?: boolean;
};

/**
 * Tombol resmi Google Identity Services (GIS) untuk halaman /login dan /register Dashboard Web.
 * Langsung mengembalikan Google ID Token (JWT) tanpa redirect URI, siap dikirim ke POST /auth/oauth/google.
 */
export function GoogleSignInButton({
  mode,
  disabled,
  onCredential,
  onError,
  showDivider = true,
}: GoogleProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const callbackRef = useRef(onCredential);
  const errorRef = useRef(onError);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unconfigured' | 'error'>('loading');

  useEffect(() => {
    callbackRef.current = onCredential;
    errorRef.current = onError;
  }, [onCredential, onError]);

  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '';

  useEffect(() => {
    if (!clientId) {
      setStatus('unconfigured');
      return;
    }

    let cancelled = false;
    loadGisScript()
      .then(() => {
        if (cancelled) return;
        const gsi = window.google?.accounts?.id;
        const host = containerRef.current;
        if (!gsi || !host) {
          setStatus('error');
          return;
        }

        gsi.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (resp.credential) {
              callbackRef.current(resp.credential);
            } else {
              errorRef.current?.('Token Google tidak diterima. Silakan coba lagi.');
            }
          },
          auto_select: false,
          cancel_on_tap_outside: true,
        });

        host.innerHTML = '';
        const width = Math.min(Math.max(Math.floor(host.clientWidth || 360), 240), 400);
        gsi.renderButton(host, {
          theme: 'outline',
          size: 'large',
          text: mode === 'register' ? 'signup_with' : 'continue_with',
          shape: 'rectangular',
          width,
          locale: 'id',
        });
        setStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [clientId, mode]);

  if (status === 'unconfigured') {
    return null;
  }

  return (
    <div style={{ width: '100%' }}>
      {showDivider && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            margin: '18px 0 14px',
          }}
        >
          <div style={{ flex: 1, height: 1, backgroundColor: '#D9E3E5' }} />
          <span style={{ fontSize: 12.5, color: '#5B6B70', fontWeight: 500 }}>
            {mode === 'register' ? 'atau daftar dengan' : 'atau masuk dengan'}
          </span>
          <div style={{ flex: 1, height: 1, backgroundColor: '#D9E3E5' }} />
        </div>
      )}

      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          opacity: disabled ? 0.6 : 1,
          pointerEvents: disabled ? 'none' : 'auto',
          minHeight: 42,
        }}
      >
        <div ref={containerRef} style={{ width: '100%', display: 'flex', justifyContent: 'center' }} />
      </div>

      {status === 'error' && (
        <p style={{ marginTop: 6, textAlign: 'center', fontSize: 12, color: '#DC2626' }}>
          Layanan Google Sign-In tidak dapat dimuat. Periksa koneksi internet Anda.
        </p>
      )}
    </div>
  );
}

type SocialAuthProps = {
  mode: 'login' | 'register';
  disabled?: boolean;
  onGoogleCredential: (idToken: string) => void;
  onAppleCredential: (idToken: string, fullName?: string) => void;
  onError?: (message: string) => void;
};

/**
 * Blok tombol OAuth (Google + Apple) terpadu untuk halaman /login dan /register Dashboard Web.
 * Google memakai Google Identity Services (GIS); Apple memakai Apple JS SDK (popup mode).
 */
export function SocialAuthButtons({
  mode,
  disabled,
  onGoogleCredential,
  onAppleCredential,
  onError,
}: SocialAuthProps) {
  const [appleBusy, setAppleBusy] = useState(false);

  const googleClientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || '';
  const appleClientId = process.env.NEXT_PUBLIC_APPLE_CLIENT_ID || '';
  const appleRedirectUri = process.env.NEXT_PUBLIC_APPLE_REDIRECT_URI || '';

  const handleAppleClick = async () => {
    if (disabled || appleBusy) return;
    if (!appleClientId) {
      onError?.(
        'Sign in with Apple Web belum dikonfigurasi. Isi NEXT_PUBLIC_APPLE_CLIENT_ID (Apple Services ID) di .env dan rebuild dashboard.',
      );
      return;
    }

    setAppleBusy(true);
    try {
      await loadAppleScript();
      const auth = window.AppleID?.auth;
      if (!auth) {
        onError?.('Layanan Sign in with Apple tidak tersedia saat ini.');
        return;
      }

      const redirectURI =
        appleRedirectUri || `${window.location.origin}/${mode === 'register' ? 'register' : 'login'}`;

      auth.init({
        clientId: appleClientId,
        scope: 'name email',
        redirectURI,
        usePopup: true,
      });

      const resp = await auth.signIn();
      const idToken = resp?.authorization?.id_token;
      if (!idToken) {
        onError?.('Token Apple tidak diterima. Silakan coba lagi.');
        return;
      }

      const first = resp?.user?.name?.firstName?.trim() || '';
      const last = resp?.user?.name?.lastName?.trim() || '';
      const fullName = [first, last].filter(Boolean).join(' ') || undefined;

      onAppleCredential(idToken, fullName);
    } catch (err: unknown) {
      // Abaikan bila pengguna menutup popup Apple sendiri
      const code =
        typeof err === 'object' && err !== null && 'error' in err
          ? String((err as { error?: unknown }).error ?? '')
          : '';
      if (code === 'popup_closed_by_user' || code === 'user_cancelled_authorize') {
        return;
      }
      if (typeof window !== 'undefined' && window.location.protocol !== 'https:') {
        onError?.(
          'Sign in with Apple di web mewajibkan domain HTTPS yang terdaftar pada Apple Services ID (tidak didukung di HTTP localhost).',
        );
        return;
      }
      onError?.('Gagal masuk dengan Apple. Pastikan Apple Services ID & domain sudah terdaftar.');
    } finally {
      setAppleBusy(false);
    }
  };

  return (
    <div style={{ width: '100%' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          margin: '18px 0 14px',
        }}
      >
        <div style={{ flex: 1, height: 1, backgroundColor: '#D9E3E5' }} />
        <span style={{ fontSize: 12.5, color: '#5B6B70', fontWeight: 500 }}>
          {mode === 'register' ? 'atau daftar dengan' : 'atau masuk dengan'}
        </span>
        <div style={{ flex: 1, height: 1, backgroundColor: '#D9E3E5' }} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {googleClientId ? (
          <GoogleSignInButton
            mode={mode}
            disabled={disabled || appleBusy}
            onCredential={onGoogleCredential}
            onError={onError}
            showDivider={false}
          />
        ) : (
          <button
            type="button"
            disabled={disabled || appleBusy}
            onClick={() =>
              onError?.(
                'Google Sign-In belum dikonfigurasi. Isi NEXT_PUBLIC_GOOGLE_CLIENT_ID di .env lalu rebuild dashboard.',
              )
            }
            style={{
              width: '100%',
              height: 42,
              borderRadius: 6,
              border: '1px solid #DADCE0',
              backgroundColor: '#FFFFFF',
              color: '#1F1F1F',
              fontSize: 14,
              fontWeight: 600,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
              cursor: disabled || appleBusy ? 'not-allowed' : 'pointer',
              opacity: disabled || appleBusy ? 0.6 : 1,
            }}
          >
            <span style={{ fontWeight: 800, color: '#4285F4', fontSize: 15 }}>G</span>
            <span>{mode === 'register' ? 'Daftar dengan Google' : 'Lanjutkan dengan Google'}</span>
          </button>
        )}

        <button
          type="button"
          disabled={disabled || appleBusy}
          onClick={handleAppleClick}
          style={{
            width: '100%',
            height: 42,
            borderRadius: 6,
            border: '1px solid #0F172A',
            backgroundColor: '#0F172A',
            color: '#FFFFFF',
            fontSize: 14,
            fontWeight: 600,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 9,
            cursor: disabled || appleBusy ? 'not-allowed' : 'pointer',
            opacity: disabled || appleBusy ? 0.65 : 1,
          }}
        >
          <svg
            width="15"
            height="15"
            viewBox="0 0 17 20"
            fill="currentColor"
            aria-hidden="true"
            style={{ marginTop: -1 }}
          >
            <path d="M13.54 10.6c-.02-2.06 1.68-3.05 1.76-3.1-.96-1.4-2.45-1.59-2.98-1.61-1.26-.13-2.47.74-3.11.74-.64 0-1.63-.72-2.68-.7-1.38.02-2.66.8-3.37 2.04-1.44 2.49-.37 6.18 1.03 8.2.68.99 1.5 2.1 2.57 2.06 1.03-.04 1.42-.67 2.67-.67 1.24 0 1.6.67 2.69.65 1.11-.02 1.81-1.01 2.49-2 .79-1.15 1.11-2.26 1.13-2.32-.02-.01-2.18-.84-2.2-3.29zM11.49 4.55c.57-.69.95-1.65.85-2.6-.82.03-1.82.55-2.41 1.24-.52.61-.98 1.59-.86 2.52.92.07 1.85-.47 2.42-1.16z" />
          </svg>
          <span>
            {appleBusy
              ? 'Menghubungkan Apple...'
              : mode === 'register'
                ? 'Daftar dengan Apple'
                : 'Lanjutkan dengan Apple'}
          </span>
        </button>
      </div>
    </div>
  );
}
