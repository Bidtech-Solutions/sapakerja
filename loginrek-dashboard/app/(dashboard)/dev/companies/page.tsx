'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Cell, Pie, PieChart } from 'recharts';
import { Building2, Users } from 'lucide-react';
import { apiJson } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';

type DevCompany = {
  id: number;
  name: string;
  slug: string;
  planName: string;
  memberCount: number;
  billingStatus: string;
  isDeleted: boolean;
};

function billingStatusMeta(status: string): {
  label: string;
  variant: 'success' | 'destructive' | 'warning' | 'secondary';
  bucket: 'paid' | 'overdue' | 'unpaid' | 'none';
} {
  const s = (status || '').toLowerCase();
  if (s === 'paid' || s === 'ok' || s === 'active') return { label: 'Lunas', variant: 'success', bucket: 'paid' };
  if (s === 'overdue') return { label: 'Jatuh Tempo', variant: 'destructive', bucket: 'overdue' };
  if (s === 'unpaid' || s === 'pending') return { label: 'Belum Dibayar', variant: 'warning', bucket: 'unpaid' };
  return { label: 'Belum Ada', variant: 'secondary', bucket: 'none' };
}

const chartConfig: ChartConfig = {
  paid: { label: 'Lunas', color: '#16A34A' },
  unpaid: { label: 'Belum Dibayar', color: '#D97706' },
  overdue: { label: 'Jatuh Tempo', color: '#DC2626' },
  none: { label: 'Belum Ada', color: '#94A3B8' },
};

export default function DevCompaniesPage() {
  const [list, setList] = useState<DevCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusTab, setStatusTab] = useState<'all' | 'paid' | 'unpaid' | 'overdue'>('all');

  useEffect(() => {
    apiJson<DevCompany[]>('/dev/companies')
      .then((r) => {
        if (r.ok && Array.isArray(r.data)) setList(r.data);
        else toast.error(r.message || 'Gagal memuat daftar perusahaan.');
      })
      .finally(() => setLoading(false));
  }, []);

  const totalMembers = useMemo(() => list.reduce((sum, c) => sum + (c.memberCount || 0), 0), [list]);

  const donutData = useMemo(() => {
    const counts = { paid: 0, unpaid: 0, overdue: 0, none: 0 };
    list.forEach((c) => {
      counts[billingStatusMeta(c.billingStatus).bucket] += 1;
    });
    return [
      { key: 'paid', name: 'Lunas', value: counts.paid, fill: '#16A34A' },
      { key: 'unpaid', name: 'Belum Dibayar', value: counts.unpaid, fill: '#D97706' },
      { key: 'overdue', name: 'Jatuh Tempo', value: counts.overdue, fill: '#DC2626' },
      { key: 'none', name: 'Belum Ada', value: counts.none, fill: '#94A3B8' },
    ].filter((d) => d.value > 0);
  }, [list]);

  const filtered = useMemo(() => {
    if (statusTab === 'all') return list;
    return list.filter((c) => billingStatusMeta(c.billingStatus).bucket === statusTab);
  }, [list, statusTab]);

  const columns: DataTableColumnDef<DevCompany>[] = useMemo(
    () => [
      {
        accessorKey: 'name',
        header: 'Perusahaan',
        cell: ({ row }) => (
          <div>
            <div className="font-semibold text-foreground">{row.original.name}</div>
            <div className="text-[11px] text-muted-foreground">@{row.original.slug}.sapakerja.com</div>
          </div>
        ),
      },
      {
        accessorKey: 'planName',
        header: 'Paket',
        cell: ({ row }) => <Badge variant="default">{row.original.planName}</Badge>,
      },
      {
        accessorKey: 'memberCount',
        header: 'Anggota',
        cell: ({ row }) => <span className="font-bold tabular-nums">{row.original.memberCount}</span>,
      },
      {
        accessorKey: 'billingStatus',
        header: 'Tagihan',
        cell: ({ row }) => {
          const bs = billingStatusMeta(row.original.billingStatus);
          return <Badge variant={bs.variant}>{bs.label}</Badge>;
        },
      },
      {
        accessorKey: 'isDeleted',
        header: 'Status',
        cell: ({ row }) =>
          row.original.isDeleted ? (
            <Badge variant="destructive">Dihapus</Badge>
          ) : (
            <Badge variant="success">Aktif</Badge>
          ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-sky-700">Mode Developer</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Perusahaan SapaKerja</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Ringkasan perusahaan &amp; status tagihan (tanpa data pribadi karyawan sesuai batas privasi).
          </p>
        </div>
        <Badge variant="info" className="px-3 py-1 text-xs tabular-nums">
          Total: {list.length} perusahaan
        </Badge>
      </div>

      {/* Bento 5 : 7 — KPI & Billing Donut */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:col-span-5 lg:grid-cols-1">
          <Card className="p-5 flex-row items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-muted-foreground">Total Perusahaan</div>
              <div className="mt-1 text-3xl font-extrabold tabular-nums">{list.length}</div>
            </div>
            <div className="flex size-10 items-center justify-center rounded-xl bg-accent text-primary">
              <Building2 className="size-5" />
            </div>
          </Card>
          <Card className="p-5 flex-row items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-muted-foreground">Total Anggota Lintas PT</div>
              <div className="mt-1 text-3xl font-extrabold tabular-nums">{totalMembers}</div>
            </div>
            <div className="flex size-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
              <Users className="size-5" />
            </div>
          </Card>
        </div>

        <Card className="lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle>Status Tagihan Perusahaan</CardTitle>
            <CardDescription>Distribusi status billing seluruh perusahaan terdaftar</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col sm:flex-row items-center gap-6 pt-2">
            <div className="h-[150px] w-[150px] shrink-0">
              {donutData.length > 0 ? (
                <ChartContainer config={chartConfig} className="h-full w-full">
                  <PieChart>
                    <Pie data={donutData} dataKey="value" nameKey="name" innerRadius={42} outerRadius={64} strokeWidth={0}>
                      {donutData.map((d) => (
                        <Cell key={d.key} fill={d.fill} />
                      ))}
                    </Pie>
                    <ChartTooltip content={<ChartTooltipContent hideLabel />} />
                  </PieChart>
                </ChartContainer>
              ) : (
                <div className="flex size-full items-center justify-center rounded-full border-8 border-muted text-xs text-muted-foreground">
                  0 data
                </div>
              )}
            </div>
            <div className="w-full flex-1 space-y-2">
              {donutData.map((d) => (
                <div key={d.key} className="flex items-center justify-between rounded-lg bg-surface-subtle px-3 py-2 text-xs">
                  <span className="flex items-center gap-2 font-medium">
                    <span className="size-2.5 rounded-full" style={{ backgroundColor: d.fill }} />
                    {d.name}
                  </span>
                  <strong className="tabular-nums">{d.value}</strong>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        skeletonRows={5}
        searchPlaceholder="Cari nama perusahaan, slug, atau paket..."
        emptyTitle="Belum ada perusahaan terdaftar"
        emptyDescription="Ringkasan perusahaan dan status tagihan akan tampil di tabel ini."
        emptyIcon={<Building2 className="size-5" />}
        toolbarLeft={
          <Tabs value={statusTab} onValueChange={(v) => setStatusTab(v as typeof statusTab)} className="gap-0">
            <TabsList>
              <TabsTrigger value="all">Semua</TabsTrigger>
              <TabsTrigger value="paid">Lunas</TabsTrigger>
              <TabsTrigger value="unpaid">Belum Dibayar</TabsTrigger>
              <TabsTrigger value="overdue">Jatuh Tempo</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />
    </div>
  );
}
