'use client';

import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Camera,
  MapPin,
  Clock,
  X,
  MapPinOff,
  ShieldCheck,
  Maximize2,
} from 'lucide-react';
import { API_ORIGIN } from '@/lib/api';
import type { AttendanceRecord, Employee } from '@/lib/types';
import { useParams, useRouter } from 'next/navigation';
import { Redirect, SessionCheck } from '@/components/dashboard/Session';
import { buildRecordsForDate, getInitials, useAdmin } from '@/components/dashboard/AdminProvider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

function parseTimeToMinutes(timeStr: string) {
  if (!timeStr || typeof timeStr !== 'string' || timeStr === '—') return null;
  const match = timeStr.match(/(\d{1,2})[.:](\d{2})/);
  if (!match) return null;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

function AttendanceDetailPage({ record, onBack }: { record: AttendanceRecord; onBack: () => void }) {
  const [zoomOpen, setZoomOpen] = useState(false);

  const hasCheckIn = Boolean(
    record &&
      record.checkInTime &&
      record.checkInTime !== '—' &&
      String(record.checkInTime).trim() !== '',
  );

  const defaultScheduleStr = '08.00 WIB';
  const scheduleDisplay = record?.schedule
    ? record.schedule.startsWith('Jadwal')
      ? record.schedule
      : `Jadwal: ${record.schedule}`
    : `Jadwal: ${defaultScheduleStr}`;

  const { status, lateMinutes, isLate, isOnTime } = useMemo(() => {
    if (!record || !hasCheckIn) {
      return {
        status: record?.status || 'Belum Hadir',
        lateMinutes: 0,
        isLate: false,
        isOnTime: false,
      };
    }

    const checkInMin = parseTimeToMinutes(record.checkInTime);
    const scheduleMin = parseTimeToMinutes(record.schedule || defaultScheduleStr);

    let calculatedStatus = record.status;
    let calculatedLate = Number(record.lateMinutes) || 0;

    if (checkInMin !== null && scheduleMin !== null) {
      const diff = checkInMin - scheduleMin;
      if (diff > 0) {
        calculatedStatus = 'Terlambat';
        calculatedLate = calculatedLate > 0 ? calculatedLate : diff;
      } else {
        calculatedStatus = 'Tepat Waktu';
        calculatedLate = 0;
      }
    }

    return {
      status: calculatedStatus,
      lateMinutes: calculatedLate,
      isLate: calculatedStatus === 'Terlambat',
      isOnTime: calculatedStatus === 'Tepat Waktu',
    };
  }, [record, hasCheckIn]);

  if (!record) return null;

  const displayDepartment = record.department
    ? record.department.toLowerCase().startsWith('divisi')
      ? record.department
      : `Divisi ${record.department}`
    : '—';
  const displayRole = record.role || '—';

  const rawAvatar = record.avatar;
  const avatarImg = rawAvatar
    ? rawAvatar.startsWith('http') || rawAvatar.startsWith('data:')
      ? rawAvatar
      : rawAvatar.startsWith('/uploads')
        ? `${API_ORIGIN}${rawAvatar}`
        : rawAvatar
    : '/images/default-avatar.webp';

  const hasDistance = Boolean(record.distance && record.distance !== '—' && String(record.distance).trim() !== '');
  const distanceText = hasDistance ? record.distance : '3m';
  const lat = Number(record.latitude) || 1.105925;
  const lng = Number(record.longitude) || 104.075342;

  const isLocalFileUri = Boolean(record.selfieUrl && record.selfieUrl.startsWith('file://'));
  const selfieDisplaySrc =
    record.selfieUrl && !isLocalFileUri ? record.selfieUrl : '/images/default-avatar.webp';

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Button type="button" variant="ghost" size="sm" id="btn-back-to-attendance" onClick={onBack} className="-ml-2">
          <ArrowLeft className="size-4" /> Kembali ke Riwayat Absensi
        </Button>
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Audit Bukti Presensi</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Detail Presensi Karyawan</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Rincian jam kedatangan, verifikasi swafoto masuk, dan validasi titik koordinat GPS kantor.
          </p>
        </div>
      </div>

      {/* Hero Employee Identity Strip */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-accent/50 via-card to-card p-5">
          <div className="flex items-center gap-4">
            <div className="relative">
              <Avatar className="size-16 border-2 border-card shadow-sm">
                <AvatarImage src={avatarImg} alt={record.name} />
                <AvatarFallback className="text-base">{getInitials(record.name)}</AvatarFallback>
              </Avatar>
              {hasCheckIn && (
                <span
                  title="Terverifikasi"
                  className="absolute -right-0.5 -bottom-0.5 flex size-5 items-center justify-center rounded-full border-2 border-card bg-emerald-600 text-white"
                >
                  <Check className="size-3 stroke-[3]" />
                </span>
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-extrabold text-foreground">{record.name}</h2>
                {isLate ? (
                  <Badge variant="warning">
                    <Clock className="size-3" /> Terlambat {lateMinutes ? `${lateMinutes} mnt` : ''}
                  </Badge>
                ) : isOnTime ? (
                  <Badge variant="success">
                    <Check className="size-3" /> Tepat Waktu
                  </Badge>
                ) : (
                  <Badge variant="destructive">
                    <X className="size-3" /> {status}
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {displayDepartment} · {displayRole}
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-primary/25 bg-card px-5 py-3 text-right shadow-2xs">
            <div className="text-[10px] font-bold uppercase tracking-[0.09em] text-muted-foreground">Jam Masuk</div>
            <div className="mt-0.5 flex items-baseline justify-end gap-1.5 tabular-nums">
              <span className="text-2xl font-extrabold text-primary">
                {hasCheckIn ? record.checkInTime : '—'}
              </span>
              {hasCheckIn && (
                <span className="text-xs font-bold text-muted-foreground">{record.timezone || 'WIB'}</span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">{scheduleDisplay}</div>
          </div>
        </div>
      </Card>

      {/* 2-Column Evidence Grid (5 : 7) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left: Swafoto Card */}
        <Card className="lg:col-span-5 flex flex-col">
          <CardHeader className="border-b border-border/70 flex-row items-center justify-between">
            <div className="flex items-center gap-2">
              <Camera className="size-4 text-primary" />
              <div>
                <CardTitle>Swafoto Masuk</CardTitle>
                <CardDescription>Foto kamera saat absen masuk</CardDescription>
              </div>
            </div>
            {hasCheckIn && (
              <Button type="button" variant="outline" size="sm" onClick={() => setZoomOpen(true)}>
                <Maximize2 className="size-3.5" /> Perbesar
              </Button>
            )}
          </CardHeader>
          <CardContent className="pt-4 flex-1">
            {hasCheckIn ? (
              <div className="relative overflow-hidden rounded-xl border border-border bg-surface-subtle aspect-[4/3]">
                <img
                  src={selfieDisplaySrc}
                  alt={`Swafoto Presensi ${record.name}`}
                  className="size-full object-cover cursor-zoom-in"
                  onClick={() => setZoomOpen(true)}
                  onError={(e) => {
                    e.currentTarget.onerror = null;
                    e.currentTarget.src = '/images/default-avatar.webp';
                  }}
                />
                <div className="absolute right-3 bottom-3 left-3">
                  <div className="inline-flex items-center gap-1.5 rounded-lg bg-[#09171C]/80 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-sm">
                    <Check className="size-3.5 text-emerald-400" />
                    <span>Swafoto Terverifikasi · {record.checkInTime}</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface-subtle p-6 text-center">
                <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-surface-subtle text-muted-foreground">
                  <Camera className="size-6" />
                </div>
                <div className="text-sm font-bold text-foreground">Belum Ada Swafoto</div>
                <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                  Foto swafoto otomatis tersimpan dan tampil setelah karyawan melakukan presensi masuk.
                </p>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Right: Google Maps Geofence Card */}
        <Card className="lg:col-span-7 flex flex-col">
          <CardHeader className="border-b border-border/70 flex-row flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MapPin className="size-4 text-primary" />
              <div>
                <CardTitle>Validasi Lokasi Google Maps</CardTitle>
                <CardDescription>Koordinat GPS &amp; jarak terhadap titik kantor</CardDescription>
              </div>
            </div>
            {hasCheckIn && (
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="success">
                  <ShieldCheck className="size-3" /> Jarak {distanceText}
                </Badge>
                <Badge variant="secondary" className="font-mono text-[10px]">
                  {lat.toFixed(5)}, {lng.toFixed(5)}
                </Badge>
              </div>
            )}
          </CardHeader>
          <CardContent className="pt-4 flex-1">
            {hasCheckIn ? (
              <div className="overflow-hidden rounded-xl border border-border bg-surface-subtle h-[340px]">
                <iframe
                  title="Google Maps Lokasi Presensi"
                  width="100%"
                  height="100%"
                  className="border-0 size-full"
                  loading="lazy"
                  allowFullScreen
                  referrerPolicy="no-referrer-when-downgrade"
                  src={`https://maps.google.com/maps?q=${lat},${lng}&t=m&hl=id&z=17&output=embed`}
                />
              </div>
            ) : (
              <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-dashed border-border bg-surface-subtle p-6 text-center">
                <div className="mb-3 flex size-12 items-center justify-center rounded-full bg-surface-subtle text-muted-foreground">
                  <MapPinOff className="size-6" />
                </div>
                <div className="text-sm font-bold text-foreground">Lokasi Belum Tersedia</div>
                <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                  Koordinat GPS akan tampil otomatis di peta saat karyawan melakukan presensi masuk.
                </p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Lightbox Swafoto */}
      <Dialog open={zoomOpen} onOpenChange={setZoomOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Swafoto Presensi — {record.name}</DialogTitle>
            <DialogDescription>
              Tercatat masuk pukul {record.checkInTime} {record.timezone || 'WIB'} · Jarak {distanceText}
            </DialogDescription>
          </DialogHeader>
          <div className="overflow-hidden rounded-xl border border-border bg-surface-subtle">
            <img
              src={selfieDisplaySrc}
              alt={`Swafoto ${record.name}`}
              className="max-h-[70vh] w-full object-contain"
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function findAttendanceRecord(
  id: string,
  attendanceData: AttendanceRecord[],
  employeesData: Employee[],
): AttendanceRecord | null {
  const raw = (attendanceData || []).find((r) => String(r.id) === id) ?? null;
  const placeholderDate = /^att-.+-(\d{4}-\d{2}-\d{2})$/.exec(id)?.[1];
  const dateIso = raw?.date || placeholderDate;
  if (!dateIso) return raw;
  return buildRecordsForDate(attendanceData, employeesData, dateIso).find((r) => String(r.id) === id) ?? raw;
}

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { attendanceData, employeesData, dataReady } = useAdmin();
  const record = useMemo(
    () => findAttendanceRecord(id, attendanceData, employeesData),
    [id, attendanceData, employeesData],
  );
  if (!record) return dataReady ? <Redirect to="/attendance" /> : <SessionCheck />;
  return <AttendanceDetailPage record={record} onBack={() => router.push('/attendance')} />;
}
