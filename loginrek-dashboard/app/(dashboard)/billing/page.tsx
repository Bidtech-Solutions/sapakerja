'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CreditCard,
  Download,
  FlaskConical,
  Layers,
  Lock,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { apiFetch, apiJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAdmin } from '@/components/dashboard/AdminProvider';
import type { PlanInfo } from '@/lib/types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type InvoiceLineItemRow = {
  id: number;
  memberName: string;
  memberRole: string;
  periodStart: string;
  periodEnd: string;
  planName: string;
  days: number;
  dailyRate: number;
  normalSubtotal: number;
  chargedSubtotal: number;
  isFreeQuota: boolean;
  isLockedPeriod: boolean;
};

type InvoiceRow = {
  id: number;
  invoiceNumber: string;
  type: 'corporate' | 'personal';
  periodStart: string;
  periodEnd: string;
  subtotalDecimal?: number;
  roundingFee?: number;
  totalAmount: number;
  status: string;
  dueDate?: string;
  paidAt?: string | null;
  xenditInvoiceId?: string | null;
  xenditCheckoutUrl?: string | null;
  xenditQrId?: string | null;
  items?: InvoiceLineItemRow[];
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

type BannerMeta = {
  showBanner?: boolean;
  devSimulationEnabled?: boolean;
  xenditMode?: 'xendit' | 'mock';
  xenditSandbox?: boolean;
};

const billingChartConfig: ChartConfig = {
  total: { label: 'Total Tagihan', color: '#0E7C86' },
};

function formatCountdown(totalSec: number): string {
  const safe = Math.max(0, totalSec);
  const h = String(Math.floor(safe / 3600)).padStart(2, '0');
  const m = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const s = String(safe % 60).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function invoiceBadge(status: string): { label: string; variant: 'success' | 'destructive' | 'warning' | 'secondary' } {
  const s = status.toLowerCase();
  if (s === 'paid') return { label: 'Lunas', variant: 'success' };
  if (s === 'overdue') return { label: 'Jatuh Tempo', variant: 'destructive' };
  if (s === 'void') return { label: 'Dibatalkan', variant: 'secondary' };
  return { label: 'Belum Dibayar', variant: 'warning' };
}

function notifyBannerUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('sapakerja:billing-updated'));
  }
}

export default function BillingPage() {
  const { activeCompanyId, activeMembership, refreshContext } = useAdmin();
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [personalInvoices, setPersonalInvoices] = useState<InvoiceRow[]>([]);
  const [memberCount, setMemberCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [devEnabled, setDevEnabled] = useState(false);
  const [xenditMode, setXenditMode] = useState<'xendit' | 'mock'>('mock');
  const [xenditSandbox, setXenditSandbox] = useState(false);
  const [targetPlan, setTargetPlan] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<number | null>(null);
  const [checkoutInvoice, setCheckoutInvoice] = useState<InvoiceRow | null>(null);
  const [checkoutStep, setCheckoutStep] = useState<'method' | 'qris'>('method');
  const [qrisModal, setQrisModal] = useState<QRISModalData | null>(null);
  const [qrSecondsLeft, setQrSecondsLeft] = useState<number>(0);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [qrModalNotice, setQrModalNotice] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const isOwner = activeMembership?.role === 'owner';

  const loadAll = useCallback(async () => {
    try {
      const [pRes, perRes] = await Promise.all([
        apiJson<PlanInfo[]>('/plans'),
        apiJson<InvoiceRow[]>('/invoices/personal'),
      ]);
      if (pRes.ok && Array.isArray(pRes.data)) setPlans(pRes.data);
      if (perRes.ok && Array.isArray(perRes.data)) setPersonalInvoices(perRes.data);

      if (activeCompanyId) {
        const [invRes, banRes, memRes] = await Promise.all([
          apiJson<InvoiceRow[]>(`/companies/${activeCompanyId}/invoices`),
          apiJson<BannerMeta>(`/companies/${activeCompanyId}/billing/banner`),
          apiJson<unknown[]>(`/companies/${activeCompanyId}/members`),
        ]);
        if (invRes.ok && Array.isArray(invRes.data)) setInvoices(invRes.data);
        if (banRes.ok && banRes.data) {
          setDevEnabled(Boolean(banRes.data.devSimulationEnabled));
          setXenditMode(banRes.data.xenditMode === 'xendit' ? 'xendit' : 'mock');
          setXenditSandbox(Boolean(banRes.data.xenditSandbox));
        }
        if (memRes.ok && Array.isArray(memRes.data)) setMemberCount(memRes.data.length);
      }
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Cek status otomatis bila diarahkan kembali dari Xendit
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const paidID = params.get('paid_invoice');
    const failedID = params.get('failed_invoice');
    if (!paidID && !failedID) return;

    window.history.replaceState({}, '', window.location.pathname);

    if (failedID) {
      toast.error('Pembayaran QRIS belum selesai atau dibatalkan di Xendit.');
      return;
    }
    if (paidID) {
      apiJson<{ synced?: boolean; message?: string }>(`/invoices/${encodeURIComponent(paidID)}/sync-status`, {
        method: 'POST',
      }).then(async (r) => {
        if (r.ok && r.data?.synced) {
          toast.success(r.data.message || 'Pembayaran terkonfirmasi Lunas.');
        } else {
          toast.info(r.data?.message || r.message || 'Menunggu konfirmasi Xendit.');
        }
        await refreshContext();
        await loadAll();
        notifyBannerUpdated();
      });
    }
  }, [loadAll, refreshContext]);

  // Countdown timer real-time selama modal QRIS terbuka
  useEffect(() => {
    if (!qrisModal || qrisModal.alreadyPaid || !qrisModal.expiresAt) return;
    const calcLeft = () => Math.max(0, Math.floor((Date.parse(qrisModal.expiresAt!) - Date.now()) / 1000));
    const id = window.setInterval(() => {
      setQrSecondsLeft(calcLeft());
    }, 1000);
    return () => window.clearInterval(id);
  }, [qrisModal]);

  // Auto-polling status QRIS ke backend/Xendit setiap 5 detik
  useEffect(() => {
    if (!qrisModal || qrisModal.alreadyPaid || qrSecondsLeft <= 0) return;
    let cancelled = false;
    const interval = window.setInterval(async () => {
      const r = await apiJson<{ synced?: boolean; expired?: boolean; message?: string }>(
        `/invoices/${qrisModal.invoiceId}/sync-status`,
        { method: 'POST' },
      );
      if (cancelled || !r.ok || !r.data) return;
      if (r.data.synced) {
        setQrisModal((prev) => (prev ? { ...prev, alreadyPaid: true, status: 'paid' } : prev));
        setQrModalNotice('');
        toast.success(r.data.message || 'Pembayaran QRIS terkonfirmasi Lunas.');
        await refreshContext();
        await loadAll();
        notifyBannerUpdated();
      } else if (r.data.expired) {
        setQrSecondsLeft(0);
      }
    }, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [qrisModal, qrSecondsLeft, loadAll, refreshContext]);

  const currentPlanObj = plans.find((p) => p.code === activeMembership?.planCode);
  const targetPlanObj = plans.find((p) => p.code === targetPlan);
  const expectedConfirm =
    targetPlanObj && currentPlanObj
      ? `Saya mengganti paket menjadi paket ${targetPlanObj.name} dan mengetahui akan dikenakan skema pembayaran yang baru, dengan tagihan yang lebih ${targetPlanObj.pricePerEmployee > currentPlanObj.pricePerEmployee ? 'mahal' : 'murah'} dari paket saya sebelumnya.`
      : '';

  const freeQuota = currentPlanObj?.freeQuota ?? 5;
  const usedFree = Math.min(freeQuota, memberCount);
  const paidMembers = Math.max(0, memberCount - freeQuota);
  const quotaPct = freeQuota > 0 ? Math.round((usedFree / freeQuota) * 100) : 0;

  const invoiceChartData = useMemo(
    () =>
      [...invoices]
        .slice(0, 6)
        .reverse()
        .map((inv) => ({
          periode: inv.periodStart.slice(0, 7),
          total: inv.totalAmount,
        })),
    [invoices],
  );

  const handleChangePlan = async () => {
    if (!activeCompanyId || !targetPlan) return;
    setBusyKey('change-plan');
    const r = await apiJson(`/companies/${activeCompanyId}/plan`, {
      method: 'POST',
      body: JSON.stringify({ planCode: targetPlan, confirmation: confirmText.trim() }),
    });
    setBusyKey(null);
    if (!r.ok) {
      toast.error(r.message || 'Gagal mengganti paket.');
      return;
    }
    setTargetPlan(null);
    setConfirmText('');
    toast.success('Paket perusahaan berhasil diperbarui.');
    await refreshContext();
    await loadAll();
  };

  const handleDownloadPDF = async (inv: Pick<InvoiceRow, 'id' | 'invoiceNumber'>) => {
    const res = await apiFetch(`/invoices/${inv.id}/pdf`);
    if (!res.ok) {
      toast.error('Gagal mengunduh PDF invoice.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${inv.invoiceNumber}.pdf`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadQRISPNG = async (invoiceId: number, invoiceNumber: string) => {
    const res = await apiFetch(`/invoices/${invoiceId}/qris.png`);
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `QRIS-${invoiceNumber}.png`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyAmount = async (amount: number) => {
    try {
      await navigator.clipboard.writeText(String(amount));
      setCopiedAmount(true);
      toast.success(`Nominal Rp${amount.toLocaleString('id-ID')} disalin.`);
      window.setTimeout(() => setCopiedAmount(false), 2000);
    } catch {
      toast.error('Gagal menyalin nominal.');
    }
  };

  const isQrExpired = Boolean(qrisModal && !qrisModal.alreadyPaid && qrSecondsLeft <= 0);
  const isQrUrgent = !isQrExpired && qrSecondsLeft > 0 && qrSecondsLeft <= 300;

  const openCheckout = (inv: InvoiceRow) => {
    setCheckoutInvoice(inv);
    setQrisModal(null);
    setCheckoutStep('method');
    setQrModalNotice('');
    setCopiedAmount(false);
  };

  const closeCheckout = () => {
    setCheckoutInvoice(null);
    setQrisModal(null);
    setCheckoutStep('method');
    setQrModalNotice('');
    setCopiedAmount(false);
  };

  const handlePayQRIS = async (inv: Pick<InvoiceRow, 'id' | 'invoiceNumber'>, refresh = false) => {
    setQrModalNotice('');
    setBusyKey(`pay-${inv.id}`);
    try {
      const r = await apiJson<QRISModalData>(`/invoices/${inv.id}/qris`, {
        method: 'POST',
        body: JSON.stringify({ refresh }),
      });
      if (!r.ok || !r.data) {
        const msg = r.message || 'Gagal menyiapkan kode QRIS Xendit.';
        if (checkoutInvoice) setQrModalNotice(msg);
        else toast.error(msg);
        return;
      }
      setQrisModal(r.data);
      setCheckoutStep('qris');
      setCopiedAmount(false);
      if (r.data.expiresAt) {
        const left = Math.max(0, Math.floor((Date.parse(r.data.expiresAt) - Date.now()) / 1000));
        setQrSecondsLeft(left);
      }
      if (r.data.alreadyPaid) {
        toast.success(`Tagihan ${inv.invoiceNumber} sudah terkonfirmasi Lunas.`);
        await refreshContext();
        await loadAll();
        notifyBannerUpdated();
      } else {
        await loadAll();
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleSyncStatus = async (inv: Pick<InvoiceRow, 'id' | 'invoiceNumber'>, inModal = false) => {
    setQrModalNotice('');
    setBusyKey(`sync-${inv.id}`);
    try {
      const r = await apiJson<{ synced?: boolean; expired?: boolean; message?: string }>(
        `/invoices/${inv.id}/sync-status`,
        { method: 'POST' },
      );
      if (!r.ok || !r.data) {
        const text = r.message || 'Gagal memeriksa status pembayaran ke Xendit.';
        if (inModal) setQrModalNotice(text);
        else toast.error(text);
        return;
      }
      if (r.data.synced) {
        toast.success(r.data.message || 'Pembayaran terkonfirmasi Lunas.');
        if (inModal) {
          setQrisModal((prev) => (prev ? { ...prev, alreadyPaid: true, status: 'paid' } : prev));
        }
      } else {
        if (r.data.expired && inModal) setQrSecondsLeft(0);
        const text = r.data.message || 'Pembayaran belum diterima Xendit.';
        if (inModal) setQrModalNotice(text);
        else toast.info(text);
      }
      await refreshContext();
      await loadAll();
      notifyBannerUpdated();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDevGenerate = async (mode: 'sample' | 'prorata') => {
    if (!activeCompanyId) return;
    setBusyKey(`dev-gen-${mode}`);
    try {
      const r = await apiJson<{
        invoice: InvoiceRow;
        xenditMode: 'xendit' | 'mock';
        xenditError?: string;
      }>(`/companies/${activeCompanyId}/billing/dev/generate`, {
        method: 'POST',
        body: JSON.stringify(mode === 'sample' ? { mode: 'sample', amount: 10000 } : { mode: 'prorata' }),
      });
      if (!r.ok || !r.data) {
        toast.error(r.message || 'Gagal menerbitkan tagihan uji.');
        return;
      }
      const inv = r.data.invoice;
      if (r.data.xenditError) {
        toast.error(`Tagihan ${inv.invoiceNumber} dibuat, tetapi Xendit error: ${r.data.xenditError}`);
      } else if (inv.totalAmount === 0) {
        toast.success(`Tagihan ${inv.invoiceNumber} Rp0 (kuota gratis) otomatis Lunas.`);
      } else {
        toast.success(
          `Tagihan ${inv.invoiceNumber} Rp${inv.totalAmount.toLocaleString('id-ID')} terbit (${r.data.xenditMode === 'xendit' ? 'Xendit API' : 'Mock'}).`,
        );
      }
      setExpandedInvoiceId(inv.id);
      await refreshContext();
      await loadAll();
      notifyBannerUpdated();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDevEnforceOverdue = async () => {
    if (!activeCompanyId) return;
    setBusyKey('dev-overdue');
    try {
      const r = await apiJson<{ message: string }>(
        `/companies/${activeCompanyId}/billing/dev/enforce-overdue`,
        { method: 'POST' },
      );
      if (!r.ok || !r.data) {
        toast.error(r.message || 'Gagal mensimulasikan jatuh tempo.');
        return;
      }
      toast.warning(r.data.message);
      await refreshContext();
      await loadAll();
      notifyBannerUpdated();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDevSimulatePaid = async (inv: Pick<InvoiceRow, 'id' | 'invoiceNumber'>, inModal = false) => {
    if (!activeCompanyId) return;
    setQrModalNotice('');
    setBusyKey(`dev-paid-${inv.id}`);
    try {
      const r = await apiJson<{
        message: string;
        xenditSimulated?: boolean;
        xenditSimError?: string;
      }>(
        `/companies/${activeCompanyId}/billing/dev/simulate-paid`,
        { method: 'POST', body: JSON.stringify({ invoiceId: inv.id }) },
      );
      if (!r.ok || !r.data) {
        const text = r.message || 'Gagal mensimulasikan pembayaran lunas.';
        if (inModal) setQrModalNotice(text);
        else toast.error(text);
        return;
      }
      if (r.data.xenditSimError) {
        toast.warning(r.data.message);
      } else {
        toast.success(r.data.message);
      }
      if (inModal) {
        setQrisModal((prev) => (prev ? { ...prev, alreadyPaid: true, status: 'paid' } : prev));
      }
      await refreshContext();
      await loadAll();
      notifyBannerUpdated();
    } finally {
      setBusyKey(null);
    }
  };

  const renderInvoiceTable = (rows: InvoiceRow[], isPersonal: boolean) => (
    <Table>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>Nomor Tagihan</TableHead>
          <TableHead>Periode</TableHead>
          <TableHead className="text-right">Total</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Aksi</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((inv) => {
          const st = invoiceBadge(inv.status);
          const isExpanded = expandedInvoiceId === inv.id;
          const canPay = inv.status !== 'paid' && inv.status !== 'void' && inv.totalAmount > 0;
          return (
            <React.Fragment key={inv.id}>
              <TableRow>
                <TableCell className="font-bold tabular-nums">{inv.invoiceNumber}</TableCell>
                <TableCell className="tabular-nums text-muted-foreground">
                  {inv.periodStart} s/d {inv.periodEnd}
                </TableCell>
                <TableCell className="text-right font-bold tabular-nums">
                  Rp{inv.totalAmount.toLocaleString('id-ID')}
                </TableCell>
                <TableCell>
                  <Badge variant={st.variant}>{st.label}</Badge>
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {inv.items && inv.items.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setExpandedInvoiceId(isExpanded ? null : inv.id)}
                      >
                        Rincian {isExpanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleDownloadPDF(inv)}
                    >
                      <Download className="size-3.5" /> PDF
                    </Button>
                    {canPay && (
                      <>
                        <Button
                          type="button"
                          variant={isPersonal ? 'destructive' : 'default'}
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() => openCheckout(inv)}
                        >
                          <QrCode className="size-3.5" />
                          Bayar
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={busyKey !== null}
                          onClick={() => void handleSyncStatus(inv)}
                        >
                          <RefreshCw className="size-3.5" />
                          {busyKey === `sync-${inv.id}` ? 'Cek...' : 'Cek Status'}
                        </Button>
                        {devEnabled && (
                          <Button
                            type="button"
                            variant="soft"
                            size="sm"
                            disabled={busyKey !== null}
                            onClick={() => void handleDevSimulatePaid(inv)}
                          >
                            <CheckCircle2 className="size-3.5" />
                            {busyKey === `dev-paid-${inv.id}` ? '...' : 'Simulasi Lunas'}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                </TableCell>
              </TableRow>
              {isExpanded && inv.items && inv.items.length > 0 && (
                <TableRow className="bg-surface-subtle hover:bg-surface-subtle">
                  <TableCell colSpan={5} className="p-4">
                    <div className="mb-2 text-xs font-bold text-foreground">
                      Rincian Pemakaian Anggota ({inv.items.length} baris)
                    </div>
                    <div className="space-y-1.5">
                      {inv.items.map((it) => (
                        <div
                          key={it.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs"
                        >
                          <div>
                            <strong className="text-foreground">{it.memberName}</strong>{' '}
                            <span className="text-muted-foreground">
                              ({it.memberRole}) · {it.periodStart}..{it.periodEnd} · {it.planName} ({it.days} hr)
                            </span>
                          </div>
                          <div className="font-semibold tabular-nums">
                            {it.isFreeQuota ? (
                              <>
                                {it.normalSubtotal > 0 && (
                                  <span className="mr-2 text-muted-foreground line-through">
                                    Rp{Math.round(it.normalSubtotal).toLocaleString('id-ID')}
                                  </span>
                                )}
                                <span className="text-emerald-700">Rp0 (Gratis 5 Pertama)</span>
                              </>
                            ) : it.isLockedPeriod ? (
                              <span className="text-red-600">Rp0 (Terkunci)</span>
                            ) : (
                              <>Rp{Math.round(it.chargedSubtotal).toLocaleString('id-ID')}</>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    {(inv.roundingFee ?? 0) > 0 && (
                      <div className="mt-2.5 flex justify-end gap-4 text-xs font-medium tabular-nums text-muted-foreground">
                        <span>Subtotal: Rp{(inv.subtotalDecimal ?? 0).toLocaleString('id-ID')}</span>
                        <span>Biaya Pembulatan: Rp{(inv.roundingFee ?? 0).toLocaleString('id-ID')}</span>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              )}
            </React.Fragment>
          );
        })}
      </TableBody>
    </Table>
  );

  return (
    <div className="space-y-6">
      {/* Page Hero */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Langganan &amp; Billing</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Paket &amp; Tagihan</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Tagihan bulanan QRIS · Gratis 5 karyawan pertama.
          </p>
        </div>
        <Badge variant="default" className="px-3 py-1 text-xs">
          Paket Aktif: {activeMembership?.planName || '-'}
        </Badge>
      </div>

      {/* Dev Simulation Panel */}
      {devEnabled && activeCompanyId && (
        <Card className="border-primary/30 bg-accent/35">
          <CardHeader className="pb-3 flex-row flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex size-8 items-center justify-center rounded-lg bg-primary/15 text-primary">
                <FlaskConical className="size-4" />
              </div>
              <CardTitle className="text-sm">Simulasi Xendit (Dev)</CardTitle>
            </div>
            <Badge variant={xenditMode === 'xendit' ? 'success' : 'warning'}>
              {xenditSandbox ? 'Sandbox' : xenditMode === 'xendit' ? 'Xendit' : 'Mock'}
            </Badge>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busyKey !== null}
              onClick={() => void handleDevGenerate('sample')}
            >
              <Receipt className="size-3.5" />
              {busyKey === 'dev-gen-sample' ? 'Membuat...' : 'Tagihan Uji Rp10rb'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busyKey !== null}
              onClick={() => void handleDevGenerate('prorata')}
            >
              <Layers className="size-3.5" />
              {busyKey === 'dev-gen-prorata' ? 'Menghitung...' : 'Prorata Bulan Ini'}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busyKey !== null}
              onClick={() => void handleDevEnforceOverdue()}
            >
              <Lock className="size-3.5" />
              {busyKey === 'dev-overdue' ? 'Memproses...' : 'Jatuh Tempo'}
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Row 1: Quota Meter + Side-by-Side Plan Comparison */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-5 flex flex-col justify-between">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="size-4 text-primary" />
                <CardTitle>Kuota Gratis &amp; Pemakaian</CardTitle>
              </div>
              <Badge variant="default" className="tabular-nums">
                {usedFree} / {freeQuota} Gratis
              </Badge>
            </div>
            <CardDescription>{activeMembership?.companyName || 'Perusahaan'}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Progress value={quotaPct} className="h-2.5" />
              <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
                <span>Total anggota aktif: <strong className="text-foreground">{memberCount}</strong></span>
                <span>Kena tagihan: <strong className="text-primary">{paidMembers} orang</strong></span>
              </div>
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-lg bg-surface-subtle px-3 py-2">
                <span className="text-muted-foreground">Tarif Paket Aktif</span>
                <strong className="tabular-nums text-foreground">
                  {currentPlanObj
                    ? `Rp${currentPlanObj.pricePerEmployee.toLocaleString('id-ID')}/karyawan/bln`
                    : '—'}
                </strong>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-surface-subtle px-3 py-2">
                <span className="text-muted-foreground">Metode Pembayaran</span>
                <strong className="text-foreground">QRIS Xendit (Pascabayar)</strong>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <CreditCard className="size-4 text-primary" />
              <CardTitle>Perbandingan Paket Langganan</CardTitle>
            </div>
            <CardDescription>
              {isOwner
                ? 'Pilih paket yang sesuai kebutuhan tim Anda. Perubahan berlaku langsung.'
                : 'Penggantian paket hanya dapat dilakukan oleh Owner perusahaan.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {plans.map((p) => {
                const isCurrent = p.code === activeMembership?.planCode;
                const features =
                  p.code === 'startup'
                    ? ['Presensi GPS & Selfie', 'Jadwal Kerja & Ekspor', 'Perizinan & Cuti + Bukti', 'Penggajian & Slip Gaji PDF']
                    : ['Presensi GPS & Selfie', 'Jadwal Kerja & Ekspor', 'Manajemen Karyawan & Undangan', `Gratis ${p.freeQuota} karyawan pertama`];
                return (
                  <div
                    key={p.code}
                    className={cn(
                      'flex flex-col justify-between gap-4 rounded-xl border p-4 transition-colors',
                      isCurrent
                        ? 'border-primary bg-gradient-to-b from-accent/55 to-card shadow-xs'
                        : 'border-border bg-card',
                    )}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-extrabold text-foreground">{p.name}</span>
                        {isCurrent && <Badge variant="solid">Aktif</Badge>}
                      </div>
                      <div className="text-xl font-extrabold tabular-nums text-primary">
                        Rp{p.pricePerEmployee.toLocaleString('id-ID')}
                        <span className="text-xs font-medium text-muted-foreground">/karyawan/bln</span>
                      </div>
                      <ul className="space-y-1.5 pt-1 text-xs text-muted-foreground">
                        {features.map((f) => (
                          <li key={f} className="flex items-center gap-1.5">
                            <Check className="size-3.5 text-emerald-600 shrink-0" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <Button
                      type="button"
                      variant={isCurrent ? 'secondary' : 'default'}
                      size="sm"
                      className="w-full"
                      disabled={isCurrent || !isOwner || !activeCompanyId}
                      onClick={() => {
                        setTargetPlan(p.code);
                        setConfirmText('');
                      }}
                    >
                      {isCurrent ? 'Paket Sedang Digunakan' : `Pilih Paket ${p.name}`}
                    </Button>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Invoice Trend Chart */}
      {invoiceChartData.length > 1 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Riwayat Nominal Tagihan</CardTitle>
            <CardDescription>Ringkasan tagihan perusahaan dalam beberapa periode terakhir</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={billingChartConfig} className="h-[190px]">
              <BarChart data={invoiceChartData} margin={{ top: 8, right: 12, left: 10, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="periode" tickLine={false} axisLine={false} />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `Rp${Number(v).toLocaleString('id-ID')}`}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      valueFormatter={(v) => `Rp${Number(v).toLocaleString('id-ID')}`}
                    />
                  }
                />
                <Bar dataKey="total" fill="#0E7C86" radius={[6, 6, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {/* Corporate Invoices */}
      <Card className="overflow-hidden">
        <CardHeader className="border-b border-border/70">
          <div className="flex items-center gap-2">
            <Receipt className="size-4 text-primary" />
            <div>
              <CardTitle>Tagihan Perusahaan (Corporate Invoice)</CardTitle>
              <CardDescription>Riwayat faktur pascabayar bulanan perusahaan</CardDescription>
            </div>
          </div>
        </CardHeader>
        {loading && invoices.length === 0 ? (
          <CardContent className="p-4 space-y-3" aria-label="Memuat daftar tagihan">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </CardContent>
        ) : invoices.length === 0 ? (
          <CardContent className="py-12 text-center space-y-1.5">
            <div className="text-sm font-bold text-foreground">Belum ada tagihan diterbitkan</div>
            <p className="text-xs text-muted-foreground">
              Tagihan otomatis terbit setiap tanggal 1 bila jumlah karyawan aktif melebihi kuota gratis.
            </p>
          </CardContent>
        ) : (
          renderInvoiceTable(invoices, false)
        )}
      </Card>

      {/* Personal Invoices */}
      {personalInvoices.length > 0 && (
        <Card className="overflow-hidden border-red-200">
          <CardHeader className="border-b border-red-200/70 bg-red-50/40">
            <div className="flex items-center gap-2 text-red-700">
              <Receipt className="size-4" />
              <div>
                <CardTitle className="text-red-900">Personal Invoice (Perusahaan Terhapus)</CardTitle>
                <CardDescription className="text-red-800">
                  Tanggungan tagihan dari perusahaan yang telah dihapus
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          {renderInvoiceTable(personalInvoices, true)}
        </Card>
      )}

      {/* AlertDialog Konfirmasi Ganti Paket */}
      <AlertDialog open={Boolean(targetPlan)} onOpenChange={(open) => !open && setTargetPlan(null)}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Konfirmasi Ganti Paket ke {targetPlanObj?.name}</AlertDialogTitle>
            <AlertDialogDescription>
              Perubahan paket berlaku langsung untuk modul aktif dan dihitung prorata pada tagihan berikutnya.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {expectedConfirm && (
            <div className="space-y-2">
              <Label>Ketik Kalimat Konfirmasi Berikut</Label>
              <code className="block rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] leading-relaxed text-amber-950">
                {expectedConfirm}
              </code>
              <Input
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="Ketik kalimat konfirmasi di atas..."
              />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <Button
              type="button"
              disabled={!expectedConfirm || confirmText.trim() !== expectedConfirm || busyKey === 'change-plan'}
              onClick={() => void handleChangePlan()}
            >
              {busyKey === 'change-plan' ? 'Memproses...' : 'Konfirmasi Ganti Paket'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog Checkout Clean & Minimal ala Xendit (Hanya Teks Inti, ZERO motion) */}
      <Dialog open={Boolean(checkoutInvoice)} onOpenChange={(open) => !open && closeCheckout()}>
        <DialogContent
          showCloseButton={false}
          className="max-w-[780px] p-0 overflow-hidden gap-0 rounded-2xl border-border shadow-xl"
        >
          {checkoutInvoice && (
            <>
              {/* Top Bar Bersih */}
              <div className="flex items-center justify-between gap-3 border-b border-border bg-card px-6 py-4">
                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#0C6F78] text-[11px] font-black text-white"
                    aria-hidden="true"
                  >
                    SK
                  </span>
                  <DialogHeader className="p-0 pr-0 gap-0">
                    <DialogTitle className="text-[15px] font-extrabold tracking-tight text-foreground leading-none">
                      SapaKerja
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                      Checkout pembayaran tagihan {checkoutInvoice.invoiceNumber}
                    </DialogDescription>
                  </DialogHeader>
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1.5 text-muted-foreground hover:text-foreground"
                  onClick={closeCheckout}
                >
                  <ArrowLeft className="size-3.5" aria-hidden="true" /> Kembali
                </Button>
              </div>

              {/* Kanvas Terang */}
              <div className="bg-[#F3F7F9] p-5 sm:p-6 max-h-[calc(90vh-112px)] overflow-y-auto">
                {qrisModal?.alreadyPaid ? (
                  /* State Lunas — Ringkas */
                  <div className="mx-auto max-w-md rounded-2xl border border-[#E2ECEF] bg-card px-6 py-9 text-center space-y-4">
                    <div
                      role="status"
                      aria-live="polite"
                      aria-atomic="true"
                      className="flex flex-col items-center gap-2"
                    >
                      <div className="flex size-14 items-center justify-center rounded-full bg-emerald-50 text-emerald-700">
                        <CheckCircle2 className="size-7" aria-hidden="true" />
                      </div>
                      <h3 className="text-lg font-extrabold text-foreground">Pembayaran Berhasil</h3>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {qrisModal.invoiceNumber} ·{' '}
                        <strong className="text-foreground">
                          Rp{qrisModal.totalAmount.toLocaleString('id-ID')}
                        </strong>{' '}
                        · QRIS
                      </p>
                    </div>

                    <div className="flex items-center justify-center gap-2.5 pt-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-10"
                        onClick={() =>
                          void handleDownloadPDF({
                            id: qrisModal.invoiceId,
                            invoiceNumber: qrisModal.invoiceNumber,
                          })
                        }
                      >
                        <Download className="size-4" aria-hidden="true" /> Unduh PDF
                      </Button>
                      <Button type="button" className="h-10 px-6" onClick={closeCheckout}>
                        Selesai
                      </Button>
                    </div>
                  </div>
                ) : (
                  /* Split 2-Kolom Clean */
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-stretch">
                    {/* Kolom Kiri: Ringkasan & Metode */}
                    <div className="md:col-span-6 rounded-2xl border border-[#E2ECEF] bg-card p-5 sm:p-6 flex flex-col gap-5">
                      <div className="text-[15px] font-extrabold text-foreground">Ringkasan</div>

                      <div className="flex items-center gap-3">
                        <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#EAF5F6] text-[#0C6F78]">
                          <Receipt className="size-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-bold text-foreground">Tagihan SapaKerja</div>
                          <div className="truncate text-xs text-muted-foreground tabular-nums">
                            {checkoutInvoice.invoiceNumber}
                          </div>
                        </div>
                        <div className="shrink-0 text-sm font-bold tabular-nums text-foreground">
                          Rp{checkoutInvoice.totalAmount.toLocaleString('id-ID')}
                        </div>
                      </div>

                      <div className="border-t border-border/70 pt-4 flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-muted-foreground">Total</span>
                        <div className="flex items-center gap-1.5">
                          <span className="text-2xl font-extrabold tracking-tight tabular-nums text-[#0C6F78]">
                            Rp{(qrisModal?.totalAmount ?? checkoutInvoice.totalAmount).toLocaleString('id-ID')}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="size-8 p-0 text-muted-foreground"
                            aria-label="Salin nominal"
                            onClick={() =>
                              void handleCopyAmount(qrisModal?.totalAmount ?? checkoutInvoice.totalAmount)
                            }
                          >
                            {copiedAmount ? (
                              <Check className="size-3.5 text-emerald-700" aria-hidden="true" />
                            ) : (
                              <Copy className="size-3.5" aria-hidden="true" />
                            )}
                          </Button>
                        </div>
                      </div>

                      {/* Metode Pembayaran */}
                      <div className="space-y-2.5">
                        <div className="text-xs font-bold text-muted-foreground">Metode Pembayaran</div>

                        {/* QRIS — Aktif */}
                        <div
                          role="radio"
                          aria-checked="true"
                          className="flex items-center gap-3 rounded-xl border-2 border-[#0C6F78] bg-[#F3FAFB] px-3.5 py-3"
                        >
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-[#CFE4E7] bg-white text-[#0C6F78]">
                            <QrCode className="size-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-extrabold text-foreground">QRIS</div>
                            <div className="text-[11.5px] text-muted-foreground">Scan kode QR</div>
                          </div>
                          <span
                            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full border-2 border-[#0C6F78]"
                            aria-hidden="true"
                          >
                            <span className="size-2 rounded-full bg-[#0C6F78]" />
                          </span>
                        </div>

                        {/* E-Wallet — Nonaktif */}
                        <div
                          aria-disabled="true"
                          className="flex items-center gap-3 rounded-xl border border-border bg-[#F9FBFC] px-3.5 py-2.5 opacity-55 cursor-not-allowed select-none"
                        >
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#EFF3F5] text-[#7C8D94]">
                            <Wallet className="size-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1 text-sm font-semibold text-foreground">E-Wallet</div>
                          <span className="text-[11px] font-semibold text-muted-foreground">Segera</span>
                        </div>

                        {/* Transfer Bank — Nonaktif */}
                        <div
                          aria-disabled="true"
                          className="flex items-center gap-3 rounded-xl border border-border bg-[#F9FBFC] px-3.5 py-2.5 opacity-55 cursor-not-allowed select-none"
                        >
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#EFF3F5] text-[#7C8D94]">
                            <Building2 className="size-4" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1 text-sm font-semibold text-foreground">Transfer Bank</div>
                          <span className="text-[11px] font-semibold text-muted-foreground">Segera</span>
                        </div>
                      </div>
                    </div>

                    {/* Kolom Kanan: Tahap 1 (Konfirmasi Ringkas) -> Tahap 2 (Kartu QRIS) */}
                    {checkoutStep === 'method' || !qrisModal ? (
                      <div className="md:col-span-6 rounded-2xl border border-[#E2ECEF] bg-card p-6 flex flex-col items-center justify-center text-center gap-3.5">
                        <div className="flex size-14 items-center justify-center rounded-2xl bg-[#EAF5F6] text-[#0C6F78]">
                          <QrCode className="size-7" aria-hidden="true" />
                        </div>
                        <div className="space-y-1">
                          <h3 className="text-base font-extrabold text-foreground">Bayar dengan QRIS</h3>
                          <p className="text-xs text-muted-foreground">Semua e-wallet &amp; m-banking.</p>
                        </div>

                        {qrModalNotice && (
                          <Alert variant="destructive" className="w-full py-2 text-xs text-left">
                            <AlertDescription>{qrModalNotice}</AlertDescription>
                          </Alert>
                        )}

                        <Button
                          type="button"
                          className="mt-2 h-11 w-full max-w-[260px] rounded-xl font-bold"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void handlePayQRIS(
                              { id: checkoutInvoice.id, invoiceNumber: checkoutInvoice.invoiceNumber },
                              false,
                            )
                          }
                        >
                          {busyKey === `pay-${checkoutInvoice.id}` ? (
                            <>
                              <RefreshCw className="size-4 animate-spin" aria-hidden="true" /> Memproses...
                            </>
                          ) : (
                            'Lanjutkan Pembayaran'
                          )}
                        </Button>
                      </div>
                    ) : (
                      /* Tahap 2: Kartu QRIS Gelombang Bersih */
                      <div className="md:col-span-6 rounded-2xl border border-[#E2ECEF] bg-card overflow-hidden flex flex-col">
                        <div className="relative bg-gradient-to-br from-[#084E56] to-[#0E7C86] px-5 pt-5 pb-10 text-center text-white">
                          <span className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-1 text-sm font-black tracking-widest text-[#0F1F24]">
                            <span className="size-2 rounded-[2px] bg-[#DC2626]" aria-hidden="true" />
                            QRIS
                          </span>
                          <p className="mt-2 text-xs font-medium text-[#E2F5F7]">Scan untuk membayar</p>
                          <svg
                            viewBox="0 0 360 24"
                            preserveAspectRatio="none"
                            className="pointer-events-none absolute -bottom-px left-0 h-6 w-full"
                            aria-hidden="true"
                          >
                            <path d="M0,14 Q90,0 180,12 T360,10 L360,24 L0,24 Z" fill="#ffffff" />
                          </svg>
                        </div>

                        <div className="flex flex-1 flex-col items-center justify-between gap-3.5 px-5 pb-5">
                          {/* QR Mengambang */}
                          <div className="-mt-6 relative z-10 rounded-2xl border border-[#E5EFF2] bg-white p-3 shadow-[0_10px_24px_rgba(12,55,65,0.1)]">
                            <div className="relative rounded-xl bg-white p-2.5">
                              <span className="dash-qris-corner tl" aria-hidden="true" />
                              <span className="dash-qris-corner tr" aria-hidden="true" />
                              <span className="dash-qris-corner bl" aria-hidden="true" />
                              <span className="dash-qris-corner br" aria-hidden="true" />
                              {qrisModal.qrImageDataUrl && (
                                /* eslint-disable-next-line @next/next/no-img-element */
                                <img
                                  src={qrisModal.qrImageDataUrl}
                                  alt={`Kode QRIS ${qrisModal.invoiceNumber}`}
                                  width={192}
                                  height={192}
                                  className={cn(
                                    'block size-[192px] rounded object-contain transition-opacity duration-200',
                                    isQrExpired && 'blur-[5px] opacity-20',
                                  )}
                                />
                              )}
                              {isQrExpired && (
                                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-2">
                                  <Badge variant="destructive">Kedaluwarsa</Badge>
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={busyKey !== null}
                                    onClick={() =>
                                      void handlePayQRIS(
                                        { id: qrisModal.invoiceId, invoiceNumber: qrisModal.invoiceNumber },
                                        true,
                                      )
                                    }
                                  >
                                    Buat QR Baru
                                  </Button>
                                </div>
                              )}
                            </div>
                          </div>

                          {qrModalNotice && (
                            <Alert variant="destructive" className="py-2 text-xs">
                              <AlertDescription>{qrModalNotice}</AlertDescription>
                            </Alert>
                          )}

                          {/* Timer Live Ringkas */}
                          <div
                            role="status"
                            aria-live="polite"
                            aria-atomic="true"
                            className={cn(
                              'inline-flex items-center gap-2 font-mono text-sm font-extrabold tabular-nums',
                              isQrExpired
                                ? 'text-destructive'
                                : isQrUrgent
                                  ? 'text-amber-700'
                                  : 'text-[#0C6F78]',
                            )}
                          >
                            {!isQrExpired && (
                              <span
                                className="size-2 rounded-full bg-emerald-500 motion-safe:animate-pulse"
                                aria-hidden="true"
                              />
                            )}
                            <Clock className="size-3.5" aria-hidden="true" />
                            <span>{isQrExpired ? '00:00:00' : formatCountdown(qrSecondsLeft)}</span>
                          </div>

                          <div className="w-full rounded-xl bg-[#F3FAFB] px-3 py-2 text-center text-xs font-semibold text-[#2B4952]">
                            Pastikan bayar sesuai nominal
                          </div>

                          {/* Aksi Ringkas */}
                          <div className="w-full space-y-2">
                            <div className="grid grid-cols-2 gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                className="h-10 text-xs"
                                onClick={() =>
                                  void handleDownloadQRISPNG(qrisModal.invoiceId, qrisModal.invoiceNumber)
                                }
                              >
                                <Download className="size-3.5" aria-hidden="true" /> Unduh PNG
                              </Button>
                              {isQrExpired ? (
                                <Button
                                  type="button"
                                  className="h-10 text-xs"
                                  disabled={busyKey !== null}
                                  onClick={() =>
                                    void handlePayQRIS(
                                      { id: qrisModal.invoiceId, invoiceNumber: qrisModal.invoiceNumber },
                                      true,
                                    )
                                  }
                                >
                                  {busyKey === `pay-${qrisModal.invoiceId}` ? 'Membuat...' : 'Buat QR Baru'}
                                </Button>
                              ) : (
                                <Button
                                  type="button"
                                  className="h-10 text-xs"
                                  disabled={busyKey !== null}
                                  onClick={() =>
                                    void handleSyncStatus(
                                      { id: qrisModal.invoiceId, invoiceNumber: qrisModal.invoiceNumber },
                                      true,
                                    )
                                  }
                                >
                                  {busyKey === `sync-${qrisModal.invoiceId}` ? 'Memeriksa...' : 'Cek Status'}
                                </Button>
                              )}
                            </div>

                            {devEnabled && activeCompanyId && (
                              <button
                                type="button"
                                disabled={busyKey !== null}
                                onClick={() =>
                                  void handleDevSimulatePaid(
                                    { id: qrisModal.invoiceId, invoiceNumber: qrisModal.invoiceNumber },
                                    true,
                                  )
                                }
                                className="w-full py-1.5 text-center text-xs font-bold text-[#0C6F78] hover:underline disabled:opacity-50 cursor-pointer"
                              >
                                {busyKey === `dev-paid-${qrisModal.invoiceId}`
                                  ? 'Memproses...'
                                  : qrisModal.xenditSandbox || xenditSandbox
                                    ? 'Simulasi Bayar (Sandbox)'
                                    : 'Simulasi Bayar'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Footer Tipis */}
              <div className="flex items-center justify-between gap-2 border-t border-border bg-card px-6 py-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="size-3.5 text-[#0C6F78]" aria-hidden="true" />
                  Aman &amp; terenkripsi · Xendit
                </span>
                <span className="font-extrabold text-[#084E56]">SapaKerja</span>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
