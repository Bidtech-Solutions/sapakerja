import { useCallback, useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useFonts } from 'expo-font';
import { router, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useTranslation } from 'react-i18next';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { SapaKerjaLoader } from '@/components/SapaKerjaLoader';
import i18n from '@/i18n';
import { setAccessToken, setTokenLoader, setUnauthorizedHandler } from '@/lib/api';
import { wrapObserveRoot } from '@/lib/observe';
import { tokenStorage, userStore } from '@/lib/session';
import { isFirstRunOfBuild, runStartupUpdate } from '@/lib/startup-update';
import { colors, spacing, Text } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

// Daftarkan loader token sedini mungkin agar reload langsung di rute /(app)/* (mis. Expo Web)
// otomatis memulihkan Bearer token dari localStorage/SecureStore sebelum request API pertama.
setTokenLoader(() => tokenStorage.get());

// Splash native ditahan sampai pengecekan OTA awal selesai (lihat RootLayout).
SplashScreen.preventAutoHideAsync().catch(() => {});

/** Layar "Menyiapkan pembaruan…" baru muncul bila pengecekan OTA awal lebih lama dari ini. */
const UPDATE_SCREEN_DELAY_MS = 500;

/** checking: splash masih tampil | updating: UpdateScreen tampil | ready: aplikasi dirender. */
type StartupPhase = 'checking' | 'updating' | 'ready';

/**
 * Channel notifikasi Android (8+). Suara ditentukan per channel dan TIDAK bisa diubah setelah
 * channel dibuat di perangkat — untuk mengganti suara, pakai id channel baru (mis. `alarm-v2`).
 * Berkas suara harus terdaftar di plugin `expo-notifications` (`sounds`) pada app.json.
 * iOS tidak memakai channel: suara dipilih lewat field `sound` pada notifikasi.
 */
async function setupNotificationChannels() {
  if (Platform.OS === 'web') return;
  try {
    // Dimuat saat dibutuhkan agar Expo Go (tanpa dukungan penuh notifikasi) tidak gagal saat startup.
    const Notifications = await import('expo-notifications');
    // Tampilkan banner & putar suara custom bahkan saat app sedang terbuka (mis. di perusahaan lain).
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('alarm', {
        name: i18n.t('notification.channelAlarm'),
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'sapakerja_notification.wav',
      });
      await Notifications.setNotificationChannelAsync('info', {
        name: i18n.t('notification.channelInfo'),
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: 'sapakerja_notification_2.wav',
      });
    }
  } catch {
    // Channel hanya memengaruhi notifikasi; kegagalannya tidak boleh menghalangi aplikasi.
  }
}

/**
 * Layar penuh saat aplikasi mengunduh pembaruan OTA di pembukaan pertama sebuah build.
 * Latarnya sama dengan splash native supaya peralihannya tidak terlihat berkedip.
 */
function UpdateScreen() {
  const { t } = useTranslation();

  return (
    <View
      style={styles.updateScreen}
      accessibilityRole="progressbar"
      accessibilityLiveRegion="polite"
    >
      <SapaKerjaLoader mode="loop" size={96} variant="light" accessibilityLabel={t('startupUpdate.title')} />
      <Text style={styles.updateTitle}>{t('startupUpdate.title')}</Text>
      <Text style={styles.updateHint}>{t('startupUpdate.hint')}</Text>
    </View>
  );
}

/** Batas pengaman maksimum layar intro splash agar total waktu tambahan tidak melebihi 1,5 detik. */
const SPLASH_INTRO_MAX_MS = 1450;

/**
 * Root layout (Expo Router). Nanti di sini: provider auth + React Query,
 * dan pemisahan grup route (auth) vs (app).
 */
function RootLayout() {
  // Muat Plus Jakarta Sans secara runtime agar konsisten di Expo Web, Expo Go, Android, dan iOS.
  const [fontsLoaded, fontError] = useFonts({
    'PlusJakartaSans-Regular': require('../../assets/fonts/PlusJakartaSans-Regular.ttf'),
    'PlusJakartaSans-Medium': require('../../assets/fonts/PlusJakartaSans-Medium.ttf'),
    'PlusJakartaSans-SemiBold': require('../../assets/fonts/PlusJakartaSans-SemiBold.ttf'),
    'PlusJakartaSans-Bold': require('../../assets/fonts/PlusJakartaSans-Bold.ttf'),
    'PlusJakartaSans-ExtraBold': require('../../assets/fonts/PlusJakartaSans-ExtraBold.ttf'),
  });
  const fontsReady = fontsLoaded || Boolean(fontError);

  // Pembukaan pertama di build native ini: cek OTA di depan. Selain itu langsung 'ready' tanpa
  // menunggu apa pun (pengecekan penanda sinkron; unduhan OTA berjalan di latar belakang).
  const [phase, setPhase] = useState<StartupPhase>(() =>
    isFirstRunOfBuild() ? 'checking' : 'ready',
  );
  // Transisi animasi intro SapaKerja (~1,2 dtk) setelah SplashScreen native disembunyikan.
  const [introDone, setIntroDone] = useState(false);

  const handleIntroFinish = useCallback(() => {
    setIntroDone(true);
  }, []);

  useEffect(() => {
    if (!fontsReady || phase !== 'ready' || introDone) return;
    const guardTimer = setTimeout(() => {
      setIntroDone(true);
    }, SPLASH_INTRO_MAX_MS);
    return () => clearTimeout(guardTimer);
  }, [fontsReady, phase, introDone]);

  useEffect(() => {
    if (phase !== 'checking') return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) setPhase((p) => (p === 'checking' ? 'updating' : p));
    }, UPDATE_SCREEN_DELAY_MS);

    runStartupUpdate()
      .then((result) => !cancelled && setPhase(result === 'reloading' ? 'updating' : 'ready'))
      .catch(() => !cancelled && setPhase('ready'))
      .finally(() => clearTimeout(timer));

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // Hanya dijalankan sekali saat mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Tunggu font siap dan pengecekan OTA selesai sebelum menyembunyikan splash.
  useEffect(() => {
    if (fontsReady && phase !== 'checking') void SplashScreen.hideAsync().catch(() => {});
  }, [fontsReady, phase]);

  useEffect(() => {
    void setupNotificationChannels();
    if (Platform.OS === 'web') return;
    let subscription: { remove: () => void } | null = null;
    let cancelled = false;

    import('expo-notifications')
      .then((Notifications) => {
        if (cancelled) return;
        subscription = Notifications.addNotificationResponseReceivedListener((response) => {
          const data = (response?.notification?.request?.content?.data ?? {}) as Record<
            string,
            unknown
          >;
          const targetCompanyId = Number(data.companyId ?? 0);
          const notifType = String(data.type ?? '');

          if (targetCompanyId > 0) {
            const store = useWorkspaceStore.getState();
            const found = store.memberships.find(
              (m) => m.companyId === targetCompanyId && !m.isLocked,
            );
            if (found) {
              const wantsManage =
                (notifType === 'member_joined_via_link' || notifType === 'billing_reminder') &&
                (found.role === 'owner' || found.role === 'admin');
              store.selectWorkspace(found.companyId, wantsManage ? 'manage' : 'general');
            }
          }

          if (notifType === 'leave_reviewed') {
            router.push('/(app)/leaves');
          } else if (notifType === 'billing_reminder') {
            router.push('/(app)/billing');
          } else if (notifType === 'member_joined_via_link') {
            router.push('/(app)/manage-members');
          } else {
            router.replace('/(app)/notifications');
          }
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  // Token ditolak server (kedaluwarsa/dicabut): bersihkan sesi lalu minta login ulang.
  // Antrean absen offline tidak dihapus dan akan dikirim setelah login berikutnya.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAccessToken(null);
      void tokenStorage.clear();
      void userStore.clearCurrentUser();
      if (router.canDismiss()) {
        router.dismissAll();
      }
      router.replace('/(auth)/login');
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  if (!fontsReady || phase === 'checking') return null;
  if (phase === 'updating') {
    return (
      <>
        <StatusBar style="light" />
        <UpdateScreen />
      </>
    );
  }
  if (!introDone) {
    return (
      <View style={styles.introScreen}>
        <StatusBar style="light" />
        <SapaKerjaLoader
          mode="intro"
          size={200}
          variant="light"
          onFinish={handleIntroFinish}
        />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
          animation: 'slide_from_right',
        }}
      >
        <Stack.Screen name="index" options={{ animation: 'fade' }} />
        <Stack.Screen
          name="(auth)/login"
          options={{
            gestureEnabled: false,
            animation: 'fade',
          }}
        />
        <Stack.Screen name="(app)/home" options={{ animation: 'none' }} />
        <Stack.Screen name="(app)/notifications" options={{ animation: 'none' }} />
        <Stack.Screen name="(app)/payslips" options={{ animation: 'none' }} />
        <Stack.Screen name="(app)/profile" options={{ animation: 'none' }} />
        <Stack.Screen name="(app)/leaves" options={{ animation: 'none' }} />
        <Stack.Screen name="(app)/manage-members" options={{ animation: 'none' }} />
        <Stack.Screen name="(app)/billing" options={{ animation: 'none' }} />
        <Stack.Screen name="(app)/workspace" options={{ animation: 'none' }} />
        <Stack.Screen
          name="(app)/attendance"
          options={{
            animation: 'slide_from_bottom',
          }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  introScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.splash,
  },
  updateScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xxl,
    backgroundColor: colors.splash,
  },
  updateTitle: {
    marginTop: spacing.xl,
    fontSize: 18,
    fontWeight: '700',
    color: colors.surface,
    textAlign: 'center',
  },
  updateHint: {
    marginTop: spacing.sm,
    fontSize: 13,
    color: colors.surface,
    opacity: 0.85,
    textAlign: 'center',
  },
});

// Expo Observe: mengukur Time to First Render secara otomatis (fallback aman bila modul native tidak tersedia).
export default wrapObserveRoot(RootLayout);
