'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { apiJson } from '@/lib/api';
import type { AuditLogItem } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';

export default function DevAuditLogsPage() {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scopeTab, setScopeTab] = useState<'all' | 'platform' | 'company'>('all');

  const loadLogs = async () => {
    setLoading(true);
    const r = await apiJson<AuditLogItem[]>('/dev/audit-logs?limit=100');
    setLoading(false);
    if (!r.ok) {
      toast.error(r.message || 'Tidak memiliki akses ke Mode Developer.');
      return;
    }
    setLogs(Array.isArray(r.data) ? r.data : []);
  };

  useEffect(() => {
    let active = true;
    apiJson<AuditLogItem[]>('/dev/audit-logs?limit=100')
      .then((r) => {
        if (!active) return;
        if (!r.ok) toast.error(r.message || 'Tidak memiliki akses ke Mode Developer.');
        else setLogs(Array.isArray(r.data) ? r.data : []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    if (scopeTab === 'all') return logs;
    return logs.filter((l) => (l.scope || '').toLowerCase() === scopeTab);
  }, [logs, scopeTab]);

  const columns: DataTableColumnDef<AuditLogItem>[] = useMemo(
    () => [
      {
        accessorKey: 'createdAt',
        header: 'Waktu',
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums whitespace-nowrap text-muted-foreground">
            {new Date(row.original.createdAt).toLocaleString('id-ID')}
          </span>
        ),
      },
      {
        accessorKey: 'scope',
        header: 'Scope',
        cell: ({ row }) => (
          <Badge variant={row.original.scope === 'platform' ? 'info' : 'default'}>
            {row.original.scope}
          </Badge>
        ),
      },
      {
        accessorKey: 'action',
        header: 'Aksi',
        cell: ({ row }) => <span className="font-semibold text-foreground">{row.original.action}</span>,
      },
      {
        accessorKey: 'actorUserId',
        header: 'Aktor ID',
        cell: ({ row }) => <span className="font-mono text-xs tabular-nums">#{row.original.actorUserId}</span>,
      },
      {
        accessorFn: (r) => `${r.targetType} ${r.targetId || ''}`,
        id: 'target',
        header: 'Target',
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums text-foreground">
            {row.original.targetType} {row.original.targetId ? `#${row.original.targetId}` : ''}
          </span>
        ),
      },
      {
        accessorKey: 'ipAddress',
        header: 'IP',
        cell: ({ row }) => (
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {row.original.ipAddress || '-'}
          </span>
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
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Log Audit Keamanan</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            100 catatan tindakan platform &amp; perusahaan terbaru untuk audit keamanan SapaKerja.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={() => void loadLogs()} disabled={loading}>
          <RefreshCw className="size-4" /> Muat Ulang
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        loading={loading}
        skeletonRows={6}
        pageSize={15}
        searchPlaceholder="Cari aksi, target, atau alamat IP..."
        emptyTitle="Belum ada catatan audit"
        emptyDescription="Aktivitas administratif platform akan tercatat otomatis di sini."
        emptyIcon={<ShieldAlert className="size-5" />}
        toolbarLeft={
          <Tabs value={scopeTab} onValueChange={(v) => setScopeTab(v as typeof scopeTab)} className="gap-0">
            <TabsList>
              <TabsTrigger value="all">Semua ({logs.length})</TabsTrigger>
              <TabsTrigger value="platform">Platform</TabsTrigger>
              <TabsTrigger value="company">Company</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />
    </div>
  );
}
