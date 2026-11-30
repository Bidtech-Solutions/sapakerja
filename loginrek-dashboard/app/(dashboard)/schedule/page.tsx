'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import {
  CalendarDays,
  Download,
  Save,
  Eye,
  ChevronLeft,
  ChevronRight,
  Clock,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch, apiJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import { useAdmin } from '@/components/dashboard/AdminProvider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

type ResolvedDay = {
  date: string;
  isWorkday: boolean;
  isNationalHoliday: boolean;
  holidayName?: string;
  clockIn: string;
  clockOut: string;
  crossesMidnight: boolean;
  source: string;
};

const WEEKDAYS = [
  { id: 1, label: 'Sen' },
  { id: 2, label: 'Sel' },
  { id: 3, label: 'Rab' },
  { id: 4, label: 'Kam' },
  { id: 5, label: 'Jum' },
  { id: 6, label: 'Sab' },
  { id: 0, label: 'Min' },
];

const SHIFT_PRESETS = [
  { label: 'Reguler 08–17', inTime: '08:00', outTime: '17:00' },
  { label: 'Kantor 09–18', inTime: '09:00', outTime: '18:00' },
  { label: 'Malam 22–06', inTime: '22:00', outTime: '06:00' },
];

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export default function SchedulePage() {
  const { activeCompanyId, activeMembership } = useAdmin();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [days, setDays] = useState<ResolvedDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState('');
  const [clockIn, setClockIn] = useState('08:00');
  const [clockOut, setClockOut] = useState('17:00');
  const [workDays, setWorkDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [followHolidays, setFollowHolidays] = useState(true);
  const [previewInfo, setPreviewInfo] = useState<{
    overwrittenManualDays: number;
    affectedAttendanceCount: number;
  } | null>(null);

  const loadCalendar = useCallback(async () => {
    if (!activeCompanyId) return;
    try {
      const r = await apiJson<ResolvedDay[]>(`/companies/${activeCompanyId}/schedule?month=${month}`);
      if (r.ok && Array.isArray(r.data)) setDays(r.data);
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId, month]);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar]);

  const leadingEmptyCount = useMemo(() => {
    if (days.length === 0) return 0;
    const [y, m, d] = days[0].date.split('-').map(Number);
    if (!y || !m || !d) return 0;
    const wd = new Date(y, m - 1, d).getDay();
    return wd === 0 ? 6 : wd - 1;
  }, [days]);

  const summary = useMemo(() => {
    const work = days.filter((d) => d.isWorkday).length;
    const off = days.length - work;
    return { work, off };
  }, [days]);

  const toggleDay = (wd: number) => {
    setWorkDays((prev) => (prev.includes(wd) ? prev.filter((x) => x !== wd) : [...prev, wd]));
  };

  const submitBulk = async (dryRun: boolean) => {
    if (!activeCompanyId) return;
    setSaving(true);
    const r = await apiJson<{
      overwrittenManualDays?: number;
      affectedAttendanceCount?: number;
      recalculatedAttendances?: number;
    }>(`/companies/${activeCompanyId}/schedule/bulk`, {
      method: 'POST',
      body: JSON.stringify({
        startDate,
        endDate: endDate.trim() || null,
        clockIn,
        clockOut,
        workDays,
        followNationalHolidays: followHolidays,
        dryRun,
      }),
    });
    setSaving(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal mengatur jadwal.');
      return;
    }
    if (dryRun) {
      setPreviewInfo({
        overwrittenManualDays: r.data?.overwrittenManualDays ?? 0,
        affectedAttendanceCount: r.data?.affectedAttendanceCount ?? 0,
      });
      toast.info('Pratinjau dampak jadwal siap diperiksa.');
    } else {
      setPreviewInfo(null);
      toast.success(`Jadwal diperbarui (${r.data?.recalculatedAttendances ?? 0} absensi dihitung ulang).`);
      void loadCalendar();
    }
  };

  const handleToggleOneDay = async (d: ResolvedDay) => {
    if (!activeCompanyId) return;
    const r = await apiJson(`/companies/${activeCompanyId}/schedule/day/${d.date}`, {
      method: 'PUT',
      body: JSON.stringify({
        isWorkday: !d.isWorkday,
        clockIn: d.clockIn || '08:00',
        clockOut: d.clockOut || '17:00',
      }),
    });
    if (r.ok) {
      toast.success(`Tanggal ${d.date} diubah menjadi ${!d.isWorkday ? 'Hari Kerja' : 'Hari Libur'}.`);
      void loadCalendar();
    } else {
      toast.error(r.message || 'Gagal memperbarui jadwal tanggal.');
    }
  };

  const handleExport = async (kind: 'excel' | 'pdf') => {
    if (!activeCompanyId) return;
    const path =
      kind === 'excel'
        ? `/companies/${activeCompanyId}/attendances/export?month=${month}`
        : `/companies/${activeCompanyId}/attendances/export/pdf?month=${month}`;
    const res = await apiFetch(path);
    if (!res.ok) {
      toast.error(`Gagal mengunduh file ${kind === 'excel' ? 'Excel' : 'PDF'}.`);
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rekap-absensi-${activeMembership?.companySlug || 'company'}-${month}.${kind === 'excel' ? 'xlsx' : 'pdf'}`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Rekap ${kind === 'excel' ? 'Excel' : 'PDF'} periode ${month} berhasil diunduh.`);
  };

  if (!activeCompanyId) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <CardContent className="py-12 space-y-3">
          <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-accent text-primary">
            <CalendarDays className="size-6" />
          </div>
          <h1 className="text-base font-bold">Belum ada perusahaan aktif</h1>
          <p className="text-xs text-muted-foreground">Pilih perusahaan di Workspace untuk mengatur jadwal kerja.</p>
          <Button asChild>
            <Link href="/workspace">Pilih Perusahaan</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + Month Navigator + Exports */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Operasional HR</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Jadwal Kerja &amp; Ekspor Rekap</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Klik tanggal di kalender untuk toggle Hari Kerja/Libur, atau atur pola jam kerja massal di kiri.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center rounded-lg border border-border bg-card p-0.5 shadow-2xs">
            <Button
              type="button"
              variant="ghost"
              size="iconSm"
              aria-label="Bulan sebelumnya"
              onClick={() => {
                setLoading(true);
                setMonth((m) => shiftMonth(m, -1));
              }}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Input
              type="month"
              className="h-8 w-[148px] border-0 bg-transparent shadow-none text-xs font-bold tabular-nums focus-visible:ring-0"
              value={month}
              onChange={(e) => {
                setLoading(true);
                setMonth(e.target.value);
              }}
              aria-label="Pilih bulan kalender"
            />
            <Button
              type="button"
              variant="ghost"
              size="iconSm"
              aria-label="Bulan berikutnya"
              onClick={() => {
                setLoading(true);
                setMonth((m) => shiftMonth(m, 1));
              }}
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
          <Button type="button" onClick={() => void handleExport('excel')}>
            <Download className="size-4" /> Excel
          </Button>
          <Button type="button" variant="outline" onClick={() => void handleExport('pdf')}>
            <Download className="size-4" /> PDF
          </Button>
        </div>
      </div>

      {/* Asymmetric 4 : 8 Split Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* Left: Sticky Bulk Schedule Builder */}
        <Card className="lg:col-span-4 lg:sticky lg:top-20">
          <CardHeader className="border-b border-border/70">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
                <Clock className="size-4" />
              </div>
              <div>
                <CardTitle>Atur Jadwal Massal</CardTitle>
                <CardDescription>Terapkan jam masuk/pulang ke rentang tanggal</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-5 space-y-4">
            {/* Shift Quick Presets */}
            <div className="space-y-1.5">
              <Label>Preset Cepat Shift</Label>
              <div className="flex flex-wrap gap-1.5">
                {SHIFT_PRESETS.map((p) => {
                  const active = clockIn === p.inTime && clockOut === p.outTime;
                  return (
                    <Button
                      key={p.label}
                      type="button"
                      variant={active ? 'soft' : 'outline'}
                      size="sm"
                      className="h-7 px-2.5 text-[11px]"
                      onClick={() => {
                        setClockIn(p.inTime);
                        setClockOut(p.outTime);
                      }}
                    >
                      {p.label}
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="sched-start">Tanggal Mulai</Label>
                <Input
                  id="sched-start"
                  type="date"
                  className="tabular-nums text-xs"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sched-end">Sampai (Opsional)</Label>
                <Input
                  id="sched-end"
                  type="date"
                  className="tabular-nums text-xs"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sched-in">Jam Masuk</Label>
                <Input
                  id="sched-in"
                  type="time"
                  className="tabular-nums"
                  value={clockIn}
                  onChange={(e) => setClockIn(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sched-out">Jam Pulang</Label>
                <Input
                  id="sched-out"
                  type="time"
                  className="tabular-nums"
                  value={clockOut}
                  onChange={(e) => setClockOut(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Hari Kerja Aktif</Label>
              <div className="grid grid-cols-7 gap-1.5">
                {WEEKDAYS.map((w) => {
                  const active = workDays.includes(w.id);
                  return (
                    <button
                      key={w.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleDay(w.id)}
                      className={cn(
                        'h-9 rounded-lg border text-xs font-bold transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                        active
                          ? 'border-primary bg-primary text-primary-foreground shadow-2xs'
                          : 'border-border bg-card text-muted-foreground hover:bg-surface-subtle',
                      )}
                    >
                      {w.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5">
              <Label htmlFor="sched-holidays" className="cursor-pointer text-xs font-medium leading-snug">
                Ikuti Hari Libur Nasional (SKB 3 Menteri)
              </Label>
              <Switch
                id="sched-holidays"
                checked={followHolidays}
                onCheckedChange={setFollowHolidays}
              />
            </div>

            {previewInfo && (
              <Alert variant="warning">
                <AlertTriangle />
                <div>
                  <AlertTitle>Pratinjau Dampak</AlertTitle>
                  <AlertDescription>
                    <strong>{previewInfo.overwrittenManualDays}</strong> perubahan manual akan ditimpa dan{' '}
                    <strong>{previewInfo.affectedAttendanceCount}</strong> absensi masa lalu dihitung ulang.
                  </AlertDescription>
                </div>
              </Alert>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                type="button"
                variant="soft"
                className="flex-1"
                disabled={saving}
                onClick={() => void submitBulk(true)}
              >
                <Eye className="size-4" /> Cek Dampak
              </Button>
              <Button
                type="button"
                className="flex-1"
                disabled={saving}
                onClick={() => void submitBulk(false)}
              >
                <Save className="size-4" /> {saving ? 'Menyimpan...' : 'Terapkan'}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Right: 7-Column Interactive Calendar Matrix */}
        <Card className="lg:col-span-8">
          <CardHeader className="border-b border-border/70 flex-row flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Kalender Kerja — {month}</CardTitle>
              <CardDescription>
                {summary.work} hari kerja · {summary.off} hari libur — klik tanggal untuk mengubah status
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <Badge variant="default">Hari Kerja</Badge>
              <Badge variant="destructive">Libur</Badge>
            </div>
          </CardHeader>
          <CardContent className="pt-5">
            {loading ? (
              <div className="grid grid-cols-7 gap-2" aria-label="Memuat kalender kerja">
                {Array.from({ length: 28 }).map((_, i) => (
                  <Skeleton key={`sk-cal-${i}`} className="h-[74px] rounded-xl" />
                ))}
              </div>
            ) : days.length === 0 ? (
              <div className="py-14 text-center space-y-1.5">
                <div className="text-sm font-bold text-foreground">Belum ada jadwal bulan ini</div>
                <p className="text-xs text-muted-foreground">
                  Pilih bulan lain atau gunakan panel Atur Jadwal Massal di sebelah kiri.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
                {WEEKDAYS.map((w) => (
                  <div
                    key={`h-${w.id}`}
                    className="pb-1.5 text-center text-[11px] font-bold uppercase tracking-wider text-muted-foreground"
                  >
                    {w.label}
                  </div>
                ))}
                {Array.from({ length: leadingEmptyCount }).map((_, idx) => (
                  <div key={`e-${idx}`} className="h-[76px] rounded-xl bg-surface-subtle" aria-hidden="true" />
                ))}
                {days.map((d) => {
                  const dayNum = Number(d.date.split('-')[2] || 0);
                  const isManual = d.source === 'manual';
                  return (
                    <Tooltip key={d.date}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          onClick={() => void handleToggleOneDay(d)}
                          className={cn(
                            'group relative flex h-[76px] flex-col items-start justify-between rounded-xl border p-2 text-left transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                            d.isWorkday
                              ? 'border-primary/20 bg-accent/35 hover:border-primary hover:bg-accent/70'
                              : 'border-red-200/80 bg-red-50/60 hover:border-red-400 hover:bg-red-50',
                          )}
                        >
                          <div className="flex w-full items-center justify-between">
                            <span
                              className={cn(
                                'text-xs font-extrabold tabular-nums',
                                d.isWorkday ? 'text-foreground' : 'text-red-700',
                              )}
                            >
                              {dayNum || d.date}
                            </span>
                            {isManual && (
                              <span
                                className="size-1.5 rounded-full bg-amber-500"
                                title="Diubah manual"
                              />
                            )}
                          </div>
                          <div className="w-full">
                            <div
                              className={cn(
                                'truncate text-[10px] font-bold tabular-nums',
                                d.isWorkday ? 'text-primary' : 'text-red-700',
                              )}
                            >
                              {d.isWorkday ? `${d.clockIn}–${d.clockOut}` : d.holidayName || 'Libur'}
                            </div>
                            <div className="truncate text-[9px] uppercase tracking-wider text-muted-foreground">
                              {d.source}
                            </div>
                          </div>
                        </button>
                      </TooltipTrigger>
                      <TooltipContent>
                        <div className="font-bold">{d.date}</div>
                        <div className="text-[11px] opacity-90">
                          {d.isWorkday
                            ? `Hari Kerja (${d.clockIn}–${d.clockOut})`
                            : d.holidayName || 'Hari Libur'}
                        </div>
                        <div className="text-[10px] text-teal-300 mt-0.5">Klik untuk ganti status</div>
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
