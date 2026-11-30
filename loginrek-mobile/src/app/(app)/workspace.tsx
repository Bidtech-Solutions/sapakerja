import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { Feather } from '@expo/vector-icons';

import { AppHeader } from '@/components/AppHeader';
import {
  ApiError,
  authApi,
  companyApi,
  getMediaUrl,
  setAccessToken,
  type CompanyDetail,
  type CompanyMembership,
  type IncomingInvitation,
} from '@/lib/api';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { classifyPermission, mediaLibraryPermission } from '@/lib/permissions';
import { tokenStorage, userStore } from '@/lib/session';
import { colors, radius, Text, TextInput } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

function extractInviteToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const q = parsed.searchParams.get('token') || parsed.searchParams.get('invite');
    if (q) return q.trim();
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length > 0) return segments[segments.length - 1].trim();
  } catch {
    // Bukan URL penuh — gunakan token mentah atau segmen terakhir
    const cleaned = trimmed.replace(/\/+$/, '');
    const parts = cleaned.split('/');
    return parts[parts.length - 1].trim();
  }
  return trimmed;
}

function getInitials(label: string): string {
  const cleaned = label.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!cleaned) return 'SK';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function getRoleLabel(role?: string | null): string {
  if (role === 'owner') return 'Owner';
  if (role === 'admin') return 'Admin';
  return 'Karyawan';
}

export default function WorkspaceScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { activeCompanyId, activeMode, memberships, setMemberships, selectWorkspace, reset } =
    useWorkspaceStore();

  const [userName, setUserName] = useState('');
  const [userEmail, setUserEmail] = useState('');
  const [companyDetail, setCompanyDetail] = useState<CompanyDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [joinInput, setJoinInput] = useState('');
  const [joining, setJoining] = useState(false);
  const [incomingInvites, setIncomingInvites] = useState<IncomingInvitation[]>([]);
  const [inviteActionToken, setInviteActionToken] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const cached = await userStore.getCurrentUser();
      if (cached) {
        setUserName(cached.fullName);
        setUserEmail(cached.email);
      }
      const [res, invRes] = await Promise.all([
        authApi.context(),
        companyApi.myInvitations().catch(() => ({ data: [] as IncomingInvitation[] })),
      ]);
      if (res.data.user) {
        setUserName(res.data.user.fullName || cached?.fullName || '');
        setUserEmail(res.data.user.email || cached?.email || '');
      }
      const list = res.data.memberships ?? [];
      setMemberships(list);
      setIncomingInvites(Array.isArray(invRes.data) ? invRes.data : []);

      const targetId = activeCompanyId ?? (list.length === 1 ? list[0].companyId : null);
      if (targetId) {
        try {
          const detailRes = await companyApi.get(targetId);
          setCompanyDetail(detailRes.data ?? null);
        } catch {
          setCompanyDetail(null);
        }
      } else {
        setCompanyDetail(null);
      }
    } catch {
      // Offline
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, setMemberships]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cached = await userStore.getCurrentUser();
        if (!cancelled && cached) {
          setUserName(cached.fullName);
          setUserEmail(cached.email);
        }
        const [res, invRes] = await Promise.all([
          authApi.context(),
          companyApi.myInvitations().catch(() => ({ data: [] as IncomingInvitation[] })),
        ]);
        if (cancelled) return;
        if (res.data.user) {
          setUserName(res.data.user.fullName || cached?.fullName || '');
          setUserEmail(res.data.user.email || cached?.email || '');
        }
        const list = res.data.memberships ?? [];
        setMemberships(list);
        setIncomingInvites(Array.isArray(invRes.data) ? invRes.data : []);

        const targetId = activeCompanyId ?? (list.length === 1 ? list[0].companyId : null);
        if (targetId) {
          try {
            const detailRes = await companyApi.get(targetId);
            if (!cancelled) setCompanyDetail(detailRes.data ?? null);
          } catch {
            if (!cancelled) setCompanyDetail(null);
          }
        } else {
          setCompanyDetail(null);
        }
      } catch {
        // Offline
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeCompanyId, setMemberships]);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadAll();
    setRefreshing(false);
  }, [loadAll]);

  const handleLogout = async () => {
    setBusy(true);
    try {
      await authApi.logout().catch(() => {});
    } finally {
      setAccessToken(null);
      await tokenStorage.clear();
      await userStore.clearCurrentUser();
      reset();
      setBusy(false);
      router.replace('/(auth)/login');
    }
  };

  const openCompany = (m: CompanyMembership, mode: 'general' | 'manage') => {
    setErrorMsg(null);
    if (m.isLocked) {
      setErrorMsg(t('workspace.lockedBadge'));
      return;
    }
    selectWorkspace(m.companyId, mode);
    router.replace('/(app)/home');
  };

  const openCreateCompanyPage = () => {
    router.push('/(app)/company-create');
  };

  const handleJoinCompany = async () => {
    if (joining) return;
    const token = extractInviteToken(joinInput);
    if (!token) {
      setErrorMsg('Tempel tautan undangan terlebih dahulu.');
      return;
    }
    setErrorMsg(null);
    setNoticeMsg(null);
    setJoining(true);
    try {
      await companyApi.joinByToken(token);
      setJoinInput('');
      const ctx = await authApi.context();
      const list = ctx.data.memberships ?? [];
      setMemberships(list);
      if (list.length === 1 && !list[0].isLocked) {
        selectWorkspace(list[0].companyId, 'general');
        router.replace('/(app)/home');
        return;
      }
      setNoticeMsg('Berhasil bergabung ke perusahaan!');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal bergabung dengan undangan.');
    } finally {
      setJoining(false);
    }
  };

  const handleChangeCompanyLogo = async () => {
    if (!activeMembership || uploadingLogo) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      if (Platform.OS !== 'web') {
        let permission = await mediaLibraryPermission.get();
        let permState = classifyPermission(permission);
        if (permState === 'undetermined' || permState === 'canAsk') {
          permission = await mediaLibraryPermission.request();
          permState = classifyPermission(permission);
        }
        if (permState !== 'granted') {
          setErrorMsg(
            permState === 'blocked'
              ? 'Akses galeri diblokir. Aktifkan izin foto di Pengaturan perangkat.'
              : 'Izin akses galeri diperlukan untuk memilih logo perusahaan.',
          );
          if (permState === 'blocked') {
            void Linking.openSettings();
          }
          return;
        }
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.45,
        base64: true,
      });

      if (result.canceled || !result.assets || result.assets.length === 0) return;
      const asset = result.assets[0];
      const dataUri = asset.base64
        ? `data:${asset.mimeType || 'image/jpeg'};base64,${asset.base64}`
        : asset.uri;
      if (!dataUri) {
        setErrorMsg('Gagal membaca file gambar logo.');
        return;
      }

      setUploadingLogo(true);
      const res = await companyApi.uploadLogo(activeMembership.companyId, dataUri);
      if (res.data) {
        setCompanyDetail(res.data);
      }
      try {
        const ctx = await authApi.context();
        setMemberships(ctx.data.memberships ?? []);
      } catch {}
      setNoticeMsg('Logo perusahaan berhasil diperbarui.');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal mengunggah logo perusahaan.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleDeleteCompanyLogo = async () => {
    if (!activeMembership || uploadingLogo) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setUploadingLogo(true);
    try {
      const res = await companyApi.deleteLogo(activeMembership.companyId);
      if (res.data) {
        setCompanyDetail(res.data);
      }
      try {
        const ctx = await authApi.context();
        setMemberships(ctx.data.memberships ?? []);
      } catch {}
      setNoticeMsg('Logo perusahaan berhasil dihapus.');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal menghapus logo perusahaan.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleAcceptIncomingInvite = async (inv: IncomingInvitation) => {
    if (inviteActionToken) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setInviteActionToken(inv.token);
    const hadNoCompanies = memberships.length === 0;
    try {
      await companyApi.joinByToken(inv.token);
      const ctx = await authApi.context();
      const list = ctx.data.memberships ?? [];
      setMemberships(list);
      setIncomingInvites((prev) => prev.filter((item) => item.token !== inv.token));
      // PRD 4.3: bila sebelumnya belum punya perusahaan (kini tepat 1 perusahaan), langsung masuk Mode Umum.
      if (hadNoCompanies && list.length === 1 && !list[0].isLocked) {
        selectWorkspace(list[0].companyId, 'general');
        router.replace('/(app)/home');
        return;
      }
      setNoticeMsg(`Berhasil bergabung ke ${inv.companyName}!`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal menerima undangan perusahaan.');
    } finally {
      setInviteActionToken(null);
    }
  };

  const handleDeclineIncomingInvite = async (inv: IncomingInvitation) => {
    if (inviteActionToken) return;
    setErrorMsg(null);
    setNoticeMsg(null);
    setInviteActionToken(inv.token);
    try {
      await companyApi.declineInvitation(inv.token);
      setIncomingInvites((prev) => prev.filter((item) => item.token !== inv.token));
      setNoticeMsg(`Undangan dari ${inv.companyName} ditolak.`);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Gagal menolak undangan.');
    } finally {
      setInviteActionToken(null);
    }
  };

  const incomingInvitesSection =
    incomingInvites.length > 0 ? (
      <View style={styles.incomingBox}>
        <View style={styles.incomingHeaderRow}>
          <View style={styles.incomingIconPill}>
            <Feather name="mail" size={14} color="#05564E" />
          </View>
          <Text style={styles.incomingHeading}>Undangan Masuk ({incomingInvites.length})</Text>
        </View>
        {incomingInvites.map((inv) => {
          const busyThis = inviteActionToken === inv.token;
          const invLogo = getMediaUrl(inv.companyLogoUrl);
          return (
            <View key={inv.id} style={styles.incomingItem}>
              <View style={styles.incomingItemTop}>
                <View style={styles.incomingLogoBox}>
                  {invLogo ? (
                    <Image source={{ uri: invLogo }} style={styles.incomingLogoImg} />
                  ) : (
                    <Text style={styles.incomingLogoInitials}>{getInitials(inv.companyName)}</Text>
                  )}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.incomingCompanyName} numberOfLines={1}>
                    {inv.companyName}
                  </Text>
                  <Text style={styles.incomingCompanySlug} numberOfLines={1}>
                    @{inv.companySlug}.sapakerja.com · Karyawan
                  </Text>
                </View>
              </View>
              {inv.isBillingLocked ? (
                <Text style={styles.incomingLockedText}>
                  Perusahaan sedang terkunci karena tagihan jatuh tempo.
                </Text>
              ) : (
                <View style={styles.incomingActionsRow}>
                  <Pressable
                    style={[styles.incomingAcceptBtn, busyThis && { opacity: 0.65 }]}
                    disabled={Boolean(inviteActionToken)}
                    onPress={() => void handleAcceptIncomingInvite(inv)}
                    accessibilityRole="button"
                  >
                    {busyThis ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <>
                        <Feather name="check" size={14} color="#FFFFFF" />
                        <Text style={styles.incomingAcceptText}>Terima &amp; Gabung</Text>
                      </>
                    )}
                  </Pressable>
                  <Pressable
                    style={[styles.incomingDeclineBtn, busyThis && { opacity: 0.65 }]}
                    disabled={Boolean(inviteActionToken)}
                    onPress={() => void handleDeclineIncomingInvite(inv)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.incomingDeclineText}>Tolak</Text>
                  </Pressable>
                </View>
              )}
            </View>
          );
        })}
      </View>
    ) : null;

  const isOnboarding = !loading && memberships.length === 0;
  const activeMembership =
    memberships.find((m) => m.companyId === activeCompanyId) ??
    (memberships.length === 1 ? memberships[0] : null);
  const canEditCompanyLogo =
    activeMembership?.role === 'owner' || activeMembership?.role === 'admin';
  const otherCompanies = activeMembership
    ? memberships.filter((m) => m.companyId !== activeMembership.companyId)
    : memberships;
  const showTabBar = activeCompanyId !== null && memberships.length > 0;
  const displayName = userName || userEmail.split('@')[0] || t('common.employee');
  const logoUri = companyDetail?.logoUrl
    ? (getMediaUrl(companyDetail.logoUrl) ?? null)
    : activeMembership?.companyLogoUrl
      ? (getMediaUrl(activeMembership.companyLogoUrl) ?? null)
      : null;
  const hasGps = companyDetail?.latitude != null && companyDetail?.longitude != null;

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header Seragam 1 Baris: Judul Ruang Kerja / Perusahaan + Tanggal & Jam Realtime */}
      <AppHeader title={isOnboarding ? 'Ruang Kerja' : 'Perusahaan'} />

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          !showTabBar && { paddingBottom: Math.max(insets.bottom, 24) + 24 },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      >
        <View style={styles.inner}>
          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Feather name="alert-circle" size={15} color={colors.danger} />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}
          {noticeMsg ? (
            <View style={styles.noticeBanner}>
              <Feather name="check-circle" size={15} color="#05564E" />
              <Text style={styles.noticeText}>{noticeMsg}</Text>
            </View>
          ) : null}

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={colors.primary} size="small" />
            </View>
          ) : isOnboarding ? (
            <View style={styles.cardsStack}>
              {/* 1. Welcome Hero Gradasi Teal SapaKerja */}
              <LinearGradient
                colors={['#0E7C86', '#09636C', '#05484E']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.onboardHero}
              >
                <View style={styles.onboardOrb1} />
                <View style={styles.onboardOrb2} />

                <View style={styles.onboardEyebrow}>
                  <View style={styles.onboardEyebrowDot} />
                  <Text style={styles.onboardEyebrowText}>AKUN AKTIF · LANGKAH PERTAMA</Text>
                </View>

                <Text style={styles.onboardGreeting} numberOfLines={1}>
                  Halo, {displayName}
                </Text>
                <Text style={styles.onboardHeroTitle}>Mulai ruang kerja SapaKerja Anda</Text>
                <Text style={styles.onboardHeroSub}>
                  Buat perusahaan sendiri atau gabung menggunakan undangan dari HR/Admin Anda.
                </Text>

                <View style={styles.onboardChipRow}>
                  <View style={styles.onboardChip}>
                    <Feather name="check" size={11} color="#FFFFFF" />
                    <Text style={styles.onboardChipText}>Gratis 5 Karyawan</Text>
                  </View>
                  <View style={styles.onboardChip}>
                    <Feather name="map-pin" size={11} color="#FFFFFF" />
                    <Text style={styles.onboardChipText}>GPS &amp; Selfie</Text>
                  </View>
                  <View style={styles.onboardChip}>
                    <Feather name="briefcase" size={11} color="#FFFFFF" />
                    <Text style={styles.onboardChipText}>Multi-Usaha</Text>
                  </View>
                </View>
              </LinearGradient>

              {/* Undangan Perusahaan Masuk (bila ada) */}
              {incomingInvitesSection}

              {/* 2. Kartu Utama: Pemilik / HR -> Buat Perusahaan Baru */}
              <View style={styles.onboardChoiceCardPrimary}>
                <View style={styles.onboardChoiceTop}>
                  <View style={styles.iconSquirclePrimary}>
                    <Feather name="briefcase" size={20} color={colors.surface} />
                  </View>
                  <View style={styles.choiceTextCol}>
                    <View style={styles.onboardTagTeal}>
                      <Text style={styles.onboardTagTealText}>PEMILIK / HR · GRATIS 5 STAF</Text>
                    </View>
                    <Text style={styles.onboardCardTitle}>Buat Perusahaan Baru</Text>
                    <Text style={styles.choiceDesc}>
                      Siapkan profil usaha, titik lokasi GPS kantor, jadwal kerja, dan undang tim
                      Anda.
                    </Text>
                  </View>
                </View>

                <Pressable
                  style={({ pressed }) => [
                    styles.onboardPrimaryCta,
                    pressed && styles.onboardPrimaryCtaPressed,
                  ]}
                  onPress={openCreateCompanyPage}
                  accessibilityRole="button"
                >
                  <Text style={styles.onboardPrimaryCtaText}>Buat Perusahaan Baru</Text>
                  <Feather name="arrow-right" size={16} color={colors.surface} />
                </Pressable>
              </View>

              {/* 3. Kartu Kedua: Karyawan -> Gabung via Token / Tautan Undangan */}
              <View style={styles.onboardChoiceCard}>
                <View style={styles.onboardChoiceTop}>
                  <View style={styles.iconSquircleAmber}>
                    <Feather name="link-2" size={19} color="#B45309" />
                  </View>
                  <View style={styles.choiceTextCol}>
                    <View style={styles.onboardTagAmber}>
                      <Text style={styles.onboardTagAmberText}>KARYAWAN · PAKAI UNDANGAN</Text>
                    </View>
                    <Text style={styles.onboardCardTitle}>Gabung ke Perusahaan</Text>
                    <Text style={styles.choiceDesc}>
                      Tempel tautan undangan dari HR/Admin perusahaan Anda untuk langsung bergabung.
                    </Text>
                  </View>
                </View>

                <View style={styles.joinRow}>
                  <TextInput
                    style={styles.joinInput}
                    placeholder="Tempel tautan undangan di sini..."
                    placeholderTextColor="#94A3B8"
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!joining}
                    value={joinInput}
                    onChangeText={(val) => {
                      setJoinInput(val);
                      if (errorMsg) setErrorMsg(null);
                    }}
                  />
                  <Pressable
                    style={({ pressed }) => [
                      styles.joinSubmitBtn,
                      joining && styles.joinSubmitBtnDisabled,
                      pressed && !joining && styles.modeBtnPressed,
                    ]}
                    onPress={handleJoinCompany}
                    disabled={joining}
                    accessibilityRole="button"
                  >
                    {joining ? (
                      <ActivityIndicator size="small" color="#05564E" />
                    ) : (
                      <Text style={styles.joinSubmitBtnText}>Gabung</Text>
                    )}
                  </Pressable>
                </View>
              </View>

              {/* 4. Footer Akun Ringkas */}
              {!showTabBar ? (
                <View style={styles.onboardFooterRow}>
                  <Text style={styles.onboardFooterEmail} numberOfLines={1}>
                    {userEmail || displayName}
                  </Text>
                  <Pressable
                    onPress={handleLogout}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={t('workspace.signOut')}
                    style={({ pressed }) => [
                      styles.onboardLogoutLink,
                      pressed && styles.modeBtnPressed,
                    ]}
                  >
                    <Feather name="log-out" size={14} color={colors.danger} />
                    <Text style={styles.onboardLogoutText}>{t('workspace.signOut')}</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.cardsStack}>
              {/* UNDANGAN MASUK (BILA ADA) */}
              {incomingInvitesSection}

              {/* BAGIAN ATAS: PROFIL PERUSAHAAN AKTIF */}
              {activeMembership ? (
                <View style={styles.profileCard}>
                  <View style={styles.profileHeaderRow}>
                    <Pressable
                      onPress={canEditCompanyLogo ? handleChangeCompanyLogo : undefined}
                      disabled={!canEditCompanyLogo || uploadingLogo}
                      style={styles.profileLogoWrap}
                      accessibilityRole={canEditCompanyLogo ? 'button' : undefined}
                      accessibilityLabel={canEditCompanyLogo ? 'Ubah logo perusahaan' : undefined}
                    >
                      <View style={styles.profileLogoBox}>
                        {uploadingLogo ? (
                          <ActivityIndicator size="small" color="#05564E" />
                        ) : logoUri ? (
                          <Image
                            source={{ uri: logoUri }}
                            style={styles.profileLogoImg}
                            resizeMode="cover"
                          />
                        ) : (
                          <Text style={styles.profileLogoInitials}>
                            {getInitials(companyDetail?.name || activeMembership.companyName)}
                          </Text>
                        )}
                      </View>
                      {canEditCompanyLogo ? (
                        <View style={styles.logoCamBadge}>
                          <Feather name="camera" size={11} color={colors.surface} />
                        </View>
                      ) : null}
                    </Pressable>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.profileCompanyName} numberOfLines={2}>
                        {companyDetail?.name || activeMembership.companyName}
                      </Text>
                      <Text style={styles.profileSlug} numberOfLines={1}>
                        @{companyDetail?.slug || activeMembership.companySlug}.sapakerja.com
                      </Text>
                      <View style={styles.profileBadgesRow}>
                        <View style={styles.badgePill}>
                          <Text style={styles.badgeText}>Paket {activeMembership.planName}</Text>
                        </View>
                        <View style={styles.roleBadgePill}>
                          <Text style={styles.roleBadgeText}>
                            {getRoleLabel(activeMembership.role)}
                          </Text>
                        </View>
                      </View>
                      {canEditCompanyLogo ? (
                        <View style={styles.logoActionRow}>
                          <Pressable
                            onPress={handleChangeCompanyLogo}
                            disabled={uploadingLogo}
                            hitSlop={6}
                          >
                            <Text style={styles.logoActionPrimary}>
                              {uploadingLogo
                                ? 'Mengunggah...'
                                : logoUri
                                  ? 'Ubah Logo'
                                  : 'Tambah Logo'}
                            </Text>
                          </Pressable>
                          {logoUri && !uploadingLogo ? (
                            <>
                              <Text style={styles.logoActionSep}>·</Text>
                              <Pressable onPress={handleDeleteCompanyLogo} hitSlop={6}>
                                <Text style={styles.logoActionDanger}>Hapus</Text>
                              </Pressable>
                            </>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </View>

                  <View style={styles.sectionDivider} />

                  {/* Data Usaha Nyata dari /companies/:id */}
                  <View style={styles.infoList}>
                    <View style={styles.infoRow}>
                      <View style={styles.infoLabelWrap}>
                        <Feather name="map-pin" size={14} color="#05564E" />
                        <Text style={styles.infoLabel}>Alamat</Text>
                      </View>
                      <Text style={styles.infoValue}>
                        {companyDetail?.address?.trim() || 'Belum diatur'}
                      </Text>
                    </View>

                    {companyDetail?.npwp?.trim() ? (
                      <View style={styles.infoRow}>
                        <View style={styles.infoLabelWrap}>
                          <Feather name="file-text" size={14} color="#05564E" />
                          <Text style={styles.infoLabel}>NPWP</Text>
                        </View>
                        <Text style={styles.infoValue}>{companyDetail.npwp.trim()}</Text>
                      </View>
                    ) : null}

                    <View style={styles.infoRow}>
                      <View style={styles.infoLabelWrap}>
                        <Feather name="navigation" size={14} color="#05564E" />
                        <Text style={styles.infoLabel}>Radius GPS</Text>
                      </View>
                      <Text style={styles.infoValue}>
                        {companyDetail
                          ? `${companyDetail.radiusMeters} meter · ${hasGps ? 'Titik aktif' : 'Belum diset'}`
                          : 'Memuat...'}
                      </Text>
                    </View>

                    <View style={styles.infoRow}>
                      <View style={styles.infoLabelWrap}>
                        <Feather name="clock" size={14} color="#05564E" />
                        <Text style={styles.infoLabel}>Zona Waktu</Text>
                      </View>
                      <Text style={styles.infoValue}>
                        {companyDetail?.timezone || 'Asia/Jakarta'}
                      </Text>
                    </View>

                    <View style={styles.infoRow}>
                      <View style={styles.infoLabelWrap}>
                        <Feather name="alert-circle" size={14} color="#05564E" />
                        <Text style={styles.infoLabel}>Toleransi</Text>
                      </View>
                      <Text style={styles.infoValue}>
                        {companyDetail
                          ? `${companyDetail.lateToleranceMinutes} menit keterlambatan`
                          : '—'}
                      </Text>
                    </View>

                    <View style={styles.infoRow}>
                      <View style={styles.infoLabelWrap}>
                        <Feather name="settings" size={14} color="#05564E" />
                        <Text style={styles.infoLabel}>Pengaturan</Text>
                      </View>
                      <Text style={styles.infoValue}>
                        {companyDetail
                          ? `Libur Nasional ${companyDetail.followNationalHolidays !== false ? 'Aktif' : 'Nonaktif'} · Auto-checkout ${companyDetail.autoCheckoutEnabled ? 'Aktif' : 'Nonaktif'}`
                          : '—'}
                      </Text>
                    </View>
                  </View>

                  {(activeMembership.role === 'owner' || activeMembership.role === 'admin') && (
                    <>
                      <View style={styles.sectionDivider} />
                      <View style={styles.btnRow}>
                        <Pressable
                          style={({ pressed }) => [
                            styles.modeBtn,
                            activeMode !== 'manage' ? styles.modeManage : styles.modeGeneral,
                            pressed && styles.modeBtnPressed,
                          ]}
                          onPress={() => openCompany(activeMembership, 'general')}
                        >
                          <Feather
                            name="user"
                            size={14}
                            color={activeMode !== 'manage' ? colors.surface : '#05564E'}
                          />
                          <Text
                            style={
                              activeMode !== 'manage'
                                ? styles.modeManageText
                                : styles.modeGeneralText
                            }
                          >
                            Mode Karyawan
                          </Text>
                        </Pressable>
                        <Pressable
                          style={({ pressed }) => [
                            styles.modeBtn,
                            activeMode === 'manage' ? styles.modeManage : styles.modeGeneral,
                            pressed && styles.modeBtnPressed,
                          ]}
                          onPress={() => openCompany(activeMembership, 'manage')}
                        >
                          <Feather
                            name="sliders"
                            size={14}
                            color={activeMode === 'manage' ? colors.surface : '#05564E'}
                          />
                          <Text
                            style={
                              activeMode === 'manage'
                                ? styles.modeManageText
                                : styles.modeGeneralText
                            }
                          >
                            Mode Manajemen
                          </Text>
                        </Pressable>
                      </View>
                    </>
                  )}
                </View>
              ) : null}

              {/* BAGIAN BAWAH: PINDAH PERUSAHAAN LAINNYA (hanya yang bukan sedang aktif) */}
              {otherCompanies.length > 0 ? (
                <>
                  <Text style={styles.sectionTitle}>
                    PINDAH PERUSAHAAN ({otherCompanies.length})
                  </Text>

                  {otherCompanies.map((m) => {
                    const isManager = m.role === 'owner' || m.role === 'admin';
                    if (!isManager) {
                      return (
                        <Pressable
                          key={m.companyId}
                          style={({ pressed }) => [
                            styles.companyCard,
                            pressed && styles.cardPressed,
                          ]}
                          onPress={() => openCompany(m, 'general')}
                          accessibilityRole="button"
                          accessibilityLabel={`Pindah ke ${m.companyName}`}
                        >
                          <View style={styles.companyTopRow}>
                            <View style={styles.companyMonogram}>
                              {m.companyLogoUrl && getMediaUrl(m.companyLogoUrl) ? (
                                <Image
                                  source={{ uri: getMediaUrl(m.companyLogoUrl)! }}
                                  style={styles.profileLogoImg}
                                  resizeMode="cover"
                                />
                              ) : (
                                <Text style={styles.companyMonogramText}>
                                  {getInitials(m.companyName)}
                                </Text>
                              )}
                            </View>
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={styles.companyTitle} numberOfLines={1}>
                                {m.companyName}
                              </Text>
                              <Text style={styles.slugText} numberOfLines={1}>
                                @{m.companySlug}.sapakerja.com · {getRoleLabel(m.role)}
                              </Text>
                            </View>
                            <View style={[styles.badgePill, m.isLocked && styles.badgePillLocked]}>
                              <Text
                                style={[styles.badgeText, m.isLocked && styles.badgeTextLocked]}
                              >
                                {m.isLocked ? t('workspace.lockedBadge') : m.planName}
                              </Text>
                            </View>
                            <Feather name="chevron-right" size={18} color="#94A3B8" />
                          </View>
                        </Pressable>
                      );
                    }

                    return (
                      <View key={m.companyId} style={styles.companyCard}>
                        <View style={styles.companyTopRow}>
                          <View style={styles.companyMonogram}>
                            {m.companyLogoUrl && getMediaUrl(m.companyLogoUrl) ? (
                              <Image
                                source={{ uri: getMediaUrl(m.companyLogoUrl)! }}
                                style={styles.profileLogoImg}
                                resizeMode="cover"
                              />
                            ) : (
                              <Text style={styles.companyMonogramText}>
                                {getInitials(m.companyName)}
                              </Text>
                            )}
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={styles.companyTitle} numberOfLines={1}>
                              {m.companyName}
                            </Text>
                            <Text style={styles.slugText} numberOfLines={1}>
                              @{m.companySlug}.sapakerja.com · {getRoleLabel(m.role)}
                            </Text>
                          </View>
                          <View style={[styles.badgePill, m.isLocked && styles.badgePillLocked]}>
                            <Text style={[styles.badgeText, m.isLocked && styles.badgeTextLocked]}>
                              {m.isLocked ? t('workspace.lockedBadge') : m.planName}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.btnRow}>
                          <Pressable
                            style={({ pressed }) => [
                              styles.modeBtn,
                              styles.modeGeneral,
                              pressed && styles.modeBtnPressed,
                            ]}
                            onPress={() => openCompany(m, 'general')}
                          >
                            <Feather name="user" size={14} color="#05564E" />
                            <Text style={styles.modeGeneralText}>Mode Karyawan</Text>
                          </Pressable>
                          <Pressable
                            style={({ pressed }) => [
                              styles.modeBtn,
                              styles.modeManage,
                              pressed && styles.modeBtnPressed,
                            ]}
                            onPress={() => openCompany(m, 'manage')}
                          >
                            <Feather name="sliders" size={14} color={colors.surface} />
                            <Text style={styles.modeManageText}>Mode Manajemen</Text>
                          </Pressable>
                        </View>
                      </View>
                    );
                  })}
                </>
              ) : null}

              {/* Tombol Buat Usaha Baru -> Halaman Tersendiri /(app)/company-create */}
              <Pressable
                style={({ pressed }) => [styles.createBtn, pressed && styles.modeBtnPressed]}
                onPress={openCreateCompanyPage}
                accessibilityRole="button"
              >
                <Feather name="plus-circle" size={16} color="#05564E" />
                <Text style={styles.createBtnText}>Buat Usaha Baru</Text>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>

      {showTabBar ? <MobileTabBar active="workspace" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  topBar: {
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
    paddingHorizontal: 20,
    paddingBottom: 14,
  },
  topBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  pageTitle: {
    fontSize: 19,
    fontWeight: '600',
    color: colors.text,
  },
  pageSubtitle: {
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
  },
  logoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
  },
  logoutBtnPressed: {
    backgroundColor: '#F3F4F6',
  },
  logoutText: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textMuted,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 28,
  },
  inner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  onboardingLead: {
    fontSize: 13.5,
    fontWeight: '400',
    color: colors.textMuted,
    lineHeight: 20,
    paddingHorizontal: 2,
  },
  onboardingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#DCE8E7',
    padding: 16,
  },
  cardPressed: {
    backgroundColor: '#F5FAFA',
    borderColor: '#BFD8D6',
  },
  sectionTitle: {
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 0.7,
    color: '#48666E',
    paddingHorizontal: 2,
    marginTop: 6,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    marginBottom: 14,
    gap: 8,
  },
  errorText: {
    color: '#991B1B',
    fontSize: 13,
    fontWeight: '400',
    flex: 1,
    lineHeight: 18,
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primaryLight,
    borderWidth: 1,
    borderColor: '#BFE4E6',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 12,
    marginBottom: 14,
    gap: 8,
  },
  noticeText: {
    color: '#05564E',
    fontSize: 13,
    fontWeight: '500',
    flex: 1,
    lineHeight: 18,
  },
  centerBox: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  cardsStack: {
    gap: 12,
  },
  profileCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#DCE8E7',
    padding: 16,
    gap: 14,
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.04,
    shadowRadius: 10,
    elevation: 2,
  },
  profileHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
  },
  profileLogoWrap: {
    position: 'relative',
  },
  profileLogoBox: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  logoCamBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 7,
  },
  logoActionPrimary: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  logoActionSep: {
    fontSize: 12,
    color: colors.textMuted,
  },
  logoActionDanger: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.danger,
  },
  profileLogoImg: {
    width: '100%',
    height: '100%',
  },
  profileLogoInitials: {
    fontSize: 18,
    fontWeight: '700',
    color: '#05564E',
  },
  profileCompanyName: {
    fontSize: 16.5,
    fontWeight: '600',
    color: colors.text,
  },
  profileSlug: {
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
  },
  profileBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 7,
  },
  roleBadgePill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  roleBadgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  sectionDivider: {
    height: 1,
    backgroundColor: '#EEF3F3',
  },
  infoList: {
    gap: 11,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  infoLabelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    width: 116,
  },
  infoLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: colors.textMuted,
  },
  infoValue: {
    flex: 1,
    fontSize: 13,
    fontWeight: '500',
    color: colors.text,
    textAlign: 'right',
    lineHeight: 18,
  },
  iconSquirclePrimary: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#05564E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceTextCol: {
    flex: 1,
    minWidth: 0,
  },
  choiceTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  choiceDesc: {
    marginTop: 3,
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
    lineHeight: 18,
  },
  trustStrip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 14,
    padding: 14,
  },
  trustText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
    lineHeight: 18,
  },
  companyCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
    gap: 12,
  },
  companyTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  companyMonogram: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  companyMonogramText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#05564E',
  },
  companyTitle: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.text,
  },
  slugText: {
    marginTop: 2,
    fontSize: 12,
    fontWeight: '400',
    color: colors.textMuted,
  },
  badgePill: {
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  badgePillLocked: {
    backgroundColor: '#FEF2F2',
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#05564E',
  },
  badgeTextLocked: {
    color: '#B91C1C',
  },
  btnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modeBtn: {
    flex: 1,
    height: 39,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 10,
  },
  modeBtnPressed: {
    opacity: 0.85,
  },
  modeGeneral: {
    backgroundColor: colors.primaryLight,
  },
  modeGeneralText: {
    color: '#05564E',
    fontWeight: '600',
    fontSize: 12.5,
  },
  modeManage: {
    backgroundColor: '#05564E',
  },
  modeManageText: {
    color: colors.surface,
    fontWeight: '600',
    fontSize: 12.5,
  },
  createBtn: {
    marginTop: 4,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#C5DFDD',
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  createBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#05564E',
  },
  onboardHero: {
    borderRadius: 22,
    padding: 20,
    overflow: 'hidden',
    position: 'relative',
    gap: 8,
    shadowColor: '#05484E',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 4,
  },
  onboardOrb1: {
    position: 'absolute',
    width: 170,
    height: 170,
    borderRadius: 85,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    top: -60,
    right: -40,
  },
  onboardOrb2: {
    position: 'absolute',
    width: 130,
    height: 130,
    borderRadius: 65,
    backgroundColor: 'rgba(20, 184, 166, 0.18)',
    bottom: -55,
    left: -30,
  },
  onboardEyebrow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  onboardEyebrowDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#5EEAD4',
  },
  onboardEyebrowText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.6,
    color: '#FFFFFF',
  },
  onboardGreeting: {
    fontSize: 13,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.85)',
    marginTop: 2,
  },
  onboardHeroTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    lineHeight: 26,
    letterSpacing: -0.2,
  },
  onboardHeroSub: {
    fontSize: 12.5,
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.86)',
    lineHeight: 18,
  },
  onboardChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    marginTop: 4,
  },
  onboardChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 9,
  },
  onboardChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  onboardChoiceCardPrimary: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#CBE4E6',
    padding: 16,
    gap: 14,
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  onboardChoiceCard: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 16,
    gap: 12,
  },
  onboardChoiceTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  iconSquircleAmber: {
    width: 44,
    height: 44,
    borderRadius: 13,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  onboardTagTeal: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    marginBottom: 4,
  },
  onboardTagTealText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: '#0A5E66',
  },
  onboardTagAmber: {
    alignSelf: 'flex-start',
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
    marginBottom: 4,
  },
  onboardTagAmberText: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0.4,
    color: '#92400E',
  },
  onboardCardTitle: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.text,
  },
  onboardPrimaryCta: {
    height: 46,
    borderRadius: 12,
    backgroundColor: '#05564E',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  onboardPrimaryCtaPressed: {
    backgroundColor: '#04423C',
  },
  onboardPrimaryCtaText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.surface,
  },
  joinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  joinInput: {
    flex: 1,
    height: 42,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: '#D9E3E5',
    backgroundColor: '#F7FAFA',
    paddingHorizontal: 12,
    fontSize: 13,
    color: colors.text,
  },
  joinSubmitBtn: {
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 11,
    backgroundColor: colors.primaryLight,
    borderWidth: 1,
    borderColor: '#BFE4E6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  joinSubmitBtnDisabled: {
    opacity: 0.6,
  },
  joinSubmitBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#05564E',
  },
  onboardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 4,
    paddingTop: 4,
  },
  onboardFooterEmail: {
    flex: 1,
    fontSize: 12,
    color: colors.textMuted,
  },
  onboardLogoutLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  onboardLogoutText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.danger,
  },
  incomingBox: {
    backgroundColor: '#F4FBFB',
    borderRadius: 18,
    borderWidth: 1.5,
    borderColor: '#A7DFDF',
    padding: 14,
    gap: 10,
  },
  incomingHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  incomingIconPill: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: '#E6F4F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  incomingHeading: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#05564E',
  },
  incomingItem: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D9ECEC',
    padding: 12,
    gap: 10,
  },
  incomingItemTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  incomingLogoBox: {
    width: 40,
    height: 40,
    borderRadius: 11,
    backgroundColor: '#0E7C86',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  incomingLogoImg: {
    width: 40,
    height: 40,
  },
  incomingLogoInitials: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  incomingCompanyName: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.text,
  },
  incomingCompanySlug: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 1,
  },
  incomingActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  incomingAcceptBtn: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    backgroundColor: '#05564E',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  incomingAcceptText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  incomingDeclineBtn: {
    height: 38,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  incomingDeclineText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#475569',
  },
  incomingLockedText: {
    fontSize: 12,
    fontWeight: '500',
    color: '#B91C1C',
  },
});
