import { Platform, TurboModuleRegistry } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type OAuthResult =
  | { status: 'success'; idToken: string; fullName?: string }
  | { status: 'cancelled' }
  | { status: 'unavailable' }
  | { status: 'error'; message?: string };

let googleConfigured = false;

const GIS_SCRIPT_ID = 'sapakerja-mobile-google-gsi';
const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

type GoogleGsiApi = {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    use_fedcm_for_prompt?: boolean;
  }) => void;
  renderButton?: (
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
  prompt: (
    momentListener?: (notification: {
      isNotDisplayed?: () => boolean;
      isSkippedMoment?: () => boolean;
      isDismissedMoment?: () => boolean;
      getNotDisplayedReason?: () => string;
      getSkippedReason?: () => string;
    }) => void,
  ) => void;
};

function loadGisWebScript(): Promise<GoogleGsiApi | null> {
  return new Promise((resolve) => {
    const win = globalThis as unknown as {
      document?: Document;
      google?: { accounts?: { id?: GoogleGsiApi } };
    };
    if (!win.document) {
      resolve(null);
      return;
    }
    if (win.google?.accounts?.id) {
      resolve(win.google.accounts.id);
      return;
    }
    const existing = win.document.getElementById(GIS_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(win.google?.accounts?.id ?? null), {
        once: true,
      });
      existing.addEventListener('error', () => resolve(null), { once: true });
      return;
    }
    const script = win.document.createElement('script');
    script.id = GIS_SCRIPT_ID;
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(win.google?.accounts?.id ?? null);
    script.onerror = () => resolve(null);
    win.document.head.appendChild(script);
  });
}

/**
 * Menampilkan modal tombol resmi Google (`renderButton`) sebagai fallback saat One Tap (`prompt`)
 * dibatasi cooldown browser (`suppressed_by_user`, `opt_out_or_no_session`, dll.).
 * Tombol resmi GIS selalu membuka popup pemilih akun Google tanpa terkena cooldown One Tap.
 */
function openGoogleButtonFallbackModal(gsi: GoogleGsiApi, onCancel: () => void): () => void {
  const doc = (globalThis as unknown as { document?: Document }).document;
  if (!doc || !gsi.renderButton) return () => {};

  const existing = doc.getElementById('sapakerja-google-fallback-modal');
  if (existing) existing.remove();

  const overlay = doc.createElement('div');
  overlay.id = 'sapakerja-google-fallback-modal';
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,0.45);display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(2px);';

  const card = doc.createElement('div');
  card.style.cssText =
    'width:100%;max-width:340px;background:#ffffff;border-radius:16px;padding:22px 20px;box-shadow:0 20px 40px rgba(15,23,42,0.2);display:flex;flex-direction:column;align-items:center;gap:14px;font-family:system-ui,-apple-system,sans-serif;text-align:center;';

  const title = doc.createElement('div');
  title.textContent = 'Lanjutkan dengan Google';
  title.style.cssText = 'font-size:16px;font-weight:700;color:#0F1F24;';

  const desc = doc.createElement('div');
  desc.textContent = 'Klik tombol Google di bawah untuk memilih akun Anda.';
  desc.style.cssText = 'font-size:13px;color:#5B6B70;line-height:1.45;';

  const btnHost = doc.createElement('div');
  btnHost.style.cssText = 'display:flex;justify-content:center;min-height:44px;width:100%;';

  const cancelBtn = doc.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.textContent = 'Batal';
  cancelBtn.style.cssText =
    'margin-top:2px;padding:8px 18px;border-radius:8px;border:1px solid #D9E3E5;background:#ffffff;color:#475569;font-size:13px;font-weight:600;cursor:pointer;';

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      cleanup();
      onCancel();
    }
  };

  const cleanup = () => {
    doc.removeEventListener('keydown', onKeyDown);
    if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
  };

  cancelBtn.onclick = () => {
    cleanup();
    onCancel();
  };
  overlay.onclick = (e) => {
    if (e.target === overlay) {
      cleanup();
      onCancel();
    }
  };
  doc.addEventListener('keydown', onKeyDown);

  card.appendChild(title);
  card.appendChild(desc);
  card.appendChild(btnHost);
  card.appendChild(cancelBtn);
  overlay.appendChild(card);
  doc.body.appendChild(overlay);

  gsi.renderButton(btnHost, {
    theme: 'outline',
    size: 'large',
    text: 'continue_with',
    shape: 'rectangular',
    width: 280,
    locale: 'id',
  });

  return cleanup;
}

/**
 * Google Sign-In untuk browser (Expo Web) memakai Google Identity Services (GIS).
 * Membutuhkan origin browser (mis. http://localhost:8081) terdaftar di Authorized JavaScript origins.
 */
async function signInWithGoogleWeb(): Promise<OAuthResult> {
  const clientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  if (!clientId) {
    return { status: 'error', message: 'EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID belum diatur.' };
  }

  const gsi = await loadGisWebScript();
  if (!gsi) {
    return { status: 'error', message: 'Gagal memuat Google Identity Services di browser.' };
  }

  return new Promise<OAuthResult>((resolve) => {
    let settled = false;
    let cleanupFallback: (() => void) | null = null;

    const finish = (result: OAuthResult) => {
      if (settled) return;
      settled = true;
      cleanupFallback?.();
      cleanupFallback = null;
      resolve(result);
    };

    try {
      gsi.initialize({
        client_id: clientId,
        callback: (resp) => {
          if (resp?.credential) {
            finish({ status: 'success', idToken: resp.credential });
          } else {
            finish({ status: 'error', message: 'ID token Google tidak ditemukan.' });
          }
        },
        auto_select: false,
        cancel_on_tap_outside: true,
        use_fedcm_for_prompt: false,
      });

      const showFallbackOrError = (reason: string) => {
        if (reason === 'unregistered_origin') {
          finish({
            status: 'error',
            message:
              'Origin browser ini belum terdaftar di Google Cloud Console (Authorized JavaScript origins).',
          });
          return;
        }
        if (gsi.renderButton) {
          cleanupFallback = openGoogleButtonFallbackModal(gsi, () => {
            finish({ status: 'cancelled' });
          });
          return;
        }
        finish({
          status: 'error',
          message: `Popup Google tidak dapat ditampilkan (${reason}). Pastikan cookie pihak ketiga / popup diizinkan.`,
        });
      };

      gsi.prompt((notification) => {
        if (settled) return;
        if (notification.isNotDisplayed?.()) {
          const reason = notification.getNotDisplayedReason?.() ?? 'unknown';
          showFallbackOrError(reason);
        } else if (notification.isSkippedMoment?.()) {
          const reason = notification.getSkippedReason?.() ?? 'skipped';
          showFallbackOrError(reason);
        } else if (notification.isDismissedMoment?.()) {
          finish({ status: 'cancelled' });
        }
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Gagal memulai login Google.';
      finish({ status: 'error', message: msg });
    }
  });
}

/**
 * Memuat @react-native-google-signin/google-signin secara aman.
 * Wajib cek TurboModuleRegistry.get('RNGoogleSignin') terlebih dahulu sebelum require()
 * agar Metro guardedLoadModule tidak memicu RedBox di Expo Go.
 */
function loadGoogleSignin(): typeof import('@react-native-google-signin/google-signin') | null {
  if (Platform.OS === 'web') return null;
  if (!TurboModuleRegistry.get('RNGoogleSignin')) return null;

  try {
    const mod =
      require('@react-native-google-signin/google-signin') as typeof import('@react-native-google-signin/google-signin');
    if (!mod?.GoogleSignin) return null;
    if (!googleConfigured) {
      mod.GoogleSignin.configure({
        webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || undefined,
        iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID || undefined,
      });
      googleConfigured = true;
    }
    return mod;
  } catch {
    return null;
  }
}

export async function signInWithGoogleNative(): Promise<OAuthResult> {
  if (Platform.OS === 'web') {
    return signInWithGoogleWeb();
  }

  const mod = loadGoogleSignin();
  if (!mod) return { status: 'unavailable' };

  try {
    if (Platform.OS === 'android') {
      await mod.GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    }
    const response = await mod.GoogleSignin.signIn();
    if (response.type === 'cancelled') {
      return { status: 'cancelled' };
    }
    const idToken = response.data?.idToken;
    if (!idToken) {
      return { status: 'error', message: 'ID token Google tidak ditemukan.' };
    }
    return { status: 'success', idToken };
  } catch (err: unknown) {
    const errObj = err as { code?: unknown; message?: string } | null;
    if (errObj?.code === mod.statusCodes?.SIGN_IN_CANCELLED) {
      return { status: 'cancelled' };
    }
    return { status: 'error', message: errObj?.message };
  }
}

/**
 * Memeriksa apakah Sign in with Apple tersedia di perangkat saat ini (iOS 13+).
 */
export async function isAppleAuthAvailable(): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  if (!requireOptionalNativeModule('ExpoAppleAuthentication')) return false;
  try {
    const AppleAuth =
      require('expo-apple-authentication') as typeof import('expo-apple-authentication');
    return await AppleAuth.isAvailableAsync();
  } catch {
    return false;
  }
}

export async function signInWithAppleNative(): Promise<OAuthResult> {
  if (Platform.OS !== 'ios') return { status: 'unavailable' };
  if (!requireOptionalNativeModule('ExpoAppleAuthentication')) return { status: 'unavailable' };
  try {
    const AppleAuth =
      require('expo-apple-authentication') as typeof import('expo-apple-authentication');
    const available = await AppleAuth.isAvailableAsync();
    if (!available) return { status: 'unavailable' };

    const credential = await AppleAuth.signInAsync({
      requestedScopes: [
        AppleAuth.AppleAuthenticationScope.FULL_NAME,
        AppleAuth.AppleAuthenticationScope.EMAIL,
      ],
    });
    if (!credential.identityToken) {
      return { status: 'error', message: 'Identity token Apple tidak ditemukan.' };
    }
    const parts = [credential.fullName?.givenName, credential.fullName?.familyName].filter(Boolean);
    const fullName = parts.length > 0 ? parts.join(' ').trim() : undefined;
    return { status: 'success', idToken: credential.identityToken, fullName };
  } catch (err: unknown) {
    const errObj = err as { code?: unknown; message?: string } | null;
    if (errObj?.code === 'ERR_REQUEST_CANCELED') {
      return { status: 'cancelled' };
    }
    return { status: 'error', message: errObj?.message };
  }
}
