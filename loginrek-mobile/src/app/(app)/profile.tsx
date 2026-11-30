import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import Constants from 'expo-constants';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Updates from 'expo-updates';
import { useTranslation } from 'react-i18next';
import { Feather } from '@expo/vector-icons';

import { AppHeader } from '@/components/AppHeader';
import { SapaKerjaLoader } from '@/components/SapaKerjaLoader';
import { SapaKerjaLoaderOverlay } from '@/components/SapaKerjaLoaderOverlay';
import {
  ApiError,
  authApi,
  env,
  getMediaUrl,
  setAccessToken,
  type LinkedIdentity,
} from '@/lib/api';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { signInWithAppleNative, signInWithGoogleNative } from '@/lib/oauth';
import { classifyPermission, mediaLibraryPermission } from '@/lib/permissions';
import { tokenStorage, userStore, type UserAccount } from '@/lib/session';
import { colors, radius, Text, TextInput } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

type ProfileSubView = 'menu' | 'my_profile' | 'change_email' | 'identities' | 'security' | 'about';

type AppInfo = {
  environment: string;
  versionLine: string;
  ota: string;
};

type RawAppInfo = {
  appEnv: string;
  nativeVersion: string | null;
  nativeBuild: string | null;
  configVersion: string | null;
  isEmbeddedLaunch: boolean;
  updateId: string | null;
  publishId: string | null;
};

function capitalize(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

function buildAppInfo(raw: RawAppInfo, embeddedLabel: string): AppInfo {
  const version = raw.nativeVersion ?? raw.configVersion;
  const parts = [
    version ? `v${version}` : null,
    raw.nativeBuild ? `Build (${raw.nativeBuild})` : null,
  ];

  let ota = embeddedLabel;
  if (!raw.isEmbeddedLaunch) {
    ota = raw.publishId ?? (raw.updateId ? raw.updateId.slice(0, 8) : embeddedLabel);
  }

  return {
    environment: capitalize(raw.appEnv),
    versionLine: parts.filter(Boolean).join(' ') || '-',
    ota,
  };
}

function readApplication(): { version: string | null; build: string | null } {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Application = require('expo-application') as typeof import('expo-application');
    return {
      version: Application.nativeApplicationVersion,
      build: Application.nativeBuildVersion,
    };
  } catch {
    return { version: null, build: null };
  }
}

function readPublishId(): string | null {
  const metadata = (Updates.manifest as { metadata?: Record<string, unknown> } | undefined)
    ?.metadata;
  const value = metadata?.publishId;
  return typeof value === 'string' && value ? value : null;
}

function getAppInfo(embeddedLabel: string): AppInfo {
  const app = readApplication();
  return buildAppInfo(
    {
      appEnv: env.appEnv,
      nativeVersion: app.version,
      nativeBuild: app.build,
      configVersion: Constants.expoConfig?.version ?? null,
      isEmbeddedLaunch: Updates.isEmbeddedLaunch,
      updateId: Updates.updateId,
      publishId: readPublishId(),
    },
    embeddedLabel,
  );
}

function getRoleLabel(role?: string | null): string {
  if (role === 'owner') return 'Owner';
  if (role === 'admin') return 'Admin';
  return 'Karyawan';
}

export default function ProfileScreen() {
  const { t } = useTranslation();
  const appInfo = useMemo(() => getAppInfo(t('appInfo.embedded')), [t]);
  const { activeCompanyId, memberships, reset: resetWorkspace } = useWorkspaceStore();

  const [subView, setSubView] = useState<ProfileSubView>('menu');
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [identities, setIdentities] = useState<LinkedIdentity[]>([]);
  const [identitiesLoaded, setIdentitiesLoaded] = useState(false);
  const [oauthBusy, setOauthBusy] = useState<'google' | 'apple' | null>(null);
  const [oauthNotice, setOauthNotice] = useState<{
    tone: 'error' | 'success';
    text: string;
  } | null>(null);

  // Form ganti kata sandi
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);

  // Form ubah email dengan verifikasi OTP ke email baru
  const [newEmailInput, setNewEmailInput] = useState('');
  const [emailOtpCode, setEmailOtpCode] = useState('');
  const [emailOtpSent, setEmailOtpSent] = useState(false);
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailNotice, setEmailNotice] = useState<{
    tone: 'error' | 'success';
    text: string;
  } | null>(null);

  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [imageError, setImageError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  // Efek memudar putih saat scroll pada sub-tampilan
  const [topFadeOpacity] = useState(() => new Animated.Value(0));
  const [bottomFadeOpacity] = useState(() => new Animated.Value(0));
  const scrollMetrics = useRef({ y: 0, viewH: 0, contentH: 0 });

  const updateEdgeFades = useCallback(
    (y: number, viewH: number, contentH: number) => {
      const topTarget = Math.min(1, Math.max(0, (y - 2) / 24));
      const remaining = contentH - (y + viewH);
      const bottomTarget = contentH > viewH + 4 ? Math.min(1, Math.max(0, remaining / 28)) : 0;
      topFadeOpacity.setValue(topTarget);
      bottomFadeOpacity.setValue(bottomTarget);
    },
    [topFadeOpacity, bottomFadeOpacity],
  );

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      scrollMetrics.current = {
        y: contentOffset.y,
        viewH: layoutMeasurement.height,
        contentH: contentSize.height,
      };
      updateEdgeFades(contentOffset.y, layoutMeasurement.height, contentSize.height);
    },
    [updateEdgeFades],
  );

  const handleLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const viewH = e.nativeEvent.layout.height;
      scrollMetrics.current.viewH = viewH;
      updateEdgeFades(scrollMetrics.current.y, viewH, scrollMetrics.current.contentH);
    },
    [updateEdgeFades],
  );

  const handleContentSizeChange = useCallback(
    (_w: number, contentH: number) => {
      scrollMetrics.current.contentH = contentH;
      updateEdgeFades(scrollMetrics.current.y, scrollMetrics.current.viewH, contentH);
    },
    [updateEdgeFades],
  );

  const currentCompany =
    memberships.find((m) => m.companyId === activeCompanyId) ??
    (memberships.length === 1 ? memberships[0] : null);

  const googleIdentity = identities.find((id) => id.provider === 'google') ?? null;
  const appleIdentity = identities.find((id) => id.provider === 'apple') ?? null;

  const loadUser = useCallback(async () => {
    const u = await userStore.getCurrentUser();
    if (!u) {
      router.replace('/(auth)/login');
      return;
    }
    setCurrentUser(u);
    setImageError(false);

    const [meRes, identitiesRes] = await Promise.allSettled([
      authApi.me(),
      authApi.listIdentities(),
    ]);

    if (meRes.status === 'fulfilled' && meRes.value?.data) {
      const serverUser = meRes.value.data;
      const nextFullName = serverUser.fullName || u.fullName;
      const nextEmail = serverUser.email || u.email;
      const nextAvatar = serverUser.avatarUrl ?? u.avatarUrl;
      if (nextFullName !== u.fullName || nextEmail !== u.email || nextAvatar !== u.avatarUrl) {
        const updated: UserAccount = {
          ...u,
          fullName: nextFullName,
          email: nextEmail,
          avatarUrl: nextAvatar,
        };
        await userStore.setCurrentUser(updated);
        setCurrentUser(updated);
      }
    }

    if (identitiesRes.status === 'fulfilled' && Array.isArray(identitiesRes.value?.data)) {
      setIdentities(identitiesRes.value.data);
    }
    setIdentitiesLoaded(true);
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      loadUser().catch(() => {
        if (!active) return;
      });
      return () => {
        active = false;
      };
    }, [loadUser]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadUser();
    setRefreshing(false);
  }, [loadUser]);

  const openSubView = (next: ProfileSubView) => {
    setOauthNotice(null);
    setEmailNotice(null);
    topFadeOpacity.setValue(0);
    bottomFadeOpacity.setValue(0);
    setSubView(next);
  };

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const timer = setInterval(() => {
      setEmailCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [emailCooldown]);

  async function handleRequestEmailChange() {
    if (emailBusy) return;
    const cleaned = newEmailInput.trim().toLowerCase();
    const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    setEmailNotice(null);
    if (!cleaned || !emailPattern.test(cleaned)) {
      setEmailNotice({ tone: 'error', text: 'Masukkan alamat email pribadi yang valid.' });
      return;
    }
    if (cleaned.endsWith('.sapakerja.com')) {
      setEmailNotice({
        tone: 'error',
        text: 'Gunakan alamat email pribadi (bukan domain internal perusahaan).',
      });
      return;
    }
    if (currentUser?.email && cleaned === currentUser.email.trim().toLowerCase()) {
      setEmailNotice({ tone: 'error', text: 'Email baru tidak boleh sama dengan email saat ini.' });
      return;
    }

    setEmailBusy(true);
    try {
      const res = await authApi.requestEmailChange(cleaned);
      setNewEmailInput(res.data?.newEmail || cleaned);
      setEmailOtpSent(true);
      setEmailCooldown(60);
      setEmailNotice({
        tone: 'success',
        text: `Kode OTP 6 digit telah dikirim ke ${res.data?.newEmail || cleaned}. Berlaku selama 10 menit.`,
      });
    } catch (err: unknown) {
      setEmailNotice({
        tone: 'error',
        text: err instanceof ApiError ? err.message : 'Gagal mengirim kode OTP ke email baru.',
      });
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleVerifyEmailChange() {
    if (emailBusy) return;
    const cleanedEmail = newEmailInput.trim().toLowerCase();
    const cleanedCode = emailOtpCode.replace(/\D/g, '').trim();

    setEmailNotice(null);
    if (cleanedCode.length < 6) {
      setEmailNotice({ tone: 'error', text: 'Masukkan kode OTP 6 digit dari email baru Anda.' });
      return;
    }

    setEmailBusy(true);
    try {
      const res = await authApi.verifyEmailChange(cleanedEmail, cleanedCode);
      const nextEmail = res.data?.user?.email || cleanedEmail;
      if (currentUser) {
        const updated: UserAccount = { ...currentUser, email: nextEmail };
        await userStore.setCurrentUser(updated);
        setCurrentUser(updated);
      }
      setEmailOtpSent(false);
      setEmailOtpCode('');
      setNewEmailInput('');
      setEmailCooldown(0);
      setEmailNotice({
        tone: 'success',
        text: `Email utama berhasil diubah menjadi ${nextEmail}.`,
      });
    } catch (err: unknown) {
      setEmailNotice({
        tone: 'error',
        text:
          err instanceof ApiError ? err.message : 'Kode verifikasi tidak valid atau kedaluwarsa.',
      });
    } finally {
      setEmailBusy(false);
    }
  }

  function handleResetEmailFlow() {
    setEmailOtpSent(false);
    setEmailOtpCode('');
    setEmailNotice(null);
  }

  async function handleLinkProvider(provider: 'google' | 'apple') {
    if (oauthBusy) return;
    setOauthNotice(null);
    setOauthBusy(provider);
    try {
      const oauthRes =
        provider === 'google' ? await signInWithGoogleNative() : await signInWithAppleNative();

      if (oauthRes.status === 'cancelled') {
        return;
      }
      if (oauthRes.status === 'unavailable') {
        setOauthNotice({
          tone: 'error',
          text:
            provider === 'google'
              ? 'Login Google membutuhkan development/production build (tidak tersedia di Expo Go).'
              : 'Login Apple hanya tersedia di perangkat iOS 13+ pada development/production build.',
        });
        return;
      }
      if (oauthRes.status === 'error') {
        setOauthNotice({
          tone: 'error',
          text: oauthRes.message || `Gagal menghubungkan akun ${capitalize(provider)}.`,
        });
        return;
      }

      const linked = await authApi.linkIdentity(provider, oauthRes.idToken);
      if (linked.data?.identity) {
        setIdentities((prev) => [
          ...prev.filter((item) => item.provider !== provider),
          linked.data.identity,
        ]);
      }
      if (linked.data?.emailReplaced) {
        await loadUser();
      }
      setOauthNotice({
        tone: 'success',
        text: `Akun ${capitalize(provider)} berhasil dikaitkan ke profil Anda.`,
      });
    } catch (err: unknown) {
      setOauthNotice({
        tone: 'error',
        text:
          err instanceof ApiError
            ? err.message
            : `Gagal mengaitkan akun ${capitalize(provider)}. Silakan coba lagi.`,
      });
    } finally {
      setOauthBusy(null);
    }
  }

  async function handleUnlinkProvider(provider: 'google' | 'apple') {
    if (oauthBusy) return;
    setOauthNotice(null);
    setOauthBusy(provider);
    try {
      await authApi.unlinkIdentity(provider);
      setIdentities((prev) => prev.filter((item) => item.provider !== provider));
      setOauthNotice({
        tone: 'success',
        text: `Tautan akun ${capitalize(provider)} berhasil diputuskan.`,
      });
    } catch (err: unknown) {
      setOauthNotice({
        tone: 'error',
        text:
          err instanceof ApiError ? err.message : `Gagal memutuskan akun ${capitalize(provider)}.`,
      });
    } finally {
      setOauthBusy(null);
    }
  }

  async function handleSavePassword() {
    if (!currentPassword && !newPassword) {
      Alert.alert(t('profile.autoSavedTitle'), t('profile.autoSavedBody'));
      return;
    }
    if (!currentPassword) {
      Alert.alert(t('common.notice'), t('profile.enterCurrent'));
      return;
    }
    if (!newPassword) {
      Alert.alert(t('common.notice'), t('profile.enterNew'));
      return;
    }
    if (newPassword.length < 8) {
      Alert.alert(t('common.notice'), t('profile.minLength'));
      return;
    }

    setSavingPassword(true);
    try {
      await authApi.updateProfile({
        currentPassword: currentPassword.trim(),
        newPassword: newPassword.trim(),
      });
      setCurrentPassword('');
      setNewPassword('');
      Alert.alert(t('profile.passwordUpdatedTitle'), t('profile.passwordUpdatedBody'));
    } catch (apiErr: unknown) {
      if (apiErr instanceof ApiError) {
        const credentialError = [400, 401, 403].includes(apiErr.status);
        Alert.alert(
          t('profile.failedTitle'),
          credentialError
            ? t('profile.wrongPassword')
            : apiErr.message || t('profile.wrongPassword'),
        );
      } else {
        Alert.alert(t('profile.noConnectionTitle'), t('profile.noConnectionBody'));
      }
    } finally {
      setSavingPassword(false);
    }
  }

  async function handleChangePhoto() {
    try {
      let permission = await mediaLibraryPermission.get();
      let permState = classifyPermission(permission);
      if (permState === 'undetermined' || permState === 'canAsk') {
        permission = await mediaLibraryPermission.request();
        permState = classifyPermission(permission);
      }

      if (permState !== 'granted') {
        Alert.alert(
          t('permission.gallery.blockedTitle'),
          t('permission.gallery.blockedBody'),
          permState === 'blocked'
            ? [
                { text: t('common.cancel'), style: 'cancel' },
                { text: t('common.openSettings'), onPress: () => void Linking.openSettings() },
              ]
            : [{ text: t('common.ok') }],
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.35,
        base64: true,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const asset = result.assets[0];
        const base64Data = asset.base64 ? `data:image/jpeg;base64,${asset.base64}` : asset.uri;
        setIsUploadingPhoto(true);

        const updated = await userStore.updateAvatar(base64Data);
        if (updated) {
          setCurrentUser(updated);
        }

        let syncedToServer = false;
        if (currentUser?.email) {
          try {
            const apiRes = await authApi.updateProfile({
              avatarUrl: base64Data,
            });
            if (apiRes?.user?.avatarUrl) {
              await userStore.updateAvatar(apiRes.user.avatarUrl);
            }
            syncedToServer = true;
          } catch (apiErr: unknown) {
            const msg = apiErr instanceof Error ? apiErr.message : '';
            console.warn('Gagal sync foto ke server:', msg);
          }
        }

        Alert.alert(
          t('profile.photoUpdatedTitle'),
          syncedToServer ? t('profile.photoSynced') : t('profile.photoLocalOnly'),
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : t('profile.photoFailedBody');
      Alert.alert(t('profile.photoFailedTitle'), msg);
    } finally {
      setIsUploadingPhoto(false);
    }
  }

  async function executeLogout() {
    setShowLogoutModal(false);
    await authApi.logout().catch(() => {});
    await userStore.clearCurrentUser();
    await tokenStorage.clear();
    setAccessToken(null);
    resetWorkspace();
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace('/(auth)/login');
  }

  const resolvedAvatarUrl = getMediaUrl(currentUser?.avatarUrl);
  const displayFullName = currentUser?.fullName || t('common.employee');
  const displayEmail = currentUser?.email || '—';

  const subViewTitles: Record<
    Exclude<ProfileSubView, 'menu'>,
    { title: string; subtitle: string }
  > = {
    my_profile: { title: 'Profil Saya', subtitle: 'Data identitas & perusahaan aktif' },
    change_email: { title: 'Ubah Email', subtitle: 'Verifikasi OTP ke alamat email baru' },
    identities: { title: 'Akun Terhubung', subtitle: 'Kaitkan akun Google atau Apple Anda' },
    security: { title: 'Keamanan & Kata Sandi', subtitle: 'Perbarui kata sandi masuk akun' },
    about: { title: 'Tentang Aplikasi', subtitle: 'Informasi versi & rilis SapaKerja' },
  };

  const renderProviderRow = (
    provider: 'google' | 'apple',
    identity: LinkedIdentity | null,
    logoSource: number,
  ) => {
    const label = provider === 'google' ? 'Google' : 'Apple';
    const busy = oauthBusy === provider;

    return (
      <View style={styles.providerRow}>
        <View style={styles.providerLogoBox}>
          <Image source={logoSource} style={styles.providerLogo} resizeMode="contain" />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.providerName}>{label}</Text>
          <Text style={styles.providerSub} numberOfLines={1}>
            {identity
              ? `${identity.providerEmail}${identity.isSignupProvider ? ' · Utama' : ''}`
              : identitiesLoaded
                ? 'Belum terhubung'
                : 'Memeriksa status...'}
          </Text>
        </View>

        {identity ? (
          identity.isSignupProvider ? (
            <View style={styles.linkedPill}>
              <Text style={styles.linkedPillText}>Terhubung</Text>
            </View>
          ) : (
            <Pressable
              style={({ pressed }) => [styles.unlinkBtn, pressed && styles.btnPressed]}
              onPress={() => void handleUnlinkProvider(provider)}
              disabled={oauthBusy !== null}
            >
              {busy ? (
                <ActivityIndicator size="small" color="#B91C1C" />
              ) : (
                <Text style={styles.unlinkBtnText}>Putuskan</Text>
              )}
            </Pressable>
          )
        ) : (
          <Pressable
            style={({ pressed }) => [styles.linkBtn, pressed && styles.btnPressed]}
            onPress={() => void handleLinkProvider(provider)}
            disabled={oauthBusy !== null}
          >
            {busy ? (
              <ActivityIndicator size="small" color={colors.surface} />
            ) : (
              <Text style={styles.linkBtnText}>Kaitkan</Text>
            )}
          </Pressable>
        )}
      </View>
    );
  };

  // =========================================================================
  // SUB-TAMPILAN (Profil Saya / Akun Terhubung / Keamanan / Tentang Aplikasi)
  // =========================================================================
  if (subView !== 'menu') {
    const meta = subViewTitles[subView];
    return (
      <View style={styles.subScreen}>
        <StatusBar style="dark" />

        <AppHeader title={meta.title} />

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.scrollWrap}>
            <ScrollView
              contentContainerStyle={styles.subScrollContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              onScroll={handleScroll}
              onLayout={handleLayout}
              onContentSizeChange={handleContentSizeChange}
              scrollEventThrottle={16}
            >
              <View style={styles.inner}>
                {subView === 'my_profile' ? (
                  <View style={styles.detailCard}>
                    <View style={styles.subAvatarWrap}>
                      <Pressable
                        onPress={handleChangePhoto}
                        disabled={isUploadingPhoto}
                        style={styles.avatarWrapper}
                      >
                        <Image
                          source={
                            !imageError && resolvedAvatarUrl
                              ? { uri: resolvedAvatarUrl }
                              : require('@/assets/default-avatar.png')
                          }
                          style={styles.avatarImage}
                          resizeMode="cover"
                          onError={() => setImageError(true)}
                        />
                        {isUploadingPhoto ? (
                          <View style={styles.avatarLoadingOverlay}>
                            <SapaKerjaLoader mode="loop" size={28} variant="light" />
                          </View>
                        ) : null}
                        <View style={styles.cameraBadge}>
                          <Feather name="camera" size={14} color={colors.surface} />
                        </View>
                      </Pressable>
                      <Pressable onPress={handleChangePhoto} disabled={isUploadingPhoto}>
                        <Text style={styles.changePhotoText}>
                          {isUploadingPhoto ? t('profile.updatingPhoto') : t('profile.changePhoto')}
                        </Text>
                      </Pressable>
                    </View>

                    <View style={styles.detailDivider} />

                    <View style={styles.infoRow}>
                      <Text style={styles.infoLabel}>Nama Lengkap</Text>
                      <Text style={styles.infoValue}>{displayFullName}</Text>
                    </View>
                    <View style={styles.detailDivider} />
                    <Pressable
                      style={({ pressed }) => [styles.infoRow, pressed && { opacity: 0.7 }]}
                      onPress={() => openSubView('change_email')}
                      accessibilityRole="button"
                      accessibilityLabel="Ubah email akun"
                    >
                      <Text style={styles.infoLabel}>Email</Text>
                      <View style={styles.infoValueLink}>
                        <Text style={styles.infoValue} numberOfLines={1}>
                          {displayEmail}
                        </Text>
                        <Feather name="chevron-right" size={15} color="#94A3B8" />
                      </View>
                    </Pressable>
                    <View style={styles.detailDivider} />
                    <Pressable
                      style={({ pressed }) => [styles.infoRow, pressed && { opacity: 0.7 }]}
                      onPress={() => router.replace('/(app)/workspace')}
                    >
                      <Text style={styles.infoLabel}>Perusahaan Aktif</Text>
                      <View style={styles.infoValueLink}>
                        <Text style={styles.infoValue} numberOfLines={1}>
                          {currentCompany ? currentCompany.companyName : 'Belum dipilih'}
                        </Text>
                        <Feather name="chevron-right" size={15} color="#94A3B8" />
                      </View>
                    </Pressable>
                    {currentCompany ? (
                      <>
                        <View style={styles.detailDivider} />
                        <View style={styles.infoRow}>
                          <Text style={styles.infoLabel}>Peran & Paket</Text>
                          <Text style={styles.infoValue}>
                            {getRoleLabel(currentCompany.role)} · Paket {currentCompany.planName}
                          </Text>
                        </View>
                      </>
                    ) : null}
                  </View>
                ) : null}

                {subView === 'change_email' ? (
                  <>
                    {displayEmail.toLowerCase().endsWith('.sapakerja.com') ? (
                      <View style={styles.warningBanner}>
                        <Feather name="alert-triangle" size={15} color="#B45309" />
                        <Text style={styles.warningText}>
                          Akun Anda masih memakai email internal perusahaan. Disarankan mengganti ke
                          email pribadi agar dapat menerima kode pemulihan sandi &amp; undangan.
                        </Text>
                      </View>
                    ) : null}

                    {emailNotice ? (
                      <View
                        style={
                          emailNotice.tone === 'success' ? styles.successBanner : styles.errorBanner
                        }
                      >
                        <Feather
                          name={emailNotice.tone === 'success' ? 'check-circle' : 'alert-circle'}
                          size={15}
                          color={emailNotice.tone === 'success' ? '#047857' : colors.danger}
                        />
                        <Text
                          style={
                            emailNotice.tone === 'success' ? styles.successText : styles.errorText
                          }
                        >
                          {emailNotice.text}
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.detailCard}>
                      <View style={styles.fieldGroup}>
                        <Text style={styles.fieldLabel}>Email Saat Ini</Text>
                        <View style={styles.readonlyInputBox}>
                          <Text style={styles.readonlyInputText} numberOfLines={1}>
                            {displayEmail}
                          </Text>
                        </View>
                      </View>

                      <View style={styles.fieldGroup}>
                        <Text style={styles.fieldLabel}>Email Baru</Text>
                        <TextInput
                          style={[styles.plainInput, emailOtpSent && styles.plainInputDisabled]}
                          value={newEmailInput}
                          onChangeText={setNewEmailInput}
                          placeholder="nama@emailpribadi.com"
                          placeholderTextColor="#94A3B8"
                          keyboardType="email-address"
                          autoCapitalize="none"
                          autoCorrect={false}
                          editable={!emailOtpSent && !emailBusy}
                        />
                        <Text style={styles.fieldHelperText}>
                          Kode OTP 6 digit akan dikirim ke email baru untuk verifikasi kepemilikan.
                        </Text>
                      </View>

                      {emailOtpSent ? (
                        <>
                          <View style={styles.fieldGroup}>
                            <Text style={styles.fieldLabel}>Kode Verifikasi OTP (6 Digit)</Text>
                            <TextInput
                              style={styles.otpInput}
                              value={emailOtpCode}
                              onChangeText={(txt) =>
                                setEmailOtpCode(txt.replace(/\D/g, '').slice(0, 6))
                              }
                              placeholder="000000"
                              placeholderTextColor="#94A3B8"
                              keyboardType="number-pad"
                              maxLength={6}
                              editable={!emailBusy}
                            />
                          </View>

                          <Pressable
                            style={({ pressed }) => [
                              styles.primaryBtn,
                              pressed && styles.primaryBtnPressed,
                              emailBusy && styles.btnDisabled,
                            ]}
                            onPress={() => void handleVerifyEmailChange()}
                            disabled={emailBusy}
                            accessibilityRole="button"
                          >
                            {emailBusy ? (
                              <ActivityIndicator color={colors.surface} size="small" />
                            ) : (
                              <Text style={styles.primaryBtnText}>
                                Verifikasi &amp; Simpan Email
                              </Text>
                            )}
                          </Pressable>

                          <View style={styles.otpSecondaryRow}>
                            <Pressable
                              style={({ pressed }) => [
                                styles.otpLinkBtn,
                                (emailCooldown > 0 || emailBusy) && styles.btnDisabled,
                                pressed && { opacity: 0.7 },
                              ]}
                              onPress={() => void handleRequestEmailChange()}
                              disabled={emailCooldown > 0 || emailBusy}
                            >
                              <Text style={styles.otpLinkText}>
                                {emailCooldown > 0
                                  ? `Kirim Ulang (${emailCooldown}d)`
                                  : 'Kirim Ulang OTP'}
                              </Text>
                            </Pressable>

                            <Pressable
                              style={({ pressed }) => [
                                styles.otpLinkBtn,
                                pressed && { opacity: 0.7 },
                              ]}
                              onPress={handleResetEmailFlow}
                              disabled={emailBusy}
                            >
                              <Text style={styles.otpLinkMutedText}>Ganti Alamat Email</Text>
                            </Pressable>
                          </View>
                        </>
                      ) : (
                        <Pressable
                          style={({ pressed }) => [
                            styles.primaryBtn,
                            pressed && styles.primaryBtnPressed,
                            emailBusy && styles.btnDisabled,
                          ]}
                          onPress={() => void handleRequestEmailChange()}
                          disabled={emailBusy}
                          accessibilityRole="button"
                        >
                          {emailBusy ? (
                            <ActivityIndicator color={colors.surface} size="small" />
                          ) : (
                            <Text style={styles.primaryBtnText}>Kirim Kode OTP</Text>
                          )}
                        </Pressable>
                      )}
                    </View>
                  </>
                ) : null}

                {subView === 'identities' ? (
                  <>
                    {oauthNotice ? (
                      <View
                        style={
                          oauthNotice.tone === 'success' ? styles.successBanner : styles.errorBanner
                        }
                      >
                        <Feather
                          name={oauthNotice.tone === 'success' ? 'check-circle' : 'alert-circle'}
                          size={15}
                          color={oauthNotice.tone === 'success' ? '#047857' : colors.danger}
                        />
                        <Text
                          style={
                            oauthNotice.tone === 'success' ? styles.successText : styles.errorText
                          }
                        >
                          {oauthNotice.text}
                        </Text>
                      </View>
                    ) : null}

                    <View style={styles.detailCard}>
                      <Text style={styles.helperIntro}>
                        Pengguna yang mendaftar dengan email dapat mengaitkan akun Google atau Apple
                        untuk masuk lebih cepat.
                      </Text>
                      <View style={styles.detailDivider} />
                      {renderProviderRow(
                        'google',
                        googleIdentity,
                        require('@/assets/google-logo.png'),
                      )}
                      <View style={styles.providerDivider} />
                      {renderProviderRow(
                        'apple',
                        appleIdentity,
                        require('@/assets/apple-logo.png'),
                      )}
                    </View>
                  </>
                ) : null}

                {subView === 'security' ? (
                  <View style={styles.detailCard}>
                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>{t('profile.currentPassword')}</Text>
                      <View style={styles.inputBoxWithIcon}>
                        <TextInput
                          style={styles.textInputFlex}
                          value={currentPassword}
                          onChangeText={setCurrentPassword}
                          placeholder={t('profile.currentPasswordPlaceholder')}
                          placeholderTextColor="#94A3B8"
                          secureTextEntry={!showCurrentPassword}
                        />
                        <Pressable
                          onPress={() => setShowCurrentPassword((prev) => !prev)}
                          hitSlop={8}
                          style={styles.eyeIconBox}
                        >
                          <Feather
                            name={showCurrentPassword ? 'eye-off' : 'eye'}
                            size={17}
                            color="#64748B"
                          />
                        </Pressable>
                      </View>
                    </View>

                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>{t('profile.newPassword')}</Text>
                      <View style={styles.inputBoxWithIcon}>
                        <TextInput
                          style={styles.textInputFlex}
                          value={newPassword}
                          onChangeText={setNewPassword}
                          placeholder={t('profile.newPasswordPlaceholder')}
                          placeholderTextColor="#94A3B8"
                          secureTextEntry={!showNewPassword}
                        />
                        <Pressable
                          onPress={() => setShowNewPassword((prev) => !prev)}
                          hitSlop={8}
                          style={styles.eyeIconBox}
                        >
                          <Feather
                            name={showNewPassword ? 'eye-off' : 'eye'}
                            size={17}
                            color="#64748B"
                          />
                        </Pressable>
                      </View>
                    </View>

                    <Pressable
                      onPress={handleSavePassword}
                      disabled={savingPassword}
                      style={({ pressed }) => [
                        styles.saveButton,
                        pressed && styles.saveButtonPressed,
                        savingPassword && styles.btnDisabled,
                      ]}
                    >
                      <Text style={styles.saveButtonText}>
                        {savingPassword ? 'Menyimpan…' : t('profile.save')}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}

                {subView === 'about' ? (
                  <View style={styles.detailCard}>
                    <View style={styles.infoRow}>
                      <Text style={styles.infoLabel}>Aplikasi</Text>
                      <Text style={styles.infoValue}>SapaKerja</Text>
                    </View>
                    <View style={styles.detailDivider} />
                    <View style={styles.infoRow}>
                      <Text style={styles.infoLabel}>Pengembang</Text>
                      <Text style={styles.infoValue}>PT Bidtech</Text>
                    </View>
                    <View style={styles.detailDivider} />
                    <View style={styles.infoRow}>
                      <Text style={styles.infoLabel}>Lingkungan</Text>
                      <Text style={styles.infoValue}>{appInfo.environment}</Text>
                    </View>
                    <View style={styles.detailDivider} />
                    <View style={styles.infoRow}>
                      <Text style={styles.infoLabel}>Versi</Text>
                      <Text style={styles.infoValue}>{appInfo.versionLine}</Text>
                    </View>
                    <View style={styles.detailDivider} />
                    <View style={styles.infoRow}>
                      <Text style={styles.infoLabel}>Rilis OTA</Text>
                      <Text style={styles.infoValue} selectable>
                        {appInfo.ota}
                      </Text>
                    </View>
                  </View>
                ) : null}

                <Pressable
                  style={({ pressed }) => [
                    styles.secondaryBackBtn,
                    pressed && styles.backBtnPressed,
                  ]}
                  onPress={() => openSubView('menu')}
                  accessibilityRole="button"
                  accessibilityLabel="Kembali ke profil"
                >
                  <Text style={styles.secondaryBackBtnText}>Kembali ke Profil</Text>
                </Pressable>
              </View>
            </ScrollView>

            <Animated.View
              pointerEvents="none"
              style={[styles.fadeTop, { opacity: topFadeOpacity }]}
            >
              <LinearGradient
                colors={[
                  'rgba(255, 255, 255, 0.96)',
                  'rgba(255, 255, 255, 0.55)',
                  'rgba(255, 255, 255, 0)',
                ]}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>

            <Animated.View
              pointerEvents="none"
              style={[styles.fadeBottom, { opacity: bottomFadeOpacity }]}
            >
              <LinearGradient
                colors={[
                  'rgba(255, 255, 255, 0)',
                  'rgba(255, 255, 255, 0.65)',
                  'rgba(255, 255, 255, 0.96)',
                ]}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          </View>
        </KeyboardAvoidingView>

        <MobileTabBar active="profile" />
        <SapaKerjaLoaderOverlay visible={isUploadingPhoto} message="Mengunggah foto…" />
      </View>
    );
  }

  // =========================================================================
  // TAMPILAN UTAMA PROFIL (Minimalis Bersih, Avatar & Nama Rata Tengah)
  // =========================================================================
  const linkedCount = (googleIdentity ? 1 : 0) + (appleIdentity ? 1 : 0);
  const isCompanyAliasEmail = displayEmail.toLowerCase().endsWith('.sapakerja.com');

  const menuRows: {
    key: string;
    icon: keyof typeof Feather.glyphMap;
    label: string;
    badge?: string;
    onPress: () => void;
  }[] = [
    {
      key: 'my_profile',
      icon: 'user',
      label: 'Profil Saya',
      onPress: () => openSubView('my_profile'),
    },
    {
      key: 'change_email',
      icon: 'mail',
      label: 'Ubah Email',
      badge: isCompanyAliasEmail ? 'Disarankan' : undefined,
      onPress: () => openSubView('change_email'),
    },
    {
      key: 'identities',
      icon: 'link-2',
      label: 'Akun Terhubung',
      badge: linkedCount > 0 ? `${linkedCount} terhubung` : 'Google / Apple',
      onPress: () => openSubView('identities'),
    },
    {
      key: 'security',
      icon: 'lock',
      label: 'Keamanan & Kata Sandi',
      onPress: () => openSubView('security'),
    },
    {
      key: 'notifications',
      icon: 'bell',
      label: 'Notifikasi',
      onPress: () => router.replace('/(app)/notifications'),
    },
    {
      key: 'company',
      icon: 'briefcase',
      label: 'Perusahaan',
      badge: currentCompany?.companyName,
      onPress: () => router.replace('/(app)/workspace'),
    },
    {
      key: 'about',
      icon: 'info',
      label: 'Tentang Aplikasi',
      onPress: () => openSubView('about'),
    },
  ];

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header Seragam 1 Baris: Judul Profil + Tanggal & Jam Realtime */}
      <AppHeader title="Profil" />

      <ScrollView
        contentContainerStyle={styles.mainScrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void onRefresh()}
            colors={['#0E7C86']}
            tintColor="#0E7C86"
          />
        }
      >
        <View style={styles.mainInner}>
          {/* Header Profil Minimalis — Avatar Bulat, Nama & Email Rata Tengah */}
          <View style={styles.centeredHeader}>
            <Pressable
              onPress={handleChangePhoto}
              disabled={isUploadingPhoto}
              style={styles.avatarWrapper}
              accessibilityRole="button"
              accessibilityLabel={t('profile.changePhotoLabel')}
            >
              <Image
                source={
                  !imageError && resolvedAvatarUrl
                    ? { uri: resolvedAvatarUrl }
                    : require('@/assets/default-avatar.png')
                }
                style={styles.avatarImage}
                resizeMode="cover"
                onError={() => setImageError(true)}
              />
              {isUploadingPhoto ? (
                <View style={styles.avatarLoadingOverlay}>
                  <SapaKerjaLoader mode="loop" size={28} variant="light" />
                </View>
              ) : null}
              <View style={styles.cameraBadge}>
                <Feather name="camera" size={14} color={colors.surface} />
              </View>
            </Pressable>

            <Text style={styles.centeredName} numberOfLines={1}>
              {displayFullName}
            </Text>
            <Text style={styles.centeredEmail} numberOfLines={1}>
              {displayEmail}
            </Text>

            {currentCompany ? (
              <Pressable
                style={({ pressed }) => [
                  styles.planBadgePill,
                  currentCompany.planCode === 'startup'
                    ? styles.planBadgeStartUp
                    : styles.planBadgeUmkm,
                  pressed && { opacity: 0.84 },
                ]}
                onPress={() => router.replace('/(app)/workspace')}
                accessibilityRole="button"
                accessibilityLabel={`Paket workspace ${currentCompany.planName}`}
              >
                <Feather
                  name={currentCompany.planCode === 'startup' ? 'layers' : 'briefcase'}
                  size={13}
                  color={currentCompany.planCode === 'startup' ? '#05564E' : '#92400E'}
                />
                <Text
                  style={[
                    styles.planBadgeText,
                    currentCompany.planCode === 'startup'
                      ? styles.planBadgeTextStartUp
                      : styles.planBadgeTextUmkm,
                  ]}
                  numberOfLines={1}
                >
                  Paket {currentCompany.planName}
                </Text>
              </Pressable>
            ) : null}
          </View>

          {/* Daftar Menu Minimalis Bergaya Referensi */}
          <View style={styles.menuList}>
            {menuRows.map((row) => (
              <Pressable
                key={row.key}
                style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
                onPress={row.onPress}
                accessibilityRole="button"
                accessibilityLabel={row.label}
              >
                <Feather name={row.icon} size={21} color="#1E293B" style={styles.menuIcon} />
                <Text style={styles.menuLabel}>{row.label}</Text>
                {row.badge ? (
                  <Text style={styles.menuBadge} numberOfLines={1}>
                    {row.badge}
                  </Text>
                ) : null}
              </Pressable>
            ))}
          </View>

          {/* Tombol Keluar Terpisah Rapi di Bawah */}
          <View style={styles.logoutWrap}>
            <Pressable
              style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
              onPress={() => setShowLogoutModal(true)}
              accessibilityRole="button"
              accessibilityLabel={t('profile.logout')}
            >
              <Feather name="log-out" size={21} color="#DC2626" style={styles.menuIcon} />
              <Text style={styles.logoutRowText}>{t('profile.logout')}</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

      <MobileTabBar active="profile" />

      {/* Modal Konfirmasi Keluar / Logout */}
      <Modal
        visible={showLogoutModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowLogoutModal(false)}
      >
        <View style={styles.modalOverlay}>
          <Pressable style={styles.modalBackdrop} onPress={() => setShowLogoutModal(false)} />
          <View style={styles.modalContent}>
            <View style={styles.modalIconBox}>
              <Feather name="log-out" size={24} color="#DC2626" />
            </View>

            <Text style={styles.modalTitle}>{t('profile.logoutTitle')}</Text>
            <Text style={styles.modalMessage}>{t('profile.logoutMessage')}</Text>

            <View style={styles.modalActions}>
              <Pressable style={styles.modalCancelBtn} onPress={() => setShowLogoutModal(false)}>
                <Text style={styles.modalCancelText}>{t('common.cancel')}</Text>
              </Pressable>

              <Pressable style={styles.modalConfirmBtn} onPress={executeLogout}>
                <Text style={styles.modalConfirmText}>{t('profile.logoutConfirm')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <SapaKerjaLoaderOverlay visible={isUploadingPhoto} message="Mengunggah foto…" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  subScreen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  mainScrollContent: {
    paddingHorizontal: 24,
    paddingTop: 24,
    paddingBottom: 28,
    flexGrow: 1,
  },
  mainPageTitle: {
    fontSize: 19,
    fontWeight: '600',
    color: colors.text,
  },
  mainInner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    flex: 1,
  },
  centeredHeader: {
    alignItems: 'center',
    marginBottom: 30,
  },
  avatarWrapper: {
    position: 'relative',
    width: 84,
    height: 84,
    borderRadius: 42,
    marginBottom: 12,
  },
  avatarImage: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: '#E2E8F0',
  },
  avatarLoadingOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 42,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#05564E',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.surface,
  },
  centeredName: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
    textAlign: 'center',
  },
  centeredEmail: {
    fontSize: 13.5,
    fontWeight: '400',
    color: '#64748B',
    marginTop: 4,
    textAlign: 'center',
  },
  menuList: {
    gap: 4,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 15,
    paddingHorizontal: 6,
    borderRadius: 12,
  },
  menuRowPressed: {
    backgroundColor: '#F5FAFA',
  },
  menuIcon: {
    width: 28,
    marginRight: 14,
  },
  menuLabel: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '500',
    color: '#1E293B',
  },
  menuBadge: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
    maxWidth: 130,
  },
  logoutWrap: {
    marginTop: 32,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  logoutRowText: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '500',
    color: '#DC2626',
  },
  // Sub-view styles
  topBar: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    paddingHorizontal: 18,
    paddingBottom: 14,
  },
  topBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backBtnPressed: {
    backgroundColor: '#F3F4F6',
  },
  secondaryBackBtn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D5DEE2',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBackBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text,
  },
  subPageTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.text,
  },
  subPageSubtitle: {
    fontSize: 12,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
  },
  scrollWrap: {
    flex: 1,
    position: 'relative',
  },
  subScrollContent: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 28,
  },
  inner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: 14,
  },
  detailCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    gap: 12,
  },
  subAvatarWrap: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  changePhotoText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#05564E',
  },
  detailDivider: {
    height: 1,
    backgroundColor: '#F1F5F5',
  },
  planBadgePill: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: radius.full,
    borderWidth: 1,
  },
  planBadgeStartUp: {
    backgroundColor: '#E6F4F5',
    borderColor: '#B8E0E4',
  },
  planBadgeUmkm: {
    backgroundColor: '#FEF3C7',
    borderColor: '#FDE68A',
  },
  planBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  planBadgeTextStartUp: {
    color: '#05564E',
  },
  planBadgeTextUmkm: {
    color: '#92400E',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  infoLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: colors.textMuted,
  },
  infoValueLink: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    minWidth: 0,
  },
  infoValue: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text,
    textAlign: 'right',
    flexShrink: 1,
  },
  helperIntro: {
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
    lineHeight: 18,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
    gap: 8,
  },
  errorText: {
    color: '#991B1B',
    fontSize: 13,
    flex: 1,
    lineHeight: 18,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
    gap: 8,
  },
  warningBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: 12,
    gap: 8,
  },
  warningText: {
    color: '#92400E',
    fontSize: 12.5,
    flex: 1,
    lineHeight: 18,
  },
  readonlyInputBox: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5EAEE',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    justifyContent: 'center',
  },
  readonlyInputText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '500',
  },
  plainInput: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#D5DEE2',
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    fontSize: 14,
    color: colors.text,
  },
  plainInputDisabled: {
    backgroundColor: '#F8FAFC',
    color: '#64748B',
  },
  fieldHelperText: {
    fontSize: 12,
    color: colors.textMuted,
    lineHeight: 17,
  },
  otpInput: {
    minHeight: 48,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: '#0E7C86',
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 8,
    textAlign: 'center',
    color: colors.text,
  },
  otpSecondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 2,
  },
  otpLinkBtn: {
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  otpLinkText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#05564E',
  },
  otpLinkMutedText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textMuted,
  },
  primaryBtn: {
    height: 46,
    borderRadius: 12,
    backgroundColor: '#05564E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnPressed: {
    opacity: 0.86,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.surface,
  },
  successText: {
    color: '#065F46',
    fontSize: 13,
    flex: 1,
    lineHeight: 18,
  },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  providerLogoBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F8FAFA',
    borderWidth: 1,
    borderColor: '#E5ECEC',
    alignItems: 'center',
    justifyContent: 'center',
  },
  providerLogo: {
    width: 20,
    height: 20,
  },
  providerName: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  providerSub: {
    fontSize: 12,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
  },
  providerDivider: {
    height: 1,
    backgroundColor: '#F1F5F5',
    marginLeft: 50,
  },
  linkedPill: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.full,
  },
  linkedPillText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#047857',
  },
  linkBtn: {
    backgroundColor: '#05564E',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.full,
    minWidth: 74,
    alignItems: 'center',
  },
  linkBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.surface,
  },
  unlinkBtn: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.full,
    minWidth: 74,
    alignItems: 'center',
  },
  unlinkBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#B91C1C',
  },
  btnPressed: {
    opacity: 0.82,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#475569',
  },
  inputBoxWithIcon: {
    backgroundColor: '#F8FAFA',
    borderWidth: 1,
    borderColor: '#DCE4E5',
    borderRadius: 12,
    height: 45,
    paddingHorizontal: 13,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  textInputFlex: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    color: colors.text,
    padding: 0,
  },
  eyeIconBox: {
    padding: 4,
    marginLeft: 8,
  },
  saveButton: {
    backgroundColor: '#05564E',
    borderRadius: 12,
    height: 46,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  saveButtonPressed: {
    backgroundColor: '#044740',
  },
  btnDisabled: {
    opacity: 0.65,
  },
  saveButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.surface,
  },
  fadeTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 28,
  },
  fadeBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 36,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  modalContent: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.surface,
    borderRadius: 22,
    padding: 22,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.15,
    shadowRadius: 20,
    elevation: 10,
  },
  modalIconBox: {
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#FEF2F2',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 6,
    textAlign: 'center',
  },
  modalMessage: {
    fontSize: 13.5,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  modalActions: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  modalCancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#475569',
  },
  modalConfirmBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#DC2626',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalConfirmText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.surface,
  },
});
