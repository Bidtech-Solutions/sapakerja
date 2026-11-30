'use client';

import React, { useState, useMemo, useEffect, useCallback, type SetStateAction } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Cell, Pie, PieChart } from 'recharts';
import {
  Users,
  Check,
  Clock,
  Hourglass,
  Calendar as CalendarIcon,
  Eye,
  ChevronDown,
  X,
  Megaphone,
  FileCheck2,
  Trash2,
  Plus,
  ArrowRight,
} from 'lucide-react';
import { apiJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { AttendanceRecord, AttendanceView, Employee } from '@/lib/types';
import { buildRecordsForDate, getInitials, useAdmin } from '@/components/dashboard/AdminProvider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from '@/components/ui/chart';

const INDO_DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const INDO_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function isSameDay(d1: Date, d2: Date) {
  if (!d1 || !d2) return false;
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

function getDaysAgo(days: number) {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d;
}

function toIsoDateString(d: Date) {
  if (!d || !(d instanceof Date) || isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatIndonesianDateLabel(date: Date) {
  if (!date || !(date instanceof Date) || isNaN(date.getTime())) return '';
  const today = new Date();
  const yesterday = getDaysAgo(1);
  const formatted = `${INDO_DAYS[date.getDay()]}, ${date.getDate()} ${INDO_MONTHS_SHORT[date.getMonth()]} ${date.getFullYear()}`;
  if (isSameDay(date, today)) return `Hari Ini — ${formatted}`;
  if (isSameDay(date, yesterday)) return `Kemarin — ${formatted}`;
  return formatted;
}

const donutChartConfig: ChartConfig = {
  ontime: { label: 'Tepat Waktu', color: '#16A34A' },
  late: { label: 'Terlambat', color: '#D97706' },
  absent: { label: 'Belum Hadir', color: '#DC2626' },
};

function AttendancePage({
  attendanceData = [],
  employeesData = [],
}: {
  attendanceData?: AttendanceRecord[];
  employeesData?: Employee[];
}) {
  const router = useRouter();
  const { attendanceView, setAttendanceView, dataReady } = useAdmin();
  const { selectedDate, statusFilter } = attendanceView;
  const [dateOpen, setDateOpen] = useState(false);

  const field =
    <K extends keyof AttendanceView>(key: K) =>
    (value: SetStateAction<AttendanceView[K]>) =>
      setAttendanceView((prev) => ({
        ...prev,
        [key]: typeof value === 'function' ? (value as (p: AttendanceView[K]) => AttendanceView[K])(prev[key]) : value,
      }));
  const setSelectedDate = field('selectedDate');
  const setViewMonth = field('viewMonth');
  const setViewYear = field('viewYear');
  const setStatusFilter = field('statusFilter');
  const setCurrentPage = field('currentPage');

  const handleSelectDate = (newDate: Date | undefined) => {
    if (!newDate) return;
    setSelectedDate(newDate);
    setViewMonth(newDate.getMonth());
    setViewYear(newDate.getFullYear());
    setDateOpen(false);
    setCurrentPage(1);
  };

  const selectedDateIso = toIsoDateString(selectedDate);
  const recordsForDate = useMemo(
    () => buildRecordsForDate(attendanceData, employeesData, selectedDateIso),
    [attendanceData, employeesData, selectedDateIso],
  );

  const filteredRecords = useMemo(() => {
    if (statusFilter === 'Semua') return recordsForDate;
    return recordsForDate.filter((item) => item.status === statusFilter);
  }, [recordsForDate, statusFilter]);

  const totalEmployees = recordsForDate.length;
  const tepatWaktu = recordsForDate.filter((i) => i.status === 'Tepat Waktu').length;
  const terlambat = recordsForDate.filter((i) => i.status === 'Terlambat').length;
  const belumHadir = recordsForDate.filter((i) => i.status === 'Belum Hadir').length;
  const totalHadir = tepatWaktu + terlambat;
  const hadirPct = totalEmployees > 0 ? Math.round((totalHadir / totalEmployees) * 100) : 0;
  const ontimePct = totalEmployees > 0 ? Math.round((tepatWaktu / totalEmployees) * 100) : 0;
  const latePct = totalEmployees > 0 ? Math.round((terlambat / totalEmployees) * 100) : 0;
  const absentPct = totalEmployees > 0 ? Math.round((belumHadir / totalEmployees) * 100) : 0;

  const donutData = useMemo(
    () =>
      [
        { key: 'ontime', status: 'Tepat Waktu', name: 'Tepat Waktu', value: tepatWaktu, fill: '#16A34A' },
        { key: 'late', status: 'Terlambat', name: 'Terlambat', value: terlambat, fill: '#D97706' },
        { key: 'absent', status: 'Belum Hadir', name: 'Belum Hadir', value: belumHadir, fill: '#DC2626' },
      ].filter((d) => d.value > 0),
    [tepatWaktu, terlambat, belumHadir],
  );

  const columns: DataTableColumnDef<AttendanceRecord>[] = useMemo(
    () => [
      {
        accessorFn: (row) => `${row.name} ${row.role || ''} ${row.department || ''}`,
        id: 'name',
        header: 'Karyawan',
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="flex items-center gap-2.5">
              <Avatar className="size-8">
                <AvatarImage src={item.avatar || '/images/default-avatar.webp'} alt={item.name} />
                <AvatarFallback className="text-[11px]">{getInitials(item.name)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="font-semibold text-foreground truncate">{item.name}</div>
                <div className="text-[11px] text-muted-foreground truncate">
                  {item.department || 'Tim'} · {item.role || 'Karyawan'}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'type',
        header: 'Tipe',
        cell: ({ row }) => {
          const t = row.original.type || 'Karyawan';
          const v = t === 'Magang' ? 'info' : t === 'PKL' ? 'warning' : 'secondary';
          return <Badge variant={v}>{t}</Badge>;
        },
      },
      {
        accessorKey: 'checkInTime',
        header: 'Jam Masuk',
        cell: ({ row }) => {
          const item = row.original;
          const hasTime = Boolean(item.checkInTime && item.checkInTime !== '—');
          return (
            <div className="tabular-nums">
              <span className={cn('font-bold', hasTime ? 'text-foreground' : 'text-muted-foreground')}>
                {hasTime ? `${item.checkInTime} ${item.timezone || 'WIB'}` : '—'}
              </span>
              {item.lateMinutes ? (
                <div className="text-[11px] font-medium text-amber-700">+{item.lateMinutes} menit</div>
              ) : null}
            </div>
          );
        },
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => {
          const s = row.original.status;
          if (s === 'Tepat Waktu') {
            return (
              <Badge variant="success">
                <Check className="size-3" /> Tepat Waktu
              </Badge>
            );
          }
          if (s === 'Terlambat') {
            return (
              <Badge variant="warning">
                <Clock className="size-3" /> Terlambat
              </Badge>
            );
          }
          return (
            <Badge variant="destructive">
              <X className="size-3" /> Belum Hadir
            </Badge>
          );
        },
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Aksi</div>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => router.push(`/attendance/${row.original.id}`)}
            >
              <Eye className="size-3.5" /> Detail
            </Button>
          </div>
        ),
      },
    ],
    [router],
  );

  return (
    <div className="space-y-6">
      {/* Page Hero + Date Picker Popover */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Operasional Harian</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Presensi Harian Karyawan</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Pantau kedatangan real-time, rasio ketepatan waktu, serta validasi swafoto &amp; GPS harian.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Popover open={dateOpen} onOpenChange={setDateOpen}>
            <PopoverTrigger asChild>
              <Button type="button" variant="outline" className="gap-2 bg-card shadow-2xs">
                <CalendarIcon className="size-4 text-primary" />
                <span className="tabular-nums">{formatIndonesianDateLabel(selectedDate)}</span>
                <ChevronDown className="size-3.5 text-muted-foreground" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-auto p-3 space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={isSameDay(selectedDate, new Date()) ? 'default' : 'outline'}
                  className="h-7 text-[11px]"
                  onClick={() => handleSelectDate(new Date())}
                >
                  Hari Ini
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={isSameDay(selectedDate, getDaysAgo(1)) ? 'default' : 'outline'}
                  className="h-7 text-[11px]"
                  onClick={() => handleSelectDate(getDaysAgo(1))}
                >
                  Kemarin
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={isSameDay(selectedDate, getDaysAgo(7)) ? 'default' : 'outline'}
                  className="h-7 text-[11px]"
                  onClick={() => handleSelectDate(getDaysAgo(7))}
                >
                  7 Hari Lalu
                </Button>
              </div>
              <Calendar
                mode="single"
                selected={selectedDate}
                onSelect={handleSelectDate}
                defaultMonth={selectedDate}
              />
            </PopoverContent>
          </Popover>

          <Button asChild>
            <Link href="/schedule">Jadwal &amp; Ekspor</Link>
          </Button>
        </div>
      </div>

      {/* Row 1: 12-Col Bento Analytics Grid (7 : 5) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left: 2x2 Metric Tiles */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:col-span-7">
          <Card className="p-5 flex flex-col justify-between transition-all hover:border-primary/40 hover:shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">Total Hadir</span>
              <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-primary">
                <Users className="size-4" />
              </div>
            </div>
            <div className="my-2 flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold tabular-nums text-foreground">{totalHadir}</span>
              <span className="text-xs font-medium text-muted-foreground">/ {totalEmployees} staf</span>
            </div>
            <Progress value={hadirPct} className="h-1.5" />
          </Card>

          <Card className="p-5 flex flex-col justify-between transition-all hover:border-emerald-300 hover:shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">Tepat Waktu</span>
              <Badge variant="success" className="tabular-nums">{ontimePct}%</Badge>
            </div>
            <div className="my-2 flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold tabular-nums text-emerald-600">{tepatWaktu}</span>
              <span className="text-xs font-medium text-muted-foreground">karyawan</span>
            </div>
            <Progress value={ontimePct} className="h-1.5" indicatorClassName="bg-emerald-600" />
          </Card>

          <Card className="p-5 flex flex-col justify-between transition-all hover:border-amber-300 hover:shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">Terlambat</span>
              <Badge variant="warning" className="tabular-nums">{latePct}%</Badge>
            </div>
            <div className="my-2 flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold tabular-nums text-amber-600">{terlambat}</span>
              <span className="text-xs font-medium text-muted-foreground">karyawan</span>
            </div>
            <Progress value={latePct} className="h-1.5" indicatorClassName="bg-amber-500" />
          </Card>

          <Card className="p-5 flex flex-col justify-between transition-all hover:border-red-300 hover:shadow-md">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">Belum Hadir / Izin</span>
              <Badge variant="destructive" className="tabular-nums">{absentPct}%</Badge>
            </div>
            <div className="my-2 flex items-baseline gap-1.5">
              <span className="text-3xl font-extrabold tabular-nums text-red-600">{belumHadir}</span>
              <span className="text-xs font-medium text-muted-foreground">karyawan</span>
            </div>
            <Progress value={absentPct} className="h-1.5" indicatorClassName="bg-red-500" />
          </Card>
        </div>

        {/* Right: Recharts Donut Chart */}
        <Card className="lg:col-span-5 flex flex-col justify-between">
          <CardHeader className="pb-2 flex-row items-center justify-between">
            <div>
              <CardTitle>Rasio Kehadiran</CardTitle>
              <CardDescription>Klik status di samping untuk memfilter tabel</CardDescription>
            </div>
            <Badge variant="default" className="tabular-nums">{hadirPct}% Hadir</Badge>
          </CardHeader>
          <CardContent className="flex flex-col sm:flex-row items-center gap-4 pt-2">
            <div className="relative h-[160px] w-[160px] shrink-0">
              {donutData.length > 0 ? (
                <ChartContainer config={donutChartConfig} className="h-full w-full">
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={48}
                      outerRadius={70}
                      paddingAngle={2}
                      strokeWidth={0}
                      onClick={(entry) => {
                        const rec = entry as unknown as { status?: string; payload?: { status?: string } };
                        const st = rec?.status || rec?.payload?.status;
                        if (st) setStatusFilter(statusFilter === st ? 'Semua' : st);
                      }}
                      className="cursor-pointer"
                    >
                      {donutData.map((entry) => (
                        <Cell key={entry.key} fill={entry.fill} />
                      ))}
                    </Pie>
                    <ChartTooltip content={<ChartTooltipContent hideLabel />} />
                  </PieChart>
                </ChartContainer>
              ) : (
                <div className="flex size-full items-center justify-center rounded-full border-8 border-muted text-xs font-semibold text-muted-foreground">
                  0 data
                </div>
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-2xl font-extrabold tabular-nums text-foreground">{hadirPct}%</span>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Hadir</span>
              </div>
            </div>

            <div className="w-full flex-1 space-y-2">
              {[
                { label: 'Tepat Waktu', value: tepatWaktu, color: '#16A34A' },
                { label: 'Terlambat', value: terlambat, color: '#D97706' },
                { label: 'Belum Hadir', value: belumHadir, color: '#DC2626' },
              ].map((row) => {
                const active = statusFilter === row.label;
                return (
                  <button
                    key={row.label}
                    type="button"
                    onClick={() => setStatusFilter(active ? 'Semua' : row.label)}
                    className={cn(
                      'flex w-full items-center justify-between rounded-lg border px-3 py-2 text-xs transition-colors',
                      active
                        ? 'border-primary bg-accent/60 font-bold text-accent-foreground'
                        : 'border-transparent bg-surface-subtle text-foreground hover:bg-surface-subtle',
                    )}
                  >
                    <span className="flex items-center gap-2">
                      <span className="size-2.5 rounded-full" style={{ backgroundColor: row.color }} />
                      {row.label}
                    </span>
                    <strong className="tabular-nums">{row.value}</strong>
                  </button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Row 2: Sortable Attendance DataTable */}
      <DataTable
        columns={columns}
        data={filteredRecords}
        loading={!dataReady}
        skeletonRows={5}
        pageSize={8}
        searchPlaceholder="Cari nama, divisi, atau jabatan..."
        emptyTitle="Belum ada catatan presensi pada tanggal ini"
        emptyDescription="Data kehadiran akan muncul otomatis setelah karyawan melakukan absen masuk di aplikasi mobile."
        emptyIcon={<Hourglass className="size-5" />}
        toolbarLeft={
          <Tabs value={statusFilter} onValueChange={setStatusFilter} className="gap-0">
            <TabsList>
              <TabsTrigger value="Semua">Semua ({totalEmployees})</TabsTrigger>
              <TabsTrigger value="Tepat Waktu">Tepat Waktu ({tepatWaktu})</TabsTrigger>
              <TabsTrigger value="Terlambat">Terlambat ({terlambat})</TabsTrigger>
              <TabsTrigger value="Belum Hadir">Belum Hadir ({belumHadir})</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />
    </div>
  );
}

function CompanyOverviewWidgets() {
  const { activeCompanyId, activeMembership } = useAdmin();
  const [announcements, setAnnouncements] = useState<
    { id: number; title: string; body: string; createdByName: string; createdAt: string }[]
  >([]);
  const [pendingLeaves, setPendingLeaves] = useState<
    { id: number; type: string; startDate: string; endDate: string; user?: { fullName?: string } }[]
  >([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);

  const isStartUp =
    activeMembership?.planCode === 'startup' ||
    Boolean(activeMembership?.modules?.includes('leave'));

  const loadWidgets = useCallback(async () => {
    if (!activeCompanyId) return;
    const annRes = await apiJson<
      { id: number; title: string; body: string; createdByName: string; createdAt: string }[]
    >(`/companies/${activeCompanyId}/announcements`);
    if (annRes.ok && Array.isArray(annRes.data)) setAnnouncements(annRes.data);

    if (isStartUp) {
      const lvRes = await apiJson<
        { id: number; type: string; startDate: string; endDate: string; user?: { fullName?: string } }[]
      >(`/companies/${activeCompanyId}/leaves?status=pending`);
      if (lvRes.ok && Array.isArray(lvRes.data)) setPendingLeaves(lvRes.data);
    } else {
      setPendingLeaves([]);
    }
  }, [activeCompanyId, isStartUp]);

  useEffect(() => {
    void loadWidgets();
  }, [loadWidgets]);

  if (!activeCompanyId) return null;

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !body.trim()) return;
    setSaving(true);
    const res = await apiJson(`/companies/${activeCompanyId}/announcements`, {
      method: 'POST',
      body: JSON.stringify({ title: title.trim(), body: body.trim() }),
    });
    setSaving(false);
    if (res.ok) {
      setTitle('');
      setBody('');
      setShowForm(false);
      toast.success('Pengumuman diterbitkan ke Beranda mobile karyawan.');
      void loadWidgets();
    } else {
      toast.error(res.message || 'Gagal menerbitkan pengumuman.');
    }
  };

  const handleDeleteAnnouncement = async (id: number) => {
    const res = await apiJson(`/companies/${activeCompanyId}/announcements/${id}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success('Pengumuman dihapus.');
      void loadWidgets();
    }
  };

  return (
    <div className={cn('grid grid-cols-1 gap-5', isStartUp && 'lg:grid-cols-2')}>
      {/* Panel Pengumuman Perusahaan */}
      <Card>
        <CardHeader className="border-b border-border/70 flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
              <Megaphone className="size-4" />
            </div>
            <div>
              <CardTitle>Pengumuman Perusahaan</CardTitle>
              <CardDescription>Tampil otomatis di Beranda aplikasi mobile karyawan</CardDescription>
            </div>
          </div>
          <Button type="button" variant="soft" size="sm" onClick={() => setShowForm((v) => !v)}>
            {showForm ? 'Tutup' : (
              <>
                <Plus className="size-3.5" /> Buat
              </>
            )}
          </Button>
        </CardHeader>
        <CardContent className="pt-4 space-y-3">
          {showForm && (
            <form onSubmit={handleCreateAnnouncement} className="rounded-xl border border-border bg-surface-subtle p-3.5 space-y-2.5">
              <div className="space-y-1">
                <Label htmlFor="ann-title">Judul Pengumuman</Label>
                <Input
                  id="ann-title"
                  placeholder="Mis. Jadwal Libur Bersama"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ann-body">Isi Pengumuman</Label>
                <Textarea
                  id="ann-body"
                  rows={2}
                  placeholder="Tulis pengumuman singkat untuk seluruh karyawan..."
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? 'Menyimpan...' : 'Terbitkan Pengumuman'}
              </Button>
            </form>
          )}

          {announcements.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted-foreground">
              Belum ada pengumuman aktif. Buat pengumuman singkat untuk dibagikan ke seluruh karyawan.
            </div>
          ) : (
            <div className="space-y-2">
              {announcements.slice(0, 3).map((a) => (
                <div
                  key={a.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-foreground">{a.title}</div>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{a.body}</p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="iconSm"
                    className="text-destructive hover:bg-red-50 hover:text-destructive shrink-0"
                    onClick={() => void handleDeleteAnnouncement(a.id)}
                    aria-label={`Hapus pengumuman ${a.title}`}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Widget Pengajuan Izin Menunggu (StartUp) */}
      {isStartUp && (
        <Card>
          <CardHeader className="border-b border-border/70 flex-row items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <FileCheck2 className="size-4" />
              </div>
              <div>
                <CardTitle>Pengajuan Izin Menunggu</CardTitle>
                <CardDescription>
                  <strong className="tabular-nums text-foreground">{pendingLeaves.length}</strong> pengajuan perlu ditinjau
                </CardDescription>
              </div>
            </div>
            <Button variant="outline" size="sm" asChild>
              <Link href="/leaves">
                Kelola Semua <ArrowRight className="size-3.5" />
              </Link>
            </Button>
          </CardHeader>
          <CardContent className="pt-4">
            {pendingLeaves.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                Semua pengajuan sudah diproses. Tidak ada izin yang menunggu persetujuan saat ini.
              </div>
            ) : (
              <div className="space-y-2">
                {pendingLeaves.slice(0, 4).map((lv) => (
                  <div
                    key={lv.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-amber-200/80 bg-amber-50/40 px-3.5 py-2.5"
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-foreground">
                          {lv.user?.fullName || 'Karyawan'}
                        </span>
                        <Badge variant="warning">{lv.type.replace('_', ' ')}</Badge>
                      </div>
                      <div className="mt-1 text-[11px] font-medium tabular-nums text-amber-900">
                        {lv.startDate} s/d {lv.endDate}
                      </div>
                    </div>
                    <Button variant="outline" size="sm" asChild>
                      <Link href="/leaves">Tinjau</Link>
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function Page() {
  const { attendanceData, employeesData } = useAdmin();
  return (
    <div className="space-y-6">
      <AttendancePage attendanceData={attendanceData} employeesData={employeesData} />
      <CompanyOverviewWidgets />
    </div>
  );
}
