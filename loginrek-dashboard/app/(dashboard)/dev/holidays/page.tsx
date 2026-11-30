'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { CalendarHeart, RefreshCw, Trash2 } from 'lucide-react';
import { apiJson } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type HolidayRow = {
  id: number;
  date: string;
  name: string;
  isCutiBersama: boolean;
  source: string;
};

export default function DevHolidaysPage() {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [list, setList] = useState<HolidayRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [isCuti, setIsCuti] = useState(false);
  const [holidayToDelete, setHolidayToDelete] = useState<HolidayRow | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);

  const loadHolidays = useCallback(async () => {
    try {
      const r = await apiJson<HolidayRow[]>(`/dev/holidays?year=${year}`);
      if (r.ok && Array.isArray(r.data)) setList(r.data);
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => {
    void loadHolidays();
  }, [loadHolidays]);

  const handleSync = async () => {
    setSyncing(true);
    const r = await apiJson<{ synced: number }>(`/dev/holidays/sync?year=${year}`, { method: 'POST' });
    setSyncing(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal sinkronisasi dari API hari libur.');
      return;
    }
    toast.success(`Sinkronisasi selesai (${r.data?.synced ?? 0} hari libur diperbarui).`);
    void loadHolidays();
  };

  const handleUpsert = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const r = await apiJson('/dev/holidays', {
      method: 'POST',
      body: JSON.stringify({ date, name: name.trim(), isCutiBersama: isCuti }),
    });
    setSaving(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal menyimpan hari libur.');
      return;
    }
    setDate('');
    setName('');
    setIsCuti(false);
    toast.success('Hari libur nasional berhasil disimpan.');
    void loadHolidays();
  };

  const confirmDeleteHoliday = async () => {
    if (!holidayToDelete) return;
    setBusyDelete(true);
    const r = await apiJson(`/dev/holidays/${holidayToDelete.date}`, { method: 'DELETE' });
    setBusyDelete(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal menghapus hari libur.');
      return;
    }
    toast.success(`Hari libur ${holidayToDelete.name} (${holidayToDelete.date}) berhasil dihapus.`);
    setHolidayToDelete(null);
    void loadHolidays();
  };

  const columns: DataTableColumnDef<HolidayRow>[] = useMemo(
    () => [
      {
        accessorKey: 'date',
        header: 'Tanggal',
        cell: ({ row }) => <span className="font-mono text-xs font-bold tabular-nums">{row.original.date}</span>,
      },
      {
        accessorKey: 'name',
        header: 'Nama Hari Libur',
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-foreground">{row.original.name}</span>
            {row.original.isCutiBersama && <Badge variant="warning">Cuti Bersama</Badge>}
          </div>
        ),
      },
      {
        accessorKey: 'source',
        header: 'Sumber',
        cell: ({ row }) => (
          <Badge variant={row.original.source === 'manual' ? 'default' : 'secondary'}>
            {row.original.source}
          </Badge>
        ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Aksi</div>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="destructiveSoft"
              size="sm"
              onClick={() => setHolidayToDelete(row.original)}
            >
              <Trash2 className="size-3.5" /> Hapus
            </Button>
          </div>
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
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Hari Libur Nasional (SKB 3 Menteri)</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Sinkronisasi otomatis atau kelola tanggal hari libur nasional &amp; cuti bersama per tahun.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Input
            className="w-24 tabular-nums font-bold"
            value={year}
            onChange={(e) => {
              setLoading(true);
              setYear(e.target.value);
            }}
            aria-label="Tahun"
          />
          <Button type="button" onClick={() => void handleSync()} disabled={syncing}>
            <RefreshCw className="size-4" /> {syncing ? 'Menyinkronkan...' : `Sync API ${year}`}
          </Button>
        </div>
      </div>

      {/* Split 4 : 8 */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        <Card className="lg:col-span-4 lg:sticky lg:top-20">
          <CardHeader className="border-b border-border/70">
            <div className="flex items-center gap-2">
              <CalendarHeart className="size-4 text-primary" />
              <div>
                <CardTitle>Tambah / Koreksi Manual</CardTitle>
                <CardDescription>Menimpa tanggal jika sudah ada</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-5">
            <form onSubmit={handleUpsert} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="hol-date">Tanggal</Label>
                <Input
                  id="hol-date"
                  type="date"
                  className="tabular-nums"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hol-name">Nama Hari Libur</Label>
                <Input
                  id="hol-name"
                  placeholder="Mis. Hari Kemerdekaan RI"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div className="flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5">
                <Label htmlFor="hol-cuti" className="cursor-pointer text-xs font-medium">
                  Tandai sebagai Cuti Bersama
                </Label>
                <Switch id="hol-cuti" checked={isCuti} onCheckedChange={setIsCuti} />
              </div>
              <Button type="submit" className="w-full" disabled={saving}>
                {saving ? 'Menyimpan...' : 'Simpan Manual'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="lg:col-span-8">
          <DataTable
            columns={columns}
            data={list}
            loading={loading}
            skeletonRows={6}
            pageSize={15}
            searchPlaceholder="Cari tanggal atau nama hari libur..."
            emptyTitle={`Belum ada data hari libur untuk ${year}`}
            emptyDescription="Klik Sync API di kanan atas atau tambahkan tanggal hari libur secara manual."
            emptyIcon={<CalendarHeart className="size-5" />}
          />
        </div>
      </div>

      {/* AlertDialog Konfirmasi Hapus */}
      <AlertDialog open={Boolean(holidayToDelete)} onOpenChange={(open) => !open && !busyDelete && setHolidayToDelete(null)}>
        <AlertDialogContent>
          {holidayToDelete && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Hapus Hari Libur Nasional</AlertDialogTitle>
                <AlertDialogDescription>
                  Apakah Anda yakin ingin menghapus <strong>{holidayToDelete.name}</strong> pada tanggal{' '}
                  <span className="font-mono font-semibold">{holidayToDelete.date}</span>? Perusahaan yang mengikuti
                  hari libur nasional akan terdampak.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busyDelete}>Batal</AlertDialogCancel>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busyDelete}
                  onClick={() => void confirmDeleteHoliday()}
                >
                  {busyDelete ? 'Menghapus...' : 'Ya, Hapus'}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
