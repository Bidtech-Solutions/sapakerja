'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  Plus,
  Users,
  Edit3,
  UserPlus,
  Trash2,
  Mail,
  Link2,
  KeyRound,
  Copy,
  Shield,
  MoreHorizontal,
  Upload,
  Briefcase,
  GraduationCap,
  BookOpen,
} from 'lucide-react';
import { API_BASE, apiFetch, apiJson } from '@/lib/api';
import type { CompanyInvitation, CompanyMemberItem, Employee } from '@/lib/types';
import { getInitials, useAdmin } from '@/components/dashboard/AdminProvider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

function CompanyMembersV2View() {
  const { activeCompanyId, activeMembership } = useAdmin();
  const [members, setMembers] = useState<CompanyMemberItem[]>([]);
  const [invitations, setInvitations] = useState<CompanyInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'list' | 'email' | 'link' | 'create' | 'import'>('list');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importReport, setImportReport] = useState<{ imported: number; skipped: number; details: string[] } | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [createType, setCreateType] = useState<'general' | 'company_alias'>('company_alias');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [memberToRemove, setMemberToRemove] = useState<CompanyMemberItem | null>(null);
  const [memberToReset, setMemberToReset] = useState<CompanyMemberItem | null>(null);
  const [resetNewPw, setResetNewPw] = useState('');

  const isOwner = activeMembership?.role === 'owner';
  const companySlug = activeMembership?.companySlug || '';

  const loadAll = useCallback(async () => {
    if (!activeCompanyId) return;
    try {
      const [mRes, iRes] = await Promise.all([
        apiJson<CompanyMemberItem[]>(`/companies/${activeCompanyId}/members`),
        apiJson<CompanyInvitation[]>(`/companies/${activeCompanyId}/invitations`),
      ]);
      if (mRes.ok && Array.isArray(mRes.data)) setMembers(mRes.data);
      if (iRes.ok && Array.isArray(iRes.data)) setInvitations(iRes.data);
    } finally {
      setLoading(false);
    }
  }, [activeCompanyId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleRole = useCallback(
    async (m: CompanyMemberItem) => {
      if (!activeCompanyId) return;
      const nextRole = m.role === 'admin' ? 'employee' : 'admin';
      const r = await apiJson(`/companies/${activeCompanyId}/members/${m.id}/role`, {
        method: 'PUT',
        body: JSON.stringify({ role: nextRole }),
      });
      if (!r.ok) {
        toast.error(r.message || 'Gagal mengubah peran.');
        return;
      }
      toast.success(`Peran ${m.fullName} diubah menjadi ${nextRole === 'admin' ? 'Admin' : 'Karyawan'}.`);
      void loadAll();
    },
    [activeCompanyId, loadAll],
  );

  const confirmRemoveMember = async () => {
    if (!activeCompanyId || !memberToRemove) return;
    setBusy(true);
    const r = await apiJson(`/companies/${activeCompanyId}/members/${memberToRemove.id}`, {
      method: 'DELETE',
    });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal mengeluarkan anggota.');
      return;
    }
    toast.success(`${memberToRemove.fullName} berhasil dikeluarkan dari perusahaan.`);
    setMemberToRemove(null);
    void loadAll();
  };

  const confirmResetAliasPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompanyId || !memberToReset || resetNewPw.length < 6) return;
    setBusy(true);
    const r = await apiJson(`/companies/${activeCompanyId}/members/${memberToReset.id}/reset-password`, {
      method: 'POST',
      body: JSON.stringify({ newPassword: resetNewPw }),
    });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal mereset kata sandi.');
      return;
    }
    toast.success(`Kata sandi ${memberToReset.email} berhasil direset.`);
    setMemberToReset(null);
    setResetNewPw('');
  };

  const handleInviteEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompanyId) return;
    setBusy(true);
    const r = await apiJson(`/companies/${activeCompanyId}/invitations/email`, {
      method: 'POST',
      body: JSON.stringify({ email: inviteEmail.trim().toLowerCase() }),
    });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal mengirim undangan email.');
      return;
    }
    setInviteEmail('');
    toast.success('Tautan undangan telah dikirim ke email karyawan.');
    void loadAll();
  };

  const handleCreateLink = async () => {
    if (!activeCompanyId) return;
    setBusy(true);
    const r = await apiJson(`/companies/${activeCompanyId}/invitations/link`, { method: 'POST' });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal membuat tautan undangan.');
      return;
    }
    toast.success('Tautan undangan 24 jam berhasil dibuat.');
    void loadAll();
  };

  const handleRequestCreateOTP = async () => {
    if (!activeCompanyId || !email.trim()) return;
    setBusy(true);
    const r = await apiJson(`/companies/${activeCompanyId}/members/create-account/request-otp`, {
      method: 'POST',
      body: JSON.stringify({ email: email.trim().toLowerCase() }),
    });
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal mengirim OTP ke email karyawan.');
      return;
    }
    setOtpRequested(true);
    toast.success('Kode OTP 6 digit telah dikirim ke email karyawan.');
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCompanyId) return;
    setBusy(true);
    const r = await apiJson<{ action?: string; message?: string }>(
      `/companies/${activeCompanyId}/members/create-account`,
      {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          emailType: createType,
          email: createType === 'general' ? email.trim().toLowerCase() : '',
          username: createType === 'company_alias' ? username.trim().toLowerCase() : '',
          password,
          otpCode: createType === 'general' ? otpCode.trim() : '',
        }),
      },
    );
    setBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal membuatkan akun karyawan.');
      return;
    }
    setFullName('');
    setEmail('');
    setUsername('');
    setPassword('');
    setOtpCode('');
    setOtpRequested(false);
    toast.success(r.data?.message || 'Akun karyawan berhasil dibuat dan langsung bergabung.');
    setTab('list');
    void loadAll();
  };

  const handleImportSubmit = async () => {
    if (!activeCompanyId || !importFile) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      const token = localStorage.getItem('admin_token');
      const res = await fetch(`${API_BASE}/companies/${activeCompanyId}/members/import`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        body: fd,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json?.message || 'Gagal mengimpor file karyawan.');
      } else {
        const rep = json?.data;
        setImportReport(rep);
        toast.success(`Impor selesai: ${rep?.imported ?? 0} ditambahkan, ${rep?.skipped ?? 0} dilewati.`);
        setImportFile(null);
        void loadAll();
      }
    } catch {
      toast.error('Server tidak dapat dihubungi.');
    } finally {
      setBusy(false);
    }
  };

  const adminCount = members.filter((m) => m.role === 'owner' || m.role === 'admin').length;
  const activeLinksCount = invitations.filter((i) => i.type === 'link').length;
  const freeQuotaPct = Math.min(100, Math.round((Math.min(5, members.length) / 5) * 100));

  const columns: DataTableColumnDef<CompanyMemberItem>[] = useMemo(
    () => [
      {
        accessorKey: 'fullName',
        header: 'Karyawan',
        cell: ({ row }) => {
          const m = row.original;
          return (
            <div className="flex items-center gap-2.5">
              <Avatar className="size-8">
                <AvatarFallback className="text-[11px]">{getInitials(m.fullName)}</AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <div className="font-semibold text-foreground truncate">{m.fullName}</div>
                <div className="text-[11px] text-muted-foreground truncate">{m.email}</div>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'role',
        header: 'Peran',
        cell: ({ row }) => {
          const r = row.original.role;
          if (r === 'owner') return <Badge variant="default">Owner</Badge>;
          if (r === 'admin') return <Badge variant="success">Admin</Badge>;
          return <Badge variant="secondary">Karyawan</Badge>;
        },
      },
      {
        accessorKey: 'isLocked',
        header: 'Status',
        cell: ({ row }) =>
          row.original.isLocked ? (
            <Badge variant="destructive">Terkunci (Tagihan)</Badge>
          ) : (
            <Badge variant="success">Aktif</Badge>
          ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Aksi</div>,
        enableSorting: false,
        cell: ({ row }) => {
          const m = row.original;
          const canRole = isOwner && m.role !== 'owner';
          const canReset = m.email.endsWith(`@${companySlug}.sapakerja.com`);
          const canRemove = m.role !== 'owner';
          if (!canRole && !canReset && !canRemove) {
            return <div className="text-right text-xs text-muted-foreground">—</div>;
          }
          return (
            <div className="flex justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="iconSm" aria-label={`Aksi untuk ${m.fullName}`}>
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canRole && (
                    <DropdownMenuItem onSelect={() => void handleToggleRole(m)}>
                      <Shield /> {m.role === 'admin' ? 'Cabut Hak Admin' : 'Jadikan Admin'}
                    </DropdownMenuItem>
                  )}
                  {canReset && (
                    <DropdownMenuItem
                      onSelect={() => {
                        setMemberToReset(m);
                        setResetNewPw('');
                      }}
                    >
                      <KeyRound /> Reset Kata Sandi
                    </DropdownMenuItem>
                  )}
                  {canRemove && (
                    <>
                      {(canRole || canReset) && <DropdownMenuSeparator />}
                      <DropdownMenuItem variant="destructive" onSelect={() => setMemberToRemove(m)}>
                        <Trash2 /> Keluarkan Anggota
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          );
        },
      },
    ],
    [companySlug, handleToggleRole, isOwner],
  );

  const pendingEmailInvites = invitations.filter((i) => i.type === 'email' && !i.acceptedAt);
  const linkInvites = invitations.filter((i) => i.type === 'link');

  return (
    <div className="space-y-6">
      {/* Page Hero */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Organisasi</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Karyawan &amp; Undangan</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Kelola anggota {activeMembership?.companyName} · Paket {activeMembership?.planName}
          </p>
        </div>
        <Button type="button" onClick={() => setTab('email')}>
          <UserPlus className="size-4" /> Undang Karyawan
        </Button>
      </div>

      {/* 3 Bento KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="p-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Total Anggota</span>
            <div className="flex size-8 items-center justify-center rounded-lg bg-accent text-primary">
              <Users className="size-4" />
            </div>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-3xl font-extrabold tabular-nums text-foreground">{members.length}</span>
            <span className="text-[11px] text-muted-foreground tabular-nums">
              {Math.min(5, members.length)}/5 gratis
            </span>
          </div>
          <Progress value={freeQuotaPct} className="h-1.5" />
        </Card>

        <Card className="p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Owner &amp; Admin</span>
            <div className="flex size-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
              <Shield className="size-4" />
            </div>
          </div>
          <div className="text-3xl font-extrabold tabular-nums text-foreground">{adminCount}</div>
          <p className="text-xs text-muted-foreground">Memiliki akses dashboard HR</p>
        </Card>

        <Card className="p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">Tautan Undangan Aktif</span>
            <div className="flex size-8 items-center justify-center rounded-lg bg-surface-subtle text-muted-foreground">
              <Link2 className="size-4" />
            </div>
          </div>
          <div className="text-3xl font-extrabold tabular-nums text-foreground">{activeLinksCount}</div>
          <p className="text-xs text-muted-foreground">Berlaku 24 jam sejak dibuat</p>
        </Card>
      </div>

      {/* 5-Mode Tabs */}
      <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)} className="space-y-4">
        <TabsList className="w-full sm:w-fit flex-wrap h-auto">
          <TabsTrigger value="list">Daftar Anggota ({members.length})</TabsTrigger>
          <TabsTrigger value="email">Undang Email</TabsTrigger>
          <TabsTrigger value="link">Tautan 24 Jam</TabsTrigger>
          <TabsTrigger value="create">Buatkan Akun</TabsTrigger>
          <TabsTrigger value="import">Impor Excel/CSV</TabsTrigger>
        </TabsList>

        <TabsContent value="list">
          <DataTable
            columns={columns}
            data={members}
            loading={loading}
            skeletonRows={4}
            searchPlaceholder="Cari nama atau email anggota..."
            emptyTitle="Belum ada anggota terdaftar"
            emptyDescription="Undang karyawan lewat email, tautan 24 jam, atau buatkan akun dari tab di atas."
            emptyIcon={<Users className="size-5" />}
          />
        </TabsContent>

        <TabsContent value="email" className="max-w-2xl space-y-4">
          <Card>
            <CardHeader className="border-b border-border/70">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
                  <Mail className="size-4" />
                </div>
                <div>
                  <CardTitle>Undang Karyawan via Email</CardTitle>
                  <CardDescription>
                    Tautan dikirim ke email karyawan dan langsung muncul di notifikasi bila akun sudah terdaftar.
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-5">
              <form onSubmit={handleInviteEmail} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="invite-email">Alamat Email Karyawan</Label>
                  <Input
                    id="invite-email"
                    type="email"
                    placeholder="karyawan@email.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    required
                  />
                </div>
                <Button type="submit" disabled={busy}>
                  <Mail className="size-4" /> {busy ? 'Mengirim...' : 'Kirim Tautan Undangan'}
                </Button>
              </form>
            </CardContent>
          </Card>

          {pendingEmailInvites.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle>Undangan Email Menunggu Diterima ({pendingEmailInvites.length})</CardTitle>
                <CardDescription>Anda juga dapat menyalin tautan undangan untuk dikirim lewat chat.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {pendingEmailInvites.map((inv) => {
                  const shareUrl =
                    inv.inviteUrl ||
                    (typeof window !== 'undefined' ? `${window.location.origin}/invite/${inv.token}` : `/invite/${inv.token}`);
                  return (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-foreground">{inv.email}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          Berlaku hingga{' '}
                          {new Date(inv.expiresAt).toLocaleString('id-ID', {
                            day: 'numeric',
                            month: 'short',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void navigator.clipboard?.writeText(shareUrl);
                          toast.success(`Tautan untuk ${inv.email} disalin.`);
                        }}
                      >
                        <Copy className="size-3.5" /> Salin Tautan
                      </Button>
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          )}
        </TabsContent>

        <TabsContent value="link">
          <Card>
            <CardHeader className="border-b border-border/70 flex-row flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
                  <Link2 className="size-4" />
                </div>
                <div>
                  <CardTitle>Tautan Undangan (Berlaku 24 Jam)</CardTitle>
                  <CardDescription>
                    Bagikan ke WhatsApp tim. Penerima cukup masuk/daftar lalu langsung bergabung otomatis.
                  </CardDescription>
                </div>
              </div>
              <Button type="button" onClick={() => void handleCreateLink()} disabled={busy}>
                <Plus className="size-4" /> Buat Tautan Baru
              </Button>
            </CardHeader>
            <CardContent className="pt-5">
              {linkInvites.length === 0 ? (
                <div className="py-10 text-center space-y-1.5">
                  <div className="text-sm font-bold text-foreground">Belum ada tautan undangan aktif</div>
                  <p className="text-xs text-muted-foreground">Klik Buat Tautan Baru di atas untuk membuat tautan 24 jam.</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {linkInvites.map((inv) => {
                    const shareUrl =
                      inv.inviteUrl ||
                      (typeof window !== 'undefined' ? `${window.location.origin}/invite/${inv.token}` : `/invite/${inv.token}`);
                    return (
                      <div
                        key={inv.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface-subtle px-4 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <a
                            href={shareUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="break-all font-mono text-xs font-semibold text-primary hover:underline"
                          >
                            {shareUrl}
                          </a>
                          <div className="mt-1 text-[11px] text-muted-foreground tabular-nums">
                            Berlaku hingga{' '}
                            {new Date(inv.expiresAt).toLocaleString('id-ID', {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            void navigator.clipboard?.writeText(shareUrl);
                            toast.success('Tautan undangan disalin ke clipboard.');
                          }}
                        >
                          <Copy className="size-3.5" /> Salin
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="create" className="max-w-xl">
          <Card>
            <CardHeader className="border-b border-border/70">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
                  <UserPlus className="size-4" />
                </div>
                <div>
                  <CardTitle>Buatkan Akun Karyawan</CardTitle>
                  <CardDescription>Karyawan wajib mengganti kata sandi pada login pertama.</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-5">
              <form onSubmit={handleCreateAccount} className="space-y-4">
                <Tabs
                  value={createType}
                  onValueChange={(v) => setCreateType(v as typeof createType)}
                  className="gap-0"
                >
                  <TabsList className="grid w-full grid-cols-2">
                    <TabsTrigger value="company_alias">@{companySlug}.sapakerja.com</TabsTrigger>
                    <TabsTrigger value="general">Email Umum (OTP)</TabsTrigger>
                  </TabsList>
                </Tabs>

                <div className="space-y-1.5">
                  <Label htmlFor="cr-fullname">Nama Lengkap</Label>
                  <Input
                    id="cr-fullname"
                    placeholder="Nama lengkap karyawan"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                  />
                </div>

                {createType === 'company_alias' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="cr-username">Username Perusahaan</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="cr-username"
                        placeholder="mis. budi.santoso"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        required
                      />
                      <span className="shrink-0 text-xs font-semibold text-primary">
                        @{companySlug}.sapakerja.com
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <Label htmlFor="cr-email">Email Karyawan</Label>
                      <div className="flex gap-2">
                        <Input
                          id="cr-email"
                          type="email"
                          placeholder="email.karyawan@gmail.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          required
                        />
                        <Button type="button" variant="soft" onClick={() => void handleRequestCreateOTP()} disabled={busy}>
                          Kirim OTP
                        </Button>
                      </div>
                    </div>
                    {otpRequested && (
                      <div className="space-y-1.5">
                        <Label>Kode OTP 6 Digit</Label>
                        <InputOTP maxLength={6} value={otpCode} onChange={setOtpCode}>
                          <InputOTPGroup>
                            {[0, 1, 2, 3, 4, 5].map((i) => (
                              <InputOTPSlot key={i} index={i} />
                            ))}
                          </InputOTPGroup>
                        </InputOTP>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label htmlFor="cr-pw">Kata Sandi Sementara (min. 6 karakter)</Label>
                  <Input
                    id="cr-pw"
                    type="password"
                    minLength={6}
                    placeholder="Kata sandi pertama"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>

                <Button type="submit" disabled={busy}>
                  {busy ? 'Memproses...' : 'Buat Akun & Masukkan ke Perusahaan'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="import" className="max-w-2xl">
          <Card>
            <CardHeader className="border-b border-border/70">
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-xl bg-accent text-primary">
                  <Upload className="size-4" />
                </div>
                <div>
                  <CardTitle>Impor Karyawan Massal (.xlsx / .csv)</CardTitle>
                  <CardDescription>Header baris pertama: nama, email/username, password, divisi, jabatan</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-5 space-y-4">
              <p className="text-xs leading-relaxed text-muted-foreground">
                Jika kolom kedua berupa username tanpa <code>@</code>, akun otomatis dibuatkan dengan format{' '}
                <code className="rounded bg-surface-subtle px-1 py-0.5 text-primary">username@{companySlug}.sapakerja.com</code>.
              </p>
              <Input
                type="file"
                accept=".xlsx,.csv"
                onChange={(e) => {
                  setImportFile(e.target.files?.[0] ?? null);
                  setImportReport(null);
                }}
              />
              <Button type="button" disabled={!importFile || busy} onClick={() => void handleImportSubmit()}>
                <Upload className="size-4" /> {busy ? 'Mengimpor...' : 'Unggah & Impor Karyawan'}
              </Button>
              {importReport && importReport.details?.length > 0 && (
                <Alert variant="warning">
                  <div>
                    <AlertTitle>Catatan baris dilewati:</AlertTitle>
                    <AlertDescription>
                      <ul className="mt-1 list-disc pl-4 space-y-0.5">
                        {importReport.details.slice(0, 10).map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </div>
                </Alert>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* AlertDialog Keluarkan Anggota */}
      <AlertDialog open={Boolean(memberToRemove)} onOpenChange={(open) => !open && !busy && setMemberToRemove(null)}>
        <AlertDialogContent>
          {memberToRemove && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Keluarkan Anggota</AlertDialogTitle>
                <AlertDialogDescription>
                  Apakah Anda yakin ingin mengeluarkan <strong>{memberToRemove.fullName}</strong> (
                  {memberToRemove.email}) dari perusahaan ini? Akses presensi akan segera dicabut.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>Batal</AlertDialogCancel>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void confirmRemoveMember()}
                >
                  {busy ? 'Memproses...' : 'Ya, Keluarkan'}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog Reset Kata Sandi Akun Alias */}
      <Dialog open={Boolean(memberToReset)} onOpenChange={(open) => !open && !busy && setMemberToReset(null)}>
        <DialogContent>
          {memberToReset && (
            <form onSubmit={confirmResetAliasPassword} className="space-y-4">
              <DialogHeader>
                <DialogTitle>Reset Kata Sandi Karyawan</DialogTitle>
                <DialogDescription>
                  Tetapkan kata sandi sementara baru untuk <strong>{memberToReset.email}</strong>.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-1.5">
                <Label htmlFor="reset-alias-pw">Kata Sandi Baru (min. 6 karakter)</Label>
                <Input
                  id="reset-alias-pw"
                  type="password"
                  minLength={6}
                  placeholder="Masukkan kata sandi baru"
                  value={resetNewPw}
                  onChange={(e) => setResetNewPw(e.target.value)}
                  required
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setMemberToReset(null)} disabled={busy}>
                  Batal
                </Button>
                <Button type="submit" disabled={busy || resetNewPw.length < 6}>
                  {busy ? 'Menyimpan...' : 'Simpan Kata Sandi'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LegacyEmployeesPage() {
  const router = useRouter();
  const { employeesData, updateEmployees: setEmployeesData, employeesView, setEmployeesView, dataReady } = useAdmin();
  const employeeToDelete = employeesView.employeeToDelete;
  const setEmployeeToDelete = useCallback(
    (emp: Employee | null) => setEmployeesView((prev) => ({ ...prev, employeeToDelete: emp })),
    [setEmployeesView],
  );
  const [selectedType, setSelectedType] = useState('Semua');
  const [isDeleting, setIsDeleting] = useState(false);

  const filtered = useMemo(
    () => (selectedType === 'Semua' ? employeesData : employeesData.filter((e) => e.type === selectedType)),
    [employeesData, selectedType],
  );

  const confirmDelete = async () => {
    if (!employeeToDelete) return;
    setIsDeleting(true);
    try {
      const emailQuery = employeeToDelete.email ? `?email=${encodeURIComponent(employeeToDelete.email)}` : '';
      const res = await apiFetch(`/employees/${employeeToDelete.id}${emailQuery}`, { method: 'DELETE' });
      const json: { message?: string } = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.message || 'Gagal menghapus karyawan.');
      setEmployeesData((prev) =>
        prev.filter(
          (e) =>
            Number(e.id) !== Number(employeeToDelete.id) &&
            (!employeeToDelete.email || e.email?.toLowerCase() !== employeeToDelete.email.toLowerCase()),
        ),
      );
      toast.success(`Karyawan "${employeeToDelete.name || employeeToDelete.fullName}" berhasil dihapus.`);
      setEmployeeToDelete(null);
    } catch (err) {
      toast.error((err instanceof Error && err.message) || 'Terjadi kesalahan saat menghapus data.');
    } finally {
      setIsDeleting(false);
    }
  };

  const columns: DataTableColumnDef<Employee>[] = useMemo(
    () => [
      {
        accessorKey: 'name',
        header: 'Karyawan',
        cell: ({ row }) => {
          const emp = row.original;
          return (
            <div className="flex items-center gap-2.5">
              <Avatar className="size-8">
                <AvatarImage src={emp.avatar || '/images/default-avatar.webp'} alt={emp.name} />
                <AvatarFallback className="text-[11px]">{getInitials(emp.name)}</AvatarFallback>
              </Avatar>
              <div>
                <div className="font-semibold text-foreground">{emp.name}</div>
                <div className="text-[11px] text-muted-foreground">{emp.email}</div>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'role',
        header: 'Jabatan',
        cell: ({ row }) => <span className="font-medium text-foreground">{row.original.role || '—'}</span>,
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
        id: 'actions',
        header: () => <div className="text-right">Aksi</div>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex justify-end gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => router.push(`/employees/${row.original.id}/edit`)}
            >
              <Edit3 className="size-3.5" /> Edit
            </Button>
            <Button
              type="button"
              variant="destructiveSoft"
              size="sm"
              onClick={() => setEmployeeToDelete(row.original)}
            >
              <Trash2 className="size-3.5" /> Hapus
            </Button>
          </div>
        ),
      },
    ],
    [router, setEmployeeToDelete],
  );

  const totalKaryawan = employeesData.filter((e) => e.type === 'Karyawan').length;
  const totalMagang = employeesData.filter((e) => e.type === 'Magang').length;
  const totalPKL = employeesData.filter((e) => e.type === 'PKL').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Direktori Tim</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Data Karyawan</h1>
          <p className="mt-1 text-sm text-muted-foreground">Kelola seluruh akun karyawan, magang, dan PKL.</p>
        </div>
        <Button type="button" onClick={() => router.push('/employees/new')}>
          <UserPlus className="size-4" /> Tambah Karyawan
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4 flex-row items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-muted-foreground">Total Staf</div>
            <div className="mt-1 text-2xl font-extrabold tabular-nums">{employeesData.length}</div>
          </div>
          <Users className="size-5 text-primary" />
        </Card>
        <Card className="p-4 flex-row items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-muted-foreground">Karyawan</div>
            <div className="mt-1 text-2xl font-extrabold tabular-nums">{totalKaryawan}</div>
          </div>
          <Briefcase className="size-5 text-emerald-600" />
        </Card>
        <Card className="p-4 flex-row items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-muted-foreground">Magang</div>
            <div className="mt-1 text-2xl font-extrabold tabular-nums">{totalMagang}</div>
          </div>
          <GraduationCap className="size-5 text-sky-600" />
        </Card>
        <Card className="p-4 flex-row items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-muted-foreground">PKL</div>
            <div className="mt-1 text-2xl font-extrabold tabular-nums">{totalPKL}</div>
          </div>
          <BookOpen className="size-5 text-amber-600" />
        </Card>
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        loading={!dataReady}
        skeletonRows={5}
        searchPlaceholder="Cari nama, email, atau jabatan..."
        toolbarLeft={
          <Tabs value={selectedType} onValueChange={setSelectedType} className="gap-0">
            <TabsList>
              <TabsTrigger value="Semua">Semua</TabsTrigger>
              <TabsTrigger value="Karyawan">Karyawan</TabsTrigger>
              <TabsTrigger value="Magang">Magang</TabsTrigger>
              <TabsTrigger value="PKL">PKL</TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />

      <AlertDialog open={Boolean(employeeToDelete)} onOpenChange={(open) => !open && !isDeleting && setEmployeeToDelete(null)}>
        <AlertDialogContent>
          {employeeToDelete && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>Hapus Data Karyawan?</AlertDialogTitle>
                <AlertDialogDescription>
                  Akun <strong>{employeeToDelete.name || employeeToDelete.fullName}</strong> beserta hak akses login
                  dan riwayat presensinya akan dihapus permanen.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={isDeleting}>Batal</AlertDialogCancel>
                <Button type="button" variant="destructive" disabled={isDeleting} onClick={() => void confirmDelete()}>
                  {isDeleting ? 'Menghapus...' : 'Ya, Hapus Permanen'}
                </Button>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export default function Page() {
  const { activeCompanyId } = useAdmin();
  if (activeCompanyId) return <CompanyMembersV2View />;
  return <LegacyEmployeesPage />;
}
