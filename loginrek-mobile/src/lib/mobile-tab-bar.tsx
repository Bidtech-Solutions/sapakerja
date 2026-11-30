import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';

import { SapaKerjaLoader } from '@/components/SapaKerjaLoader';
import { authApi, companyApi } from '@/lib/api';
import { colors, Text } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

export type MobileTabKey =
  | 'home'
  | 'menu'
  | 'attendance'
  | 'notifications'
  | 'leaves'
  | 'payslips'
  | 'profile'
  | 'members'
  | 'billing'
  | 'workspace';

type Props = {
  active: MobileTabKey;
  variant?: 'auto' | 'general' | 'manage';
  onPressAttendance?: () => void;
  attendanceBusy?: boolean;
  attendanceLabel?: string;
};

type TabSpec = {
  key: MobileTabKey;
  label: string;
  icon: keyof typeof Feather.glyphMap;
  isCenterAction?: boolean;
  busy?: boolean;
  onPress: () => void;
};

let contextSyncInFlight = false;
let lastNotifDotCheckAt = 0;
let lastNotifDotCompanyId: number | null | undefined = undefined;
let cachedHasNotifDot = false;

/**
 * Bottom Tab Bar 5 tab simetris yang seragam untuk paket StartUp & UMKM (Mode Karyawan & Manajemen):
 * Beranda | Perusahaan | [Absensi] | Notifikasi | Profil
 *
 * Perbedaan paket UMKM vs StartUp berada di dalam Menu Utama Beranda & halaman Menu (`/(app)/menu`).
 */
export function MobileTabBar({
  active,
  onPressAttendance,
  attendanceBusy = false,
  attendanceLabel,
}: Props) {
  const insets = useSafeAreaInsets();
  const { activeCompanyId, memberships, setMemberships, selectWorkspace } = useWorkspaceStore();
  const [hasNotifDot, setHasNotifDot] = useState(cachedHasNotifDot);

  useEffect(() => {
    let cancelled = false;
    const now = Date.now();
    const companyChanged = lastNotifDotCompanyId !== activeCompanyId;
    if (!companyChanged && now - lastNotifDotCheckAt < 25000 && active !== 'notifications') {
      return;
    }
    lastNotifDotCheckAt = now;
    lastNotifDotCompanyId = activeCompanyId;

    Promise.allSettled([
      companyApi.myInvitations(),
      companyApi.notifications(activeCompanyId),
      activeCompanyId ? companyApi.billingBanner(activeCompanyId) : Promise.resolve({ data: null }),
    ]).then(([invRes, notifRes, bannerRes]) => {
      if (cancelled) return;
      const hasInvites =
        invRes.status === 'fulfilled' &&
        Array.isArray(invRes.value?.data) &&
        invRes.value.data.length > 0;
      const hasUnreadNotifs =
        notifRes.status === 'fulfilled' &&
        Array.isArray(notifRes.value?.data) &&
        notifRes.value.data.some((n) => !n.readAt);
      const hasBillingAlert =
        bannerRes.status === 'fulfilled' && Boolean(bannerRes.value?.data?.showBanner);
      const next = hasInvites || hasUnreadNotifs || hasBillingAlert;
      cachedHasNotifDot = next;
      setHasNotifDot(next);
    });

    return () => {
      cancelled = true;
    };
  }, [activeCompanyId, active]);

  useEffect(() => {
    if (contextSyncInFlight) return;
    if (memberships.length > 0 && activeCompanyId !== null) return;

    contextSyncInFlight = true;
    authApi
      .context()
      .then((res) => {
        const list = res.data?.memberships ?? [];
        setMemberships(list);
        if (list.length > 0 && useWorkspaceStore.getState().activeCompanyId === null) {
          selectWorkspace(list[0].companyId, useWorkspaceStore.getState().activeMode ?? 'general');
        }
      })
      .catch(() => {
        // Offline / belum login
      })
      .finally(() => {
        contextSyncInFlight = false;
      });
  }, [memberships.length, activeCompanyId, setMemberships, selectWorkspace]);

  const goAttendance = () => {
    if (attendanceBusy) return;
    if (onPressAttendance) {
      onPressAttendance();
      return;
    }
    if (active !== 'attendance') router.push('/(app)/attendance');
  };

  const centerAttendanceTab: TabSpec = {
    key: 'attendance',
    label: attendanceLabel || (active === 'attendance' ? 'Ambil Foto' : 'Absensi'),
    icon: 'camera',
    isCenterAction: true,
    busy: attendanceBusy,
    onPress: goAttendance,
  };

  const tabs: TabSpec[] = [
    {
      key: 'home',
      label: 'Beranda',
      icon: 'home',
      onPress: () => {
        if (active !== 'home') router.replace('/(app)/home');
      },
    },
    {
      key: 'workspace',
      label: 'Perusahaan',
      icon: 'briefcase',
      onPress: () => {
        if (active !== 'workspace') router.replace('/(app)/workspace');
      },
    },
    centerAttendanceTab,
    {
      key: 'notifications',
      label: 'Notifikasi',
      icon: 'bell',
      onPress: () => {
        if (active !== 'notifications') router.replace('/(app)/notifications');
      },
    },
    {
      key: 'profile',
      label: 'Profil',
      icon: 'user',
      onPress: () => {
        if (active !== 'profile') router.replace('/(app)/profile');
      },
    },
  ];

  return (
    <View
      style={[
        styles.bar,
        {
          paddingBottom: Math.max(insets.bottom, 10),
        },
      ]}
    >
      <View style={styles.barInner}>
        {tabs.map((tab) => {
          const isActive = active === tab.key;

          if (tab.isCenterAction) {
            return (
              <Pressable
                key={tab.key}
                disabled={tab.busy}
                hitSlop={8}
                style={styles.centerSlot}
                onPress={tab.onPress}
                accessibilityRole="button"
                accessibilityLabel={tab.label}
              >
                {({ pressed }) => (
                  <>
                    <View
                      style={[
                        styles.centerCircle,
                        isActive && styles.centerCircleActive,
                        pressed && styles.centerCirclePressed,
                        tab.busy && { opacity: 0.8 },
                      ]}
                    >
                      {tab.busy ? (
                        <SapaKerjaLoader mode="loop" size={26} variant="light" />
                      ) : (
                        <Feather name={tab.icon} size={24} color={colors.surface} />
                      )}
                    </View>
                    <Text style={styles.centerLabel} numberOfLines={1}>
                      {tab.label}
                    </Text>
                  </>
                )}
              </Pressable>
            );
          }

          return (
            <Pressable
              key={tab.key}
              style={({ pressed }) => [styles.tabBtn, pressed && styles.tabBtnPressed]}
              onPress={tab.onPress}
              accessibilityRole="tab"
              accessibilityLabel={tab.label}
              accessibilityState={{ selected: isActive }}
            >
              <View style={styles.tabIconWrap}>
                <Feather name={tab.icon} size={20} color={isActive ? '#05564E' : '#64748B'} />
                {tab.key === 'notifications' && hasNotifDot && !isActive ? (
                  <View style={styles.notifDot} />
                ) : null}
              </View>
              <Text style={[styles.label, isActive && styles.labelActive]} numberOfLines={1}>
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'relative',
    zIndex: 30,
    elevation: 12,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: '#E5E7EB',
    paddingTop: 6,
    paddingHorizontal: 8,
    overflow: 'visible',
  },
  barInner: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-around',
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    overflow: 'visible',
  },
  tabBtn: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  tabBtnPressed: {
    opacity: 0.65,
  },
  tabIconWrap: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
  },
  notifDot: {
    position: 'absolute',
    top: -2,
    right: -4,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#DC2626',
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  centerSlot: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    overflow: 'visible',
    zIndex: 35,
  },
  centerCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    marginTop: -22,
    backgroundColor: '#05564E',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#05564E',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.28,
    shadowRadius: 8,
    elevation: 6,
  },
  centerCircleActive: {
    backgroundColor: '#044740',
  },
  centerCirclePressed: {
    transform: [{ scale: 0.94 }],
    backgroundColor: '#033F39',
  },
  centerLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#05564E',
    marginTop: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '400',
    color: '#64748B',
  },
  labelActive: {
    fontWeight: '600',
    color: '#05564E',
  },
});
