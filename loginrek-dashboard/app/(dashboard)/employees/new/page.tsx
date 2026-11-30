'use client';

import React, { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  User,
  FileUp,
  Briefcase,
  Lock,
  Eye,
  EyeOff,
  GraduationCap,
  BookOpen,
  UserPlus,
  ArrowLeft,
  Mail,
} from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { Employee } from '@/lib/types';
import { getInitials, useAdmin } from '@/components/dashboard/AdminProvider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Alert, AlertDescription } from '@/components/ui/alert';

function generateLoginrekEmail(fullName: string) {
  if (!fullName || !fullName.trim()) return '';
  const firstWord = fullName.trim().toLowerCase().split(/\s+/)[0];
  const cleanName = firstWord.replace(/[^a-z0-9]/g, '');
  return cleanName ? `${cleanName}@loginrek.com` : '';
}

const EMPLOYEE_TYPES = [
  { id: 'Karyawan', title: 'Karyawan', desc: 'Staf penuh waktu / kontrak', icon: Briefcase },
  { id: 'Magang', title: 'Magang', desc: 'Mahasiswa magang (3–12 bln)', icon: GraduationCap },
  { id: 'PKL', title: 'PKL', desc: 'Siswa vokasi / SMK', icon: BookOpen },
];

export default function Page() {
  const router = useRouter();
  const { updateEmployees } = useAdmin();
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [employeeType, setEmployeeType] = useState('Karyawan');
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const autoEmail = generateLoginrekEmail(name);

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('Ukuran foto maksimal 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      setPhotoPreview(typeof reader.result === 'string' ? reader.result : null);
      setErrorMsg('');
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErrorMsg('Nama Lengkap wajib diisi.');
    if (!role.trim()) return setErrorMsg('Role / Jabatan wajib diisi.');
    if (!password || password.length < 8) {
      return setErrorMsg(`Password awal minimal 8 karakter (saat ini ${password.length} karakter).`);
    }

    setIsSubmitting(true);
    setErrorMsg('');
    const emailToSend = autoEmail || `${name.trim().toLowerCase().replace(/[^a-z0-9]/g, '')}@loginrek.com`;

    try {
      const response = await apiFetch('/employees', {
        method: 'POST',
        body: JSON.stringify({
          fullName: name.trim(),
          email: emailToSend,
          role: role.trim(),
          password,
          employeeType,
          avatarUrl: photoPreview || undefined,
        }),
      });
      const result = await response.json().catch(() => ({}));
      const createdEmp = result?.employee || result?.data?.employee;
      if (response.ok && createdEmp) {
        updateEmployees((prev) => [createdEmp as Employee, ...prev]);
        toast.success(`Karyawan ${name.trim()} berhasil ditambahkan.`);
        router.push('/employees');
        return;
      }
      setErrorMsg(result?.message || 'Gagal menyimpan karyawan. Coba lagi.');
    } catch {
      setErrorMsg('Server tidak dapat dihubungi. Karyawan belum disimpan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => router.push('/employees')} className="-ml-2">
          <ArrowLeft className="size-4" /> Kembali ke Data Karyawan
        </Button>
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Direktori Tim</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Tambah Karyawan Baru</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Daftarkan akun karyawan, magang, atau siswa PKL baru untuk akses presensi SapaKerja.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        <Card className="lg:col-span-8">
          <CardHeader className="border-b border-border/70">
            <CardTitle>Informasi Identitas &amp; Akses</CardTitle>
            <CardDescription>Lengkapi data dasar serta kata sandi awal akun.</CardDescription>
          </CardHeader>
          <CardContent className="pt-5">
            {errorMsg && (
              <Alert variant="destructive" className="mb-4">
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="input-full-name">Nama Lengkap *</Label>
                  <Input
                    id="input-full-name"
                    placeholder="cth. Aziz Satar"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (errorMsg) setErrorMsg('');
                    }}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="input-auto-email">Email Akun Login</Label>
                    <Badge variant="default" className="text-[10px]">Otomatis</Badge>
                  </div>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-primary" />
                    <Input
                      id="input-auto-email"
                      value={autoEmail}
                      placeholder="nama@loginrek.com"
                      readOnly
                      className="pl-9 bg-surface-subtle font-semibold text-primary"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="input-role">Role / Jabatan *</Label>
                  <Input
                    id="input-role"
                    placeholder="cth. IT, Operator, HRD"
                    value={role}
                    onChange={(e) => setRole(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="input-password">Password Awal (min. 8 karakter) *</Label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="input-password"
                      type={showPassword ? 'text' : 'password'}
                      minLength={8}
                      placeholder="Minimal 8 karakter"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="pl-9 pr-9"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label="Toggle password"
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                    >
                      {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Status Kepegawaian</Label>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {EMPLOYEE_TYPES.map((t) => {
                    const Icon = t.icon;
                    const active = employeeType === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setEmployeeType(t.id)}
                        className={cn(
                          'flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-all',
                          active
                            ? 'border-primary bg-accent/50 ring-1 ring-primary/30'
                            : 'border-border bg-card hover:bg-surface-subtle',
                        )}
                      >
                        <div className="flex w-full items-center justify-between">
                          <Icon className={cn('size-4', active ? 'text-primary' : 'text-muted-foreground')} />
                          {active && <Badge variant="default">Dipilih</Badge>}
                        </div>
                        <div className="text-sm font-bold text-foreground mt-1">{t.title}</div>
                        <div className="text-[11px] text-muted-foreground">{t.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border/70 pt-4">
                <Button type="button" variant="outline" onClick={() => router.push('/employees')}>
                  Batal
                </Button>
                <Button type="submit" id="btn-submit-employee" disabled={isSubmitting}>
                  <UserPlus className="size-4" /> {isSubmitting ? 'Menyimpan...' : 'Simpan Karyawan'}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Right Sticky Live Preview */}
        <Card className="lg:col-span-4 lg:sticky lg:top-20">
          <CardHeader className="border-b border-border/70">
            <CardTitle>Pratinjau Kartu Profil</CardTitle>
            <CardDescription>Format JPG/PNG rasio 1:1 maks. 2 MB</CardDescription>
          </CardHeader>
          <CardContent className="pt-5 flex flex-col items-center text-center space-y-4">
            <Avatar className="size-24 border-2 border-primary/25 shadow-sm">
              {photoPreview ? <AvatarImage src={photoPreview} alt="Preview" /> : null}
              <AvatarFallback className="text-2xl">
                {name.trim() ? getInitials(name) : <User className="size-8" />}
              </AvatarFallback>
            </Avatar>
            <div className="space-y-1">
              <div className="text-base font-extrabold text-foreground">{name.trim() || 'Nama Karyawan'}</div>
              <div className="text-xs text-muted-foreground">{role.trim() || 'Jabatan belum diisi'}</div>
              <div className="text-xs font-semibold text-primary">{autoEmail || 'nama@loginrek.com'}</div>
              <div className="pt-1">
                <Badge variant="default">{employeeType}</Badge>
              </div>
            </div>
            <input
              type="file"
              ref={fileInputRef}
              accept="image/png,image/jpeg,image/jpg"
              className="hidden"
              onChange={handlePhotoUpload}
            />
            <Button type="button" variant="outline" className="w-full" onClick={() => fileInputRef.current?.click()}>
              <FileUp className="size-4" /> Unggah Foto Profil
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
