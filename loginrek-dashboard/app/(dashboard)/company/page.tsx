'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Building2,
  Save,
  AlertTriangle,
  ArrowRightLeft,
  Trash2,
  MapPin,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { apiJson, getMediaUrl } from '@/lib/api';
import { useAdmin } from '@/components/dashboard/AdminProvider';
import type { CompanyMemberItem, CompanyProfile } from '@/lib/types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

function getCompanyInitials(label: string): string {
  const cleaned = label.replace(/[^a-zA-Z0-9\s]/g, ' ').trim();
  if (!cleaned) return 'SK';
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

const DELETE_CONFIRMATION =
  'Saya bersedia menghapus profil perusahaan saya di SapaKerja, dan mengerti tidak dapat memulihkan lagi data perusahaan saya di SapaKerja jika telah saya hapus.';
const TRANSFER_CONFIRMATION =
  'Saya bersedia memindahkan akses owner saya pada profil perusahaan saya di SapaKerja.';

export default function CompanyPage() {
  const router = useRouter();
  const { activeCompanyId, activeMembership, refreshContext, setActiveCompanyId, setActiveMode } = useAdmin();
  const [company, setCompany] = useState<CompanyProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<CompanyMemberItem[]>([]);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [npwp, setNpwp] = useState('');
  const [followHolidays, setFollowHolidays] = useState(true);
  const [tolerance, setTolerance] = useState(15);
  const [autoCheckout, setAutoCheckout] = useState(true);

  const [transferOpen, setTransferOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [targetMemberId, setTargetMemberId] = useState('');
  const [transferText, setTransferText] = useState('');
  const [deleteText, setDeleteText] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const isOwner = activeMembership?.role === 'owner';
  const resolvedLogoUrl = getMediaUrl(company?.logoUrl);

  useEffect(() => {
    if (!activeCompanyId) return;
    apiJson<CompanyProfile>(`/companies/${activeCompanyId}`)
      .then((r) => {
        if (r.ok && r.data) {
          setCompany(r.data);
          setName(r.data.name || '');
          setAddress(r.data.address || '');
          setLatitude(r.data.latitude != null ? String(r.data.latitude) : '');
          setLongitude(r.data.longitude != null ? String(r.data.longitude) : '');
          setNpwp(r.data.npwp || '');
          setFollowHolidays(Boolean(r.data.followNationalHolidays));
          setTolerance(r.data.lateToleranceMinutes ?? 15);
          setAutoCheckout(Boolean(r.data.autoCheckoutEnabled));
        }
      })
      .finally(() => setLoading(false));
    apiJson<CompanyMemberItem[]>(`/companies/${activeCompanyId}/members`).then((r) => {
      if (r.ok && Array.isArray(r.data)) setMembers(r.data);
    });
  }, [activeCompanyId]);

  if (!activeCompanyId) {
    return (
      <Card className="mx-auto max-w-lg text-center">
        <CardContent className="py-12 space-y-3">
          <div className="mx-auto flex size-12 items-center justify-center rounded-xl bg-accent text-primary">
            <Building2 className="size-6" />
          </div>
          <h1 className="text-base font-bold">Belum ada perusahaan aktif</h1>
          <p className="text-xs text-muted-foreground">Silakan pilih perusahaan terlebih dahulu di halaman Workspace.</p>
          <Button type="button" onClick={() => router.push('/workspace')}>
            Pilih Perusahaan
          </Button>
        </CardContent>
      </Card>
    );
  }

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeCompanyId) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Pilih file gambar yang valid (PNG, JPG, atau WEBP).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      toast.error('Ukuran file logo maksimal 5 MB.');
      return;
    }
    setUploadingLogo(true);
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        setUploadingLogo(false);
        toast.error('Gagal membaca file logo.');
        return;
      }
      const r = await apiJson<CompanyProfile>(`/companies/${activeCompanyId}/logo`, {
        method: 'POST',
        body: JSON.stringify({ logo: dataUrl }),
      });
      setUploadingLogo(false);
      if (!r.ok || !r.data) {
        toast.error(r.message || 'Gagal mengunggah logo perusahaan.');
        return;
      }
      setCompany(r.data);
      toast.success('Logo perusahaan berhasil diperbarui.');
      void refreshContext();
    };
    reader.onerror = () => {
      setUploadingLogo(false);
      toast.error('Gagal membaca file gambar logo.');
    };
    reader.readAsDataURL(file);
  };

  const handleDeleteLogo = async () => {
    if (!activeCompanyId || uploadingLogo) return;
    setUploadingLogo(true);
    const r = await apiJson<CompanyProfile>(`/companies/${activeCompanyId}/logo`, {
      method: 'DELETE',
    });
    setUploadingLogo(false);
    if (!r.ok || !r.data) {
      toast.error(r.message || 'Gagal menghapus logo perusahaan.');
      return;
    }
    setCompany(r.data);
    toast.success('Logo perusahaan dihapus.');
    void refreshContext();
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const body: Record<string, unknown> = {
      name: name.trim(),
      address: address.trim(),
      npwp: npwp.trim() || null,
      followNationalHolidays: followHolidays,
      lateToleranceMinutes: Number(tolerance),
      autoCheckoutEnabled: autoCheckout,
    };
    if (latitude.trim() && longitude.trim()) {
      body.latitude = Number(latitude);
      body.longitude = Number(longitude);
    }
    const r = await apiJson<CompanyProfile>(`/companies/${activeCompanyId}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal memperbarui profil perusahaan.');
      return;
    }
    toast.success('Profil perusahaan berhasil diperbarui.');
    void refreshContext();
  };

  const handleTransfer = async () => {
    const r = await apiJson(`/companies/${activeCompanyId}/transfer-ownership`, {
      method: 'POST',
      body: JSON.stringify({
        targetMemberId: Number(targetMemberId),
        confirmation: transferText.trim(),
      }),
    });
    if (!r.ok) {
      toast.error(r.message || 'Gagal mengalihkan kepemilikan.');
      return;
    }
    setTransferOpen(false);
    setTransferText('');
    setTargetMemberId('');
    toast.success('Kepemilikan berhasil dialihkan. Peran Anda sekarang Admin.');
    await refreshContext();
  };

  const handleDelete = async () => {
    const r = await apiJson(`/companies/${activeCompanyId}`, {
      method: 'DELETE',
      body: JSON.stringify({ confirmation: deleteText.trim() }),
    });
    if (!r.ok) {
      toast.error(r.message || 'Gagal menghapus perusahaan.');
      return;
    }
    setDeleteOpen(false);
    setActiveCompanyId(null);
    setActiveMode(null);
    await refreshContext();
    toast.success('Perusahaan telah dihapus.');
    router.replace('/workspace');
  };

  return (
    <div className="space-y-6">
      {/* Page Hero */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Organisasi</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Profil Perusahaan</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Identitas usaha, titik GPS kantor, aturan presensi, serta kontrol kepemilikan perusahaan.
          </p>
        </div>
        <Badge variant="default" className="px-3 py-1 text-xs">
          Peran Anda: {isOwner ? 'Owner' : 'Admin'}
        </Badge>
      </div>

      {loading && !company ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12" aria-label="Memuat profil perusahaan">
          <Card className="lg:col-span-8 p-6 space-y-4">
            <div className="flex items-center gap-4">
              <Skeleton className="size-16 rounded-2xl" />
              <div className="space-y-2 flex-1">
                <Skeleton className="h-5 w-48" />
                <Skeleton className="h-3.5 w-72" />
              </div>
            </div>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </Card>
          <Card className="lg:col-span-4 p-6 space-y-3">
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </Card>
        </div>
      ) : (
        <>
          {/* Hero Company Identity Card */}
          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-accent/60 via-card to-card p-5">
              <div className="flex items-center gap-4 min-w-0">
                <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border bg-card text-lg font-extrabold text-primary shadow-xs">
                  {resolvedLogoUrl ? (
                    <img
                      src={resolvedLogoUrl}
                      alt={name || company?.name || 'Logo Perusahaan'}
                      className="size-full object-cover"
                    />
                  ) : (
                    <span>{getCompanyInitials(name || company?.name || 'SK')}</span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="truncate text-lg font-extrabold text-foreground">
                      {name || company?.name || 'Perusahaan'}
                    </h2>
                    <Badge variant="default">{activeMembership?.planName || '-'}</Badge>
                    <Badge variant={latitude && longitude ? 'success' : 'warning'}>
                      {latitude && longitude ? 'GPS Terpasang' : 'GPS Belum Diatur'}
                    </Badge>
                  </div>
                  <p className="mt-0.5 text-xs font-medium text-muted-foreground">
                    @{company?.slug || activeMembership?.companySlug}.sapakerja.com · {members.length} anggota terdaftar
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoFileChange}
                  className="hidden"
                />
                <Button
                  type="button"
                  size="sm"
                  disabled={uploadingLogo}
                  onClick={() => logoInputRef.current?.click()}
                >
                  <Upload className="size-3.5" />
                  {uploadingLogo ? 'Mengunggah...' : resolvedLogoUrl ? 'Ganti Logo' : 'Unggah Logo'}
                </Button>
                {resolvedLogoUrl && (
                  <Button
                    type="button"
                    variant="destructiveSoft"
                    size="sm"
                    disabled={uploadingLogo}
                    onClick={() => void handleDeleteLogo()}
                  >
                    <X className="size-3.5" /> Hapus Logo
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {/* Split 8 : 4 */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
            <Card className="lg:col-span-8">
              <form onSubmit={handleSave}>
                <CardHeader className="border-b border-border/70">
                  <CardTitle>Pengaturan Profil &amp; Presensi</CardTitle>
                  <CardDescription>
                    Digunakan untuk validasi radius absensi GPS, jadwal libur nasional, dan kop slip gaji PDF.
                  </CardDescription>
                </CardHeader>
                <CardContent className="pt-5">
                  <Tabs defaultValue="identity" className="space-y-4">
                    <TabsList>
                      <TabsTrigger value="identity">Identitas Usaha</TabsTrigger>
                      <TabsTrigger value="gps">Lokasi GPS &amp; Aturan</TabsTrigger>
                    </TabsList>

                    <TabsContent value="identity" className="space-y-4">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor="co-name">Nama Perusahaan</Label>
                          <Input
                            id="co-name"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            required
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="co-slug">Slug Perusahaan (Permanen)</Label>
                          <Input id="co-slug" value={company?.slug || ''} disabled />
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="co-address">Alamat Kantor</Label>
                        <Input
                          id="co-address"
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="Alamat lengkap kantor pusat"
                        />
                      </div>
                      <div className="space-y-1.5 max-w-sm">
                        <Label htmlFor="co-npwp">NPWP (Opsional)</Label>
                        <Input
                          id="co-npwp"
                          className="tabular-nums"
                          value={npwp}
                          onChange={(e) => setNpwp(e.target.value)}
                          placeholder="00.000.000.0-000.000"
                        />
                      </div>
                    </TabsContent>

                    <TabsContent value="gps" className="space-y-4">
                      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                        <div className="space-y-1.5">
                          <Label htmlFor="co-lat">Latitude</Label>
                          <Input
                            id="co-lat"
                            type="number"
                            step="any"
                            className="tabular-nums"
                            value={latitude}
                            onChange={(e) => setLatitude(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="co-lng">Longitude</Label>
                          <Input
                            id="co-lng"
                            type="number"
                            step="any"
                            className="tabular-nums"
                            value={longitude}
                            onChange={(e) => setLongitude(e.target.value)}
                          />
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor="co-tol">Toleransi Terlambat (menit)</Label>
                          <Input
                            id="co-tol"
                            type="number"
                            min={0}
                            max={180}
                            className="tabular-nums"
                            value={tolerance}
                            onChange={(e) => setTolerance(Number(e.target.value))}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-3.5">
                          <div>
                            <Label htmlFor="co-holidays" className="cursor-pointer">
                              Ikut Hari Libur Nasional
                            </Label>
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                              Otomatis mengikuti SKB 3 Menteri
                            </p>
                          </div>
                          <Switch
                            id="co-holidays"
                            checked={followHolidays}
                            onCheckedChange={setFollowHolidays}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle p-3.5">
                          <div>
                            <Label htmlFor="co-autocheckout" className="cursor-pointer">
                              Checkout Otomatis
                            </Label>
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                              Tutup sesi absen saat jam pulang berakhir
                            </p>
                          </div>
                          <Switch
                            id="co-autocheckout"
                            checked={autoCheckout}
                            onCheckedChange={setAutoCheckout}
                          />
                        </div>
                      </div>
                    </TabsContent>
                  </Tabs>

                  <div className="mt-6 flex justify-end border-t border-border/70 pt-4">
                    <Button type="submit" disabled={saving}>
                      <Save className="size-4" /> {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
                    </Button>
                  </div>
                </CardContent>
              </form>
            </Card>

            {/* Right Column: Summary & Owner Zone */}
            <div className="lg:col-span-4 space-y-4">
              <Card>
                <CardHeader className="pb-3">
                  <div className="flex items-center gap-2">
                    <MapPin className="size-4 text-primary" />
                    <CardTitle>Ringkasan Konfigurasi</CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs">
                  <div className="flex items-center justify-between rounded-lg bg-surface-subtle px-3 py-2">
                    <span className="text-muted-foreground">Status Koordinat GPS</span>
                    <Badge variant={latitude && longitude ? 'success' : 'warning'}>
                      {latitude && longitude ? 'Terpasang' : 'Belum Diatur'}
                    </Badge>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-surface-subtle px-3 py-2">
                    <span className="text-muted-foreground">Total Anggota</span>
                    <strong className="tabular-nums text-foreground">{members.length} orang</strong>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-surface-subtle px-3 py-2">
                    <span className="text-muted-foreground">Toleransi Keterlambatan</span>
                    <strong className="tabular-nums text-foreground">{tolerance} menit</strong>
                  </div>
                </CardContent>
              </Card>

              {isOwner ? (
                <Card className="border-red-200/80 bg-red-50/25">
                  <CardHeader className="pb-3">
                    <div className="flex items-center gap-2 text-red-700">
                      <AlertTriangle className="size-4" />
                      <CardTitle className="text-red-900">Zona Kontrol Owner</CardTitle>
                    </div>
                    <CardDescription className="text-red-800">
                      Tindakan sensitif kepemilikan &amp; penghapusan permanen perusahaan.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2.5">
                    <Button
                      type="button"
                      variant="outline"
                      className="w-full justify-start border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                      onClick={() => setTransferOpen(true)}
                    >
                      <ArrowRightLeft className="size-4" /> Alihkan Kepemilikan (Owner)
                    </Button>
                    <Button
                      type="button"
                      variant="destructiveSoft"
                      className="w-full justify-start"
                      onClick={() => setDeleteOpen(true)}
                    >
                      <Trash2 className="size-4" /> Hapus Perusahaan Permanen
                    </Button>
                  </CardContent>
                </Card>
              ) : (
                <Card>
                  <CardHeader className="pb-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="size-4 text-primary" />
                      <CardTitle>Hak Akses Admin</CardTitle>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Pengalihan kepemilikan dan penghapusan perusahaan hanya tersedia bagi akun dengan peran Owner.
                    </p>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </>
      )}

      {/* AlertDialog: Transfer Ownership */}
      <AlertDialog open={transferOpen} onOpenChange={setTransferOpen}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Alihkan Kepemilikan Perusahaan</AlertDialogTitle>
            <AlertDialogDescription>
              Owner baru langsung aktif dan menanggung tagihan; peran Anda akan berubah menjadi Admin.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Pilih Anggota Tujuan</Label>
              <Select value={targetMemberId} onValueChange={setTargetMemberId}>
                <SelectTrigger>
                  <SelectValue placeholder="— Pilih anggota tujuan —" />
                </SelectTrigger>
                <SelectContent>
                  {members
                    .filter((m) => m.role !== 'owner')
                    .map((m) => (
                      <SelectItem key={m.id} value={String(m.id)}>
                        {m.fullName} ({m.email}) — {m.role}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Ketik Kalimat Konfirmasi</Label>
              <code className="block rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] leading-relaxed text-amber-950">
                {TRANSFER_CONFIRMATION}
              </code>
              <Input
                value={transferText}
                onChange={(e) => setTransferText(e.target.value)}
                placeholder="Ketik kalimat konfirmasi di atas..."
              />
            </div>
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <Button
              type="button"
              variant="warning"
              disabled={!targetMemberId || transferText.trim() !== TRANSFER_CONFIRMATION}
              onClick={() => void handleTransfer()}
            >
              Alihkan Kepemilikan
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* AlertDialog: Delete Company */}
      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">Hapus Perusahaan Permanen</AlertDialogTitle>
            <AlertDialogDescription>
              Data perusahaan tidak dapat dipulihkan, slug terkunci selamanya, dan sisa tagihan beralih menjadi Personal
              Invoice.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-2">
            <Label>Ketik Kalimat Konfirmasi</Label>
            <code className="block rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] leading-relaxed text-red-950">
              {DELETE_CONFIRMATION}
            </code>
            <Input
              value={deleteText}
              onChange={(e) => setDeleteText(e.target.value)}
              placeholder="Ketik kalimat konfirmasi penghapusan..."
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteText.trim() !== DELETE_CONFIRMATION}
              onClick={() => void handleDelete()}
            >
              Ya, Hapus Permanen
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
