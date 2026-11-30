import { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Feather } from '@expo/vector-icons';

import { AppHeader } from '@/components/AppHeader';
import { companyApi, getMediaUrl } from '@/lib/api';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { colors, radius, Text } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

type StatusFilter = 'all' | 'pending' | 'approved' | 'rejected';

type LeaveHistoryItem = {
  id: number;
  type: string;
  startDate: string;
  endDate: string;
  description: string;
  photoPath?: string;
  status: string;
  reviewNote?: string;
  reviewedAt?: string | null;
  createdAt?: string;
};

const FILTER_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'Semua' },
  { key: 'pending', label: 'Menunggu' },
  { key: 'approved', label: 'Disetujui' },
  { key: 'rejected', label: 'Ditolak' },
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

function formatSingleDate(iso: string): string {
  const p = iso.split('-').map(Number);
  if (p.length !== 3 || p.some(Number.isNaN)) return iso;
  return `${p[2]} ${MONTHS_SHORT_ID[p[1] - 1] ?? ''} ${p[0]}`;
}

function formatReadableDateRange(startIso: string, endIso: string): string {
  const parse = (s: string) => {
    const p = s.split('-').map(Number);
    if (p.length !== 3 || p.some(Number.isNaN)) return null;
    return { y: p[0], m: p[1] - 1, d: p[2] };
  };
  const s = parse(startIso);
  const e = parse(endIso);
  if (!s) return startIso;
  const sMonth = MONTHS_SHORT_ID[s.m] ?? '';
  if (!e || startIso === endIso) {
    return `${s.d} ${sMonth} ${s.y}`;
  }
  const eMonth = MONTHS_SHORT_ID[e.m] ?? '';
  if (s.y === e.y && s.m === e.m) {
    return `${s.d}–${e.d} ${sMonth} ${s.y}`;
  }
  if (s.y === e.y) {
    return `${s.d} ${sMonth} – ${e.d} ${eMonth} ${s.y}`;
  }
  return `${s.d} ${sMonth} ${s.y} – ${e.d} ${eMonth} ${e.y}`;
}

function formatDateTime(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const day = d.getDate();
  const month = MONTHS_SHORT_ID[d.getMonth()] ?? '';
  const year = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year} · ${hh}.${mm} WIB`;
}

function countDaysInclusive(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00`);
  const e = new Date(`${endIso}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return 1;
  const diff = Math.round((e.getTime() - s.getTime()) / 86_400_000) + 1;
  return diff >= 1 ? diff : 1;
}

function leaveTypeLabel(rawType: string): string {
  switch (rawType.toLowerCase()) {
    case 'cuti':
      return 'Cuti';
    case 'sakit':
      return 'Sakit';
    case 'tidak_hadir':
      return 'Izin Tidak Hadir';
    case 'terlambat':
      return 'Izin Terlambat';
    case 'lainnya':
      return 'Izin Lainnya';
    default:
      return rawType.replace('_', ' ');
  }
}

function leaveStatusStyle(status: string) {
  const s = status.toLowerCase();
  if (s === 'approved') {
    return { bg: '#ECFDF5', border: '#A7F3D0', fg: '#047857', label: 'Disetujui' };
  }
  if (s === 'rejected') {
    return { bg: '#FEF2F2', border: '#FECACA', fg: '#B91C1C', label: 'Ditolak' };
  }
  return { bg: '#FFFBEB', border: '#FDE68A', fg: '#B45309', label: 'Menunggu' };
}

export default function LeavesScreen() {
  const { activeCompanyId } = useWorkspaceStore();

  const [filter, setFilter] = useState<StatusFilter>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [history, setHistory] = useState<LeaveHistoryItem[]>([]);
  const [selectedLeave, setSelectedLeave] = useState<LeaveHistoryItem | null>(null);

  // Efek memudar putih di tepi atas & bawah saat scroll (tanpa re-render)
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

  const fetchHistory = useCallback(async () => {
    if (!activeCompanyId) {
      setHistory([]);
      setLoading(false);
      return;
    }
    try {
      const res = await companyApi.leavesMy(activeCompanyId);
      const list = res.data ?? [];
      setHistory(list);
      setSelectedLeave((prev) =>
        prev ? (list.find((item) => item.id === prev.id) ?? prev) : null,
      );
    } catch {
      // paket UMKM atau offline
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      fetchHistory().catch(() => {
        if (!active) return;
      });
      return () => {
        active = false;
      };
    }, [fetchHistory]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchHistory();
    setRefreshing(false);
  }, [fetchHistory]);

  const filteredHistory = history.filter((item) => {
    if (filter === 'all') return true;
    return item.status.toLowerCase() === filter;
  });

  const openCreatePage = () => {
    router.push('/(app)/leaves-create');
  };

  const closeDetail = () => {
    setSelectedLeave(null);
    topFadeOpacity.setValue(0);
    bottomFadeOpacity.setValue(0);
  };

  const openDetail = (item: LeaveHistoryItem) => {
    topFadeOpacity.setValue(0);
    bottomFadeOpacity.setValue(0);
    setSelectedLeave(item);
  };

  // TAMPILAN DETAIL PENGAJUAN IZIN (PENUH, TANPA MODAL)
  if (selectedLeave) {
    const st = leaveStatusStyle(selectedLeave.status);
    const days = countDaysInclusive(selectedLeave.startDate, selectedLeave.endDate);
    const submittedAt = formatDateTime(selectedLeave.createdAt);
    const reviewedAt = formatDateTime(selectedLeave.reviewedAt);
    const photoUri = selectedLeave.photoPath
      ? (getMediaUrl(selectedLeave.photoPath) ?? null)
      : null;
    const isReviewed =
      selectedLeave.status.toLowerCase() !== 'pending' ||
      Boolean(selectedLeave.reviewNote?.trim()) ||
      Boolean(reviewedAt);

    return (
      <View style={styles.screen}>
        <StatusBar style="dark" />

        <AppHeader title="Detail Pengajuan" showBack onBack={closeDetail} />

        <View style={styles.scrollWrap}>
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            onScroll={handleScroll}
            onLayout={handleLayout}
            onContentSizeChange={handleContentSizeChange}
            scrollEventThrottle={16}
          >
            <View style={styles.inner}>
              {/* Kartu Ringkasan Status */}
              <View style={styles.detailCard}>
                <View style={styles.rowBetween}>
                  <Text style={styles.detailTypeTitle}>{leaveTypeLabel(selectedLeave.type)}</Text>
                  <View
                    style={[styles.statusBadge, { backgroundColor: st.bg, borderColor: st.border }]}
                  >
                    <Text style={[styles.statusBadgeText, { color: st.fg }]}>{st.label}</Text>
                  </View>
                </View>
                {submittedAt ? (
                  <Text style={styles.detailSubmittedText}>Diajukan {submittedAt}</Text>
                ) : null}
              </View>

              {/* Kartu Rincian Tanggal */}
              <View style={styles.detailCard}>
                <Text style={styles.detailSectionTitle}>RINCIAN TANGGAL</Text>
                <View style={styles.detailRow}>
                  <Text style={styles.detailRowLabel}>Tanggal Mulai</Text>
                  <Text style={styles.detailRowValue}>
                    {formatSingleDate(selectedLeave.startDate)}
                  </Text>
                </View>
                <View style={styles.detailDivider} />
                <View style={styles.detailRow}>
                  <Text style={styles.detailRowLabel}>Tanggal Selesai</Text>
                  <Text style={styles.detailRowValue}>
                    {formatSingleDate(selectedLeave.endDate)}
                  </Text>
                </View>
                <View style={styles.detailDivider} />
                <View style={styles.detailRow}>
                  <Text style={styles.detailRowLabel}>Total Durasi</Text>
                  <Text style={styles.detailRowValueAccent}>{days} hari</Text>
                </View>
              </View>

              {/* Kartu Keterangan Lengkap */}
              <View style={styles.detailCard}>
                <Text style={styles.detailSectionTitle}>KETERANGAN</Text>
                <Text style={styles.detailDescFull}>{selectedLeave.description}</Text>
              </View>

              {/* Kartu Foto Bukti */}
              <View style={styles.detailCard}>
                <Text style={styles.detailSectionTitle}>FOTO BUKTI</Text>
                {photoUri ? (
                  <Image source={{ uri: photoUri }} style={styles.detailPhoto} resizeMode="cover" />
                ) : (
                  <View style={styles.noPhotoRow}>
                    <Feather name="image" size={16} color="#94A3B8" />
                    <Text style={styles.noPhotoText}>Tidak ada lampiran foto bukti</Text>
                  </View>
                )}
              </View>

              {/* Kartu Verifikasi HR (bila sudah diproses) */}
              {isReviewed ? (
                <View style={styles.detailCard}>
                  <Text style={styles.detailSectionTitle}>VERIFIKASI HR</Text>
                  {reviewedAt ? (
                    <Text style={styles.detailReviewedTime}>Diproses {reviewedAt}</Text>
                  ) : null}
                  <Text style={styles.detailDescFull}>
                    {selectedLeave.reviewNote?.trim()
                      ? selectedLeave.reviewNote.trim()
                      : 'Tidak ada catatan tambahan dari HR.'}
                  </Text>
                </View>
              ) : null}

              <Pressable
                style={({ pressed }) => [styles.secondaryBackBtn, pressed && styles.backBtnPressed]}
                onPress={closeDetail}
                accessibilityRole="button"
                accessibilityLabel="Kembali ke daftar izin"
              >
                <Text style={styles.secondaryBackBtnText}>Kembali ke Daftar Izin</Text>
              </Pressable>
            </View>
          </ScrollView>

          <Animated.View pointerEvents="none" style={[styles.fadeTop, { opacity: topFadeOpacity }]}>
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

        <MobileTabBar active="leaves" />
      </View>
    );
  }

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      {/* Header Seragam 1 Baris: Judul Izin + Tanggal & Jam Realtime */}
      <AppHeader title="Izin" showBack />

      {/* Area Scroll dengan Efek Memudar Putih di Tepi Atas & Bawah */}
      <View style={styles.scrollWrap}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          onScroll={handleScroll}
          onLayout={handleLayout}
          onContentSizeChange={handleContentSizeChange}
          scrollEventThrottle={16}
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
            {/* Tombol Ajukan Cuti / Izin di Luar Header */}
            <Pressable
              style={({ pressed }) => [styles.createCtaBtn, pressed && styles.addBtnPressed]}
              onPress={openCreatePage}
              accessibilityRole="button"
              accessibilityLabel="Ajukan Cuti atau Izin"
            >
              <Feather name="plus-circle" size={17} color={colors.surface} />
              <Text style={styles.createCtaText}>Ajukan Cuti / Izin</Text>
            </Pressable>

            {/* Filter Status Ringan */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.filterRow}
            >
              {FILTER_OPTIONS.map((opt) => {
                const active = filter === opt.key;
                const count =
                  opt.key === 'all'
                    ? history.length
                    : history.filter((h) => h.status.toLowerCase() === opt.key).length;
                return (
                  <Pressable
                    key={opt.key}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                    onPress={() => setFilter(opt.key)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                  >
                    <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                      {opt.label}
                      {count > 0 ? ` (${count})` : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {/* Daftar Riwayat Pengajuan */}
            {loading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : filteredHistory.length === 0 ? (
              <View style={styles.emptyBox}>
                <View style={styles.emptyIconCircle}>
                  <Feather name="file-text" size={22} color="#05564E" />
                </View>
                <Text style={styles.emptyTitle}>
                  {filter === 'all'
                    ? 'Belum ada pengajuan izin'
                    : 'Tidak ada pengajuan di status ini'}
                </Text>
                <Text style={styles.emptyDesc}>
                  {filter === 'all'
                    ? 'Riwayat pengajuan cuti, sakit, atau izin Anda akan muncul di sini.'
                    : 'Coba pilih filter status lain atau buat pengajuan baru.'}
                </Text>
                <Pressable
                  style={({ pressed }) => [styles.emptyCtaBtn, pressed && styles.addBtnPressed]}
                  onPress={openCreatePage}
                  accessibilityRole="button"
                >
                  <Feather name="plus" size={15} color={colors.surface} />
                  <Text style={styles.emptyCtaText}>Ajukan Izin</Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.listGap}>
                {filteredHistory.map((h) => {
                  const st = leaveStatusStyle(h.status);
                  const days = countDaysInclusive(h.startDate, h.endDate);
                  const hasPhoto = Boolean(h.photoPath?.trim());
                  const hasReviewNote = Boolean(h.reviewNote?.trim());
                  return (
                    <Pressable
                      key={h.id}
                      style={({ pressed }) => [
                        styles.historyCard,
                        pressed && styles.historyCardPressed,
                      ]}
                      onPress={() => openDetail(h)}
                      accessibilityRole="button"
                      accessibilityLabel={`Lihat detail ${leaveTypeLabel(h.type)}`}
                    >
                      <View style={styles.rowBetween}>
                        <Text style={styles.historyTitle} numberOfLines={1}>
                          {leaveTypeLabel(h.type)} ·{' '}
                          {formatReadableDateRange(h.startDate, h.endDate)}
                        </Text>
                        <View
                          style={[
                            styles.statusBadge,
                            { backgroundColor: st.bg, borderColor: st.border },
                          ]}
                        >
                          <Text style={[styles.statusBadgeText, { color: st.fg }]}>{st.label}</Text>
                        </View>
                      </View>
                      <Text style={styles.historyMeta}>{days} hari</Text>
                      <Text style={styles.historyDesc} numberOfLines={2}>
                        {h.description}
                      </Text>

                      <View style={styles.cardFooterRow}>
                        <View style={styles.cardTagsRow}>
                          {hasPhoto ? (
                            <View style={styles.miniTag}>
                              <Feather name="paperclip" size={11} color="#05564E" />
                              <Text style={styles.miniTagText}>Foto bukti</Text>
                            </View>
                          ) : null}
                          {hasReviewNote ? (
                            <View style={styles.miniTag}>
                              <Feather name="message-square" size={11} color="#05564E" />
                              <Text style={styles.miniTagText}>Catatan HR</Text>
                            </View>
                          ) : null}
                        </View>
                        <View style={styles.detailLinkRow}>
                          <Text style={styles.detailLinkText}>Lihat detail</Text>
                          <Feather name="chevron-right" size={14} color="#05564E" />
                        </View>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        </ScrollView>

        {/* Gradien Memudar Putih Atas (muncul halus saat di-scroll) */}
        <Animated.View pointerEvents="none" style={[styles.fadeTop, { opacity: topFadeOpacity }]}>
          <LinearGradient
            colors={[
              'rgba(255, 255, 255, 0.96)',
              'rgba(255, 255, 255, 0.55)',
              'rgba(255, 255, 255, 0)',
            ]}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        {/* Gradien Memudar Putih Bawah (tampil saat masih bisa di-scroll ke bawah) */}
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

      <MobileTabBar active="leaves" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F4F7F7',
  },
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
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: 12,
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
  createCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#05564E',
    height: 46,
    borderRadius: 12,
  },
  createCtaText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.surface,
  },
  addBtnPressed: {
    opacity: 0.86,
    transform: [{ scale: 0.98 }],
  },
  scrollWrap: {
    flex: 1,
    position: 'relative',
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 34,
  },
  inner: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    gap: 14,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  filterChip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  filterChipActive: {
    backgroundColor: '#05564E',
    borderColor: '#05564E',
  },
  filterChipText: {
    fontSize: 12.5,
    fontWeight: '500',
    color: colors.textMuted,
  },
  filterChipTextActive: {
    color: colors.surface,
    fontWeight: '600',
  },
  centerBox: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  emptyBox: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 22,
    paddingVertical: 34,
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  emptyIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
    textAlign: 'center',
  },
  emptyDesc: {
    fontSize: 13,
    fontWeight: '400',
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 280,
  },
  emptyCtaBtn: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#05564E',
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: radius.full,
  },
  emptyCtaText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.surface,
  },
  listGap: {
    gap: 10,
  },
  historyCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 15,
    gap: 6,
  },
  historyCardPressed: {
    backgroundColor: '#F7FAFA',
    borderColor: '#CBDAD9',
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  historyTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  statusBadge: {
    borderWidth: 1,
    borderRadius: radius.full,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  historyMeta: {
    fontSize: 12,
    fontWeight: '500',
    color: '#05564E',
  },
  historyDesc: {
    fontSize: 13,
    fontWeight: '400',
    color: colors.textMuted,
    lineHeight: 19,
  },
  cardFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    paddingTop: 9,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F5',
    gap: 8,
  },
  cardTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    flex: 1,
  },
  miniTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.full,
  },
  miniTagText: {
    fontSize: 11,
    fontWeight: '500',
    color: '#05564E',
  },
  detailLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  detailLinkText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#05564E',
  },
  // Detail View Cards
  detailCard: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 16,
    gap: 10,
  },
  detailTypeTitle: {
    fontSize: 16.5,
    fontWeight: '600',
    color: colors.text,
  },
  detailSubmittedText: {
    fontSize: 12.5,
    fontWeight: '400',
    color: colors.textMuted,
  },
  detailSectionTitle: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.7,
    color: '#48666E',
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  detailRowLabel: {
    fontSize: 13,
    fontWeight: '400',
    color: colors.textMuted,
  },
  detailRowValue: {
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.text,
  },
  detailRowValueAccent: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#05564E',
  },
  detailDivider: {
    height: 1,
    backgroundColor: '#F1F5F5',
  },
  detailDescFull: {
    fontSize: 14,
    fontWeight: '400',
    color: colors.text,
    lineHeight: 21,
  },
  detailPhoto: {
    width: '100%',
    height: 220,
    borderRadius: 12,
    backgroundColor: '#E5E7EB',
  },
  noPhotoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 6,
  },
  noPhotoText: {
    fontSize: 13,
    fontWeight: '400',
    color: '#94A3B8',
  },
  detailReviewedTime: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textMuted,
  },
  fadeTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 30,
  },
  fadeBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 38,
  },
});
