'use client';

import React, { useState, useRef, useEffect } from 'react';
import { toast } from 'sonner';
import {
  User,
  ShieldCheck,
  Mail,
  AlertTriangle,
  Eye,
  EyeOff,
  Save,
  UploadCloud,
  Trash2,
  Check,
  AlertCircle,
  Link2,
} from 'lucide-react';
import { getInitials, useAdmin } from '@/components/dashboard/AdminProvider';
import { apiFetch, apiJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { LinkedIdentity } from '@/lib/types';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

type SettingsSection = 'profile' | 'security' | 'email' | 'danger';

function evaluatePasswordStrength(pwd: string) {
  if (!pwd) return { score: 0, pct: 0, label: 'Belum Diisi', color: 'bg-surface-subtle', text: 'text-muted-foreground', hint: '' };
  let score = 0;
  if (pwd.length >= 8) score += 1;
  if (/[a-z]/.test(pwd) && /[A-Z]/.test(pwd)) score += 1;
  if (/[0-9]/.test(pwd)) score += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) score += 1;
  if (pwd.length >= 12) score += 1;

  if (pwd.length < 6 || score <= 1) {
    return { score: 1, pct: 25, label: 'Sangat Lemah', color: 'bg-red-500', text: 'text-red-600', hint: 'Gunakan minimal 8 karakter dengan kombinasi huruf dan angka.' };
  }
  if (score === 2) {
    return { score: 2, pct: 50, label: 'Cukup', color: 'bg-amber-500', text: 'text-amber-600', hint: 'Tambahkan huruf kapital dan simbol (!@#$) agar lebih aman.' };
  }
  if (score === 3 || (score === 4 && pwd.length < 10)) {
    return { score: 3, pct: 75, label: 'Kuat', color: 'bg-sky-500', text: 'text-sky-700', hint: 'Kata sandi kuat dan aman untuk akun Anda.' };
  }
  return { score: 4, pct: 100, label: 'Sangat Kuat', color: 'bg-emerald-600', text: 'text-emerald-700', hint: 'Proteksi maksimal dengan kombinasi karakter lengkap.' };
}

export default function SettingsPage() {
  const { adminData, setAdminData, refreshContext, handleLogout } = useAdmin();
  const [section, setSection] = useState<SettingsSection>('profile');

  // Profile & Password state
  const [name, setName] = useState(adminData?.name || '');
  const [email, setEmail] = useState(adminData?.email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [confirmRemovePhoto, setConfirmRemovePhoto] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Email OTP & OAuth & Delete Account state
  const [identities, setIdentities] = useState<LinkedIdentity[]>([]);
  const [newEmail, setNewEmail] = useState('');
  const [emailOtp, setEmailOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [emailBusy, setEmailBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    if (adminData?.name) setName(adminData.name);
    if (adminData?.email) setEmail(adminData.email);
  }, [adminData?.name, adminData?.email]);

  useEffect(() => {
    apiJson<LinkedIdentity[]>('/auth/identities').then((r) => {
      if (r.ok && Array.isArray(r.data)) setIdentities(r.data);
    });
  }, []);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = setInterval(() => {
      setOtpCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [otpCooldown]);

  const strength = evaluatePasswordStrength(newPassword);
  const isCompanyAlias = adminData.email?.toLowerCase().endsWith('.sapakerja.com');

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Ukuran file foto profil maksimal 2 MB.');
      return;
    }
    const imageUrl = URL.createObjectURL(file);
    setAdminData((prev) => {
      const updated = { ...prev, avatar: imageUrl };
      try {
        localStorage.setItem('admin_profile', JSON.stringify(updated));
      } catch {}
      return updated;
    });
    toast.success('Foto profil berhasil diperbarui.');
  };

  const executeRemovePhoto = () => {
    setConfirmRemovePhoto(false);
    setAdminData((prev) => {
      const updated = { ...prev, avatar: '' };
      try {
        localStorage.setItem('admin_profile', JSON.stringify(updated));
      } catch {}
      return updated;
    });
    apiFetch('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify({ fullName: name, avatarUrl: '' }),
    }).catch(() => {});
    toast.success('Foto profil telah dihapus.');
  };

  const handleSaveProfileOrPassword = async (e: React.FormEvent, mode: 'profile' | 'password') => {
    e.preventDefault();
    if (mode === 'password') {
      if (!newPassword) {
        toast.error('Masukkan kata sandi baru terlebih dahulu.');
        return;
      }
      if (!currentPassword) {
        toast.error('Masukkan kata sandi saat ini untuk memverifikasi perubahan.');
        return;
      }
      if (newPassword === currentPassword) {
        toast.error('Kata sandi baru tidak boleh sama dengan kata sandi saat ini.');
        return;
      }
      if (newPassword.length < 6) {
        toast.error('Kata sandi baru minimal 6 karakter.');
        return;
      }
      if (newPassword !== confirmPassword) {
        toast.error('Konfirmasi kata sandi baru tidak cocok.');
        return;
      }
    }

    setSavingProfile(true);
    try {
      const res = await apiFetch('/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          fullName: name,
          currentPassword: mode === 'password' ? currentPassword : undefined,
          newPassword: mode === 'password' ? newPassword : undefined,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.message || 'Gagal menyimpan perubahan.');
        return;
      }
    } catch {
      toast.error('Server tidak dapat dihubungi. Perubahan belum disimpan.');
      return;
    } finally {
      setSavingProfile(false);
    }

    const updatedProfile = { ...adminData, name };
    try {
      localStorage.setItem('admin_profile', JSON.stringify(updatedProfile));
    } catch {}
    setAdminData(updatedProfile);

    if (mode === 'password') {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Kata sandi berhasil diperbarui.');
    } else {
      toast.success('Profil berhasil diperbarui.');
    }
  };

  const requestEmailOtp = async () => {
    const cleaned = newEmail.trim().toLowerCase();
    if (!cleaned || emailBusy) return;
    setEmailBusy(true);
    const r = await apiJson<{ message?: string; newEmail?: string }>('/auth/email/change-request', {
      method: 'POST',
      body: JSON.stringify({ newEmail: cleaned }),
    });
    setEmailBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal mengirim OTP ubah email.');
      return;
    }
    setNewEmail(r.data?.newEmail || cleaned);
    setOtpSent(true);
    setOtpCooldown(60);
    toast.success(`Kode OTP 6 digit telah dikirim ke ${r.data?.newEmail || cleaned}.`);
  };

  const handleVerifyEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (emailBusy) return;
    const cleaned = newEmail.trim().toLowerCase();
    setEmailBusy(true);
    const r = await apiJson<{ message?: string; user?: { email?: string } }>('/auth/email/change-verify', {
      method: 'POST',
      body: JSON.stringify({ newEmail: cleaned, code: emailOtp.trim() }),
    });
    setEmailBusy(false);
    if (!r.ok) {
      toast.error(r.message || 'Kode verifikasi tidak valid.');
      return;
    }
    const updatedEmail = r.data?.user?.email || cleaned;
    setAdminData((prev) => {
      const next = { ...prev, email: updatedEmail };
      try {
        localStorage.setItem('admin_profile', JSON.stringify(next));
      } catch {}
      return next;
    });
    setOtpSent(false);
    setOtpCooldown(0);
    setNewEmail('');
    setEmailOtp('');
    toast.success(`Email utama berhasil diubah menjadi ${updatedEmail}.`);
    await refreshContext();
  };

  const handleUnlink = async (provider: string) => {
    const r = await apiJson(`/auth/identities/${provider}`, { method: 'DELETE' });
    if (!r.ok) {
      toast.error(r.message || 'Gagal memutus tautan.');
      return;
    }
    setIdentities((prev) => prev.filter((i) => i.provider !== provider));
    toast.success(`Tautan ${provider} berhasil diputus.`);
  };

  const handleDeleteAccount = async () => {
    const r = await apiJson('/auth/account', { method: 'DELETE' });
    setConfirmDeleteOpen(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal menghapus akun.');
      return;
    }
    toast.success('Akun SapaKerja telah dihapus.');
    handleLogout();
  };

  const navItems: { id: SettingsSection; label: string; desc: string; icon: React.ComponentType<{ className?: string }>; danger?: boolean }[] = [
    { id: 'profile', label: 'Profil & Foto', desc: 'Nama lengkap & avatar', icon: User },
    { id: 'security', label: 'Keamanan & Sandi', desc: 'Ubah kata sandi akun', icon: ShieldCheck },
    { id: 'email', label: 'Email & OAuth', desc: 'Verifikasi OTP & Google/Apple', icon: Mail },
    { id: 'danger', label: 'Zona Bahaya', desc: 'Hapus akun permanen', icon: AlertTriangle, danger: true },
  ];

  return (
    <div className="space-y-6">
      {/* Page Hero */}
      <div>
        <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Akun Pribadi</div>
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Pengaturan Akun</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Kelola identitas personal, kata sandi, alamat email utama, dan akun OAuth yang tertaut.
        </p>
      </div>

      {isCompanyAlias && (
        <Alert variant="warning">
          <AlertCircle />
          <AlertDescription>
            Email utama Anda masih alamat internal perusahaan (<strong>{adminData.email}</strong>). Disarankan mengganti
            ke email pribadi di tab <strong>Email &amp; OAuth</strong> agar menerima kode reset sandi &amp; undangan.
          </AlertDescription>
        </Alert>
      )}

      {/* Vertical Sub-Nav Layout (3 : 9) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* Left Vertical Navigation */}
        <Card className="lg:col-span-3 p-2 lg:sticky lg:top-20">
          <nav aria-label="Kategori pengaturan" className="flex flex-row overflow-x-auto lg:flex-col gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={cn(
                    'flex shrink-0 lg:w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
                    active
                      ? item.danger
                        ? 'bg-red-50 text-red-700 font-bold'
                        : 'bg-accent text-accent-foreground font-bold'
                      : item.danger
                        ? 'text-red-600 hover:bg-red-50/70'
                        : 'text-foreground/80 hover:bg-surface-subtle',
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold leading-tight">{item.label}</div>
                    <div className="hidden lg:block truncate text-[10px] opacity-75 mt-0.5">{item.desc}</div>
                  </div>
                </button>
              );
            })}
          </nav>
        </Card>

        {/* Right Content Area */}
        <div className="lg:col-span-9 space-y-5">
          {section === 'profile' && (
            <Card>
              <CardHeader className="border-b border-border/70">
                <CardTitle>Profil &amp; Identitas Personal</CardTitle>
                <CardDescription>Perubahan nama dan foto langsung tersinkronisasi di seluruh perusahaan Anda.</CardDescription>
              </CardHeader>
              <CardContent className="pt-6 space-y-6">
                {/* Avatar Bar */}
                <div className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-surface-subtle p-4">
                  <Avatar className="size-18 border-2 border-card shadow-sm">
                    <AvatarImage src={adminData.avatar || '/images/default-avatar.webp'} alt={name || 'Profil'} />
                    <AvatarFallback className="text-lg">{getInitials(name || adminData.name || 'AK')}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-sm font-bold text-foreground">Foto Profil</div>
                    <p className="text-xs text-muted-foreground">Format JPG atau PNG, ukuran maksimal 2 MB.</p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <input
                        type="file"
                        ref={fileInputRef}
                        className="hidden"
                        accept="image/png,image/jpeg"
                        onChange={handleImageUpload}
                      />
                      <Button type="button" size="sm" onClick={() => fileInputRef.current?.click()}>
                        <UploadCloud className="size-3.5" /> Unggah Foto Baru
                      </Button>
                      <Button
                        type="button"
                        variant="destructiveSoft"
                        size="sm"
                        onClick={() => setConfirmRemovePhoto(true)}
                      >
                        <Trash2 className="size-3.5" /> Hapus Foto
                      </Button>
                    </div>
                  </div>
                </div>

                <form onSubmit={(e) => void handleSaveProfileOrPassword(e, 'profile')} className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-full-name">Nama Lengkap</Label>
                      <Input
                        id="admin-full-name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="admin-email">Email Login Utama</Label>
                      <Input id="admin-email" type="email" value={email} readOnly className="bg-surface-subtle text-muted-foreground" />
                    </div>
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setName(adminData.name);
                        toast.info('Perubahan dibatalkan.');
                      }}
                    >
                      Reset
                    </Button>
                    <Button type="submit" id="btn-save-settings" disabled={savingProfile}>
                      <Save className="size-4" /> {savingProfile ? 'Menyimpan...' : 'Simpan Profil'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {section === 'security' && (
            <Card>
              <CardHeader className="border-b border-border/70">
                <CardTitle>Keamanan &amp; Kata Sandi</CardTitle>
                <CardDescription>Gunakan kata sandi kuat untuk melindungi akses HR dan data perusahaan.</CardDescription>
              </CardHeader>
              <CardContent className="pt-6">
                <form onSubmit={(e) => void handleSaveProfileOrPassword(e, 'password')} className="space-y-4 max-w-xl">
                  <div className="space-y-1.5">
                    <Label htmlFor="current-pw">Kata Sandi Saat Ini</Label>
                    <div className="relative">
                      <Input
                        id="current-pw"
                        type={showCurrentPw ? 'text' : 'password'}
                        placeholder="Masukkan kata sandi saat ini"
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="pr-9"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrentPw((v) => !v)}
                        aria-label="Toggle password saat ini"
                        className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      >
                        {showCurrentPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="new-pw">Kata Sandi Baru</Label>
                      <div className="relative">
                        <Input
                          id="new-pw"
                          type={showNewPw ? 'text' : 'password'}
                          placeholder="Minimal 6 karakter"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          className="pr-9"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewPw((v) => !v)}
                          aria-label="Toggle password baru"
                          className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        >
                          {showNewPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="confirm-pw">Konfirmasi Kata Sandi Baru</Label>
                      <div className="relative">
                        <Input
                          id="confirm-pw"
                          type={showConfirmPw ? 'text' : 'password'}
                          placeholder="Ulangi kata sandi baru"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          className="pr-9"
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPw((v) => !v)}
                          aria-label="Toggle konfirmasi password"
                          className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        >
                          {showConfirmPw ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>
                      {confirmPassword && newPassword && (
                        <div
                          className={cn(
                            'flex items-center gap-1 text-[11px] font-semibold',
                            newPassword === confirmPassword ? 'text-emerald-600' : 'text-red-600',
                          )}
                        >
                          {newPassword === confirmPassword ? (
                            <>
                              <Check className="size-3.5" /> Kata sandi cocok
                            </>
                          ) : (
                            <>
                              <AlertCircle className="size-3.5" /> Kata sandi belum cocok
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {newPassword.length > 0 && (
                    <div className="rounded-xl border border-border bg-surface-subtle p-3.5 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-muted-foreground">Kekuatan Kata Sandi</span>
                        <span className={cn('font-bold', strength.text)}>{strength.label}</span>
                      </div>
                      <Progress value={strength.pct} indicatorClassName={strength.color} className="h-1.5" />
                      <p className="text-[11px] text-muted-foreground">{strength.hint}</p>
                    </div>
                  )}

                  <div className="flex justify-end pt-2">
                    <Button type="submit" disabled={savingProfile}>
                      <Save className="size-4" /> {savingProfile ? 'Menyimpan...' : 'Perbarui Kata Sandi'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {section === 'email' && (
            <div className="space-y-5">
              <Card>
                <CardHeader className="border-b border-border/70">
                  <CardTitle>Ubah Email Utama (Verifikasi OTP)</CardTitle>
                  <CardDescription>Ganti alamat email login dengan kode verifikasi 6 digit.</CardDescription>
                </CardHeader>
                <CardContent className="pt-5">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (otpSent) void handleVerifyEmailChange(e);
                      else void requestEmailOtp();
                    }}
                    className="space-y-4 max-w-lg"
                  >
                    <div className="space-y-1.5">
                      <Label htmlFor="change-email-input">Alamat Email Baru</Label>
                      <Input
                        id="change-email-input"
                        type="email"
                        placeholder="email.baru@pribadi.com"
                        value={newEmail}
                        onChange={(e) => setNewEmail(e.target.value)}
                        disabled={otpSent || emailBusy}
                        required
                      />
                    </div>

                    {otpSent && (
                      <div className="space-y-2">
                        <Label>Kode OTP 6 Digit</Label>
                        <InputOTP
                          maxLength={6}
                          value={emailOtp}
                          onChange={setEmailOtp}
                          disabled={emailBusy}
                        >
                          <InputOTPGroup>
                            {[0, 1, 2, 3, 4, 5].map((i) => (
                              <InputOTPSlot key={i} index={i} />
                            ))}
                          </InputOTPGroup>
                        </InputOTP>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      <Button type="submit" disabled={emailBusy || (otpSent && emailOtp.length < 6)}>
                        {emailBusy ? 'Memproses...' : otpSent ? 'Verifikasi & Simpan Email' : 'Kirim Kode OTP'}
                      </Button>
                      {otpSent && (
                        <>
                          <Button
                            type="button"
                            variant="soft"
                            size="sm"
                            disabled={otpCooldown > 0 || emailBusy}
                            onClick={() => void requestEmailOtp()}
                          >
                            {otpCooldown > 0 ? `Kirim Ulang (${otpCooldown}d)` : 'Kirim Ulang OTP'}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={emailBusy}
                            onClick={() => {
                              setOtpSent(false);
                              setEmailOtp('');
                            }}
                          >
                            Ganti Email
                          </Button>
                        </>
                      )}
                    </div>
                  </form>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="border-b border-border/70">
                  <div className="flex items-center gap-2">
                    <Link2 className="size-4 text-primary" />
                    <div>
                      <CardTitle>Akun Google / Apple Terhubung</CardTitle>
                      <CardDescription>Metode masuk cepat yang tertaut pada akun ini.</CardDescription>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="pt-5">
                  {identities.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Belum ada akun Google atau Apple yang terhubung.</p>
                  ) : (
                    <div className="space-y-2">
                      {identities.map((id) => (
                        <div
                          key={id.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface-subtle px-4 py-3"
                        >
                          <div className="text-xs">
                            <strong className="capitalize text-foreground">{id.provider}</strong>{' '}
                            <span className="text-muted-foreground">({id.providerEmail})</span>
                            {id.isSignupProvider && (
                              <Badge variant="default" className="ml-2">Utama</Badge>
                            )}
                          </div>
                          {!id.isSignupProvider && (
                            <Button
                              type="button"
                              variant="destructiveSoft"
                              size="sm"
                              onClick={() => void handleUnlink(id.provider)}
                            >
                              Putuskan
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          )}

          {section === 'danger' && (
            <Card className="border-red-200 bg-red-50/30">
              <CardHeader>
                <CardTitle className="text-red-900">Hapus Akun SapaKerja Permanen</CardTitle>
                <CardDescription className="text-red-800">
                  Tindakan ini permanen dan tidak dapat dibatalkan. Jika Anda masih menjadi Owner perusahaan aktif,
                  alihkan kepemilikan atau hapus perusahaan terlebih dahulu.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Button type="button" variant="destructive" onClick={() => setConfirmDeleteOpen(true)}>
                  <Trash2 className="size-4" /> Hapus Akun Saya
                </Button>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* AlertDialog Hapus Foto */}
      <AlertDialog open={confirmRemovePhoto} onOpenChange={setConfirmRemovePhoto}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus Foto Profil</AlertDialogTitle>
            <AlertDialogDescription>
              Apakah Anda yakin ingin menghapus foto profil saat ini dan kembali menggunakan avatar bawaan?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <Button type="button" variant="destructive" onClick={executeRemovePhoto}>
              Ya, Hapus Foto
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* AlertDialog Hapus Akun */}
      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-destructive">Hapus Akun Permanen</AlertDialogTitle>
            <AlertDialogDescription>
              Apakah Anda yakin ingin menghapus akun SapaKerja Anda secara permanen? Seluruh sesi akan berakhir dan
              tindakan ini tidak dapat dibatalkan.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <Button type="button" variant="destructive" onClick={() => void handleDeleteAccount()}>
              Ya, Hapus Akun
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
