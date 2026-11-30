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
import { ApiError, authApi, companyApi, getMediaUrl, type IncomingInvitation } from '@/lib/api';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { colors, radius, Text } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

type NotificationFeedItem = {
  id: string;
  category:
    | 'announcement'
    | 'leave'
    | 'billing'
    | 'billing_overdue'
    | 'system'
    | 'invite_accepted'
    | 'invite_declined';
  title: string;
  body: string;
  meta: string;
  timestamp: number;
  badge?: { label: string; bg: string; fg: string };
  onPress?: () => void;
};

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

function formatShortTimestamp(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.getDate();
  const mon = MONTHS_SHORT_ID[d.getMonth()] ?? '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${mon} · ${hh}.${mm} WIB`;
}

function leaveTypeLabel(raw: string): string {
  switch (raw.toLowerCase()) {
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
      return raw.replace('_', ' ');
  }
}

export default function NotificationsScreen() {
  const { activeCompanyId, memberships, setMemberships, selectWorkspace } = useWorkspaceStore();

  const current =
    memberships.find((m) => m.companyId === activeCompanyId) ??
    (memberships.length === 1 ? memberships[0] : null);
  const hasStartUpModules =
    current?.planCode === 'startup' ||
    Boolean(current?.modules?.includes('leave') || current?.modules?.includes('payroll'));
  const canManage = current?.role === 'owner' || current?.role === 'admin';

  const [incomingInvites, setIncomingInvites] = useState<IncomingInvitation[]>([]);
  const [items, setItems] = useState<NotificationFeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionToken, setActionToken] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
    openCompanyId?: number;
  } | null>(null);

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

  const fetchNotifications = useCallback(async () => {
    const [myInvRes, inAppRes, annRes, leavesRes, invoicesRes, bannerRes] =
      await Promise.allSettled([
        companyApi.myInvitations(),
        companyApi.notifications(activeCompanyId),
        activeCompanyId ? companyApi.announcements(activeCompanyId) : Promise.resolve({ data: [] }),
        activeCompanyId && hasStartUpModules
          ? companyApi.leavesMy(activeCompanyId)
          : Promise.resolve({ data: [] }),
        activeCompanyId && canManage
          ? companyApi.invoices(activeCompanyId)
          : Promise.resolve({ data: [] }),
        activeCompanyId && !canManage
          ? companyApi.billingBanner(activeCompanyId)
          : Promise.resolve({ data: null }),
      ]);

    const pendingInvites =
      myInvRes.status === 'fulfilled' && Array.isArray(myInvRes.value?.data)
        ? myInvRes.value.data
        : [];
    setIncomingInvites(pendingInvites);

    const hasAnnouncementFeed =
      Boolean(activeCompanyId) &&
      annRes.status === 'fulfilled' &&
      Array.isArray(annRes.value?.data) &&
      annRes.value.data.length > 0;
    const hasLeaveFeed =
      Boolean(activeCompanyId) &&
      hasStartUpModules &&
      leavesRes.status === 'fulfilled' &&
      Array.isArray(leavesRes.value?.data) &&
      leavesRes.value.data.length > 0;

    const pendingInviteCompanyIds = new Set(pendingInvites.map((inv) => inv.companyId));
    const activeUnpaidInvoiceNumbers = new Set<string>();
    if (invoicesRes.status === 'fulfilled' && Array.isArray(invoicesRes.value?.data)) {
      for (const inv of invoicesRes.value.data) {
        if (inv.status.toLowerCase() !== 'paid' && inv.invoiceNumber) {
          activeUnpaidInvoiceNumbers.add(inv.invoiceNumber);
        }
      }
    }

    const seenInAppBillingText: string[] = [];
    const feed: NotificationFeedItem[] = [];

    if (inAppRes.status === 'fulfilled' && Array.isArray(inAppRes.value?.data)) {
      for (const n of inAppRes.value.data) {
        if (
          n.type === 'company_invitation' &&
          !n.readAt &&
          n.companyId != null &&
          pendingInviteCompanyIds.has(n.companyId)
        ) {
          // Undangan yang masih pending ditampilkan sebagai kartu aksi interaktif di bagian atas.
          continue;
        }
        // Hindari duplikasi visual bila feed pengumuman / izin / tagihan aktif sudah dimuat.
        if (n.type === 'announcement' && hasAnnouncementFeed) continue;
        if (n.type === 'leave_reviewed' && hasLeaveFeed) continue;
        const ts = n.createdAt ? new Date(n.createdAt).getTime() : 0;
        const isBilling = n.type === 'billing_reminder';
        if (isBilling) {
          const combined = `${n.title} ${n.body}`;
          if (
            activeUnpaidInvoiceNumbers.size > 0 &&
            Array.from(activeUnpaidInvoiceNumbers).some((num) => combined.includes(num))
          ) {
            continue;
          }
          seenInAppBillingText.push(combined);
        }
        const isMemberJoin = n.type === 'member_joined_via_link';
        const isInvite = n.type === 'company_invitation';
        const isInviteAccepted = n.type === 'invitation_accepted';
        const isInviteDeclined = n.type === 'invitation_declined';
        feed.push({
          id: `inapp-${n.id}`,
          category: isBilling
            ? 'billing'
            : isInviteAccepted
              ? 'invite_accepted'
              : isInviteDeclined
                ? 'invite_declined'
                : 'system',
          title: n.title,
          body: n.body,
          meta: n.createdAt ? formatShortTimestamp(n.createdAt) : 'Notifikasi SapaKerja',
          timestamp: Number.isNaN(ts) ? 0 : ts,
          badge: isBilling
            ? { label: 'Tagihan', bg: '#FFFBEB', fg: '#B45309' }
            : isMemberJoin
              ? { label: 'Anggota Baru', bg: '#E6F4F5', fg: '#05564E' }
              : isInviteAccepted
                ? { label: 'Diterima', bg: '#ECFDF5', fg: '#047857' }
                : isInviteDeclined
                  ? { label: 'Ditolak', bg: '#FEF2F2', fg: '#B91C1C' }
                  : isInvite
                    ? { label: 'Undangan', bg: '#E6F4F5', fg: '#05564E' }
                    : { label: 'Info', bg: '#F1F5F9', fg: '#475569' },
          onPress:
            isBilling && canManage
              ? () => router.push('/(app)/billing')
              : isMemberJoin && canManage
                ? () => router.push('/(app)/manage-members')
                : isInvite || isInviteAccepted
                  ? () => router.replace('/(app)/workspace')
                  : undefined,
        });
      }
    }

    if (annRes.status === 'fulfilled' && Array.isArray(annRes.value?.data)) {
      for (const a of annRes.value.data) {
        const ts = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        feed.push({
          id: `ann-${a.id}`,
          category: 'announcement',
          title: a.title,
          body: a.body,
          meta: `${a.createdByName || 'Pengumuman'}${a.createdAt ? ` · ${formatShortTimestamp(a.createdAt)}` : ''}`,
          timestamp: Number.isNaN(ts) ? 0 : ts,
          badge: { label: 'Pengumuman', bg: '#E6F4F5', fg: '#05564E' },
        });
      }
    }

    if (leavesRes.status === 'fulfilled' && Array.isArray(leavesRes.value?.data)) {
      for (const lv of leavesRes.value.data.slice(0, 10)) {
        const st = lv.status.toLowerCase();
        const badge =
          st === 'approved'
            ? { label: 'Disetujui', bg: '#ECFDF5', fg: '#047857' }
            : st === 'rejected'
              ? { label: 'Ditolak', bg: '#FEF2F2', fg: '#B91C1C' }
              : { label: 'Menunggu', bg: '#FFFBEB', fg: '#B45309' };
        const tsRaw = lv.reviewedAt || lv.createdAt || lv.startDate;
        const ts = tsRaw ? new Date(tsRaw).getTime() : 0;
        const bodyText = lv.reviewNote?.trim()
          ? `Catatan HR: ${lv.reviewNote.trim()}`
          : lv.description;
        feed.push({
          id: `leave-${lv.id}`,
          category: 'leave',
          title: `Pengajuan ${leaveTypeLabel(lv.type)}`,
          body: bodyText,
          meta: `${lv.startDate === lv.endDate ? lv.startDate : `${lv.startDate} s/d ${lv.endDate}`}${lv.reviewedAt ? ` · ${formatShortTimestamp(lv.reviewedAt)}` : ''}`,
          timestamp: Number.isNaN(ts) ? 0 : ts,
          badge,
          onPress: () => router.replace('/(app)/leaves'),
        });
      }
    }

    if (invoicesRes.status === 'fulfilled' && Array.isArray(invoicesRes.value?.data)) {
      for (const inv of invoicesRes.value.data) {
        const st = inv.status.toLowerCase();
        if (st === 'paid' || st === 'void') continue;
        const isOverdue = st === 'overdue';
        feed.push({
          id: `inv-${inv.id}`,
          category: isOverdue ? 'billing_overdue' : 'billing',
          title: `Tagihan ${inv.invoiceNumber}`,
          body: `Total tagihan Rp${inv.totalAmount.toLocaleString('id-ID')} (${isOverdue ? 'jatuh tempo' : 'belum dibayar'}). Ketuk untuk lihat detail & bayar QRIS →`,
          meta: `Periode ${inv.periodStart} s/d ${inv.periodEnd}`,
          timestamp: Date.now(),
          badge: isOverdue
            ? { label: 'Jatuh Tempo', bg: '#FEF2F2', fg: '#B91C1C' }
            : { label: 'Tagihan', bg: '#FFFBEB', fg: '#B45309' },
          onPress: () => router.push('/(app)/billing'),
        });
      }
    }

    if (
      !canManage &&
      bannerRes.status === 'fulfilled' &&
      bannerRes.value?.data &&
      bannerRes.value.data.showBanner
    ) {
      const b = bannerRes.value.data;
      const invNo = b.invoiceNumber ?? '';
      const alreadyShown = invNo
        ? seenInAppBillingText.some((txt) => txt.includes(invNo))
        : false;
      if (!alreadyShown) {
        const isOverdue = b.status === 'overdue';
        feed.push({
          id: `billing-banner-${invNo || activeCompanyId}`,
          category: isOverdue ? 'billing_overdue' : 'billing',
          title: invNo ? `Tagihan ${invNo}` : 'Tagihan Perusahaan',
          body: `Tagihan sebesar Rp${(b.totalAmount ?? 0).toLocaleString('id-ID')} ${isOverdue ? 'sudah jatuh tempo' : 'belum lunas'}. Hubungi Owner/Admin perusahaan.`,
          meta: current?.companyName || 'Informasi Tagihan',
          timestamp: Date.now(),
          badge: isOverdue
            ? { label: 'Jatuh Tempo', bg: '#FEF2F2', fg: '#B91C1C' }
            : { label: 'Tagihan', bg: '#FFFBEB', fg: '#B45309' },
        });
      }
    }

    feed.sort((a, b) => b.timestamp - a.timestamp);
    setItems(feed);
    setLoading(false);
  }, [activeCompanyId, canManage, current?.companyName, hasStartUpModules]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      fetchNotifications().catch(() => {
        if (!active) return;
      });
      return () => {
        active = false;
      };
    }, [fetchNotifications]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchNotifications();
    setRefreshing(false);
  }, [fetchNotifications]);

  const handleAcceptInvite = async (inv: IncomingInvitation) => {
    if (actionToken) return;
    setActionToken(inv.token);
    setFeedback(null);
    const hadNoCompanies = memberships.length === 0;
    try {
      await companyApi.joinByToken(inv.token);
      const ctx = await authApi.context();
      const list = ctx.data.memberships ?? [];
      setMemberships(list);
      // PRD 4.3: bila sebelumnya belum punya perusahaan (kini tepat 1 perusahaan), langsung masuk Mode Umum.
      if (hadNoCompanies && list.length === 1 && !list[0].isLocked) {
        selectWorkspace(list[0].companyId, 'general');
        router.replace('/(app)/home');
        return;
      }
      setIncomingInvites((prev) => prev.filter((item) => item.token !== inv.token));
      setFeedback({
        kind: 'success',
        text: `Berhasil bergabung ke ${inv.companyName}!`,
        openCompanyId: inv.companyId,
      });
      await fetchNotifications();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Gagal menerima undangan perusahaan.',
      });
    } finally {
      setActionToken(null);
    }
  };

  const handleDeclineInvite = async (inv: IncomingInvitation) => {
    if (actionToken) return;
    setActionToken(inv.token);
    setFeedback(null);
    try {
      await companyApi.declineInvitation(inv.token);
      setIncomingInvites((prev) => prev.filter((item) => item.token !== inv.token));
      setFeedback({
        kind: 'success',
        text: `Undangan dari ${inv.companyName} ditolak.`,
      });
      await fetchNotifications();
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Gagal menolak undangan.',
      });
    } finally {
      setActionToken(null);
    }
  };

  const iconForCategory = (cat: NotificationFeedItem['category']) => {
    if (cat === 'announcement') return { name: 'volume-2' as const, bg: '#E6F4F5', fg: '#05564E' };
    if (cat === 'billing_overdue')
      return { name: 'alert-circle' as const, bg: '#FEF2F2', fg: '#B91C1C' };
    if (cat === 'billing') return { name: 'credit-card' as const, bg: '#FEF3C7', fg: '#B45309' };
    if (cat === 'invite_accepted')
      return { name: 'check-circle' as const, bg: '#ECFDF5', fg: '#047857' };
    if (cat === 'invite_declined')
      return { name: 'x-circle' as const, bg: '#FEF2F2', fg: '#B91C1C' };
    if (cat === 'system') return { name: 'bell' as const, bg: '#E6F4F5', fg: '#05564E' };
    return { name: 'file-text' as const, bg: '#EEF2FF', fg: '#3730A3' };
  };

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      <AppHeader title="Notifikasi" />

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
            {current?.companyName ? (
              <View style={styles.companyScopeRow}>
                <Feather name="briefcase" size={13} color="#05564E" />
                <Text style={styles.companyScopeText} numberOfLines={1}>
                  Riwayat Notifikasi · {current.companyName}
                </Text>
              </View>
            ) : null}

            {feedback ? (
              <View
                style={[
                  styles.feedbackBanner,
                  feedback.kind === 'error' ? styles.feedbackError : styles.feedbackSuccess,
                ]}
              >
                <Feather
                  name={feedback.kind === 'error' ? 'alert-circle' : 'check-circle'}
                  size={15}
                  color={feedback.kind === 'error' ? '#B91C1C' : '#05564E'}
                />
                <View style={{ flex: 1, gap: 6 }}>
                  <Text
                    style={[
                      styles.feedbackText,
                      feedback.kind === 'error'
                        ? styles.feedbackTextError
                        : styles.feedbackTextSuccess,
                    ]}
                  >
                    {feedback.text}
                  </Text>
                  {feedback.openCompanyId ? (
                    <Pressable
                      style={styles.feedbackOpenBtn}
                      onPress={() => {
                        selectWorkspace(feedback.openCompanyId!, 'general');
                        router.replace('/(app)/home');
                      }}
                    >
                      <Text style={styles.feedbackOpenBtnText}>Buka Perusahaan</Text>
                      <Feather name="arrow-right" size={13} color="#05564E" />
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : null}

            {loading ? (
              <View style={styles.centerBox}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : incomingInvites.length === 0 && items.length === 0 ? (
              <View style={styles.emptyBox}>
                <View style={styles.emptyIconCircle}>
                  <Feather name="bell" size={22} color="#05564E" />
                </View>
                <Text style={styles.emptyTitle}>Belum ada notifikasi</Text>
                <Text style={styles.emptyDesc}>
                  Undangan perusahaan, pengumuman, dan pembaruan status pengajuan Anda akan muncul
                  di sini.
                </Text>
              </View>
            ) : (
              <View style={styles.listGap}>
                {incomingInvites.map((inv) => {
                  const busyThis = actionToken === inv.token;
                  const logo = getMediaUrl(inv.companyLogoUrl);
                  return (
                    <View key={`invite-${inv.id}`} style={styles.inviteCard}>
                      <View style={styles.cardInner}>
                        <View style={styles.inviteLogoBox}>
                          {logo ? (
                            <Image source={{ uri: logo }} style={styles.inviteLogoImg} />
                          ) : (
                            <Feather name="mail" size={18} color="#FFFFFF" />
                          )}
                        </View>
                        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                          <View style={styles.rowBetween}>
                            <Text style={styles.itemTitle} numberOfLines={1}>
                              Undangan Bergabung
                            </Text>
                            <View style={[styles.badge, { backgroundColor: '#E6F4F5' }]}>
                              <Text style={[styles.badgeText, { color: '#05564E' }]}>Baru</Text>
                            </View>
                          </View>
                          <Text style={styles.inviteCompanyName} numberOfLines={1}>
                            {inv.companyName}
                          </Text>
                          <Text style={styles.itemBody}>
                            Anda diundang bergabung sebagai Karyawan di {inv.companyName}.
                          </Text>
                          <Text style={styles.itemMeta}>
                            @{inv.companySlug}.sapakerja.com · Berlaku s/d{' '}
                            {formatShortTimestamp(inv.expiresAt)}
                          </Text>
                        </View>
                      </View>

                      {inv.isBillingLocked ? (
                        <Text style={styles.lockedHint}>
                          Perusahaan sedang terkunci karena tagihan jatuh tempo.
                        </Text>
                      ) : (
                        <View style={styles.inviteActions}>
                          <Pressable
                            style={[styles.acceptBtn, busyThis && { opacity: 0.65 }]}
                            disabled={Boolean(actionToken)}
                            onPress={() => void handleAcceptInvite(inv)}
                            accessibilityRole="button"
                          >
                            {busyThis ? (
                              <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                              <>
                                <Feather name="check" size={14} color="#FFFFFF" />
                                <Text style={styles.acceptBtnText}>Terima &amp; Gabung</Text>
                              </>
                            )}
                          </Pressable>
                          <Pressable
                            style={[styles.declineBtn, busyThis && { opacity: 0.65 }]}
                            disabled={Boolean(actionToken)}
                            onPress={() => void handleDeclineInvite(inv)}
                            accessibilityRole="button"
                          >
                            <Text style={styles.declineBtnText}>Tolak</Text>
                          </Pressable>
                        </View>
                      )}
                    </View>
                  );
                })}

                {items.map((item) => {
                  const ic = iconForCategory(item.category);
                  const content = (
                    <View style={styles.cardInner}>
                      <View style={[styles.iconBox, { backgroundColor: ic.bg }]}>
                        <Feather name={ic.name} size={18} color={ic.fg} />
                      </View>
                      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                        <View style={styles.rowBetween}>
                          <Text style={styles.itemTitle} numberOfLines={1}>
                            {item.title}
                          </Text>
                          {item.badge ? (
                            <View style={[styles.badge, { backgroundColor: item.badge.bg }]}>
                              <Text style={[styles.badgeText, { color: item.badge.fg }]}>
                                {item.badge.label}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text style={styles.itemBody} numberOfLines={3}>
                          {item.body}
                        </Text>
                        <Text style={styles.itemMeta} numberOfLines={1}>
                          {item.meta}
                        </Text>
                      </View>
                    </View>
                  );

                  if (item.onPress) {
                    return (
                      <Pressable
                        key={item.id}
                        style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
                        onPress={item.onPress}
                        accessibilityRole="button"
                      >
                        {content}
                      </Pressable>
                    );
                  }
                  return (
                    <View key={item.id} style={styles.card}>
                      {content}
                    </View>
                  );
                })}
              </View>
            )}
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

      <MobileTabBar active="notifications" />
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
  scrollWrap: {
    flex: 1,
    position: 'relative',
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
  centerBox: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  emptyBox: {
    backgroundColor: colors.surface,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    paddingHorizontal: 24,
    paddingVertical: 38,
    alignItems: 'center',
    gap: 8,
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
  },
  emptyDesc: {
    fontSize: 13,
    fontWeight: '400',
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 280,
  },
  listGap: {
    gap: 10,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 14,
  },
  cardPressed: {
    backgroundColor: '#F5FAFA',
    borderColor: '#CBDAD9',
  },
  cardInner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemTitle: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: radius.full,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '600',
  },
  itemBody: {
    fontSize: 13,
    fontWeight: '400',
    color: '#334155',
    lineHeight: 18.5,
  },
  itemMeta: {
    fontSize: 11.5,
    fontWeight: '400',
    color: colors.textMuted,
    marginTop: 2,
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
  feedbackBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 12,
  },
  feedbackSuccess: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  feedbackError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  feedbackText: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 18,
  },
  feedbackTextSuccess: {
    color: '#065F46',
  },
  feedbackTextError: {
    color: '#991B1B',
  },
  feedbackOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  feedbackOpenBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#05564E',
  },
  inviteCard: {
    backgroundColor: '#F4FBFB',
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#A7DFDF',
    padding: 14,
    gap: 12,
  },
  inviteLogoBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#0E7C86',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  inviteLogoImg: {
    width: 42,
    height: 42,
  },
  inviteCompanyName: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0F1F24',
  },
  inviteActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  acceptBtn: {
    flex: 1,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#05564E',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  acceptBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  declineBtn: {
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  declineBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  lockedHint: {
    fontSize: 12,
    fontWeight: '500',
    color: '#B91C1C',
  },
  companyScopeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  companyScopeText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#05564E',
  },
});
