'use client';

import React, { useState, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowLeft, Eye, EyeOff, FileUp, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { Employee } from '@/lib/types';
import { Redirect, SessionCheck } from '@/components/dashboard/Session';
import { getInitials, useAdmin } from '@/components/dashboard/AdminProvider';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Alert, AlertDescription } from '@/components/ui/alert';

function EditEmployeeView({
  employee,
  onBack,
  onSave,
  onDelete,
}: {
  employee: Employee;
  onBack: () => void;
  onSave: (employee: Employee) => Promise<void>;
  onDelete: (employee: Employee) => void;
}) {
  const [name, setName] = useState(employee.name || '');
  const [email, setEmail] = useState(employee.email || '');
  const [phone, setPhone] = useState(employee.phone || '+62 812-3456-7890');
  const [role, setRole] = useState(employee.role || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [statusKepegawaian, setStatusKepegawaian] = useState(employee.type || 'Karyawan');
  const [avatarPreview, setAvatarPreview] = useState(employee.avatar || '');
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setErrorMsg('Ukuran foto maksimal 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') setAvatarPreview(reader.result);
      setErrorMsg('');
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setErrorMsg('Nama Lengkap tidak boleh kosong.');
    if (!role.trim()) return setErrorMsg('Role / Jabatan tidak boleh kosong.');
    if (password.trim() && password.trim().length < 8) {
      return setErrorMsg(`Password baru minimal 8 karakter (${password.trim().length}/8).`);
    }
    setSaving(true);
    setErrorMsg('');
    try {
      await onSave({
        ...employee,
        name: name.trim(),
        email: email.trim(),
        phone: phone.trim(),
        role: role.trim(),
        type: statusKepegawaian,
        avatar: avatarPreview,
        initials: getInitials(name.trim()),
        ...(password.trim() ? { password: password.trim() } : {}),
      });
    } catch (err) {
      setErrorMsg((err instanceof Error && err.message) || 'Gagal menyimpan perubahan.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack} className="-ml-2">
          <ArrowLeft className="size-4" /> Kembali ke Data Karyawan
        </Button>
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-primary">Direktori Tim</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">
            Edit Data Karyawan — {employee.name}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Perbarui identitas, jabatan, status kepegawaian, dan kata sandi akun karyawan.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        <Card className="lg:col-span-8">
          <CardHeader className="border-b border-border/70">
            <CardTitle>Formulir Profil Karyawan</CardTitle>
            <CardDescription>Kosongkan kolom password bila tidak ingin mengganti sandi.</CardDescription>
          </CardHeader>
          <CardContent className="pt-5">
            {errorMsg && (
              <Alert variant="destructive" className="mb-4">
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-name">Nama Lengkap</Label>
                  <Input id="edit-name" value={name} onChange={(e) => setName(e.target.value)} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-email">Alamat Email</Label>
                  <Input id="edit-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-phone">Nomor WhatsApp / HP</Label>
                  <Input id="edit-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-role">Role / Jabatan</Label>
                  <Input id="edit-role" value={role} onChange={(e) => setRole(e.target.value)} required />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-pw">Ganti Password Karyawan (Opsional)</Label>
                <div className="relative">
                  <Input
                    id="edit-pw"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Kosongkan jika tidak diubah (min. 8 karakter)"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="pr-9"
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

              <div className="space-y-2">
                <Label>Status Kepegawaian</Label>
                <div className="grid grid-cols-3 gap-2.5">
                  {['Karyawan', 'Magang', 'PKL'].map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusKepegawaian(st)}
                      className={cn(
                        'rounded-xl border px-3 py-2.5 text-xs font-bold transition-colors',
                        statusKepegawaian === st
                          ? 'border-primary bg-accent/60 text-primary'
                          : 'border-border bg-card text-muted-foreground hover:bg-surface-subtle',
                      )}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-4">
                <Button type="button" variant="destructiveSoft" onClick={() => onDelete(employee)}>
                  <Trash2 className="size-4" /> Hapus Karyawan
                </Button>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={onBack}>
                    Batal
                  </Button>
                  <Button type="submit" disabled={saving}>
                    <Save className="size-4" /> {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>

        {/* Right Sticky Avatar Card */}
        <Card className="lg:col-span-4 lg:sticky lg:top-20">
          <CardHeader className="border-b border-border/70">
            <CardTitle>Foto Profil</CardTitle>
            <CardDescription>Format JPG/PNG maks. 2 MB</CardDescription>
          </CardHeader>
          <CardContent className="pt-5 flex flex-col items-center text-center space-y-4">
            <Avatar className="size-24 border-2 border-primary/25 shadow-sm">
              <AvatarImage src={avatarPreview || '/images/default-avatar.webp'} alt={name} />
              <AvatarFallback className="text-2xl">{getInitials(name || 'EM')}</AvatarFallback>
            </Avatar>
            <div className="space-y-1">
              <div className="text-base font-extrabold text-foreground">{name || 'Karyawan'}</div>
              <div className="text-xs text-muted-foreground">{role || '—'}</div>
              <Badge variant="default">{statusKepegawaian}</Badge>
            </div>
            <input
              type="file"
              ref={fileInputRef}
              accept="image/*"
              className="hidden"
              onChange={handlePhotoUpload}
            />
            <div className="flex w-full flex-col gap-2">
              <Button type="button" variant="outline" className="w-full" onClick={() => fileInputRef.current?.click()}>
                <FileUp className="size-4" /> Unggah Foto
              </Button>
              {avatarPreview && (
                <Button type="button" variant="destructiveSoft" className="w-full" onClick={() => setAvatarPreview('')}>
                  Hapus Foto
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { employeesData, updateEmployees, dataReady, setEmployeesView } = useAdmin();
  const employee = employeesData.find((e) => String(e.id) === id) ?? null;
  if (!employee) return dataReady ? <Redirect to="/employees" /> : <SessionCheck />;
  return (
    <EditEmployeeView
      employee={employee}
      onBack={() => router.push('/employees')}
      onSave={async (updatedEmp) => {
        let res;
        try {
          res = await apiFetch(`/employees/${updatedEmp.id}`, {
            method: 'PUT',
            body: JSON.stringify({
              fullName: updatedEmp.name,
              role: updatedEmp.role,
              employeeType: updatedEmp.type,
              phone: updatedEmp.phone,
              avatarUrl: updatedEmp.avatar,
              password: updatedEmp.password,
            }),
          });
        } catch {
          throw new Error('Server tidak dapat dihubungi. Perubahan belum disimpan.');
        }
        const json: { message?: string; employee?: Partial<Employee> } = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.message || 'Gagal menyimpan perubahan.');
        if (json.employee) {
          updateEmployees((prev) => prev.map((e) => (e.id === updatedEmp.id ? { ...e, ...json.employee } : e)));
        }
        toast.success('Data karyawan berhasil diperbarui.');
        router.push('/employees');
      }}
      onDelete={(emp) => {
        setEmployeesView((prev) => ({ ...prev, employeeToDelete: emp }));
        router.push('/employees');
      }}
    />
  );
}
