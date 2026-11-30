import { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';

import { formatFullDate } from '@/lib/attendance-format';
import { userStore, type UserAccount } from '@/lib/session';
import { colors, Text } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

export type AppHeaderProps = {
  /** Judul halaman pengganti nama pengguna di sisi kiri. Kosongkan di Beranda. */
  title?: string;
  /** Override nama pengguna bila layar induk sudah memegangnya (Beranda). */
  userName?: string;
  /** Override peran/jabatan bila layar induk sudah memegangnya (Beranda). */
  userRole?: string;
  /** Garis pemisah tipis di bawah header (default true saat ada title, false di Beranda). */
  bordered?: boolean;
  /** Lebar penuh tanpa batas maxWidth 520 (untuk layar full-width seperti Beranda & Riwayat). */
  fullWidth?: boolean;
  /** Tampilkan panah kembali sederhana tanpa card di sisi kiri judul (khusus layar tertentu seperti Menu Lain). */
  showBack?: boolean;
  /** Aksi khusus tombol kembali; default kembali ke layar sebelumnya atau Beranda. */
  onBack?: () => void;
};

function formatTime24(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s} WIB`;
}

export function AppHeader({
  title,
  userName,
  userRole,
  bordered,
  fullWidth = false,
  showBack = false,
  onBack,
}: AppHeaderProps) {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { activeCompanyId, activeMode, memberships } = useWorkspaceStore();

  const currentMembership =
    memberships.find((m) => m.companyId === activeCompanyId) ??
    (memberships.length === 1 ? memberships[0] : null);
  const canManage = currentMembership?.role === 'owner' || currentMembership?.role === 'admin';
  const isManageMode = activeMode === 'manage' && canManage;

  const [storedUser, setStoredUser] = useState<UserAccount | null>(null);
  const [now, setNow] = useState(() => new Date());

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      (async () => {
        const u = await userStore.getCurrentUser();
        if (!cancelled) {
          setStoredUser(u);
          setNow(new Date());
        }
      })();
      return () => {
        cancelled = true;
      };
    }, []),
  );

  useEffect(() => {
    const interval = setInterval(() => {
      setNow(new Date());
    }, 1000);

    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setNow(new Date());
      }
    });

    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, []);

  const displayName = userName ?? storedUser?.fullName ?? t('common.employee');
  const displayRole = userRole ?? storedUser?.role ?? t('common.employee');
  const hasTitle = Boolean(title);
  const showBorder = bordered ?? hasTitle;

  const handleBackPress = () => {
    if (onBack) {
      onBack();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(app)/home');
    }
  };

  return (
    <View
      style={[
        styles.container,
        { paddingTop: insets.top + 12 },
        showBorder && styles.containerBordered,
      ]}
    >
      <View style={[styles.inner, !fullWidth && styles.innerConstrained]}>
        <View style={styles.row}>
          {hasTitle ? (
            <View style={styles.titleLeftCol}>
              {showBack ? (
                <Pressable
                  onPress={handleBackPress}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Kembali"
                  style={({ pressed }) => [
                    styles.backArrowBtn,
                    pressed && styles.backArrowBtnPressed,
                  ]}
                >
                  <Feather name="arrow-left" size={22} color="#0F1F24" />
                </Pressable>
              ) : null}
              <Text
                style={styles.pageTitle}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.85}
              >
                {title}
              </Text>
            </View>
          ) : (
            <View style={styles.userCol}>
              <Text style={styles.userName} numberOfLines={1}>
                {displayName}
              </Text>
              <View style={styles.roleRow}>
                <Text style={styles.userRole} numberOfLines={1}>
                  {displayRole}
                </Text>
                {isManageMode ? (
                  <View style={styles.manageModePill}>
                    <Text style={styles.manageModePillText}>Mode Manajemen</Text>
                  </View>
                ) : null}
              </View>
            </View>
          )}

          <View style={styles.clockCol}>
            <Text style={styles.headerDateText} numberOfLines={1}>
              {formatFullDate(now)}
            </Text>
            <View style={styles.clockPill}>
              <Feather name="clock" size={12} color="#047857" style={styles.clockIcon} />
              <Text style={styles.clockText}>{formatTime24(now)}</Text>
            </View>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: colors.surface,
    paddingHorizontal: 20,
    paddingBottom: 12,
  },
  containerBordered: {
    borderBottomWidth: 1,
    borderBottomColor: '#E5E7EB',
  },
  inner: {
    width: '100%',
  },
  innerConstrained: {
    maxWidth: 520,
    alignSelf: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  userCol: {
    flex: 1,
    minWidth: 0,
    paddingRight: 10,
  },
  userName: {
    fontSize: 17,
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
  titleLeftCol: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingRight: 12,
  },
  backArrowBtn: {
    paddingVertical: 2,
    paddingRight: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrowBtnPressed: {
    opacity: 0.5,
  },
  pageTitle: {
    flexShrink: 1,
    fontSize: 21,
    lineHeight: 26,
    fontWeight: '700',
    color: '#0F1F24',
    letterSpacing: -0.3,
  },
  clockCol: {
    alignItems: 'flex-end',
    gap: 4,
    flexShrink: 0,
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
});
