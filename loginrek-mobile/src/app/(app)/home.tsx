import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  AppState,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text } from '@/lib/theme';
import { useTranslation } from 'react-i18next';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';

import { AppHeader } from '@/components/AppHeader';
import { attendanceApi, companyApi, getMediaUrl } from '@/lib/api';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { registerExpoPushToken } from '@/lib/push-notifications';
import { userStore, UserAccount, AttendanceRecord } from '@/lib/session';
import { useWorkspaceStore } from '@/lib/workspace-store';
import { locationStore } from '@/lib/location-store';
import { syncStore } from '@/lib/sync-store';
import {
  formatMonthYear,
  normalizeClockIn,
  recordDayLabel,
  recordFromServer,
  recordTimeLabel,
  statusLabel,
  toLocalISODate,
} from '@/lib/attendance-format';

export type AttendanceStatus =
  | 'holiday' // Hari Libur
  | 'closed' // Kantor Tutup
  | 'not_yet' // Belum Absen
  | 'leave' // Cuti / Sakit / Izin Disetujui
  | 'on_time' // Tepat Waktu
  | 'late'; // Terlambat

interface StatusConfig {
  /** Kunci i18n untuk judul status. */
  titleKey: string;
  gradient: [string, string, ...string[]];
  statusIcon: keyof typeof Feather.glyphMap;
  statusIconColor: string;
  bagIconColor: string;
  bagBgColor: string;
  officeHours: string;
  checkInTime: string;
  checkInColor: string;
  checkInBg: string;
}

const STATUS_CONFIGS: Record<AttendanceStatus, StatusConfig> = {
  holiday: {
    titleKey: 'home.status.holiday',
    gradient: ['#7A1D28', '#64151E', '#4D1016'],
    statusIcon: 'calendar',
    statusIconColor: '#7A1D28',
    bagIconColor: '#991B1B',
    bagBgColor: '#FEE2E2',
    officeHours: '---',
    checkInTime: '—',
    checkInColor: '#64748B',
    checkInBg: '#F1F5F9',
  },
  closed: {
    titleKey: 'home.status.closed',
    gradient: ['#7A1D28', '#64151E', '#4D1016'],
    statusIcon: 'moon',
    statusIconColor: '#7A1D28',
    bagIconColor: '#991B1B',
    bagBgColor: '#FEE2E2',
    officeHours: '08.00 → 17.00 WIB',
    checkInTime: '—',
    checkInColor: '#64748B',
    checkInBg: '#F1F5F9',
  },
  not_yet: {
    titleKey: 'home.status.notYet',
    gradient: ['#E69500', '#D97706', '#B45309'],
    statusIcon: 'clock',
    statusIconColor: '#D97706',
    bagIconColor: '#D97706',
    bagBgColor: '#FEF3C7',
    officeHours: '08.00 → 17.00 WIB',
    checkInTime: '—',
    checkInColor: '#D97706',
    checkInBg: '#FEF3C7',
  },
  leave: {
    titleKey: 'common.status.onTime',
    gradient: ['#475569', '#334155', '#1E293B'],
    statusIcon: 'file-text',
    statusIconColor: '#334155',
    bagIconColor: '#334155',
    bagBgColor: '#F1F5F9',
    officeHours: '08.00 → 17.00 WIB',
    checkInTime: '—',
    checkInColor: '#475569',
    checkInBg: '#F1F5F9',
  },
  on_time: {
    titleKey: 'common.status.onTime',
    gradient: ['#0E7C86', '#09636C', '#05484E'],
    statusIcon: 'check',
    statusIconColor: '#0E7C86',
    bagIconColor: '#0E7C86',
    bagBgColor: '#E6F4F5',
    officeHours: '08.00 → 17.00 WIB',
    checkInTime: '08.00 WIB',
    checkInColor: '#0E7C86',
    checkInBg: '#E6F7F1',
  },
  late: {
    titleKey: 'common.status.late',
    gradient: ['#2F6FEB', '#2563EB', '#1D4ED8'],
    statusIcon: 'alert-circle',
    statusIconColor: '#2563EB',
    bagIconColor: '#2563EB',
    bagBgColor: '#DBEAFE',
    officeHours: '08.00 → 17.00 WIB',
    checkInTime: '08.30 WIB',
    checkInColor: '#2563EB',
    checkInBg: '#EFF6FF',
  },
};

function getCompanyInitials(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!cleaned) return 'SK';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

function hasValidClockIn(raw?: string | null): boolean {
  if (!raw) return false;
  const clean = normalizeClockIn(raw).trim();
  return Boolean(clean && clean !== '-' && clean !== '---' && clean !== '—');
}

function isLeaveStatus(status?: string | null): boolean {
  if (!status) return false;
  const s = status.trim().toLowerCase();
  return s === 'cuti' || s === 'sakit' || s.startsWith('izin');
}

type HomeMenuItem = {
  key: string;
  label: string;
  icon: keyof typeof Feather.glyphMap;
  mciIcon?: keyof typeof MaterialCommunityIcons.glyphMap;
  iconColor: string;
  iconBg: string;
  onPress: () => void;
};

export default function HomeScreen() {
  const { t } = useTranslation();
  const { activeCompanyId, activeMode, memberships } = useWorkspaceStore();
  const currentMembership =
    memberships.find((m) => m.companyId === activeCompanyId) ??
    (memberships.length === 1 ? memberships[0] : null);
  const hasStartUpModules =
    currentMembership?.planCode === 'startup' ||
    Boolean(
      currentMembership?.modules?.includes('leave') ||
      currentMembership?.modules?.includes('payroll'),
    );
  const canManage = currentMembership?.role === 'owner' || currentMembership?.role === 'admin';
  const isManageMode = activeMode === 'manage' && canManage;
  const [currentUser, setCurrentUser] = useState<UserAccount | null>(null);
  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [todayCheckIn, setTodayCheckIn] = useState<{
    time: string;
    isLate: boolean;
    status?: string;
  } | null>(null);
  const [announcements, setAnnouncements] = useState<
    { id: number; title: string; body: string; createdByName: string; createdAt: string }[]
  >([]);
  const [companyProfile, setCompanyProfile] = useState<{
    name: string;
    logoUrl: string | null;
  } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    void registerExpoPushToken();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!activeCompanyId) {
      Promise.resolve().then(() => {
        if (!cancelled) setCompanyProfile(null);
      });
      return () => {
        cancelled = true;
      };
    }
    companyApi
      .get(activeCompanyId)
      .then((res) => {
        if (!cancelled && res.data) {
          setCompanyProfile({
            name: res.data.name,
            logoUrl: res.data.logoUrl ? (getMediaUrl(res.data.logoUrl) ?? null) : null,
          });
        }
      })
      .catch(() => {});
    companyApi
      .announcements(activeCompanyId)
      .then((res) => {
        if (!cancelled) setAnnouncements(res.data ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeCompanyId]);
  // Background Auto-Sync: sinkronkan secara otomatis dan senyap di latar belakang
  const triggerAutoSync = useCallback(async () => {
    try {
      const online = await syncStore.isOnline();
      if (!online) return;
      const count = await syncStore.getPendingCount();
      if (count > 0) {
        await syncStore.syncPending();
      }
    } catch {}
  }, []);

  const loadData = useCallback(async () => {
    let u = await userStore.getCurrentUser();
    if (!u) {
      router.replace('/(auth)/login');
      return;
    }
    setCurrentUser(u);

    const localToday = toLocalISODate(new Date());
    const cachedCheckIn = u.todayCheckIn;
    const isCachedForActiveToday =
      Boolean(cachedCheckIn) &&
      cachedCheckIn?.date === localToday &&
      (activeCompanyId == null || (cachedCheckIn?.companyId ?? null) === activeCompanyId) &&
      (hasValidClockIn(cachedCheckIn?.time) || isLeaveStatus(cachedCheckIn?.status));

    setTodayCheckIn(
      isCachedForActiveToday && cachedCheckIn
        ? {
            time: cachedCheckIn.time,
            isLate: cachedCheckIn.isLate,
            status: cachedCheckIn.status,
          }
        : null,
    );

    try {
      const res = await attendanceApi.getToday(activeCompanyId);
      if (res?.data) {
        if (res.data.hasAttended && res.data.attendance) {
          const att = res.data.attendance;
          const cleanClockIn = normalizeClockIn(att.clockInTime);
          const validTime = hasValidClockIn(cleanClockIn);
          const leaveRow = isLeaveStatus(att.status);

          if (!validTime && !leaveRow) {
            setTodayCheckIn(null);
          } else {
            setTodayCheckIn({
              time: validTime ? cleanClockIn : '',
              isLate: att.isLate,
              status: att.status,
            });
            if (u) {
              const synced: UserAccount = {
                ...u,
                todayCheckIn: {
                  date: res.data.today || localToday,
                  companyId: activeCompanyId ?? null,
                  time: validTime ? cleanClockIn : '',
                  isLate: att.isLate,
                  status: att.status,
                  photoUri: att.photoPath
                    ? (getMediaUrl(att.photoPath) ?? undefined)
                    : u.todayCheckIn?.photoUri,
                },
              };
              await userStore.setCurrentUser(synced);
              setCurrentUser(synced);
              u = synced;
            }
          }
        } else if (!res.data.hasAttended) {
          const pendingCount = await syncStore.getPendingCount();
          if (pendingCount === 0) {
            setTodayCheckIn(null);
            if (u && u.todayCheckIn) {
              const cleared: UserAccount = { ...u, todayCheckIn: null };
              await userStore.setCurrentUser(cleared);
              setCurrentUser(cleared);
              u = cleared;
            }
          }
        }
      }
    } catch {}

    // Sinkronkan riwayat & rekap presensi bulan berjalan khusus perusahaan aktif
    try {
      const currentMonthIso = localToday.slice(0, 7);
      const histRes = await attendanceApi.myHistory({
        month: currentMonthIso,
        all: true,
        companyId: activeCompanyId,
      });
      if (histRes?.data && u) {
        const realCheckIns = histRes.data.filter(
          (item) => hasValidClockIn(item.clockInTime) && !isLeaveStatus(item.status),
        );
        const serverRecords: AttendanceRecord[] = realCheckIns.map((item) =>
          recordFromServer(
            item,
            item.photoPath ? (getMediaUrl(item.photoPath) ?? undefined) : undefined,
          ),
        );

        const onTimeCount = realCheckIns.filter((a) => !a.isLate).length;
        const lateCount = realCheckIns.filter((a) => a.isLate).length;

        const synced: UserAccount = {
          ...u,
          history: serverRecords.slice(0, 5),
          onTimeCount,
          lateCount,
        };
        await userStore.setCurrentUser(synced);
        setCurrentUser(synced);
      }
    } catch {}

    await triggerAutoSync();
  }, [activeCompanyId, triggerAutoSync]);

  // Ambil profil user dan status check-in terbaru setiap kali layar beranda aktif (fokus)
  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData]),
  );

  // Panaskan lokasi agar presensi cepat: hanya bila izin lokasi SUDAH diberikan (tidak pernah memunculkan
  // dialog izin). Dijalankan saat Beranda aktif dan saat aplikasi kembali dibuka.
  useFocusEffect(
    useCallback(() => {
      void locationStore.warmUp();
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') void locationStore.warmUp();
      });
      return () => sub.remove();
    }, []),
  );

  // Tarik ke bawah untuk refresh (Pull-to-Refresh)
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setCurrentDate(new Date());
    await loadData();
    setRefreshing(false);
  }, [loadData]);

  // Pantau jaringan: jika ada internet (Wi-Fi / kuota data), otomatis sync tanpa perlu tombol
  useEffect(() => {
    triggerAutoSync();
    const unsubscribe = syncStore.subscribeNetworkState((online) => {
      if (online) {
        triggerAutoSync();
      }
    });

    const interval = setInterval(triggerAutoSync, 15000);
    return () => {
      unsubscribe();
      clearInterval(interval);
    };
  }, [triggerAutoSync]);

  // Perbarui tanggal/jam aktif untuk kalkulasi status kantor (tutup/libur)
  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentDate(new Date());
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  // Hitung status kehadiran otomatis:
  // - Hari Libur: Sabtu / Minggu
  // - Jika ada status Cuti / Sakit / Izin yang disetujui: 'leave'
  // - Jika sudah absen masuk (punya jam masuk valid): 'on_time' atau 'late'
  // - Jika belum absen: 'not_yet' (atau 'closed' jika kantor sudah tutup setelah jam 17.00)
  function computeStatus(
    date: Date,
    checkIn: { time: string; isLate: boolean; status?: string } | null,
  ): AttendanceStatus {
    const day = date.getDay(); // 0 = Minggu, 6 = Sabtu
    if (day === 0 || day === 6) {
      return 'holiday';
    }

    if (checkIn) {
      if (isLeaveStatus(checkIn.status)) {
        return 'leave';
      }
      if (hasValidClockIn(checkIn.time)) {
        return checkIn.isLate ? 'late' : 'on_time';
      }
    }

    const hour = date.getHours();
    if (hour >= 17) {
      return 'closed';
    }

    return 'not_yet';
  }

  const currentStatus = computeStatus(currentDate, todayCheckIn);
  const config = STATUS_CONFIGS[currentStatus];
  const displayStatusTitle =
    currentStatus === 'leave' && todayCheckIn?.status ? todayCheckIn.status : t(config.titleKey);

  // Waktu masuk yang ditampilkan di kartu (pastikan hanya 1x "WIB", dan bersih bila "-")
  const normalizedClockIn = todayCheckIn ? normalizeClockIn(todayCheckIn.time) : '';
  const checkInDisplayTime =
    todayCheckIn && hasValidClockIn(normalizedClockIn)
      ? `${normalizedClockIn} WIB`
      : config.checkInTime;

  const checkInStripLabel =
    currentStatus === 'leave' && todayCheckIn?.status
      ? `Status: ${todayCheckIn.status}`
      : todayCheckIn && checkInDisplayTime !== '—'
        ? `${t('home.checkInTime')}, ${checkInDisplayTime}`
        : currentStatus === 'not_yet'
          ? 'Belum absen masuk'
          : `${t('home.checkInTime')} · —`;

  const displayCompanyName = companyProfile?.name || currentMembership?.companyName || 'SapaKerja';
  const resolvedCompanyLogoUrl =
    companyProfile?.logoUrl ||
    (currentMembership?.companyLogoUrl
      ? (getMediaUrl(currentMembership.companyLogoUrl) ?? null)
      : null);

  function handlePresensiPress() {
    if (currentStatus === 'leave' && todayCheckIn?.status) {
      Alert.alert(
        `Status ${todayCheckIn.status}`,
        `Anda sedang berstatus ${todayCheckIn.status} hari ini sehingga tidak perlu melakukan presensi masuk.`,
        [{ text: t('common.ok') }],
      );
      return;
    }
    router.push('/(app)/attendance');
  }

  // Konfigurasi Menu Utama di Beranda: tepat 3 fitur utama sesuai mode + 1 tombol Lainnya (-> /menu)
  const homeMenuItems: HomeMenuItem[] = isManageMode
    ? hasStartUpModules
      ? [
          {
            key: 'members',
            label: 'Anggota',
            icon: 'users',
            iconColor: '#05564E',
            iconBg: '#E6F4F5',
            onPress: () => router.push('/(app)/manage-members'),
          },
          {
            key: 'billing',
            label: 'Tagihan',
            icon: 'credit-card',
            iconColor: '#059669',
            iconBg: '#DCFCE7',
            onPress: () => router.push('/(app)/billing'),
          },
          {
            key: 'leaves',
            label: 'Izin',
            icon: 'file-text',
            iconColor: '#D97706',
            iconBg: '#FEF3C7',
            onPress: () => router.push('/(app)/leaves'),
          },
          {
            key: 'more',
            label: 'Lainnya',
            icon: 'grid',
            iconColor: '#475569',
            iconBg: '#F1F5F9',
            onPress: () => router.push('/(app)/menu'),
          },
        ]
      : [
          {
            key: 'members',
            label: 'Anggota',
            icon: 'users',
            iconColor: '#05564E',
            iconBg: '#E6F4F5',
            onPress: () => router.push('/(app)/manage-members'),
          },
          {
            key: 'billing',
            label: 'Tagihan',
            icon: 'credit-card',
            iconColor: '#059669',
            iconBg: '#DCFCE7',
            onPress: () => router.push('/(app)/billing'),
          },
          {
            key: 'workspace',
            label: 'Ruang Kerja',
            icon: 'briefcase',
            iconColor: '#0E7C86',
            iconBg: '#E6F4F5',
            onPress: () => router.replace('/(app)/workspace'),
          },
          {
            key: 'more',
            label: 'Lainnya',
            icon: 'grid',
            iconColor: '#475569',
            iconBg: '#F1F5F9',
            onPress: () => router.push('/(app)/menu'),
          },
        ]
    : hasStartUpModules
      ? [
          {
            key: 'leaves',
            label: 'Izin',
            icon: 'file-text',
            iconColor: '#D97706',
            iconBg: '#FEF3C7',
            onPress: () => router.push('/(app)/leaves'),
          },
          {
            key: 'payslips',
            label: 'Slip Gaji',
            icon: 'credit-card',
            mciIcon: 'wallet-outline',
            iconColor: '#059669',
            iconBg: '#DCFCE7',
            onPress: () => router.push('/(app)/payslips'),
          },
          {
            key: 'history',
            label: 'Riwayat',
            icon: 'clock',
            iconColor: '#0E7C86',
            iconBg: '#E6F4F5',
            onPress: () => router.push('/(app)/history'),
          },
          {
            key: 'more',
            label: 'Lainnya',
            icon: 'grid',
            iconColor: '#475569',
            iconBg: '#F1F5F9',
            onPress: () => router.push('/(app)/menu'),
          },
        ]
      : [
          {
            key: 'attendance',
            label: 'Absensi',
            icon: 'camera',
            iconColor: '#05564E',
            iconBg: '#E6F4F5',
            onPress: handlePresensiPress,
          },
          {
            key: 'history',
            label: 'Riwayat',
            icon: 'clock',
            iconColor: '#0E7C86',
            iconBg: '#E6F4F5',
            onPress: () => router.push('/(app)/history'),
          },
          {
            key: 'workspace',
            label: 'Ruang Kerja',
            icon: 'briefcase',
            iconColor: '#059669',
            iconBg: '#DCFCE7',
            onPress: () => router.replace('/(app)/workspace'),
          },
          {
            key: 'more',
            label: 'Lainnya',
            icon: 'grid',
            iconColor: '#475569',
            iconBg: '#F1F5F9',
            onPress: () => router.push('/(app)/menu'),
          },
        ];

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header Seragam (Lapis 1: Profil Singkat & Tanggal + Jam Realtime) */}
      <AppHeader
        fullWidth
        bordered={false}
        userName={currentUser?.fullName}
        userRole={currentUser?.role}
      />

      {/* Konten Scrollable */}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={['#0E7C86']}
            tintColor="#0E7C86"
          />
        }
      >
        {/* Card Status Hero (Strip Nama PT Biru menempel di atas -> Card Status -> Sub-Card Jam Kerja & Waktu Masuk di bawah) */}
        <View style={styles.heroWrapper}>
          {/* 1. Strip Profil Perusahaan terpisah & menempel rapi di sisi atas (latar putih, hanya logo kecil + nama PT) */}
          <Pressable
            style={({ pressed }) => [
              styles.companyStripWrap,
              pressed && styles.companyClusterPressed,
            ]}
            onPress={() => router.replace('/(app)/workspace')}
            accessibilityRole="button"
            accessibilityLabel={displayCompanyName}
          >
            <View style={styles.companyStrip}>
              <View style={styles.companyLogoBox}>
                {resolvedCompanyLogoUrl ? (
                  <Image
                    source={{ uri: resolvedCompanyLogoUrl }}
                    style={styles.companyLogoImg}
                    resizeMode="cover"
                  />
                ) : (
                  <Text style={styles.companyInitialsText}>
                    {getCompanyInitials(displayCompanyName)}
                  </Text>
                )}
              </View>

              <Text style={styles.companyBannerName} numberOfLines={1}>
                {displayCompanyName}
              </Text>
            </View>
          </Pressable>

          {/* 2. Card Status Kehadiran Utama */}
          <LinearGradient
            colors={config.gradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.heroBanner}
          >
            {/* Lingkaran abstrak dekoratif di background */}
            <View style={styles.abstractCircle1} />
            <View style={styles.abstractCircle2} />

            {/* Status Kehadiran Kapital */}
            <View style={styles.statusRow}>
              <Text style={styles.statusTitle}>{displayStatusTitle}</Text>
            </View>
          </LinearGradient>

          {/* 3 & 5. Sub-Card Bertingkat (Lebih Ramping dari Card Utama): Jam Kerja + Strip Waktu Masuk */}
          <View style={styles.subCardWrap}>
            <View style={styles.officeHoursCard}>
              <View style={styles.dockedLeft}>
                <View style={[styles.bagIconBox, { backgroundColor: config.bagBgColor }]}>
                  <MaterialCommunityIcons
                    name="bag-checked"
                    size={18}
                    color={config.bagIconColor}
                  />
                </View>
                <Text style={styles.cardLabel}>{t('home.officeHours')}</Text>
              </View>
              <Text style={styles.cardValue}>{config.officeHours}</Text>
            </View>

            <View style={[styles.checkInStrip, { backgroundColor: config.gradient[0] }]}>
              <MaterialCommunityIcons name="history" size={13} color="#FFFFFF" />
              <Text style={styles.checkInStripText} numberOfLines={1}>
                {checkInStripLabel}
              </Text>
            </View>
          </View>
        </View>

        {/* Section Menu Utama (Grid 4 Kolom Dinamis — tanpa card pembungkus & tanpa teks paket) */}
        <View style={styles.quickMenuSection}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitleCaps}>
              {isManageMode ? 'MENU MANAJEMEN' : 'MENU UTAMA'}
            </Text>
          </View>
          <View style={styles.quickMenuGrid}>
            {homeMenuItems.map((item) => (
              <Pressable
                key={item.key}
                style={({ pressed }) => [
                  styles.quickMenuItem,
                  pressed && styles.quickMenuItemPressed,
                ]}
                onPress={item.onPress}
                accessibilityRole="button"
                accessibilityLabel={item.label}
              >
                <View style={[styles.quickMenuIconBox, { backgroundColor: item.iconBg }]}>
                  {item.mciIcon ? (
                    <MaterialCommunityIcons name={item.mciIcon} size={21} color={item.iconColor} />
                  ) : (
                    <Feather name={item.icon} size={20} color={item.iconColor} />
                  )}
                </View>
                <Text style={styles.quickMenuLabel} numberOfLines={1}>
                  {item.label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Section Pengumuman Perusahaan (bila ada) */}
        {announcements.length > 0 ? (
          <View style={{ marginTop: 18 }}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitleCaps}>PENGUMUMAN</Text>
              <Text style={styles.rekapPeriod}>{announcements.length} terbaru</Text>
            </View>
            <View style={{ gap: 10 }}>
              {announcements.slice(0, 2).map((a) => (
                <View
                  key={a.id}
                  style={{
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: '#D9E3E5',
                    backgroundColor: '#F7FAFA',
                    padding: 14,
                    gap: 4,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Feather name="volume-2" size={14} color="#0E7C86" />
                    <Text style={{ fontSize: 14, fontWeight: '600', color: '#0F1F24', flex: 1 }}>
                      {a.title}
                    </Text>
                  </View>
                  <Text
                    style={{ fontSize: 13, fontWeight: '400', color: '#475569', lineHeight: 18 }}
                  >
                    {a.body}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {/* Section Rekap Bulan Ini */}
        <View style={styles.rekapSection}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitleCaps}>{t('home.recapTitle')}</Text>
            <Text style={styles.rekapPeriod}>{formatMonthYear(currentDate)}</Text>
          </View>

          <View style={styles.rekapRow}>
            {/* Kartu Tepat Waktu */}
            <View style={[styles.rekapCard, styles.rekapCardOnTime]}>
              <View style={styles.rekapCardTop}>
                <Text style={[styles.rekapNumber, { color: '#0E7C86' }]}>
                  {currentUser?.onTimeCount ?? 0}
                </Text>
                <View style={[styles.badgeCircle, { backgroundColor: '#D1FAE5' }]}>
                  <Feather name="check" size={16} color="#059669" />
                </View>
              </View>
              <Text style={styles.rekapLabel}>{t('common.status.onTime')}</Text>
              <Text style={styles.rekapSubtitle}>
                {currentUser?.onTimeCount ? t('home.targetMet') : t('home.noRecords')}
              </Text>
            </View>

            {/* Kartu Terlambat */}
            <View style={[styles.rekapCard, styles.rekapCardLate]}>
              <View style={styles.rekapCardTop}>
                <Text style={[styles.rekapNumber, { color: '#B91C1C' }]}>
                  {currentUser?.lateCount ?? 0}
                </Text>
                <View style={[styles.badgeCircle, { backgroundColor: '#FEE2E2' }]}>
                  <Feather name="alert-triangle" size={15} color="#DC2626" />
                </View>
              </View>
              <Text style={[styles.rekapLabel, { color: '#B91C1C' }]}>
                {t('common.status.late')}
              </Text>
              <Text style={styles.rekapSubtitle}>
                {currentUser?.lateCount ? t('home.totalDuration') : t('home.punctuality')}
              </Text>
            </View>
          </View>
        </View>

        {/* Section Presensi 5 Hari Terakhir */}
        <View style={styles.historySection}>
          <View style={styles.sectionHeader}>
            <View>
              <Text style={styles.historySectionTitle}>{t('home.recentTitle')}</Text>
              <Text style={styles.historySectionSub}>{t('home.recentSubtitle')}</Text>
            </View>
            <Pressable hitSlop={10} onPress={() => router.push('/(app)/history')}>
              <Text style={styles.seeAllText}>{t('home.seeAll')}</Text>
            </Pressable>
          </View>

          {/* List Card Presensi */}
          <View style={styles.historyList}>
            {currentUser?.history && currentUser.history.length > 0 ? (
              currentUser.history.map((item) => {
                const isOnTime = item.status === 'Tepat Waktu';
                return (
                  <View key={item.id} style={styles.historyCard}>
                    <View style={styles.calendarIconBox}>
                      <Feather name="calendar" size={18} color="#0E7C86" />
                    </View>
                    <View style={styles.historyInfo}>
                      <Text style={styles.historyDate}>{recordDayLabel(item)}</Text>
                      <Text style={styles.historyTime}>{recordTimeLabel(item)}</Text>
                    </View>
                    <View
                      style={[
                        styles.statusPill,
                        isOnTime ? styles.statusPillOnTime : styles.statusPillLate,
                      ]}
                    >
                      <Text
                        style={[
                          styles.statusPillText,
                          isOnTime ? styles.statusTextOnTime : styles.statusTextLate,
                        ]}
                      >
                        {statusLabel(!isOnTime)}
                      </Text>
                    </View>
                  </View>
                );
              })
            ) : (
              <View style={styles.emptyHistoryCard}>
                <Feather name="calendar" size={24} color="#94A3B8" style={{ marginBottom: 6 }} />
                <Text style={styles.emptyHistoryTitle}>{t('home.emptyTitle')}</Text>
                <Text style={styles.emptyHistorySubtitle}>{t('home.emptySubtitle')}</Text>
              </View>
            )}
          </View>
        </View>
      </ScrollView>

      {/* Bottom Navigation Bar Dinamis (5 tab StartUp / 3 tab UMKM) */}
      <MobileTabBar active="home" onPressAttendance={handlePresensiPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 6,
    paddingBottom: 24,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  userName: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F1F24',
    letterSpacing: -0.2,
  },
  roleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
    flexWrap: 'wrap',
  },
  userRole: {
    fontSize: 12,
    color: '#64748B',
  },
  manageModePill: {
    backgroundColor: '#05564E',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  manageModePillText: {
    fontSize: 10,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  clockCol: {
    alignItems: 'flex-end',
    gap: 4,
  },
  headerDateText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#475569',
  },
  clockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 20,
  },
  clockIcon: {
    marginRight: 5,
  },
  clockText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#047857',
  },
  heroWrapper: {
    marginTop: 4,
    marginBottom: 4,
  },
  companyStripWrap: {
    position: 'relative',
    zIndex: 1,
    marginHorizontal: 0,
    marginBottom: -16,
  },
  companyStrip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: '#CBD5E1',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 10,
    paddingBottom: 24,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    elevation: 1,
  },
  heroBanner: {
    position: 'relative',
    zIndex: 2,
    borderRadius: 24,
    paddingTop: 54,
    paddingBottom: 66,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 16,
    elevation: 5,
  },
  companyClusterPressed: {
    opacity: 0.88,
  },
  companyLogoBox: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#E6F4F5',
    borderWidth: 1,
    borderColor: '#D9E3E5',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  companyLogoImg: {
    width: '100%',
    height: '100%',
  },
  companyInitialsText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: '#05564E',
    letterSpacing: 0.2,
  },
  companyBannerName: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0F1F24',
    letterSpacing: 0.1,
    flexShrink: 1,
  },
  abstractCircle1: {
    position: 'absolute',
    width: 220,
    height: 220,
    borderRadius: 110,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    top: -50,
    left: -40,
  },
  abstractCircle2: {
    position: 'absolute',
    width: 180,
    height: 180,
    borderRadius: 90,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    bottom: 40,
    right: -30,
  },
  statusRow: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    marginTop: 0,
    marginBottom: 0,
  },
  statusTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
    textAlign: 'center',
    includeFontPadding: false,
  },
  subCardWrap: {
    position: 'relative',
    zIndex: 3,
    marginTop: -28,
    marginHorizontal: 6,
  },
  officeHoursCard: {
    position: 'relative',
    zIndex: 2,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingHorizontal: 15,
    paddingVertical: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 10,
    elevation: 5,
  },
  dockedLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  bagIconBox: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: '#64748B',
  },
  cardValue: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#0F1F24',
  },
  checkInStrip: {
    position: 'relative',
    zIndex: 1,
    marginTop: -12,
    marginHorizontal: 0,
    paddingTop: 15,
    paddingBottom: 5,
    paddingHorizontal: 14,
    borderBottomLeftRadius: 14,
    borderBottomRightRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    elevation: 2,
  },
  checkInStripText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#FFFFFF',
    letterSpacing: 0.1,
  },
  quickMenuSection: {
    marginTop: 20,
    marginBottom: 4,
  },
  quickMenuGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 14,
  },
  quickMenuItem: {
    width: '25%',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  quickMenuItemPressed: {
    opacity: 0.78,
    transform: [{ scale: 0.96 }],
  },
  quickMenuIconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 7,
  },
  quickMenuLabel: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#0F1F24',
    textAlign: 'center',
  },
  rekapSection: {
    marginTop: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EDF2F4',
    borderRadius: 20,
    padding: 16,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitleCaps: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 0.5,
  },
  rekapPeriod: {
    fontSize: 12,
    fontWeight: '600',
    color: '#0E7C86',
  },
  rekapRow: {
    flexDirection: 'row',
    gap: 12,
  },
  rekapCard: {
    flex: 1,
    borderRadius: 16,
    padding: 14,
  },
  rekapCardOnTime: {
    backgroundColor: '#F2FAF8',
  },
  rekapCardLate: {
    backgroundColor: '#FFF5F5',
  },
  rekapCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  rekapNumber: {
    fontSize: 30,
    fontWeight: '700',
  },
  badgeCircle: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rekapLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F1F24',
  },
  rekapSubtitle: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  historySection: {
    marginTop: 22,
  },
  historySectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F1F24',
  },
  historySectionSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  seeAllText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0E7C86',
  },
  historyList: {
    marginTop: 12,
    gap: 10,
  },
  historyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#EDF2F4',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.02,
    shadowRadius: 6,
    elevation: 1,
  },
  calendarIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#EDF7F6',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  historyInfo: {
    flex: 1,
  },
  historyDate: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0F1F24',
  },
  historyTime: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  statusPill: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 20,
  },
  statusPillOnTime: {
    backgroundColor: '#DCFCE7',
  },
  statusPillLate: {
    backgroundColor: '#FEF3C7',
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  statusTextOnTime: {
    color: '#15803D',
  },
  statusTextLate: {
    color: '#B45309',
  },
  bottomNav: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.06,
    shadowRadius: 10,
    elevation: 10,
  },
  tabButton: {
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#05564E',
    marginTop: 4,
  },
  centerFabContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    top: -18,
    flex: 1,
  },
  fabButton: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#05564E',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#05564E',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
    elevation: 8,
  },
  fabButtonPressed: {
    transform: [{ scale: 0.94 }],
    backgroundColor: '#033F39',
  },
  fabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#05564E',
    marginTop: 4,
  },
  emptyHistoryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 24,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#EDF2F4',
    borderStyle: 'dashed',
    marginTop: 4,
  },
  emptyHistoryTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F1F24',
    marginTop: 6,
    marginBottom: 4,
    textAlign: 'center',
  },
  emptyHistorySubtitle: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 260,
  },
});
