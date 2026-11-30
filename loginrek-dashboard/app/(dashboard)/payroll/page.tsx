'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from 'recharts';
import { Wallet, Download, Plus, Sparkles, TrendingUp } from 'lucide-react';
import { apiFetch, apiJson } from '@/lib/api';
import { useAdmin } from '@/components/dashboard/AdminProvider';
import type { CompanyMemberItem } from '@/lib/types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Progress } from '@/components/ui/progress';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';

type PayslipRow = {
  id: number;
  userId: number;
  period: string;
  totalEarnings: number;
  totalDeductions: number;
  netSalary: number;
  user?: { fullName?: string; email?: string };
};

const donutConfig: ChartConfig = {
  pokok: { label: 'Gaji Pokok', color: '#14B8A6' },
  tunjangan: { label: 'Tunjangan', color: '#38BDF8' },
  potongan: { label: 'Potongan', color: '#F87171' },
};

const trendConfig: ChartConfig = {
  net: { label: 'Total Gaji Bersih', color: '#0E7C86' },
};

export default function PayrollPage() {
  const { activeCompanyId, activeMembership } = useAdmin();
  const [members, setMembers] = useState<CompanyMemberItem[]>([]);
  const [slips, setSlips] = useState<PayslipRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [userId, setUserId] = useState('');
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [baseSalary, setBaseSalary] = useState('5000000');
  const [allowance, setAllowance] = useState('500000');
  const [taxPct, setTaxPct] = useState('0');
  const [deductionFixed, setDeductionFixed] = useState('0');

  const hasModule = activeMembership?.modules?.includes('payroll') ?? false;

  const loadData = useCallback(async () => {
    if (!activeCompanyId || !hasModule) return;
    try {
      const [mRes, sRes] = await Promise.all([
        apiJson<CompanyMemberItem[]>(`/companies/${activeCompanyId}/members`),
        apiJson<PayslipRow[]>(`/companies/${activeCompanyId}/payslips`),
      ]);
      if (mRes.ok && Array.isArray(mRes.data)) setMembers(mRes.data);
      if (sRes.ok && Array.isArray(sRes.data)) setSlips(sRes.data);
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, hasModule]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const previewCalc = useMemo(() => {
    const base = Math.max(0, Number(baseSalary) || 0);
    const allow = Math.max(0, Number(allowance) || 0);
    const pct = Math.max(0, Number(taxPct) || 0);
    const fixed = Math.max(0, Number(deductionFixed) || 0);
    const earnings = base + allow;
    const deductions = Math.round((earnings * pct) / 100) + fixed;
    const net = Math.max(0, earnings - deductions);
    const takeHomeRatio = earnings > 0 ? Math.round((net / earnings) * 100) : 0;
    return { base, allow, earnings, deductions, net, takeHomeRatio };
  }, [baseSalary, allowance, taxPct, deductionFixed]);

  const donutData = useMemo(
    () =>
      [
        { key: 'pokok', name: 'Gaji Pokok', value: previewCalc.base, fill: '#14B8A6' },
        { key: 'tunjangan', name: 'Tunjangan', value: previewCalc.allow, fill: '#38BDF8' },
        { key: 'potongan', name: 'Potongan', value: previewCalc.deductions, fill: '#F87171' },
      ].filter((d) => d.value > 0),
    [previewCalc],
  );

  const periodTrend = useMemo(() => {
    const acc = new Map<string, number>();
    slips.forEach((s) => {
      acc.set(s.period, (acc.get(s.period) || 0) + s.netSalary);
    });
    return Array.from(acc.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([p, net]) => ({ period: p, net }));
  }, [slips]);

  const handleCreateSlip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompanyId || !userId) {
      toast.error('Silakan pilih karyawan terlebih dahulu.');
      return;
    }
    setSubmitting(true);
    const items: Record<string, unknown>[] = [
      { kind: 'earning', calcType: 'fixed', name: 'Gaji Pokok', amount: Number(baseSalary) || 0 },
    ];
    if (Number(allowance) > 0) {
      items.push({ kind: 'earning', calcType: 'fixed', name: 'Tunjangan', amount: Number(allowance) });
    }
    if (Number(taxPct) > 0) {
      items.push({ kind: 'deduction', calcType: 'percentage', name: 'Pajak / Potongan %', percentage: Number(taxPct) });
    }
    if (Number(deductionFixed) > 0) {
      items.push({ kind: 'deduction', calcType: 'fixed', name: 'Potongan Nominal', amount: Number(deductionFixed) });
    }
    const r = await apiJson(`/companies/${activeCompanyId}/payslips`, {
      method: 'POST',
      body: JSON.stringify({ userId: Number(userId), period, items }),
    });
    setSubmitting(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal menerbitkan slip gaji.');
      return;
    }
    toast.success('Slip gaji berhasil diterbitkan dan tersedia di aplikasi karyawan.');
    void loadData();
  };

  const handleDownloadPDF = useCallback(
    async (slip: PayslipRow) => {
      if (!activeCompanyId) return;
      const res = await apiFetch(`/companies/${activeCompanyId}/payslips/${slip.id}/pdf`);
      if (!res.ok) {
        toast.error('Gagal mengunduh PDF slip gaji.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `slip-gaji-${slip.period}-${slip.id}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    },
    [activeCompanyId],
  );

  const columns: DataTableColumnDef<PayslipRow>[] = useMemo(
    () => [
      {
        accessorKey: 'period',
        header: 'Periode',
        cell: ({ row }) => (
          <Badge variant="default" className="tabular-nums">
            {row.original.period}
          </Badge>
        ),
      },
      {
        accessorFn: (r) => `${r.user?.fullName || ''} ${r.user?.email || ''}`,
        id: 'employee',
        header: 'Karyawan',
        cell: ({ row }) => (
          <div>
            <div className="font-semibold text-foreground">{row.original.user?.fullName || `#${row.original.userId}`}</div>
            {row.original.user?.email && (
              <div className="text-[11px] text-muted-foreground">{row.original.user.email}</div>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'totalEarnings',
        header: 'Pendapatan',
        cell: ({ row }) => (
          <span className="tabular-nums font-medium text-emerald-700">
            +Rp{row.original.totalEarnings.toLocaleString('id-ID')}
          </span>
        ),
      },
      {
        accessorKey: 'totalDeductions',
        header: 'Potongan',
        cell: ({ row }) => (
          <span className="tabular-nums font-medium text-red-600">
            -Rp{row.original.totalDeductions.toLocaleString('id-ID')}
          </span>
        ),
      },
      {
        accessorKey: 'netSalary',
        header: 'Gaji Bersih',
        cell: ({ row }) => (
          <span className="tabular-nums font-bold text-primary">
            Rp{row.original.netSalary.toLocaleString('id-ID')}
          </span>
        ),
      },
      {
        id: 'doc',
        header: () => <div className="text-right">Dokumen</div>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void handleDownloadPDF(row.original)}
            >
              <Download className="size-3.5" /> Unduh PDF
            </Button>
          </div>
        ),
      },
    ],
    [handleDownloadPDF],
  );

  if (!activeCompanyId) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <CardContent className="py-12 space-y-3">
          <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-accent text-primary">
            <Wallet className="size-6" />
          </div>
          <h1 className="text-base font-bold">Belum ada perusahaan aktif</h1>
          <p className="text-xs text-muted-foreground">Pilih perusahaan di Workspace untuk mengelola penggajian.</p>
          <Button asChild>
            <Link href="/workspace">Pilih Perusahaan</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!hasModule) {
    return (
      <div className="space-y-6">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Keuangan HR</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Penggajian &amp; Slip Gaji</h1>
          <p className="text-sm text-muted-foreground">Terbitkan slip gaji bulanan dan ekspor PDF resmi.</p>
        </div>
        <Card className="max-w-2xl border-amber-200 bg-amber-50/60">
          <CardHeader className="flex-row items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Sparkles className="size-5" />
            </div>
            <div>
              <CardTitle>Modul Penggajian Khusus Paket StartUp</CardTitle>
              <CardDescription className="text-amber-900">
                Upgrade paket untuk menerbitkan slip gaji PDF karyawan.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm leading-relaxed text-amber-950/90">
              Upgrade ke paket <strong>StartUp</strong> di menu Paket &amp; Tagihan untuk menerbitkan slip gaji bulanan
              dan mengunduh PDF resmi berlogo perusahaan.
            </p>
            <Button variant="warning" asChild>
              <Link href="/billing">Buka Paket &amp; Tagihan</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Hero */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Keuangan HR</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Penggajian &amp; Slip Gaji PDF</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Susun komponen gaji dengan kalkulasi real-time; slip yang diterbitkan langsung masuk ke aplikasi karyawan.
          </p>
        </div>
        <Badge variant="default" className="px-3 py-1 text-xs tabular-nums">
          {slips.length} slip diterbitkan
        </Badge>
      </div>

      {/* Split Grid 7 : 5 — Composer & Sticky Dark-Teal Live Preview */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <Card className="lg:col-span-7">
          <CardHeader className="border-b border-border/70">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
                <Wallet className="size-4" />
              </div>
              <div>
                <CardTitle>Terbitkan Slip Gaji Bulanan</CardTitle>
                <CardDescription>Pilih karyawan, periode, lalu isi pendapatan &amp; potongan</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-5">
            <form onSubmit={handleCreateSlip} className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="payroll-emp">Karyawan</Label>
                  <Select value={userId} onValueChange={setUserId}>
                    <SelectTrigger id="payroll-emp">
                      <SelectValue placeholder="— Pilih Karyawan —" />
                    </SelectTrigger>
                    <SelectContent>
                      {members.map((m) => (
                        <SelectItem key={m.userId} value={String(m.userId)}>
                          {m.fullName} ({m.email})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="payroll-period">Periode Gaji</Label>
                  <Input
                    id="payroll-period"
                    type="month"
                    className="tabular-nums"
                    value={period}
                    onChange={(e) => setPeriod(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/35 p-4 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                  Komponen Pendapatan
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="payroll-base">Gaji Pokok (Rp)</Label>
                    <Input
                      id="payroll-base"
                      type="number"
                      min={0}
                      className="tabular-nums bg-card"
                      value={baseSalary}
                      onChange={(e) => setBaseSalary(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="payroll-allow">Tunjangan (Rp)</Label>
                    <Input
                      id="payroll-allow"
                      type="number"
                      min={0}
                      className="tabular-nums bg-card"
                      value={allowance}
                      onChange={(e) => setAllowance(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-red-200/70 bg-red-50/30 p-4 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wider text-red-800">
                  Komponen Potongan
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="payroll-tax">Pajak / Potongan Persen (%)</Label>
                    <Input
                      id="payroll-tax"
                      type="number"
                      step="0.1"
                      min={0}
                      max={100}
                      className="tabular-nums bg-card"
                      value={taxPct}
                      onChange={(e) => setTaxPct(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="payroll-fixed">Potongan Nominal (Rp)</Label>
                    <Input
                      id="payroll-fixed"
                      type="number"
                      min={0}
                      className="tabular-nums bg-card"
                      value={deductionFixed}
                      onChange={(e) => setDeductionFixed(e.target.value)}
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end">
                <Button type="submit" disabled={submitting || !userId}>
                  <Plus className="size-4" />
                  {submitting ? 'Menerbitkan...' : 'Terbitkan Slip Gaji'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Live Dark-Teal Take-Home Pay Card + Donut Chart */}
        <Card className="lg:col-span-5 border-[#0E7C86]/40 bg-gradient-to-br from-[#091A20] via-[#0C2B33] to-[#0E3F47] text-white shadow-lg">
          <CardHeader className="pb-3">
            <div className="text-[11px] font-bold uppercase tracking-[0.09em] text-[#5EEAD4]">
              Pratinjau Live Slip Gaji
            </div>
            <div className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums text-white">
              Rp{previewCalc.net.toLocaleString('id-ID')}
            </div>
            <CardDescription className="text-[#D4E6E9]">
              Estimasi Take-Home Pay · Periode {period}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
                <div className="text-[11px] text-[#D4E6E9]">Total Pendapatan</div>
                <div className="mt-1 text-sm font-bold tabular-nums text-emerald-300">
                  +Rp{previewCalc.earnings.toLocaleString('id-ID')}
                </div>
              </div>
              <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
                <div className="text-[11px] text-[#D4E6E9]">Total Potongan</div>
                <div className="mt-1 text-sm font-bold tabular-nums text-red-300">
                  -Rp{previewCalc.deductions.toLocaleString('id-ID')}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs text-[#D4E6E9]">
                <span>Rasio Gaji Bersih</span>
                <span className="font-bold tabular-nums text-[#5EEAD4]">{previewCalc.takeHomeRatio}%</span>
              </div>
              <Progress
                value={previewCalc.takeHomeRatio}
                className="h-2 bg-white/15"
                indicatorClassName="bg-gradient-to-r from-[#14B8A6] to-[#4ADE80]"
              />
            </div>

            {donutData.length > 0 && (
              <div className="flex items-center gap-4 rounded-xl border border-white/10 bg-white/[0.04] p-3">
                <ChartContainer config={donutConfig} className="h-[116px] w-[116px] shrink-0">
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={34}
                      outerRadius={50}
                      strokeWidth={0}
                    >
                      {donutData.map((entry) => (
                        <Cell key={entry.key} fill={entry.fill} />
                      ))}
                    </Pie>
                    <ChartTooltip
                      content={
                        <ChartTooltipContent
                          hideLabel
                          valueFormatter={(v) => `Rp${Number(v).toLocaleString('id-ID')}`}
                        />
                      }
                    />
                  </PieChart>
                </ChartContainer>
                <div className="flex-1 space-y-1.5 text-xs">
                  {donutData.map((d) => (
                    <div key={d.key} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-slate-200">
                        <span className="size-2 rounded-full" style={{ backgroundColor: d.fill }} />
                        {d.name}
                      </span>
                      <span className="font-semibold tabular-nums text-white">
                        Rp{d.value.toLocaleString('id-ID')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Period Trend Bar Chart */}
      {periodTrend.length > 1 && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="size-4 text-primary" />
              <CardTitle>Tren Total Gaji Bersih per Periode</CardTitle>
            </div>
            <CardDescription>Akumulasi take-home pay seluruh slip gaji yang telah diterbitkan</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={trendConfig} className="h-[200px]">
              <BarChart data={periodTrend} margin={{ top: 8, right: 12, left: 10, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="period" tickLine={false} axisLine={false} />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => `Rp${Math.round(Number(v) / 1000000)}jt`}
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      valueFormatter={(v) => `Rp${Number(v).toLocaleString('id-ID')}`}
                    />
                  }
                />
                <Bar dataKey="net" fill="#0E7C86" radius={[6, 6, 0, 0]} maxBarSize={48} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      )}

      {/* Riwayat Slip Gaji */}
      <DataTable
        columns={columns}
        data={slips}
        loading={loading}
        skeletonRows={4}
        searchPlaceholder="Cari periode atau nama karyawan..."
        emptyTitle="Belum ada slip gaji diterbitkan"
        emptyDescription="Gunakan formulir di atas untuk menerbitkan slip gaji bulanan pertama bagi karyawan."
        emptyIcon={<Wallet className="size-5" />}
      />
    </div>
  );
}
