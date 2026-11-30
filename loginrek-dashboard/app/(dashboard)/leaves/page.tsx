'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts';
import {
  FileCheck2,
  Check,
  X,
  Sparkles,
  Clock,
  CheckCircle2,
  XCircle,
  Image as ImageIcon,
} from 'lucide-react';
import { apiJson, getMediaUrl } from '@/lib/api';
import { getInitials, useAdmin } from '@/components/dashboard/AdminProvider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

type LeaveItem = {
  id: number;
  type: string;
  startDate: string;
  endDate: string;
  description: string;
  photoPath: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote?: string;
  user?: { fullName?: string; email?: string };
};

const LEAVE_TYPE_LABELS: Record<string, string> = {
  cuti: 'Cuti',
  sakit: 'Sakit',
  tidak_hadir: 'Tidak Hadir',
  terlambat: 'Terlambat',
  lainnya: 'Lainnya',
};

const chartConfig: ChartConfig = {
  jumlah: { label: 'Pengajuan', color: '#0E7C86' },
};

export default function LeavesPage() {
  const { activeCompanyId, activeMembership } = useAdmin();
  const [list, setList] = useState<LeaveItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [busy, setBusy] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<{
    item: LeaveItem;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [reviewNote, setReviewNote] = useState('');
  const [previewPhoto, setPreviewPhoto] = useState<{ url: string; title: string } | null>(null);

  const hasModule = activeMembership?.modules?.includes('leave') ?? false;

  const loadLeaves = useCallback(async () => {
    if (!activeCompanyId || !hasModule) return;
    try {
      const r = await apiJson<LeaveItem[]>(`/companies/${activeCompanyId}/leaves`);
      if (r.ok && Array.isArray(r.data)) setList(r.data);
      else if (!r.ok) toast.error(r.message || 'Gagal memuat daftar perizinan.');
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, hasModule]);

  useEffect(() => {
    void loadLeaves();
  }, [loadLeaves]);

  const counts = useMemo(() => {
    const pending = list.filter((i) => i.status === 'pending').length;
    const approved = list.filter((i) => i.status === 'approved').length;
    const rejected = list.filter((i) => i.status === 'rejected').length;
    return { total: list.length, pending, approved, rejected };
  }, [list]);

  const chartData = useMemo(() => {
    const map: Record<string, number> = {
      cuti: 0,
      sakit: 0,
      tidak_hadir: 0,
      terlambat: 0,
      lainnya: 0,
    };
    list.forEach((item) => {
      const k = item.type in map ? item.type : 'lainnya';
      map[k] += 1;
    });
    return Object.entries(map).map(([k, v]) => ({
      jenis: LEAVE_TYPE_LABELS[k] || k,
      jumlah: v,
    }));
  }, [list]);

  const filteredList = useMemo(() => {
    if (statusFilter === 'all') return list;
    return list.filter((i) => i.status === statusFilter);
  }, [list, statusFilter]);

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompanyId || !reviewTarget) return;
    setBusy(true);
    const r = await apiJson(`/companies/${activeCompanyId}/leaves/${reviewTarget.item.id}/review`, {
      method: 'POST',
      body: JSON.stringify({
        decision: reviewTarget.decision,
        note: reviewNote.trim(),
      }),
    });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal memproses perizinan.');
      return;
    }
    toast.success(
      `Pengajuan #${reviewTarget.item.id} (${reviewTarget.item.user?.fullName || 'Karyawan'}) telah ${
        reviewTarget.decision === 'approved' ? 'disetujui' : 'ditolak'
      }.`,
    );
    setReviewTarget(null);
    setReviewNote('');
    void loadLeaves();
  };

  const columns: DataTableColumnDef<LeaveItem>[] = useMemo(
    () => [
      {
        accessorFn: (row) => `${row.user?.fullName || ''} ${row.user?.email || ''}`,
        id: 'employee',
        header: 'Karyawan',
        cell: ({ row }) => {
          const item = row.original;
          const fullName = item.user?.fullName || 'Karyawan';
          return (
            <div className="flex items-center gap-2.5">
              <Avatar className="size-8">
                <AvatarFallback className="text-[11px]">{getInitials(fullName)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="font-semibold text-foreground truncate">{fullName}</div>
                {item.user?.email && (
                  <div className="text-[11px] text-muted-foreground truncate">{item.user.email}</div>
                )}
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'type',
        header: 'Jenis',
        cell: ({ row }) => (
          <Badge variant="secondary">
            {LEAVE_TYPE_LABELS[row.original.type] || row.original.type.replace('_', ' ')}
          </Badge>
        ),
      },
      {
        accessorKey: 'startDate',
        header: 'Rentang Tanggal',
        cell: ({ row }) => (
          <span className="tabular-nums whitespace-nowrap font-medium text-foreground">
            {row.original.startDate} s/d {row.original.endDate}
          </span>
        ),
      },
      {
        accessorKey: 'description',
        header: 'Keterangan & Bukti',
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          const photoUrl = getMediaUrl(item.photoPath);
          return (
            <div className="max-w-xs space-y-1">
              <div className="text-xs leading-relaxed text-foreground">{item.description || '—'}</div>
              {item.reviewNote && (
                <div className="text-[11px] text-muted-foreground">
                  Catatan HR: <span className="font-medium text-foreground">{item.reviewNote}</span>
                </div>
              )}
              {photoUrl && (
                <Button
                  type="button"
                  variant="soft"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={() =>
                    setPreviewPhoto({
                      url: photoUrl,
                      title: `Bukti ${LEAVE_TYPE_LABELS[item.type] || item.type} — ${item.user?.fullName || 'Karyawan'}`,
                    })
                  }
                >
                  <ImageIcon className="size-3" /> Lihat Bukti
                </Button>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const s = row.original.status;
          if (s === 'approved') return <Badge variant="success">Disetujui</Badge>;
          if (s === 'rejected') return <Badge variant="destructive">Ditolak</Badge>;
          return <Badge variant="warning">Menunggu</Badge>;
        },
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Aksi</div>,
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          if (item.status !== 'pending') {
            return <div className="text-right text-xs text-muted-foreground">Selesai</div>;
          }
          return (
            <div className="flex justify-end gap-1.5">
              <Button
                type="button"
                variant="success"
                size="sm"
                onClick={() => {
                  setReviewTarget({ item, decision: 'approved' });
                  setReviewNote('');
                }}
              >
                <Check className="size-3.5" /> Setujui
              </Button>
              <Button
                type="button"
                variant="destructiveSoft"
                size="sm"
                onClick={() => {
                  setReviewTarget({ item, decision: 'rejected' });
                  setReviewNote('');
                }}
              >
                <X className="size-3.5" /> Tolak
              </Button>
            </div>
          );
        },
      },
    ],
    [],
  );

  if (!activeCompanyId) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <CardContent className="py-12 space-y-3">
          <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-accent text-primary">
            <FileCheck2 className="size-6" />
          </div>
          <h1 className="text-base font-bold">Belum ada perusahaan aktif</h1>
          <p className="text-xs text-muted-foreground">
            Pilih perusahaan terlebih dahulu untuk melihat daftar perizinan karyawan.
          </p>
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
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Operasional HR</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Perizinan &amp; Cuti Karyawan</h1>
          <p className="text-sm text-muted-foreground">Kelola persetujuan cuti, sakit, dan izin karyawan.</p>
        </div>
        <Card className="max-w-2xl border-amber-200 bg-amber-50/60">
          <CardHeader className="flex-row items-center gap-3">
            <div className="flex size-10 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <Sparkles className="size-5" />
            </div>
            <div>
              <CardTitle>Modul Perizinan Khusus Paket StartUp</CardTitle>
              <CardDescription className="text-amber-900">
                Perusahaan Anda memakai paket <strong>{activeMembership?.planName}</strong>.
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm leading-relaxed text-amber-950/90">
              Upgrade ke paket <strong>StartUp</strong> di menu Paket &amp; Tagihan untuk mengaktifkan pengajuan cuti,
              sakit, unggah surat dokter, dan persetujuan HR.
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
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Operasional HR</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Perizinan &amp; Cuti Karyawan</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Tinjau bukti foto, setujui, atau tolak pengajuan cuti, sakit, dan izin karyawan dari aplikasi mobile.
          </p>
        </div>
        <Badge variant="default" className="px-3 py-1 text-xs tabular-nums">
          Total: {counts.total} pengajuan
        </Badge>
      </div>

      {/* Bento Analytics Row (5 : 7) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:col-span-5 lg:grid-cols-1">
          <Card className="p-4 flex-row items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-muted-foreground">Menunggu Persetujuan</div>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-amber-600">{counts.pending}</div>
            </div>
            <div className="flex size-10 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
              <Clock className="size-5" />
            </div>
          </Card>
          <Card className="p-4 flex-row items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-muted-foreground">Disetujui</div>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-emerald-600">{counts.approved}</div>
            </div>
            <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="size-5" />
            </div>
          </Card>
          <Card className="p-4 flex-row items-center justify-between">
            <div>
              <div className="text-xs font-semibold text-muted-foreground">Ditolak</div>
              <div className="mt-1 text-2xl font-extrabold tabular-nums text-red-600">{counts.rejected}</div>
            </div>
            <div className="flex size-10 items-center justify-center rounded-xl bg-red-50 text-red-600">
              <XCircle className="size-5" />
            </div>
          </Card>
        </div>

        <Card className="lg:col-span-7">
          <CardHeader className="pb-2">
            <CardTitle>Distribusi Jenis Perizinan</CardTitle>
            <CardDescription>Rekap jumlah pengajuan berdasarkan kategori</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={chartConfig} className="h-[195px]">
              <BarChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="jenis" tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="jumlah" fill="#0E7C86" radius={[6, 6, 0, 0]} maxBarSize={42} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      {/* Filter Tabs + DataTable */}
      <DataTable
        columns={columns}
        data={filteredList}
        loading={loading}
        skeletonRows={4}
        searchPlaceholder="Cari nama karyawan atau keterangan..."
        emptyTitle="Belum ada pengajuan izin"
        emptyDescription="Pengajuan cuti, sakit, atau izin yang dikirim karyawan dari aplikasi mobile akan tampil di sini."
        emptyIcon={<FileCheck2 className="size-5" />}
        toolbarLeft={
          <Tabs
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as typeof statusFilter)}
            className="gap-0"
          >
            <TabsList>
              <TabsTrigger value="all">Semua ({counts.total})</TabsTrigger>
              <TabsTrigger value="pending">
                Menunggu
                {counts.pending > 0 && (
                  <span className="ml-1 rounded-full bg-amber-100 px-1.5 py-0.2 text-[10px] font-bold text-amber-800">
                    {counts.pending}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger value="approved">Disetujui</TabsTrigger>
              <TabsTrigger value="rejected">Ditolak</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />

      {/* Modal Tinjauan Perizinan */}
      <Dialog open={Boolean(reviewTarget)} onOpenChange={(open) => !open && !busy && setReviewTarget(null)}>
        <DialogContent>
          {reviewTarget && (
            <form onSubmit={submitReview} className="space-y-4">
              <DialogHeader>
                <DialogTitle>
                  {reviewTarget.decision === 'approved' ? 'Setujui Pengajuan Izin' : 'Tolak Pengajuan Izin'}
                </DialogTitle>
                <DialogDescription>
                  <strong>{reviewTarget.item.user?.fullName || 'Karyawan'}</strong> mengajukan{' '}
                  <strong>{LEAVE_TYPE_LABELS[reviewTarget.item.type] || reviewTarget.item.type}</strong> untuk{' '}
                  <span className="tabular-nums">
                    {reviewTarget.item.startDate} s/d {reviewTarget.item.endDate}
                  </span>
                  .
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-2">
                <Label htmlFor="leave-review-note">Catatan HR (Opsional)</Label>
                <Textarea
                  id="leave-review-note"
                  rows={3}
                  placeholder="Tambahkan alasan atau catatan singkat untuk karyawan..."
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setReviewTarget(null)}
                  disabled={busy}
                >
                  Batal
                </Button>
                <Button
                  type="submit"
                  variant={reviewTarget.decision === 'approved' ? 'success' : 'destructive'}
                  disabled={busy}
                >
                  {busy
                    ? 'Memproses...'
                    : reviewTarget.decision === 'approved'
                      ? 'Ya, Setujui'
                      : 'Ya, Tolak'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Lightbox Bukti Foto */}
      <Dialog open={Boolean(previewPhoto)} onOpenChange={(open) => !open && setPreviewPhoto(null)}>
        <DialogContent className="max-w-xl">
          {previewPhoto && (
            <>
              <DialogHeader>
                <DialogTitle>{previewPhoto.title}</DialogTitle>
                <DialogDescription>Lampiran foto bukti yang dikirim melalui aplikasi mobile.</DialogDescription>
              </DialogHeader>
              <div className="overflow-hidden rounded-xl border border-border bg-surface-subtle">
                <img
                  src={previewPhoto.url}
                  alt={previewPhoto.title}
                  className="max-h-[65vh] w-full object-contain"
                />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
