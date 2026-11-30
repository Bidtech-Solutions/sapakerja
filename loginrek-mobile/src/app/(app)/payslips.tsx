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
import { useTranslation } from 'react-i18next';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';

import { AppHeader } from '@/components/AppHeader';
import { ApiError, companyApi, env, getMediaUrl } from '@/lib/api';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { tokenStorage, userStore } from '@/lib/session';
import { colors, radius, Text } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

type PayslipLine = {
  id: number;
  kind: 'earning' | 'deduction';
  calcType: 'fixed' | 'percentage';
  name: string;
  description?: string;
  percentage?: number;
  amount: number;
};

type PayslipItem = {
  id: number;
  period: string;
  totalEarnings: number;
  totalDeductions: number;
  netSalary: number;
  notes?: string;
  createdAt?: string;
  items?: PayslipLine[];
};

const MONTHS_FULL_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const MONTHS_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function formatPeriodFull(period: string): string {
  const parts = period.split('-').map(Number);
  if (parts.length !== 2 || parts.some(Number.isNaN)) return period;
  const monthName = MONTHS_FULL_ID[parts[1] - 1];
  return monthName ? `${monthName} ${parts[0]}` : period;
}

function formatPaidDate(createdAt?: string, period?: string): string {
  if (createdAt) {
    const d = new Date(createdAt);
    if (!Number.isNaN(d.getTime())) {
      return `Dibayarkan ${d.getDate()} ${MONTHS_SHORT_ID[d.getMonth()]} ${d.getFullYear()}`;
    }
  }
  if (period) {
    const parts = period.split('-').map(Number);
    if (parts.length === 2 && !parts.some(Number.isNaN)) {
      const shortMonth = MONTHS_SHORT_ID[parts[1] - 1];
      if (shortMonth) return `Periode ${shortMonth} ${parts[0]}`;
    }
  }
  return 'Slip gaji diterbitkan';
}

function formatRupiah(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString('id-ID')}`;
}

function getCompanyInitials(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!cleaned) return 'SK';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export default function PayslipsScreen() {
  const { t } = useTranslation();
  const { activeCompanyId, memberships } = useWorkspaceStore();
  const current =
    memberships.find((m) => m.companyId === activeCompanyId) ??
    (memberships.length === 1 ? memberships[0] : null);

  const [slips, setSlips] = useState<PayslipItem[]>([]);
  const [selectedSlip, setSelectedSlip] = useState<PayslipItem | null>(null);
  const [hideAmount, setHideAmount] = useState(false);
  const [userRoleLabel, setUserRoleLabel] = useState<string>('Karyawan');
  const [companyProfile, setCompanyProfile] = useState<{
    name: string;
    logoUrl: string | null;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSlips = useCallback(async () => {
    if (!activeCompanyId) {
      setSlips([]);
      setLoading(false);
      return;
    }
    setErrorMsg(null);
    try {
      const [slipRes, userAcc, compRes] = await Promise.all([
        companyApi.payslipsMy(activeCompanyId),
        userStore.getCurrentUser(),
        companyApi.get(activeCompanyId).catch(() => null),
      ]);

      const list = [...(slipRes.data ?? [])].sort((a, b) => b.period.localeCompare(a.period));
      setSlips(list);
      setSelectedSlip((prev) => (prev ? (list.find((item) => item.id === prev.id) ?? null) : null));

      if (userAcc?.role) {
        setUserRoleLabel(userAcc.role);
      } else if (current?.role) {
        setUserRoleLabel(
          current.role === 'owner'
            ? 'Owner'
            : current.role === 'admin'
              ? 'Administrator'
              : 'Karyawan',
        );
      }

      if (compRes?.data) {
        setCompanyProfile({
          name: compRes.data.name,
          logoUrl: compRes.data.logoUrl ? (getMediaUrl(compRes.data.logoUrl) ?? null) : null,
        });
      } else if (current) {
        setCompanyProfile({
          name: current.companyName,
          logoUrl: current.companyLogoUrl ? (getMediaUrl(current.companyLogoUrl) ?? null) : null,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, current, t]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadSlips();
    });
    return () => {
      active = false;
    };
  }, [loadSlips]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadSlips();
    setRefreshing(false);
  }, [loadSlips]);

  const handleDownloadPdf = async (slip: PayslipItem) => {
    if (!activeCompanyId || downloadingPdf) return;
    setErrorMsg(null);
    const url = `${env.apiUrl}/companies/${activeCompanyId}/payslips/${slip.id}/pdf`;

    if (Platform.OS === 'web') {
      setDownloadingPdf(true);
      try {
        const token = await tokenStorage.get();
        const res = await fetch(url, {
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        });
        if (!res.ok) {
          setErrorMsg('Gagal mengunduh PDF slip gaji. Silakan coba lagi.');
          return;
        }
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = `slip-gaji-${slip.period}.pdf`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
      } catch {
        setErrorMsg('Gagal mengunduh PDF slip gaji. Periksa koneksi Anda.');
      } finally {
        setDownloadingPdf(false);
      }
      return;
    }

    try {
      await Linking.openURL(url);
    } catch {
      setErrorMsg('Tidak dapat membuka tautan PDF slip gaji.');
    }
  };

  const displayCompanyName = companyProfile?.name || current?.companyName || 'SapaKerja';

  // =========================================================================
  // TAMPILAN 2: RINCIAN SLIP GAJI (Sesuai Referensi)
  // =========================================================================
  if (selectedSlip) {
    const earnings = (selectedSlip.items ?? []).filter((it) => it.kind === 'earning');
    const deductions = (selectedSlip.items ?? []).filter((it) => it.kind === 'deduction');

    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />

        <AppHeader title="Rincian Slip Gaji" showBack onBack={() => setSelectedSlip(null)} />

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.inner}>
            {errorMsg ? (
              <View style={styles.errorBanner}>
                <Feather name="alert-circle" size={15} color={colors.danger} />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            ) : null}

            {/* Kartu Hero Gradien Teal — Ringkasan Take Home Pay */}
            <LinearGradient
              colors={['#0B6B64', '#085650', '#053E3B']}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.heroCard}
            >
              <View style={styles.heroDecoTopRight} />
              <View style={styles.heroDecoBottomLeft} />

              <View style={styles.heroTopRow}>
                <View style={styles.heroCompanyRow}>
                  <View style={styles.heroAvatarCircle}>
                    {companyProfile?.logoUrl ? (
                      <Image
                        source={{ uri: companyProfile.logoUrl }}
                        style={styles.heroAvatarImg}
                        resizeMode="cover"
                      />
                    ) : (
                      <Text style={styles.heroAvatarInitials}>
                        {getCompanyInitials(displayCompanyName)}
                      </Text>
                    )}
                  </View>

                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.heroCompanyName} numberOfLines={1}>
                      {displayCompanyName}
                    </Text>
                    <Text style={styles.heroCompanySub} numberOfLines={1}>
                      {userRoleLabel} • {formatPeriodFull(selectedSlip.period)}
                    </Text>
                  </View>
                </View>

                <Pressable
                  style={({ pressed }) => [styles.eyeToggleBtn, pressed && { opacity: 0.78 }]}
                  onPress={() => setHideAmount((v) => !v)}
                  accessibilityRole="button"
                  accessibilityLabel={
                    hideAmount ? 'Tampilkan nominal gaji' : 'Sembunyikan nominal gaji'
                  }
                  hitSlop={6}
                >
                  <Feather name={hideAmount ? 'eye-off' : 'eye'} size={17} color="#FFFFFF" />
                </Pressable>
              </View>

              <View style={styles.heroAmountBlock}>
                <Text style={styles.heroAmountLabel}>Total Gaji Bersih (Take Home Pay)</Text>
                <Text style={styles.heroAmountValue} numberOfLines={1} adjustsFontSizeToFit>
                  {hideAmount ? 'Rp ••••••••' : formatRupiah(selectedSlip.netSalary)}
                </Text>
              </View>

              <View style={styles.heroFooterRow}>
                <View style={styles.heroPaidRow}>
                  <Feather name="check-circle" size={14} color="rgba(255,255,255,0.9)" />
                  <Text style={styles.heroPaidText} numberOfLines={1}>
                    {formatPaidDate(selectedSlip.createdAt, selectedSlip.period)}
                  </Text>
                </View>
                <View style={styles.heroStatusPill}>
                  <Text style={styles.heroStatusPillText}>Lunas</Text>
                </View>
              </View>
            </LinearGradient>

            {/* Section Pendapatan */}
            <Text style={styles.detailSectionTitle}>Pendapatan</Text>
            <View style={styles.breakdownCard}>
              {earnings.length === 0 ? (
                <Text style={styles.emptyLineText}>Tidak ada rincian komponen pendapatan.</Text>
              ) : (
                <View style={styles.lineList}>
                  {earnings.map((it) => (
                    <View key={it.id} style={styles.detailRow}>
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.detailName}>
                          {it.name}
                          {it.calcType === 'percentage' && it.percentage
                            ? ` (${it.percentage}%)`
                            : ''}
                        </Text>
                        {it.description ? (
                          <Text style={styles.detailDesc}>{it.description}</Text>
                        ) : null}
                      </View>
                      <Text style={styles.earnAmountText}>
                        {hideAmount ? 'Rp ••••••' : formatRupiah(it.amount)}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              <View style={styles.cardDivider} />

              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Total pendapatan</Text>
                <Text style={styles.totalEarnValue}>
                  {hideAmount ? 'Rp ••••••' : formatRupiah(selectedSlip.totalEarnings)}
                </Text>
              </View>
            </View>

            {/* Section Potongan */}
            <Text style={styles.detailSectionTitle}>Potongan</Text>
            <View style={styles.breakdownCard}>
              {deductions.length === 0 ? (
                <Text style={styles.emptyLineText}>Tidak ada potongan pada periode ini.</Text>
              ) : (
                <View style={styles.lineList}>
                  {deductions.map((it) => (
                    <View key={it.id} style={styles.detailRow}>
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={styles.detailName}>
                          {it.name}
                          {it.calcType === 'percentage' && it.percentage
                            ? ` (${it.percentage}%)`
                            : ''}
                        </Text>
                        {it.description ? (
                          <Text style={styles.detailDesc}>{it.description}</Text>
                        ) : null}
                      </View>
                      <Text style={styles.deductAmountText}>
                        {hideAmount ? '- Rp ••••••' : `- ${formatRupiah(it.amount)}`}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              <View style={styles.cardDivider} />

              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Total potongan</Text>
                <Text style={styles.totalDeductValue}>
                  {hideAmount ? '- Rp ••••••' : `- ${formatRupiah(selectedSlip.totalDeductions)}`}
                </Text>
              </View>
            </View>

            {/* Catatan HR (bila ada) */}
            {selectedSlip.notes ? (
              <View style={styles.notesCard}>
                <View style={styles.notesHeader}>
                  <Feather name="info" size={14} color="#05564E" />
                  <Text style={styles.notesTitle}>Catatan HR</Text>
                </View>
                <Text style={styles.notesText}>{selectedSlip.notes}</Text>
              </View>
            ) : null}

            {/* Tombol Outlined Unduh Slip Gaji (PDF) sesuai referensi */}
            {activeCompanyId ? (
              <Pressable
                style={({ pressed }) => [
                  styles.downloadOutlineBtn,
                  pressed && styles.btnPressed,
                  downloadingPdf && styles.btnDisabled,
                ]}
                onPress={() => void handleDownloadPdf(selectedSlip)}
                disabled={downloadingPdf}
                accessibilityRole="button"
              >
                {downloadingPdf ? (
                  <ActivityIndicator color="#05564E" size="small" />
                ) : (
                  <>
                    <Feather name="download" size={16} color="#05564E" />
                    <Text style={styles.downloadOutlineBtnText}>Unduh Slip Gaji (PDF)</Text>
                  </>
                )}
              </Pressable>
            ) : null}

            <Pressable
              style={({ pressed }) => [styles.secondaryBackBtn, pressed && styles.btnPressed]}
              onPress={() => {
                setErrorMsg(null);
                setSelectedSlip(null);
              }}
              accessibilityRole="button"
              accessibilityLabel="Kembali ke slip gaji"
            >
              <Text style={styles.secondaryBackBtnText}>Kembali ke Slip Gaji</Text>
            </Pressable>
          </View>
        </ScrollView>

        <MobileTabBar active="payslips" />
      </View>
    );
  }

  // =========================================================================
  // TAMPILAN 1: SLIP GAJI (Daftar Kartu Bulanan Bersih Tanpa Judul Riwayat)
  // =========================================================================
  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      <AppHeader title={t('workspace.payslipsTitle')} showBack />

      <ScrollView
        contentContainerStyle={styles.scrollContent}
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
        <View style={styles.inner}>
          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Feather name="alert-circle" size={15} color={colors.danger} />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : slips.length === 0 ? (
            <View style={styles.emptyCard}>
              <View style={styles.walletIconBoxActive}>
                <MaterialCommunityIcons name="wallet-outline" size={22} color="#05564E" />
              </View>
              <Text style={styles.emptyTitle}>Belum ada slip gaji</Text>
              <Text style={styles.emptyDesc}>
                Slip gaji bulanan yang diterbitkan HR akan tampil di halaman ini.
              </Text>
            </View>
          ) : (
            <View style={styles.listGap}>
              {slips.map((s, idx) => {
                const isLatest = idx === 0;
                return (
                  <Pressable
                    key={s.id}
                    style={({ pressed }) => [
                      styles.slipListCard,
                      pressed && styles.slipListCardPressed,
                    ]}
                    onPress={() => {
                      setErrorMsg(null);
                      setSelectedSlip(s);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Lihat rincian slip gaji ${formatPeriodFull(s.period)}`}
                  >
                    <View
                      style={isLatest ? styles.walletIconBoxActive : styles.walletIconBoxNeutral}
                    >
                      <MaterialCommunityIcons
                        name="wallet-outline"
                        size={21}
                        color={isLatest ? '#05564E' : '#475569'}
                      />
                    </View>

                    <View style={styles.slipListCenter}>
                      <Text style={styles.slipListPeriod} numberOfLines={1}>
                        {formatPeriodFull(s.period)}
                      </Text>
                      <Text style={styles.slipListSub} numberOfLines={1}>
                        {formatPaidDate(s.createdAt, s.period)}
                      </Text>
                    </View>

                    <View style={styles.slipListRightRow}>
                      <View style={styles.paidBadge}>
                        <Text style={styles.paidBadgeText}>Lunas</Text>
                      </View>
                      <Feather name="chevron-right" size={16} color="#475569" />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      <MobileTabBar active="payslips" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F5F8F9',
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 32,
  },
  inner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    marginBottom: 14,
    gap: 8,
  },
  errorText: {
    color: '#991B1B',
    fontSize: 13,
    flex: 1,
  },

  // Daftar Kartu Bulanan (Tampilan Utama Slip Gaji)
  centerBox: {
    paddingVertical: 40,
    alignItems: 'center',
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 20,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5EAEE',
    backgroundColor: colors.surface,
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
    marginTop: 4,
  },
  emptyDesc: {
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  listGap: {
    gap: 10,
  },
  slipListCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    backgroundColor: colors.surface,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 15,
    borderWidth: 1,
    borderColor: '#EEF2F5',
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 6,
    elevation: 1,
  },
  slipListCardPressed: {
    backgroundColor: '#F8FAFC',
  },
  walletIconBoxActive: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#E6F7F1',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  walletIconBoxNeutral: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  slipListCenter: {
    flex: 1,
    minWidth: 0,
  },
  slipListPeriod: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F1F24',
  },
  slipListSub: {
    fontSize: 12.5,
    fontWeight: '400',
    color: '#64748B',
    marginTop: 2,
  },
  slipListRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  paidBadge: {
    backgroundColor: '#E6F7F1',
    paddingHorizontal: 13,
    paddingVertical: 5,
    borderRadius: radius.full,
  },
  paidBadgeText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#047857',
  },

  // Hero Card Rincian Slip Gaji (Sesuai Referensi)
  heroCard: {
    borderRadius: 22,
    padding: 18,
    overflow: 'hidden',
    position: 'relative',
    marginBottom: 20,
    shadowColor: '#053E3B',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.16,
    shadowRadius: 16,
    elevation: 5,
  },
  heroDecoTopRight: {
    position: 'absolute',
    width: 148,
    height: 148,
    borderRadius: 74,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    top: -34,
    right: -28,
  },
  heroDecoBottomLeft: {
    position: 'absolute',
    width: 136,
    height: 136,
    borderRadius: 68,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    bottom: -48,
    left: -26,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heroCompanyRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  heroAvatarCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  heroAvatarImg: {
    width: '100%',
    height: '100%',
  },
  heroAvatarInitials: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F1F24',
  },
  heroCompanyName: {
    fontSize: 15.5,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.2,
  },
  heroCompanySub: {
    fontSize: 12,
    fontWeight: '400',
    color: 'rgba(255, 255, 255, 0.82)',
    marginTop: 2,
  },
  eyeToggleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  heroAmountBlock: {
    marginTop: 18,
    marginBottom: 16,
  },
  heroAmountLabel: {
    fontSize: 12.5,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.84)',
  },
  heroAmountValue: {
    fontSize: 30,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: -0.6,
    marginTop: 4,
  },
  heroFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 4,
  },
  heroPaidRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flex: 1,
    minWidth: 0,
  },
  heroPaidText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.92)',
  },
  heroStatusPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: radius.full,
  },
  heroStatusPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#FFFFFF',
  },

  // Pendapatan & Potongan (Judul di luar kartu putih, sesuai referensi)
  detailSectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F1F24',
    marginBottom: 10,
    paddingHorizontal: 2,
  },
  breakdownCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#EEF2F5',
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 18,
    shadowColor: '#0F1F24',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.03,
    shadowRadius: 6,
    elevation: 1,
  },
  emptyLineText: {
    fontSize: 13.5,
    color: colors.textMuted,
    paddingVertical: 4,
  },
  lineList: {
    gap: 10,
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 2,
  },
  detailName: {
    fontSize: 14,
    fontWeight: '400',
    color: '#64748B',
  },
  detailDesc: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  earnAmountText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F1F24',
  },
  deductAmountText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#991B1B',
  },
  cardDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 12,
  },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  totalLabel: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#0F1F24',
  },
  totalEarnValue: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#0F1F24',
  },
  totalDeductValue: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#991B1B',
  },
  notesCard: {
    backgroundColor: '#F0FDFA',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#CCFBF1',
    padding: 15,
    marginBottom: 16,
  },
  notesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginBottom: 6,
  },
  notesTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#05564E',
  },
  notesText: {
    fontSize: 13,
    color: '#0F1F24',
    lineHeight: 19,
  },

  // Tombol Outlined Unduh PDF (sesuai referensi) + Kembali
  downloadOutlineBtn: {
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#0E7C86',
    backgroundColor: '#F4FAFA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  downloadOutlineBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#05564E',
  },
  secondaryBackBtn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D5DEE2',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  secondaryBackBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.textMuted,
  },
  btnPressed: {
    opacity: 0.85,
  },
  btnDisabled: {
    opacity: 0.55,
  },
});
