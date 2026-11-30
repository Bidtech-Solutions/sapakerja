import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { useTranslation } from 'react-i18next';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';

import { AppHeader } from '@/components/AppHeader';
import { ApiError, companyApi } from '@/lib/api';
import { MobileTabBar } from '@/lib/mobile-tab-bar';
import { colors, radius, Text } from '@/lib/theme';
import { useWorkspaceStore } from '@/lib/workspace-store';

type InvItem = {
  id: number;
  invoiceNumber: string;
  periodStart?: string;
  periodEnd?: string;
  totalAmount: number;
  status: string;
  xenditCheckoutUrl?: string | null;
};

type QRISModalData = {
  invoiceId: number;
  invoiceNumber: string;
  companyName: string;
  merchantName: string;
  totalAmount: number;
  status: string;
  alreadyPaid?: boolean;
  qrId?: string;
  qrString?: string;
  qrImageDataUrl?: string;
  expiresAt?: string;
  xenditMode?: 'xendit' | 'mock';
  xenditSandbox?: boolean;
};

function formatCountdown(totalSec: number): string {
  const safe = Math.max(0, totalSec);
  const h = String(Math.floor(safe / 3600)).padStart(2, '0');
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function calcSecondsUntil(iso?: string): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((Date.parse(iso) - Date.now()) / 1000));
}

function invoiceStatusStyle(status: string) {
  const s = status.toLowerCase();
  if (s === 'paid') return { bg: '#ECFDF5', fg: '#166534', label: 'Lunas' };
  if (s === 'overdue') return { bg: '#FEF2F2', fg: '#B91C1C', label: 'Jatuh Tempo' };
  if (s === 'void') return { bg: '#F1F5F9', fg: '#475569', label: 'Dibatalkan' };
  return { bg: '#FFFBEB', fg: '#92400E', label: 'Belum Dibayar' };
}

function triggerSuccessHaptic() {
  if (Platform.OS === 'web') return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}

function triggerTapHaptic() {
  if (Platform.OS === 'web') return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

export default function BillingMobileScreen() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { activeCompanyId } = useWorkspaceStore();

  const [invoices, setInvoices] = useState<InvItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [devEnabled, setDevEnabled] = useState(false);
  const [xenditMode, setXenditMode] = useState<'xendit' | 'mock'>('mock');
  const [xenditSandbox, setXenditSandbox] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [checkoutInvoice, setCheckoutInvoice] = useState<InvItem | null>(null);
  const [checkoutStep, setCheckoutStep] = useState<'method' | 'qris'>('method');
  const [qrisModal, setQrisModal] = useState<QRISModalData | null>(null);
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number>(0);
  const [qrModalNotice, setQrModalNotice] = useState<string | null>(null);
  const [billingBanner, setBillingBanner] = useState<{
    showBanner: boolean;
    invoiceId?: number;
    invoiceNumber?: string;
    status?: string;
    totalAmount?: number;
  } | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      if (activeCompanyId) {
        const [invRes, banRes] = await Promise.all([
          companyApi.invoices(activeCompanyId),
          companyApi.billingBanner(activeCompanyId).catch(() => null),
        ]);
        setInvoices(invRes.data ?? []);
        if (banRes?.data) {
          setDevEnabled(Boolean(banRes.data.devSimulationEnabled));
          setXenditMode(banRes.data.xenditMode === 'xendit' ? 'xendit' : 'mock');
          setXenditSandbox(Boolean(banRes.data.xenditSandbox));
          setBillingBanner(banRes.data);
        } else {
          setBillingBanner(null);
        }
      } else {
        const res = await companyApi.personalInvoices();
        setInvoices(res.data ?? []);
        setDevEnabled(false);
        setBillingBanner(null);
      }
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, t]);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) void loadInvoices();
    });
    return () => {
      active = false;
    };
  }, [loadInvoices]);

  // Countdown timer real-time selama modal QRIS terbuka & belum lunas.
  useEffect(() => {
    if (!qrisModal || qrisModal.alreadyPaid || !qrisModal.expiresAt) return;
    const expiresAt = qrisModal.expiresAt;
    const timer = setInterval(() => {
      setQrSecondsLeft(calcSecondsUntil(expiresAt));
    }, 1000);
    return () => clearInterval(timer);
  }, [qrisModal]);

  // Auto-polling status QRIS ke Xendit setiap 5 detik selama modal terbuka.
  useEffect(() => {
    if (!qrisModal || qrisModal.alreadyPaid || qrSecondsLeft <= 0) return;
    let cancelled = false;
    const interval = setInterval(() => {
      companyApi
        .syncInvoiceStatus(qrisModal.invoiceId)
        .then((res) => {
          if (cancelled || !res.data) return;
          if (res.data.synced) {
            triggerSuccessHaptic();
            setQrisModal((prev) => (prev ? { ...prev, alreadyPaid: true, status: 'paid' } : prev));
            setQrModalNotice(null);
            setInfoMsg(res.data.message || 'Pembayaran QRIS terkonfirmasi Lunas!');
            void loadInvoices();
          } else if (res.data.expired) {
            setQrSecondsLeft(0);
          }
        })
        .catch(() => {});
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [qrisModal, qrSecondsLeft, loadInvoices]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadInvoices();
    setRefreshing(false);
  }, [loadInvoices]);

  const handleSyncStatus = useCallback(
    async (invoiceId: number, inModal = false) => {
      setBusyKey(`sync-${invoiceId}`);
      if (inModal) {
        setQrModalNotice(null);
      } else {
        setErrorMsg(null);
        setInfoMsg(null);
      }
      try {
        const res = await companyApi.syncInvoiceStatus(invoiceId);
        if (res.data?.synced) {
          triggerSuccessHaptic();
          setErrorMsg(null);
          setQrModalNotice(null);
          setInfoMsg(res.data.message || 'Pembayaran QRIS terkonfirmasi Lunas!');
          if (inModal) {
            setQrisModal((prev) => (prev ? { ...prev, alreadyPaid: true, status: 'paid' } : prev));
          }
        } else {
          if (res.data?.expired && inModal) setQrSecondsLeft(0);
          const msg = res.data?.message || 'Pembayaran belum diterima Xendit.';
          if (inModal) setQrModalNotice(msg);
          else setErrorMsg(msg);
        }
        await loadInvoices();
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('login.offline');
        if (inModal) setQrModalNotice(msg);
        else setErrorMsg(msg);
      } finally {
        setBusyKey(null);
      }
    },
    [loadInvoices, t],
  );

  const openCheckout = (inv: InvItem) => {
    triggerTapHaptic();
    setCheckoutInvoice(inv);
    setQrisModal(null);
    setCheckoutStep('method');
    setQrModalNotice(null);
  };

  const closeCheckout = () => {
    setCheckoutInvoice(null);
    setQrisModal(null);
    setCheckoutStep('method');
    setQrModalNotice(null);
  };

  const openCustomQRIS = async (invoiceId: number, refresh = false) => {
    setErrorMsg(null);
    setInfoMsg(null);
    setQrModalNotice(null);
    setBusyKey(`pay-${invoiceId}`);
    try {
      const res = await companyApi.createInvoiceQRIS(invoiceId, refresh);
      const data = res.data;
      if (!data) {
        const msg = 'Kode QRIS tidak tersedia.';
        if (checkoutInvoice) setQrModalNotice(msg);
        else setErrorMsg(msg);
        return;
      }
      setQrisModal(data);
      setCheckoutStep('qris');
      if (data.expiresAt) {
        setQrSecondsLeft(calcSecondsUntil(data.expiresAt));
      }
      if (data.alreadyPaid) {
        triggerSuccessHaptic();
        setInfoMsg(`Tagihan ${data.invoiceNumber} sudah Lunas!`);
      }
      await loadInvoices();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('login.offline');
      if (checkoutInvoice) setQrModalNotice(msg);
      else setErrorMsg(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDevGenerate = async () => {
    if (!activeCompanyId) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusyKey('dev-gen');
    try {
      const res = await companyApi.devGenerateInvoice(activeCompanyId, 'sample', 10000);
      if (res.data?.xenditError) {
        setErrorMsg(`Tagihan dibuat, tetapi Xendit error: ${res.data.xenditError}`);
      } else {
        setInfoMsg(
          `Tagihan uji ${res.data.invoice.invoiceNumber} (Rp${res.data.invoice.totalAmount.toLocaleString('id-ID')}) diterbitkan.`,
        );
      }
      await loadInvoices();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDevOverdue = async () => {
    if (!activeCompanyId) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusyKey('dev-overdue');
    try {
      const res = await companyApi.devEnforceOverdue(activeCompanyId);
      setInfoMsg(res.data?.message || 'Simulasi jatuh tempo berhasil.');
      await loadInvoices();
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : t('login.offline'));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDevSimulatePaid = async (invoiceId: number, inModal = false) => {
    if (!activeCompanyId) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setQrModalNotice(null);
    setBusyKey(`dev-paid-${invoiceId}`);
    try {
      const res = await companyApi.devSimulatePaid(activeCompanyId, invoiceId);
      triggerSuccessHaptic();
      if (res.data?.xenditSimError) {
        setErrorMsg(res.data.message);
      } else {
        setInfoMsg(res.data?.message || 'Simulasi lunas berhasil.');
      }
      if (inModal) {
        setQrisModal((prev) => (prev ? { ...prev, alreadyPaid: true, status: 'paid' } : prev));
      }
      await loadInvoices();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('login.offline');
      if (inModal) setQrModalNotice(msg);
      else setErrorMsg(msg);
    } finally {
      setBusyKey(null);
    }
  };

  const isQrExpired = Boolean(qrisModal && !qrisModal.alreadyPaid && qrSecondsLeft <= 0);
  const isQrUrgent = !isQrExpired && qrSecondsLeft > 0 && qrSecondsLeft <= 300;

  return (
    <View style={styles.screen}>
      <StatusBar style="dark" />

      <AppHeader title={t('workspace.billingTitle')} showBack />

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
          {billingBanner?.showBanner && activeCompanyId ? (
            <View
              style={[
                styles.billingAlertBanner,
                billingBanner.status === 'overdue' && styles.billingAlertOverdue,
              ]}
            >
              <Feather
                name="alert-circle"
                size={16}
                color={billingBanner.status === 'overdue' ? '#B91C1C' : '#92400E'}
              />
              <Text
                style={[
                  styles.billingAlertText,
                  billingBanner.status === 'overdue' && styles.billingAlertOverdueText,
                ]}
              >
                {t(
                  billingBanner.status === 'overdue'
                    ? 'workspace.billingBannerOverdueText'
                    : 'workspace.billingBannerText',
                  {
                    number: billingBanner.invoiceNumber ?? '',
                    amount: `Rp${(billingBanner.totalAmount ?? 0).toLocaleString('id-ID')}`,
                  },
                )}
              </Text>
              {billingBanner.invoiceId ? (
                <Pressable
                  disabled={busyKey !== null}
                  onPress={() => {
                    const matched = invoices.find((item) => item.id === billingBanner.invoiceId);
                    openCheckout(
                      matched ?? {
                        id: billingBanner.invoiceId!,
                        invoiceNumber: billingBanner.invoiceNumber ?? `#${billingBanner.invoiceId}`,
                        totalAmount: billingBanner.totalAmount ?? 0,
                        status: billingBanner.status ?? 'unpaid',
                      },
                    );
                  }}
                  style={({ pressed }) => [
                    styles.billingAlertBtn,
                    billingBanner.status === 'overdue' && styles.billingAlertBtnOverdue,
                    pressed && styles.btnPressed,
                  ]}
                  accessibilityRole="button"
                >
                  <Text style={styles.billingAlertBtnText}>{t('workspace.payNow')}</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {infoMsg ? (
            <View style={styles.infoBanner}>
              <Feather name="check-circle" size={15} color="#166534" />
              <Text style={styles.infoText}>{infoMsg}</Text>
            </View>
          ) : null}

          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Feather name="alert-circle" size={15} color={colors.danger} />
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          {devEnabled && activeCompanyId ? (
            <View style={styles.devCard}>
              <View style={styles.rowBetween}>
                <Text style={styles.devTitle}>{t('workspace.devBillingTitle')}</Text>
                <View
                  style={[
                    styles.statusBadge,
                    { backgroundColor: xenditMode === 'xendit' ? '#ECFDF5' : '#FFFBEB' },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusBadgeText,
                      { color: xenditMode === 'xendit' ? '#166534' : '#92400E' },
                    ]}
                  >
                    {xenditSandbox
                      ? 'Xendit Sandbox'
                      : xenditMode === 'xendit'
                        ? 'Xendit API'
                        : 'Mode Mock'}
                  </Text>
                </View>
              </View>
              <View style={styles.actionRow}>
                <Pressable
                  disabled={busyKey !== null}
                  style={({ pressed }) => [styles.devPrimaryBtn, pressed && styles.btnPressed]}
                  onPress={() => void handleDevGenerate()}
                >
                  <Text style={styles.devPrimaryText}>
                    {busyKey === 'dev-gen' ? '...' : t('workspace.devGenerateSample')}
                  </Text>
                </Pressable>
                <Pressable
                  disabled={busyKey !== null}
                  style={({ pressed }) => [styles.devSecondaryBtn, pressed && styles.btnPressed]}
                  onPress={() => void handleDevOverdue()}
                >
                  <Text style={styles.devSecondaryText}>
                    {busyKey === 'dev-overdue' ? '...' : t('workspace.devEnforceOverdue')}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}

          {loading ? (
            <View style={styles.centerBox}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : invoices.length === 0 ? (
            <View style={styles.emptyCard}>
              <Feather name="credit-card" size={24} color={colors.textMuted} />
              <Text style={styles.emptyTitle}>Belum ada tagihan</Text>
              <Text style={styles.emptyDesc}>
                Gratis untuk 5 karyawan pertama. Tagihan pascabayar terbit otomatis setiap tanggal
                1.
              </Text>
            </View>
          ) : (
            <View style={styles.listGap}>
              {invoices.map((inv) => {
                const st = invoiceStatusStyle(inv.status);
                const canPay =
                  inv.status !== 'paid' && inv.status !== 'void' && inv.totalAmount > 0;
                return (
                  <View key={inv.id} style={styles.card}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.invNo}>{inv.invoiceNumber}</Text>
                      <View style={[styles.statusBadge, { backgroundColor: st.bg }]}>
                        <Text style={[styles.statusBadgeText, { color: st.fg }]}>{st.label}</Text>
                      </View>
                    </View>
                    {inv.periodStart && inv.periodEnd ? (
                      <Text style={styles.periodText}>
                        Periode: {inv.periodStart} s/d {inv.periodEnd}
                      </Text>
                    ) : null}
                    <Text style={styles.amount}>Rp{inv.totalAmount.toLocaleString('id-ID')}</Text>
                    {canPay ? (
                      <View style={styles.cardActions}>
                        <Pressable
                          disabled={busyKey !== null}
                          style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
                          onPress={() => openCheckout(inv)}
                        >
                          <Text style={styles.primaryBtnText}>{t('workspace.payNow')}</Text>
                        </Pressable>
                        <View style={styles.actionRow}>
                          <Pressable
                            disabled={busyKey !== null}
                            style={({ pressed }) => [
                              styles.secondaryBtn,
                              pressed && styles.btnPressed,
                            ]}
                            onPress={() => void handleSyncStatus(inv.id, false)}
                          >
                            <Text style={styles.secondaryBtnText}>
                              {busyKey === `sync-${inv.id}`
                                ? 'Memeriksa...'
                                : t('workspace.checkStatus')}
                            </Text>
                          </Pressable>
                          {devEnabled && activeCompanyId ? (
                            <Pressable
                              disabled={busyKey !== null}
                              style={({ pressed }) => [
                                styles.secondaryBtn,
                                pressed && styles.btnPressed,
                              ]}
                              onPress={() => void handleDevSimulatePaid(inv.id, false)}
                            >
                              <Text style={styles.secondaryBtnText}>
                                {busyKey === `dev-paid-${inv.id}`
                                  ? '...'
                                  : t('workspace.simulatePaid')}
                              </Text>
                            </Pressable>
                          ) : null}
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </ScrollView>

      <MobileTabBar variant="manage" active="billing" />

      {/* Modal Checkout Clean & Minimal 2-Tahap ala Xendit (Hanya Teks Inti) */}
      <Modal
        visible={Boolean(checkoutInvoice)}
        animationType="slide"
        onRequestClose={() => {
          if (checkoutStep === 'qris' && !qrisModal?.alreadyPaid) {
            setCheckoutStep('method');
          } else {
            closeCheckout();
          }
        }}
      >
        {checkoutInvoice ? (
          checkoutStep === 'method' || !qrisModal ? (
            /* LAYAR 1: PEMBAYARAN — PILIH METODE (HANYA QRIS AKTIF) */
            <View style={styles.checkoutScreen}>
              <StatusBar style="dark" />

              <View
                style={[
                  styles.checkoutNav,
                  { paddingTop: Math.max(insets.top, 12) + 4 },
                ]}
              >
                <Pressable
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={t('workspace.qrisCloseA11y')}
                  style={({ pressed }) => [styles.checkoutBackBtn, pressed && styles.btnPressed]}
                  onPress={() => {
                    triggerTapHaptic();
                    closeCheckout();
                  }}
                >
                  <Feather name="arrow-left" size={20} color="#0F1F24" />
                </Pressable>
                <Text style={styles.checkoutNavTitle} numberOfLines={1}>
                  {t('workspace.checkoutTitle')}
                </Text>
                <View style={{ width: 44 }} />
              </View>

              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={styles.checkoutScroll}
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.checkoutStack}>
                  {qrModalNotice ? (
                    <View
                      style={[styles.errorBanner, { marginBottom: 0 }]}
                      accessibilityLiveRegion="polite"
                    >
                      <Feather name="alert-circle" size={15} color={colors.danger} />
                      <Text style={styles.errorText}>{qrModalNotice}</Text>
                    </View>
                  ) : null}

                  {/* Ringkasan Tagihan */}
                  <View style={styles.summaryCard}>
                    <View style={styles.summaryIconTile}>
                      <Feather name="file-text" size={20} color="#0C6F78" />
                    </View>
                    <View style={styles.summaryTextCol}>
                      <Text style={styles.summaryTitle} numberOfLines={1}>
                        {t('workspace.checkoutOrderTitle')}
                      </Text>
                      <Text style={styles.summarySub} numberOfLines={1}>
                        {checkoutInvoice.invoiceNumber}
                      </Text>
                      <Text style={styles.summaryPrice}>
                        Rp{checkoutInvoice.totalAmount.toLocaleString('id-ID')}
                      </Text>
                    </View>
                  </View>

                  {/* Metode Pembayaran */}
                  <View style={styles.methodSection}>
                    <Text style={styles.methodHeading}>{t('workspace.checkoutMethodHeading')}</Text>

                    {/* QRIS — Aktif */}
                    <View
                      accessible
                      accessibilityRole="radio"
                      accessibilityState={{ selected: true }}
                      style={[styles.methodCard, styles.methodCardActive]}
                    >
                      <View style={[styles.methodIconBox, styles.methodIconBoxActive]}>
                        <Feather name="grid" size={18} color="#0C6F78" />
                      </View>
                      <View style={styles.methodTextCol}>
                        <View style={styles.methodNameRow}>
                          <Text style={styles.methodName}>QRIS</Text>
                          <View style={styles.popularPill}>
                            <Text style={styles.popularPillText}>
                              {t('workspace.checkoutPopularBadge')}
                            </Text>
                          </View>
                        </View>
                        <Text style={styles.methodSub}>{t('workspace.checkoutQrisDesc')}</Text>
                      </View>
                      <View style={styles.radioOuter}>
                        <View style={styles.radioInner} />
                      </View>
                    </View>

                    {/* E-Wallet — Nonaktif */}
                    <View
                      accessible
                      accessibilityState={{ disabled: true }}
                      style={[styles.methodCard, styles.methodCardDisabled]}
                    >
                      <View style={[styles.methodIconBox, styles.methodIconBoxDisabled]}>
                        <Feather name="smartphone" size={17} color="#74878E" />
                      </View>
                      <View style={styles.methodTextCol}>
                        <Text style={styles.methodNameDisabled}>
                          {t('workspace.checkoutEwalletName')}
                        </Text>
                      </View>
                      <Text style={styles.soonText}>{t('workspace.checkoutComingSoonBadge')}</Text>
                    </View>

                    {/* Transfer Bank — Nonaktif */}
                    <View
                      accessible
                      accessibilityState={{ disabled: true }}
                      style={[styles.methodCard, styles.methodCardDisabled]}
                    >
                      <View style={[styles.methodIconBox, styles.methodIconBoxDisabled]}>
                        <Feather name="credit-card" size={17} color="#74878E" />
                      </View>
                      <View style={styles.methodTextCol}>
                        <Text style={styles.methodNameDisabled}>
                          {t('workspace.checkoutBankName')}
                        </Text>
                      </View>
                      <Text style={styles.soonText}>{t('workspace.checkoutComingSoonBadge')}</Text>
                    </View>
                  </View>
                </View>
              </ScrollView>

              {/* Bottom CTA */}
              <View
                style={[
                  styles.qrisDock,
                  { paddingBottom: Math.max(insets.bottom, 16) },
                ]}
              >
                <Text style={styles.trustMinimalText}>{t('workspace.checkoutTrustNote')}</Text>
                <Pressable
                  disabled={busyKey !== null}
                  accessibilityRole="button"
                  accessibilityState={{
                    disabled: busyKey !== null,
                    busy: busyKey === `pay-${checkoutInvoice.id}`,
                  }}
                  style={({ pressed }) => [
                    styles.checkoutContinueBtn,
                    busyKey !== null && { opacity: 0.7 },
                    pressed && styles.btnPressed,
                  ]}
                  onPress={() => {
                    triggerTapHaptic();
                    void openCustomQRIS(checkoutInvoice.id, false);
                  }}
                >
                  {busyKey === `pay-${checkoutInvoice.id}` ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : null}
                  <Text style={styles.qrisDockPrimaryText}>
                    {busyKey === `pay-${checkoutInvoice.id}`
                      ? 'Memproses...'
                      : t('workspace.checkoutContinueCta')}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            /* LAYAR 2: PEMBAYARAN QRIS — 1 LAYAR BERSIH */
            <View style={styles.qrisWaveScreen}>
              <StatusBar style="light" />

              <LinearGradient
                colors={['#084E56', '#0E7C86']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={[
                  styles.waveHeroHeader,
                  { paddingTop: Math.max(insets.top, 12) + 4 },
                ]}
              >
                <View style={styles.waveNavRow}>
                  <Pressable
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={t('workspace.qrisCloseA11y')}
                    style={({ pressed }) => [styles.waveNavBtn, pressed && styles.btnPressed]}
                    onPress={() => {
                      triggerTapHaptic();
                      if (qrisModal.alreadyPaid) closeCheckout();
                      else setCheckoutStep('method');
                    }}
                  >
                    <Feather name="arrow-left" size={19} color="#FFFFFF" />
                  </Pressable>

                  <Text style={styles.waveNavTitle} numberOfLines={1}>
                    {t('workspace.qrisModalTitle')}
                  </Text>

                  <View style={{ width: 44 }} />
                </View>

                <Svg
                  viewBox="0 0 360 24"
                  preserveAspectRatio="none"
                  style={styles.waveSvg}
                >
                  <Path d="M0,14 Q90,0 180,12 T360,10 L360,24 L0,24 Z" fill="#FFFFFF" />
                </Svg>
              </LinearGradient>

              <View style={styles.qrisFloatBadge}>
                <View style={styles.qrisRedDot} />
                <Text style={styles.qrisFloatBadgeText}>QRIS</Text>
              </View>

              <ScrollView
                style={{ flex: 1, backgroundColor: '#FFFFFF' }}
                contentContainerStyle={styles.qrisWaveScroll}
                showsVerticalScrollIndicator={false}
              >
                {qrisModal.alreadyPaid ? (
                  /* State Lunas — Ringkas */
                  <View style={styles.qrisPaidWrap}>
                    <View style={styles.paidBox} accessibilityLiveRegion="polite">
                      <View style={styles.paidCircle}>
                        <Feather name="check" size={28} color="#047857" />
                      </View>
                      <Text style={styles.paidTitle}>{t('workspace.qrisPaidTitle')}</Text>

                      <View style={styles.receiptBox}>
                        <View style={styles.receiptRow}>
                          <Text style={styles.receiptLabel}>{t('workspace.qrisPaidTotalLabel')}</Text>
                          <Text style={styles.receiptTotal}>
                            Rp{qrisModal.totalAmount.toLocaleString('id-ID')}
                          </Text>
                        </View>
                        <View style={styles.receiptDivider} />
                        <View style={styles.receiptRow}>
                          <Text style={styles.receiptLabel}>Invoice</Text>
                          <Text style={styles.receiptVal}>{qrisModal.invoiceNumber}</Text>
                        </View>
                        <View style={styles.receiptRow}>
                          <Text style={styles.receiptLabel}>{t('workspace.qrisMethodLabel')}</Text>
                          <Text style={styles.receiptVal}>QRIS</Text>
                        </View>
                      </View>
                    </View>
                  </View>
                ) : (
                  /* State Aktif — Bersih, Hanya Elemen Inti */
                  <View style={styles.qrisWaveBody}>
                    {qrModalNotice ? (
                      <View
                        style={[styles.errorBanner, { width: '100%', marginBottom: 4 }]}
                        accessibilityLiveRegion="polite"
                      >
                        <Feather name="alert-circle" size={15} color={colors.danger} />
                        <Text style={styles.errorText}>{qrModalNotice}</Text>
                      </View>
                    ) : null}

                    <Text style={styles.qrisWaveTotalLabel}>{t('workspace.qrisTotalLabel')}</Text>
                    <Text style={styles.qrisWaveAmount}>
                      Rp{qrisModal.totalAmount.toLocaleString('id-ID')}
                    </Text>
                    <Text style={styles.qrisWaveHint}>{t('workspace.checkoutScanHint')}</Text>

                    {/* Bingkai QR 4 Sudut */}
                    <View style={styles.qrFrame}>
                      <View style={[styles.qrCorner, styles.qrCornerTL]} />
                      <View style={[styles.qrCorner, styles.qrCornerTR]} />
                      <View style={[styles.qrCorner, styles.qrCornerBL]} />
                      <View style={[styles.qrCorner, styles.qrCornerBR]} />
                      {qrisModal.qrImageDataUrl ? (
                        <Image
                          source={{ uri: qrisModal.qrImageDataUrl }}
                          style={[styles.qrImage, isQrExpired && styles.qrImageExpired]}
                          resizeMode="contain"
                          accessibilityLabel={`Kode QRIS ${qrisModal.invoiceNumber}`}
                        />
                      ) : null}
                      {isQrExpired ? (
                        <View style={styles.qrExpiredOverlay}>
                          <Text style={styles.qrExpiredText}>{t('workspace.qrisExpired')}</Text>
                        </View>
                      ) : null}
                    </View>

                    {/* Timer Live 1 Baris */}
                    <View style={styles.waveTimerRow} accessibilityLiveRegion="polite">
                      {!isQrExpired ? <View style={styles.pollDot} /> : null}
                      <Feather
                        name="clock"
                        size={14}
                        color={isQrExpired ? '#DC2626' : isQrUrgent ? '#B45309' : '#0C6F78'}
                      />
                      <Text
                        style={[
                          styles.waveTimerText,
                          isQrExpired && styles.qrisTimerExpired,
                          isQrUrgent && styles.qrisTimerUrgent,
                        ]}
                      >
                        {isQrExpired ? '00:00:00' : formatCountdown(qrSecondsLeft)}
                      </Text>
                    </View>

                    <View style={styles.exactAmountCallout}>
                      <Text style={styles.exactAmountText}>
                        {t('workspace.checkoutExactAmountNote')}
                      </Text>
                    </View>
                  </View>
                )}
              </ScrollView>

              {/* Sticky Bottom Dock */}
              <View
                style={[
                  styles.qrisDock,
                  { paddingBottom: Math.max(insets.bottom, 16) },
                ]}
              >
                {qrisModal.alreadyPaid ? (
                  <Pressable
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.qrisDockPrimary, pressed && styles.btnPressed]}
                    onPress={() => {
                      triggerTapHaptic();
                      closeCheckout();
                    }}
                  >
                    <Text style={styles.qrisDockPrimaryText}>{t('workspace.qrisDone')}</Text>
                  </Pressable>
                ) : (
                  <>
                    {isQrExpired ? (
                      <Pressable
                        disabled={busyKey !== null}
                        accessibilityRole="button"
                        accessibilityState={{
                          disabled: busyKey !== null,
                          busy: busyKey === `pay-${qrisModal.invoiceId}`,
                        }}
                        style={({ pressed }) => [
                          styles.qrisDockPrimary,
                          busyKey !== null && { opacity: 0.7 },
                          pressed && styles.btnPressed,
                        ]}
                        onPress={() => {
                          triggerTapHaptic();
                          void openCustomQRIS(qrisModal.invoiceId, true);
                        }}
                      >
                        {busyKey === `pay-${qrisModal.invoiceId}` ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : null}
                        <Text style={styles.qrisDockPrimaryText}>
                          {busyKey === `pay-${qrisModal.invoiceId}`
                            ? 'Membuat...'
                            : t('workspace.qrisRegenerate')}
                        </Text>
                      </Pressable>
                    ) : (
                      <Pressable
                        disabled={busyKey !== null}
                        accessibilityRole="button"
                        accessibilityState={{
                          disabled: busyKey !== null,
                          busy: busyKey === `sync-${qrisModal.invoiceId}`,
                        }}
                        style={({ pressed }) => [
                          styles.qrisDockPrimary,
                          busyKey !== null && { opacity: 0.7 },
                          pressed && styles.btnPressed,
                        ]}
                        onPress={() => {
                          triggerTapHaptic();
                          void handleSyncStatus(qrisModal.invoiceId, true);
                        }}
                      >
                        {busyKey === `sync-${qrisModal.invoiceId}` ? (
                          <ActivityIndicator size="small" color="#FFFFFF" />
                        ) : null}
                        <Text style={styles.qrisDockPrimaryText}>
                          {busyKey === `sync-${qrisModal.invoiceId}`
                            ? 'Memeriksa...'
                            : t('workspace.qrisCheckStatusCta')}
                        </Text>
                      </Pressable>
                    )}

                    {devEnabled && activeCompanyId ? (
                      <Pressable
                        disabled={busyKey !== null}
                        accessibilityRole="button"
                        style={({ pressed }) => [
                          styles.devSimLinkBtn,
                          busyKey !== null && { opacity: 0.6 },
                          pressed && styles.btnPressed,
                        ]}
                        onPress={() => {
                          triggerTapHaptic();
                          void handleDevSimulatePaid(qrisModal.invoiceId, true);
                        }}
                      >
                        <Text style={styles.devSimLinkText}>
                          {busyKey === `dev-paid-${qrisModal.invoiceId}`
                            ? 'Memproses...'
                            : qrisModal.xenditSandbox || xenditSandbox
                              ? `${t('workspace.simulatePaid')} (Sandbox)`
                              : t('workspace.simulatePaid')}
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                )}
              </View>
            </View>
          )
        ) : null}
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scrollContent: { padding: 20, paddingBottom: 32 },
  inner: { width: '100%', maxWidth: 520, alignSelf: 'center' },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    marginBottom: 12,
    gap: 8,
  },
  infoText: { color: '#166534', fontSize: 13, fontWeight: '400', flex: 1 },
  devCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#B2DFDB',
    backgroundColor: '#F4FBFB',
    padding: 14,
    marginBottom: 14,
    gap: 10,
  },
  devTitle: { fontSize: 13.5, fontWeight: '600', color: '#0F1F24' },
  devPrimaryBtn: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 9,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  devPrimaryText: { color: '#FFFFFF', fontSize: 12.5, fontWeight: '600', textAlign: 'center' },
  devSecondaryBtn: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  devSecondaryText: { color: '#0F1F24', fontSize: 12.5, fontWeight: '500', textAlign: 'center' },
  periodText: { fontSize: 12, color: colors.textMuted },
  cardActions: { gap: 8, marginTop: 2 },
  actionRow: { flexDirection: 'row', gap: 8 },
  secondaryBtn: {
    flex: 1,
    height: 38,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#D1D5DB',
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  secondaryBtnText: { color: colors.text, fontWeight: '500', fontSize: 12.5 },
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
  errorText: { color: '#991B1B', fontSize: 13, fontWeight: '400', flex: 1 },
  centerBox: { paddingVertical: 40, alignItems: 'center' },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 36,
    paddingHorizontal: 20,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
    gap: 6,
  },
  emptyTitle: { fontSize: 15, fontWeight: '600', color: colors.text, marginTop: 4 },
  emptyDesc: {
    fontSize: 13,
    fontWeight: '400',
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  listGap: { gap: 12 },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: colors.surface,
    padding: 16,
    gap: 10,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  invNo: { fontSize: 14, fontWeight: '600', color: colors.text, flex: 1 },
  statusBadge: { paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.full },
  statusBadgeText: { fontSize: 11.5, fontWeight: '600' },
  amount: { fontSize: 21, fontWeight: '600', color: colors.text },
  primaryBtn: {
    marginTop: 2,
    height: 44,
    backgroundColor: colors.primary,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
  },
  btnPressed: { opacity: 0.85 },
  primaryBtnText: { color: colors.surface, fontWeight: '600', fontSize: 14 },
  // Checkout 2-Tahap ala Xendit (Layar 1: Pilih Metode -> Layar 2: Wave QRIS)
  checkoutScreen: { flex: 1, backgroundColor: '#F4F8FA' },
  checkoutNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingBottom: 12,
    backgroundColor: '#F4F8FA',
  },
  checkoutBackBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE8EC',
  },
  checkoutNavTitle: {
    flex: 1,
    fontSize: 17,
    fontWeight: '800',
    color: '#0F1F24',
  },
  checkoutScroll: {
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 24,
    alignItems: 'center',
  },
  checkoutStack: {
    width: '100%',
    maxWidth: 460,
    gap: 16,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#DCE7EB',
    padding: 16,
    shadowColor: '#081C20',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.05,
    shadowRadius: 12,
    elevation: 2,
  },
  summaryIconTile: {
    width: 50,
    height: 50,
    borderRadius: 14,
    backgroundColor: '#E6F4F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryTextCol: { flex: 1, minWidth: 0, gap: 2 },
  summaryTitle: { fontSize: 14.5, fontWeight: '800', color: '#0F1F24' },
  summarySub: { fontSize: 11.5, color: '#5B6B70' },
  summaryPrice: {
    fontSize: 21,
    fontWeight: '800',
    color: '#0C6F78',
    marginTop: 4,
    fontVariant: ['tabular-nums'],
  },
  methodSection: { gap: 10 },
  methodHeading: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F1F24',
    paddingHorizontal: 2,
  },
  methodCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
  },
  methodCardActive: {
    backgroundColor: '#F0FAFA',
    borderColor: '#0C6F78',
  },
  methodCardDisabled: {
    backgroundColor: '#F8FAFB',
    borderColor: '#E2E9EC',
    opacity: 0.62,
  },
  methodIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  methodIconBoxActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#BFDFE2',
  },
  methodIconBoxDisabled: {
    backgroundColor: '#EDF2F4',
  },
  methodTextCol: { flex: 1, minWidth: 0, gap: 2 },
  methodNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  methodName: { fontSize: 14.5, fontWeight: '800', color: '#0F1F24' },
  methodNameDisabled: { fontSize: 14, fontWeight: '700', color: '#334155' },
  methodSub: { fontSize: 12, color: '#5B6B70' },
  popularPill: {
    backgroundColor: '#0C6F78',
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  popularPillText: { fontSize: 10, fontWeight: '800', color: '#FFFFFF' },
  soonText: { fontSize: 11.5, fontWeight: '600', color: '#7C8D94' },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#0C6F78',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#0C6F78',
  },
  trustMinimalText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#64747B',
    textAlign: 'center',
  },
  checkoutContinueBtn: {
    width: '100%',
    maxWidth: 460,
    minHeight: 50,
    borderRadius: 25,
    backgroundColor: '#0C6F78',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 18,
  },
  // Layar 2: Curved Wave QRIS Screen
  qrisWaveScreen: { flex: 1, backgroundColor: '#FFFFFF' },
  waveHeroHeader: {
    paddingHorizontal: 14,
    paddingBottom: 38,
    position: 'relative',
  },
  waveNavRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  waveNavBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  waveNavTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 16.5,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  waveSvg: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: -1,
    width: '100%',
    height: 28,
  },
  qrisFloatBadge: {
    alignSelf: 'center',
    marginTop: -22,
    zIndex: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DCE7EA',
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 8,
    shadowColor: '#081C20',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 14,
    elevation: 4,
  },
  qrisRedDot: { width: 8, height: 8, borderRadius: 2, backgroundColor: '#DC2626' },
  qrisFloatBadgeText: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F1F24',
    letterSpacing: 1.2,
  },
  qrisWaveScroll: {
    paddingHorizontal: 18,
    paddingTop: 14,
    paddingBottom: 24,
    alignItems: 'center',
  },
  qrisWaveBody: {
    width: '100%',
    maxWidth: 440,
    alignItems: 'center',
    gap: 12,
  },
  qrisWaveTotalLabel: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#5B6B70',
  },
  qrisWaveAmount: {
    fontSize: 28,
    fontWeight: '800',
    color: '#0C6F78',
    letterSpacing: -0.5,
    marginTop: -6,
    fontVariant: ['tabular-nums'],
  },
  qrisWaveHint: {
    fontSize: 12.5,
    color: '#5B6B70',
    textAlign: 'center',
    lineHeight: 18,
    maxWidth: 280,
  },
  waveTimerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  waveTimerText: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#0C6F78',
    fontVariant: ['tabular-nums'],
  },
  exactAmountCallout: {
    width: '100%',
    backgroundColor: '#F3FAFB',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  exactAmountText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#2B4952',
    textAlign: 'center',
  },
  qrisPaidWrap: {
    width: '100%',
    maxWidth: 460,
    marginTop: 6,
  },
  qrisTimerUrgent: { color: '#B45309' },
  qrisTimerExpired: { color: '#DC2626' },
  qrFrame: {
    position: 'relative',
    padding: 15,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2ECEF',
    shadowColor: '#081C20',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.05,
    shadowRadius: 12,
    elevation: 2,
  },
  qrCorner: { position: 'absolute', width: 22, height: 22, borderColor: '#0C6F78' },
  qrCornerTL: {
    top: 3,
    left: 3,
    borderTopWidth: 3,
    borderLeftWidth: 3,
    borderTopLeftRadius: 8,
  },
  qrCornerTR: {
    top: 3,
    right: 3,
    borderTopWidth: 3,
    borderRightWidth: 3,
    borderTopRightRadius: 8,
  },
  qrCornerBL: {
    bottom: 3,
    left: 3,
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderBottomLeftRadius: 8,
  },
  qrCornerBR: {
    bottom: 3,
    right: 3,
    borderBottomWidth: 3,
    borderRightWidth: 3,
    borderBottomRightRadius: 8,
  },
  qrImage: { width: 204, height: 204, borderRadius: 4 },
  qrImageExpired: { opacity: 0.16 },
  qrExpiredOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qrExpiredText: {
    backgroundColor: '#FEF2F2',
    color: '#B91C1C',
    fontSize: 12.5,
    fontWeight: '700',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#FECACA',
  },
  qrisDock: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E3ECEF',
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 8,
    alignItems: 'center',
  },
  qrisDockPrimary: {
    width: '100%',
    maxWidth: 460,
    minHeight: 48,
    borderRadius: 12,
    backgroundColor: '#0C6F78',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  qrisDockPrimaryText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '700',
  },
  devSimLinkBtn: {
    minHeight: 34,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  devSimLinkText: { fontSize: 12.5, fontWeight: '700', color: '#0C6F78' },
  pollDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#10B981',
  },
  paidBox: { alignItems: 'center', padding: 20, gap: 10 },
  paidCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  paidTitle: { fontSize: 18, fontWeight: '800', color: '#0F1F24' },
  receiptBox: {
    width: '100%',
    backgroundColor: '#F8FBFC',
    borderWidth: 1,
    borderColor: '#D5E2E6',
    borderRadius: 14,
    padding: 14,
    marginTop: 6,
    gap: 9,
  },
  receiptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  receiptDivider: {
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#C4D4DA',
  },
  receiptLabel: { fontSize: 12.5, color: '#475A61' },
  receiptTotal: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F1F24',
    fontVariant: ['tabular-nums'],
  },
  receiptVal: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#0F1F24',
    flexShrink: 1,
    textAlign: 'right',
  },
  billingAlertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  billingAlertOverdue: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  billingAlertText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '600',
    color: '#92400E',
    lineHeight: 18,
  },
  billingAlertOverdueText: {
    color: '#B91C1C',
  },
  billingAlertBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#B45309',
  },
  billingAlertBtnOverdue: {
    backgroundColor: '#DC2626',
  },
  billingAlertBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
