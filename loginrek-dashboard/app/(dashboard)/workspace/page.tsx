'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Building2,
  ShieldAlert,
  Plus,
  Lock,
  ArrowRight,
  LogOut,
  Link2,
  Sliders,
  AlertCircle,
  Upload,
  Smartphone,
  Check,
  Mail,
} from 'lucide-react';
import { apiJson, getMediaUrl } from '@/lib/api';
import { cn } from '@/lib/utils';
import { getInitials, useAdmin } from '@/components/dashboard/AdminProvider';
import type { IncomingInvitation, PlanInfo } from '@/lib/types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Switch } from '@/components/ui/switch';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

function extractInviteToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const q = parsed.searchParams.get('token') || parsed.searchParams.get('invite');
    if (q) return q.trim();
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length > 0) return segments[segments.length - 1].trim();
  } catch {
    const cleaned = trimmed.replace(/\/+$/, '');
    const parts = cleaned.split('/');
    return parts[parts.length - 1].trim();
  }
  return trimmed;
}

export default function WorkspacePage() {
  const router = useRouter();
  const {
    adminData,
    memberships,
    incomingInvitations,
    contextLoaded,
    setActiveMode,
    setActiveCompanyId,
    refreshContext,
    handleLogout,
  } = useAdmin();

  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTab, setCreateTab] = useState<'identity' | 'location'>('identity');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [planCode, setPlanCode] = useState('umkm');
  const [npwp, setNpwp] = useState('');
  const [logoDataUrl, setLogoDataUrl] = useState('');
  const [followHolidays, setFollowHolidays] = useState(true);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [joinToken, setJoinToken] = useState('');
  const [inviteBusyToken, setInviteBusyToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [accessNotice, setAccessNotice] = useState('');
  const [switchRequested, setSwitchRequested] = useState(false);

  const hasDevRole = adminData.platformRole === 'super_admin' || adminData.platformRole === 'operator';
  const manageableCompanies = memberships.filter((m) => m.role === 'owner' || m.role === 'admin');
  const employeeCompanies = memberships.filter((m) => m.role === 'employee');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const reason = params.get('reason');
    if (params.get('switch') === '1') setSwitchRequested(true);
    if (reason === 'hr_only') {
      setAccessNotice(
        'Dashboard HR hanya dapat diakses oleh Owner atau Admin perusahaan. Akun Anda saat ini berstatus Karyawan — gunakan aplikasi mobile SapaKerja untuk absensi, izin, dan slip gaji, atau buat perusahaan baru di bawah ini.',
      );
    } else if (reason === 'dev_denied') {
      setAccessNotice('Halaman Mode Developer hanya dapat diakses oleh Operator atau Super Admin platform SapaKerja.');
    }
  }, []);

  useEffect(() => {
    void refreshContext();
    apiJson<PlanInfo[]>('/plans').then((r) => {
      if (r.ok && Array.isArray(r.data)) setPlans(r.data);
    });
  }, [refreshContext]);

  useEffect(() => {
    if (!contextLoaded || switchRequested || accessNotice || hasDevRole) return;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('switch') === '1' || params.get('reason')) return;
    }
    const unlockedManageable = manageableCompanies.filter((m) => !m.isLocked);
    if (unlockedManageable.length === 1 && manageableCompanies.length === 1) {
      setActiveMode('manage');
      setActiveCompanyId(unlockedManageable[0].companyId);
      router.replace('/attendance');
    }
  }, [
    contextLoaded,
    switchRequested,
    accessNotice,
    hasDevRole,
    manageableCompanies,
    setActiveMode,
    setActiveCompanyId,
    router,
  ]);

  const handleSelectCompany = (companyId: number, locked: boolean) => {
    if (locked) {
      toast.error('Keanggotaan perusahaan ini sedang terkunci karena tagihan jatuh tempo.');
      return;
    }
    setActiveMode('manage');
    setActiveCompanyId(companyId);
    router.push('/attendance');
  };

  const handleEnterDeveloper = (targetPath = '/dev/users') => {
    setActiveMode('developer');
    setActiveCompanyId(null);
    router.push(targetPath);
  };

  const handlePickCreateLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Pilih file gambar logo yang valid (PNG, JPG, atau WEBP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Ukuran gambar logo maksimal 5 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setLogoDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleCreateCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    const body: Record<string, unknown> = {
      name: name.trim(),
      slug: slug.trim(),
      address: address.trim(),
      planCode,
      followNationalHolidays: followHolidays,
    };
    if (npwp.trim()) body.npwp = npwp.trim();
    if (logoDataUrl) body.logoUrl = logoDataUrl;
    if (latitude.trim() && longitude.trim()) {
      body.latitude = Number(latitude);
      body.longitude = Number(longitude);
    }

    const res = await apiJson<{ id: number }>('/companies', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    setLoading(false);
    if (!res.ok || !res.data) {
      toast.error(res.message || 'Gagal membuat profil perusahaan.');
      return;
    }
    toast.success(`Perusahaan ${name.trim()} berhasil dibuat.`);
    setCreateOpen(false);
    await refreshContext();
    setActiveMode('manage');
    setActiveCompanyId(res.data.id);
    router.push('/attendance');
  };

  const handleJoinLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = extractInviteToken(joinToken);
    if (!token) return;
    setLoading(true);
    const res = await apiJson('/invitations/join/' + encodeURIComponent(token), { method: 'POST' });
    setLoading(false);
    if (!res.ok) {
      toast.error(res.message || 'Gagal bergabung dengan undangan.');
      return;
    }
    setJoinToken('');
    toast.success('Berhasil bergabung ke perusahaan.');
    await refreshContext();
  };

  const handleIncoming = async (inv: IncomingInvitation, action: 'join' | 'decline') => {
    setInviteBusyToken(inv.token);
    const res = await apiJson(`/invitations/${action}/${encodeURIComponent(inv.token)}`, { method: 'POST' });
    setInviteBusyToken(null);
    if (!res.ok) {
      toast.error(res.message || 'Gagal memproses undangan.');
      return;
    }
    toast.success(
      action === 'join'
        ? `Berhasil bergabung ke ${inv.companyName}.`
        : `Undangan dari ${inv.companyName} ditolak.`,
    );
    await refreshContext();
  };

  return (
    <div className="min-h-screen dash-canvas-bg">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-border bg-card/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#0E7C86] to-[#14B8A6] shadow-xs">
              <img src="/images/sapakerja-simbol-putih.svg" alt="SapaKerja" width={20} height={20} className="size-5" />
            </div>
            <div>
              <div className="text-sm font-extrabold text-foreground leading-tight">SapaKerja</div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-primary">Workspace Hub</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href="/settings">
                <Sliders className="size-3.5" /> Pengaturan
              </Link>
            </Button>
            <Button type="button" variant="destructiveSoft" size="sm" onClick={handleLogout}>
              <LogOut className="size-3.5" /> Keluar
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
        {/* Hero Greeting Banner */}
        <Card className="overflow-hidden border-[#0E7C86]/30 bg-gradient-to-br from-[#081A20] via-[#0B2E36] to-[#0E4850] text-white shadow-lg">
          <CardContent className="p-6 sm:p-8 flex flex-wrap items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <Avatar className="size-14 border-2 border-[#2DD4BF]/40">
                <AvatarImage src={adminData.avatar || '/images/default-avatar.webp'} alt={adminData.name || 'Akun'} />
                <AvatarFallback className="bg-[#0E7C86] text-white text-base">
                  {getInitials(adminData.name || 'SK')}
                </AvatarFallback>
              </Avatar>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-[0.1em] text-[#5EEAD4]">
                  Selamat Datang Kembali
                </div>
                <h1 className="text-2xl font-extrabold tracking-tight text-white">
                  {adminData.name || 'Pengguna SapaKerja'}
                </h1>
                <p className="text-xs text-[#D4E6E9] mt-0.5">
                  {adminData.email} · {manageableCompanies.length} perusahaan dikelola
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                type="button"
                className="bg-[#14B8A6] text-[#041F1C] hover:bg-[#2DD4BF]"
                onClick={() => {
                  setCreateTab('identity');
                  setCreateOpen(true);
                }}
              >
                <Plus className="size-4" /> Buat Perusahaan Baru
              </Button>
              {hasDevRole && (
                <Button
                  type="button"
                  variant="outline"
                  className="border-white/20 bg-white/10 text-white hover:bg-white/20 hover:text-white"
                  onClick={() => handleEnterDeveloper('/dev/users')}
                >
                  <ShieldAlert className="size-4" /> Mode Developer
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {accessNotice && (
          <Alert variant="warning">
            <AlertCircle />
            <AlertDescription>{accessNotice}</AlertDescription>
          </Alert>
        )}

        {/* Incoming Email Invitations */}
        {incomingInvitations.length > 0 && (
          <Card className="border-primary/30 bg-accent/35">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <Mail className="size-4 text-primary" />
                <div>
                  <CardTitle>Undangan Perusahaan Masuk ({incomingInvitations.length})</CardTitle>
                  <CardDescription>Terima undangan untuk langsung bergabung ke tim perusahaan berikut.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {incomingInvitations.map((inv) => {
                const busy = inviteBusyToken === inv.token;
                const logoSrc = getMediaUrl(inv.companyLogoUrl);
                return (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar className="size-10 rounded-xl">
                        {logoSrc ? <AvatarImage src={logoSrc} alt={inv.companyName} /> : null}
                        <AvatarFallback className="rounded-xl">{getInitials(inv.companyName)}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-foreground">{inv.companyName}</div>
                        <div className="truncate text-xs text-muted-foreground">@{inv.companySlug}.sapakerja.com</div>
                      </div>
                    </div>
                    {inv.isBillingLocked ? (
                      <Badge variant="destructive">Terkunci</Badge>
                    ) : (
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={Boolean(inviteBusyToken)}
                          onClick={() => void handleIncoming(inv, 'join')}
                        >
                          <Check className="size-3.5" /> {busy ? '...' : 'Terima'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          disabled={Boolean(inviteBusyToken)}
                          onClick={() => void handleIncoming(inv, 'decline')}
                        >
                          Tolak
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}

        {/* Manageable Companies Bento Grid */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-foreground">
              Perusahaan yang Anda Kelola ({manageableCompanies.length})
            </h2>
          </div>

          {manageableCompanies.length === 0 ? (
            <Card className="p-8 text-center">
              <div className="mx-auto max-w-md space-y-3">
                <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-accent text-primary">
                  <Building2 className="size-6" />
                </div>
                <div className="text-base font-bold text-foreground">Belum ada perusahaan dikelola</div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Buat profil perusahaan baru gratis (5 karyawan pertama Rp0) untuk mulai mengelola presensi, jadwal,
                  dan penggajian tim.
                </p>
                <Button type="button" onClick={() => setCreateOpen(true)}>
                  <Plus className="size-4" /> Buat Perusahaan Pertama
                </Button>
              </div>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {manageableCompanies.map((m) => {
                const logoSrc = getMediaUrl(m.companyLogoUrl);
                return (
                  <Card
                    key={m.companyId}
                    className={cn(
                      'flex flex-col justify-between transition-all',
                      m.isLocked
                        ? 'border-red-200 bg-red-50/20'
                        : 'hover:border-primary/50 hover:shadow-md',
                    )}
                  >
                    <CardHeader className="pb-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-accent text-sm font-extrabold text-primary">
                            {logoSrc ? (
                              <img src={logoSrc} alt={m.companyName} className="size-full object-cover" />
                            ) : (
                              getInitials(m.companyName)
                            )}
                          </div>
                          <div className="min-w-0">
                            <CardTitle className="truncate">{m.companyName}</CardTitle>
                            <CardDescription className="truncate">@{m.companySlug}.sapakerja.com</CardDescription>
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 pt-2">
                        <Badge variant="default">{m.planName}</Badge>
                        <Badge variant={m.role === 'owner' ? 'solid' : 'secondary'}>
                          {m.role === 'owner' ? 'Owner' : 'Admin'}
                        </Badge>
                        {m.isLocked && (
                          <Badge variant="destructive">
                            <Lock className="size-3" /> Terkunci
                          </Badge>
                        )}
                      </div>
                    </CardHeader>
                    <CardContent className="pt-2">
                      <Button
                        type="button"
                        variant={m.isLocked ? 'destructiveSoft' : 'default'}
                        className="w-full"
                        onClick={() => handleSelectCompany(m.companyId, m.isLocked)}
                      >
                        {m.isLocked ? 'Tagihan Jatuh Tempo' : 'Masuk Dashboard HR'}
                        {!m.isLocked && <ArrowRight className="size-4" />}
                      </Button>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {/* Bottom 2-Col: Join via Token + Employee Memberships */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2">
                <Link2 className="size-4 text-primary" />
                <div>
                  <CardTitle>Gabung via Tautan / Kode Undangan</CardTitle>
                  <CardDescription>Tempel tautan 24 jam atau token undangan dari HR perusahaan Anda.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleJoinLink} className="flex gap-2">
                <Input
                  placeholder="Tempel tautan https://.../invite/... atau token"
                  value={joinToken}
                  onChange={(e) => setJoinToken(e.target.value)}
                  required
                />
                <Button type="submit" disabled={loading || !joinToken.trim()}>
                  Gabung
                </Button>
              </form>
            </CardContent>
          </Card>

          {employeeCompanies.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center gap-2">
                  <Smartphone className="size-4 text-primary" />
                  <div>
                    <CardTitle>Keanggotaan Sebagai Karyawan ({employeeCompanies.length})</CardTitle>
                    <CardDescription>Gunakan aplikasi mobile SapaKerja untuk absensi GPS &amp; slip gaji.</CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                {employeeCompanies.map((m) => (
                  <div
                    key={m.companyId}
                    className="flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <strong className="text-foreground">{m.companyName}</strong>
                      <div className="text-[11px] text-muted-foreground">@{m.companySlug}.sapakerja.com</div>
                    </div>
                    <Badge variant="secondary">Karyawan</Badge>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </main>

      {/* Slide-over Drawer: Create Company (2 Tabs) */}
      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="sm:max-w-lg overflow-y-auto">
          <form onSubmit={handleCreateCompany} className="flex h-full flex-col">
            <SheetHeader>
              <SheetTitle>Buat Perusahaan Baru</SheetTitle>
              <SheetDescription>Gratis 5 karyawan pertama selamanya · Langsung aktif sebagai Owner.</SheetDescription>
            </SheetHeader>

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              <Tabs value={createTab} onValueChange={(v) => setCreateTab(v as typeof createTab)}>
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="identity">1. Identitas &amp; Logo</TabsTrigger>
                  <TabsTrigger value="location">2. Lokasi &amp; Paket</TabsTrigger>
                </TabsList>

                <TabsContent value="identity" className="space-y-4 pt-2">
                  <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-subtle p-3">
                    <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-card text-sm font-extrabold text-primary">
                      {logoDataUrl ? (
                        <img src={logoDataUrl} alt="Logo" className="size-full object-cover" />
                      ) : (
                        getInitials(name || 'SK')
                      )}
                    </div>
                    <div className="space-y-1">
                      <input
                        ref={logoInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handlePickCreateLogo}
                        className="hidden"
                      />
                      <Button type="button" variant="outline" size="sm" onClick={() => logoInputRef.current?.click()}>
                        <Upload className="size-3.5" /> {logoDataUrl ? 'Ganti Logo' : 'Unggah Logo (Opsional)'}
                      </Button>
                      <p className="text-[11px] text-muted-foreground">PNG/JPG/WEBP maks. 5 MB</p>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cc-name">Nama Perusahaan *</Label>
                    <Input
                      id="cc-name"
                      placeholder="PT Contoh Sejahtera"
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        if (!slug) {
                          setSlug(
                            e.target.value
                              .toLowerCase()
                              .replace(/[^a-z0-9]+/g, '-')
                              .replace(/^-|-$/g, '')
                              .slice(0, 32),
                          );
                        }
                      }}
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cc-slug">Slug Permanen *</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="cc-slug"
                        placeholder="contoh-sejahtera"
                        value={slug}
                        onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                        required
                      />
                      <span className="shrink-0 text-xs font-semibold text-primary">.sapakerja.com</span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cc-address">Alamat Kantor *</Label>
                    <Input
                      id="cc-address"
                      placeholder="Jl. Jenderal Sudirman No. 1, Jakarta"
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      required
                    />
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="cc-npwp">NPWP (Opsional)</Label>
                    <Input id="cc-npwp" className="tabular-nums" value={npwp} onChange={(e) => setNpwp(e.target.value)} />
                  </div>
                </TabsContent>

                <TabsContent value="location" className="space-y-4 pt-2">
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="cc-lat">Latitude (Opsional)</Label>
                      <Input
                        id="cc-lat"
                        type="number"
                        step="any"
                        placeholder="-6.2088"
                        className="tabular-nums"
                        value={latitude}
                        onChange={(e) => setLatitude(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="cc-lng">Longitude (Opsional)</Label>
                      <Input
                        id="cc-lng"
                        type="number"
                        step="any"
                        placeholder="106.8456"
                        className="tabular-nums"
                        value={longitude}
                        onChange={(e) => setLongitude(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5">
                    <Label htmlFor="cc-hol" className="cursor-pointer text-xs font-medium">
                      Ikuti Hari Libur Nasional (SKB 3 Menteri)
                    </Label>
                    <Switch id="cc-hol" checked={followHolidays} onCheckedChange={setFollowHolidays} />
                  </div>

                  <div className="space-y-2">
                    <Label>Pilih Paket Awal</Label>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      {(plans.length > 0
                        ? plans
                        : [
                            { code: 'umkm', name: 'UMKM', pricePerEmployee: 5000, freeQuota: 5 },
                            { code: 'startup', name: 'StartUp', pricePerEmployee: 10000, freeQuota: 5 },
                          ]
                      ).map((p) => {
                        const active = planCode === p.code;
                        return (
                          <button
                            key={p.code}
                            type="button"
                            onClick={() => setPlanCode(p.code)}
                            className={cn(
                              'rounded-xl border p-3.5 text-left transition-all',
                              active
                                ? 'border-primary bg-accent/55 ring-1 ring-primary/30'
                                : 'border-border bg-card hover:bg-surface-subtle',
                            )}
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-extrabold">{p.name}</span>
                              {active && <Badge variant="default">Dipilih</Badge>}
                            </div>
                            <div className="mt-1 text-base font-extrabold tabular-nums text-primary">
                              Rp{p.pricePerEmployee.toLocaleString('id-ID')}
                              <span className="text-[10px] font-medium text-muted-foreground">/org/bln</span>
                            </div>
                            <div className="mt-1 text-[11px] text-muted-foreground">
                              Gratis {p.freeQuota} karyawan pertama
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </TabsContent>
              </Tabs>
            </div>

            <SheetFooter>
              {createTab === 'identity' ? (
                <Button type="button" onClick={() => setCreateTab('location')} className="w-full sm:w-auto">
                  Lanjut ke Lokasi &amp; Paket <ArrowRight className="size-4" />
                </Button>
              ) : (
                <>
                  <Button type="button" variant="outline" onClick={() => setCreateTab('identity')}>
                    Kembali
                  </Button>
                  <Button type="submit" disabled={loading || !name.trim() || !slug.trim() || !address.trim()}>
                    {loading ? 'Membuat...' : 'Buat Perusahaan'}
                  </Button>
                </>
              )}
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
