import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';

import { AppHeader } from '@/components/AppHeader';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { colors, radius, Text } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

type MenuTileIcon =
  | { set: 'feather'; name: keyof typeof Feather.glyphMap }
  | { set: 'mci'; name: keyof typeof MaterialCommunityIcons.glyphMap };

type MenuTileItem = {
  key: string;
  label: string;
  icon: MenuTileIcon;
  onPress: () => void;
};

export default function MenuScreen() {
  const { activeCompanyId, activeMode, memberships, selectWorkspace } = useWorkspaceStore();

  const current =
    memberships.find((m) => m.companyId === activeCompanyId) ??
    (memberships.length === 1 ? memberships[0] : null);

  const hasStartUpModules =
    current?.planCode === 'startup' ||
    Boolean(current?.modules?.includes('leave') || current?.modules?.includes('payroll'));

  const canManage = current?.role === 'owner' || current?.role === 'admin';
  const isManageMode = activeMode === 'manage' && canManage;

  const handleToggleMode = () => {
    if (!activeCompanyId || !canManage) return;
    const nextMode = isManageMode ? 'general' : 'manage';
    selectWorkspace(activeCompanyId, nextMode);
    router.replace('/(app)/home');
  };

  // Seluruh menu (termasuk Absensi, Perusahaan, Notifikasi dari navbar; tanpa Beranda & Profil):
  // - Mode Karyawan StartUp: 6 item (3x2) | UMKM: 4 item (4x1)
  // - Mode Manajemen StartUp: 8 item (4x2) | UMKM: 6 item (3x2)
  const menuItems: MenuTileItem[] = isManageMode
    ? [
        {
          key: 'attendance',
          label: 'Absensi',
          icon: { set: 'feather', name: 'camera' },
          onPress: () => router.push('/(app)/attendance'),
        },
        {
          key: 'history',
          label: 'Riwayat',
          icon: { set: 'mci', name: 'history' },
          onPress: () => router.push('/(app)/history'),
        },
        {
          key: 'members',
          label: 'Anggota',
          icon: { set: 'feather', name: 'users' },
          onPress: () => router.push('/(app)/manage-members'),
        },
        {
          key: 'billing',
          label: 'Tagihan',
          icon: { set: 'mci', name: 'receipt-text-outline' },
          onPress: () => router.push('/(app)/billing'),
        },
        ...(hasStartUpModules
          ? [
              {
                key: 'leaves',
                label: 'Izin',
                icon: { set: 'feather' as const, name: 'file-text' as const },
                onPress: () => router.push('/(app)/leaves'),
              },
              {
                key: 'payslips',
                label: 'Slip Gaji',
                icon: { set: 'mci' as const, name: 'wallet-outline' as const },
                onPress: () => router.push('/(app)/payslips'),
              },
            ]
          : []),
        {
          key: 'workspace',
          label: 'Perusahaan',
          icon: { set: 'feather', name: 'briefcase' },
          onPress: () => router.replace('/(app)/workspace'),
        },
        {
          key: 'notifications',
          label: 'Notifikasi',
          icon: { set: 'feather', name: 'bell' },
          onPress: () => router.replace('/(app)/notifications'),
        },
      ]
    : [
        {
          key: 'attendance',
          label: 'Absensi',
          icon: { set: 'feather', name: 'camera' },
          onPress: () => router.push('/(app)/attendance'),
        },
        {
          key: 'history',
          label: 'Riwayat',
          icon: { set: 'mci', name: 'history' },
          onPress: () => router.push('/(app)/history'),
        },
        ...(hasStartUpModules
          ? [
              {
                key: 'leaves',
                label: 'Izin',
                icon: { set: 'feather' as const, name: 'file-text' as const },
                onPress: () => router.push('/(app)/leaves'),
              },
              {
                key: 'payslips',
                label: 'Slip Gaji',
                icon: { set: 'mci' as const, name: 'wallet-outline' as const },
                onPress: () => router.push('/(app)/payslips'),
              },
            ]
          : []),
        {
          key: 'workspace',
          label: 'Perusahaan',
          icon: { set: 'feather', name: 'briefcase' },
          onPress: () => router.replace('/(app)/workspace'),
        },
        {
          key: 'notifications',
          label: 'Notifikasi',
          icon: { set: 'feather', name: 'bell' },
          onPress: () => router.replace('/(app)/notifications'),
        },
      ];

  const isFourCol = menuItems.length === 8 || menuItems.length === 4;

  const renderTileIcon = (icon: MenuTileIcon) =>
    icon.set === 'feather' ? (
      <Feather name={icon.name} size={25} color="#05564E" />
    ) : (
      <MaterialCommunityIcons name={icon.name} size={26} color="#05564E" />
    );

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header Seragam 1 Baris: Panah Kembali Sederhana (tanpa card) + Judul Menu & Jam */}
      <AppHeader title="Menu" showBack />

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.inner}>
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionTitle}>
                {isManageMode ? 'MENU MANAJEMEN' : 'MENU KARYAWAN'}
              </Text>
              <View
                style={[
                  styles.modePill,
                  isManageMode ? styles.modePillAdmin : styles.modePillEmployee,
                ]}
              >
                <Feather
                  name={isManageMode ? 'sliders' : 'user'}
                  size={12}
                  color={isManageMode ? colors.surface : '#05564E'}
                />
                <Text
                  style={[
                    styles.modePillText,
                    isManageMode ? styles.modePillTextAdmin : styles.modePillTextEmployee,
                  ]}
                >
                  {isManageMode ? 'Mode Manajemen' : 'Mode Karyawan'}
                </Text>
              </View>
            </View>
            <View style={styles.tileGrid}>
              {menuItems.map((item) => (
                <Pressable
                  key={item.key}
                  style={({ pressed }) => [
                    styles.tileCol,
                    isFourCol ? styles.tileColFour : styles.tileColThree,
                    pressed && styles.tilePressed,
                  ]}
                  onPress={item.onPress}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                >
                  <View style={styles.tileIconBox}>{renderTileIcon(item.icon)}</View>
                  <Text style={styles.tileLabel} numberOfLines={2}>
                    {item.label}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Tombol Pindah Cepat Antar Mode (khusus Owner / Admin) */}
          {canManage && activeCompanyId ? (
            <Pressable
              style={({ pressed }) => [
                styles.switchModeCard,
                pressed && styles.switchModeCardPressed,
              ]}
              onPress={handleToggleMode}
              accessibilityRole="button"
            >
              <View style={styles.switchModeIconBox}>
                <Feather name="repeat" size={18} color="#05564E" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.switchModeTitle}>
                  {isManageMode ? 'Beralih ke Mode Karyawan' : 'Beralih ke Mode Manajemen'}
                </Text>
                <Text style={styles.switchModeSub}>
                  {isManageMode
                    ? 'Akses absensi, riwayat, izin & slip gaji pribadi'
                    : 'Kelola anggota perusahaan & tagihan paket'}
                </Text>
              </View>
              <Feather name="chevron-right" size={18} color="#64748B" />
            </Pressable>
          ) : null}
        </View>
      </ScrollView>

      <MobileTabBar active="menu" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  modePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.full,
  },
  modePillEmployee: {
    backgroundColor: colors.primaryLight,
  },
  modePillAdmin: {
    backgroundColor: '#05564E',
  },
  modePillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  modePillTextEmployee: {
    color: '#05564E',
  },
  modePillTextAdmin: {
    color: colors.surface,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 22,
    paddingBottom: 34,
  },
  inner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: 24,
  },
  section: {
    gap: 16,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.7,
    color: '#3B5962',
    paddingHorizontal: 4,
  },
  tileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 22,
  },
  tileCol: {
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  tileColThree: {
    width: '33.3333%',
  },
  tileColFour: {
    width: '25%',
  },
  tilePressed: {
    opacity: 0.78,
    transform: [{ scale: 0.96 }],
  },
  tileIconBox: {
    width: 62,
    height: 62,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#E4ECEC',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 1,
  },
  tileLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: colors.text,
    textAlign: 'center',
    lineHeight: 17,
  },
  switchModeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#DCE8E7',
    borderRadius: 16,
    paddingHorizontal: 15,
    paddingVertical: 14,
  },
  switchModeCardPressed: {
    backgroundColor: '#F1F7F7',
  },
  switchModeIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchModeTitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text,
  },
  switchModeSub: {
    fontSize: 12,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
  },
});
