'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { AtSign, Lock, User, ArrowRight, AlertCircle, ShieldCheck, Building2 } from 'lucide-react';
import { API_BASE } from '@/lib/api';
import { useAdmin } from '@/components/dashboard/AdminProvider';
import { SocialAuthButtons } from '@/components/dashboard/GoogleSignInButton';
import { SessionCheck } from '@/components/dashboard/Session';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';

function RegisterFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteToken = (searchParams.get('invite') || '').trim();
  const prefillEmail = (searchParams.get('email') || '').trim();
  const postAuthTarget = inviteToken ? `/invite/${encodeURIComponent(inviteToken)}?auto=1` : '/workspace';
  const loginLinkHref = inviteToken
    ? `/login?invite=${encodeURIComponent(inviteToken)}${prefillEmail ? `&email=${encodeURIComponent(prefillEmail)}` : ''}`
    : '/login';

  const { handleLoginSuccess } = useAdmin();
  const [step, setStep] = useState<'form' | 'otp'>('form');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState(prefillEmail);
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          password,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setStep('otp');
        toast.success(json?.data?.message || 'Kode verifikasi 6 digit telah dikirim ke email Anda.');
      } else {
        setErrorMsg(json?.message || 'Pendaftaran gagal.');
      }
    } catch {
      setErrorMsg('Server tidak dapat dihubungi.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/verify-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          code: otpCode.trim(),
          deviceName: 'web-dashboard',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.data?.token) {
        localStorage.setItem('admin_token', json.data.token);
        localStorage.setItem('admin_user', JSON.stringify(json.data.user));
        toast.success('Akun berhasil diverifikasi.');
        handleLoginSuccess();
        router.replace(postAuthTarget);
        return;
      }
      setErrorMsg(json?.message || 'Kode verifikasi salah atau kedaluwarsa.');
    } catch {
      setErrorMsg('Server tidak dapat dihubungi.');
    } finally {
      setLoading(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'apple', idToken: string, fullNameFromApple?: string) => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/oauth/${provider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          idToken,
          ...(fullNameFromApple ? { fullName: fullNameFromApple } : {}),
          deviceName: 'web-dashboard',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.data?.token) {
        localStorage.setItem('admin_token', json.data.token);
        localStorage.setItem('admin_user', JSON.stringify(json.data.user));
        toast.success('Pendaftaran berhasil.');
        handleLoginSuccess();
        router.replace(postAuthTarget);
        return;
      }
      if (res.status === 409) {
        setErrorMsg(
          `Email ${provider === 'google' ? 'Google' : 'Apple'} ini sudah terdaftar dengan metode lain. Silakan masuk dengan email & kata sandi.`,
        );
      } else {
        setErrorMsg(json?.message || `Gagal mendaftar dengan ${provider}.`);
      }
    } catch {
      setErrorMsg('Server tidak dapat dihubungi.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen w-full grid-cols-1 lg:grid-cols-2">
      {/* Left Showcase */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#07181D] via-[#0B2A32] to-[#0E4A52] p-12 text-white">
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#0E7C86] to-[#14B8A6]">
            <img src="/images/sapakerja-simbol-putih.svg" alt="SapaKerja" width={22} height={22} className="size-5" />
          </div>
          <div>
            <div className="text-base font-extrabold">SapaKerja</div>
            <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#5EEAD4]">
              Daftarkan Akun Pribadi
            </div>
          </div>
        </div>
        <div className="space-y-4 max-w-md">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#2DD4BF]/30 bg-[#14B8A6]/15 px-3 py-1 text-xs font-bold text-[#5EEAD4]">
            <ShieldCheck className="size-3.5" /> Gratis 5 Karyawan Pertama
          </div>
          <h1 className="text-3xl font-extrabold leading-tight">Satu akun untuk mengelola atau bergabung ke perusahaan.</h1>
          <p className="text-sm leading-relaxed text-[#D4E6E9]">
            Setelah mendaftar, Anda dapat membuat profil perusahaan baru atau menerima undangan perusahaan yang masuk.
          </p>
        </div>
        <div className="text-xs text-[#9FC5C9]">SapaKerja — Produk Bidtech</div>
      </div>

      {/* Right Form Card */}
      <div className="flex items-center justify-center p-6 sm:p-10 dash-canvas-bg">
        <Card className="w-full max-w-md shadow-lg">
          <CardHeader className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] font-bold uppercase tracking-wider text-primary">
                <span>{step === 'form' ? 'Tahap 1 dari 2 · Data Akun' : 'Tahap 2 dari 2 · Verifikasi Email'}</span>
                <span>{step === 'form' ? '50%' : '100%'}</span>
              </div>
              <Progress value={step === 'form' ? 50 : 100} className="h-1.5" />
            </div>
            <div>
              <CardTitle className="text-xl font-extrabold">
                {step === 'form' ? 'Buat Akun SapaKerja' : 'Masukkan Kode OTP'}
              </CardTitle>
              <CardDescription className="mt-1">
                {step === 'form'
                  ? 'Daftar menggunakan email aktif atau akun Google/Apple Anda.'
                  : `Kami telah mengirim kode verifikasi 6 digit ke ${email}.`}
              </CardDescription>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            {inviteToken && (
              <Alert variant="info">
                <Building2 />
                <AlertDescription>
                  Setelah verifikasi akun selesai, Anda akan otomatis bergabung ke perusahaan pengundang.
                </AlertDescription>
              </Alert>
            )}

            {errorMsg && (
              <Alert variant="destructive">
                <AlertCircle />
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}

            {step === 'form' ? (
              <>
                <form onSubmit={handleRegister} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-name">Nama Lengkap</Label>
                    <div className="relative">
                      <User className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="reg-name"
                        placeholder="Nama lengkap Anda"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="pl-9"
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-email">Alamat Email</Label>
                    <div className="relative">
                      <AtSign className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="reg-email"
                        type="email"
                        placeholder="nama@email.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="pl-9"
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="reg-pw">Kata Sandi (min. 6 karakter)</Label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="reg-pw"
                        type="password"
                        minLength={6}
                        placeholder="Minimal 6 karakter"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className="pl-9"
                        required
                      />
                    </div>
                  </div>
                  <Button type="submit" className="w-full" size="lg" disabled={loading}>
                    {loading ? 'Mendaftar...' : 'Daftar & Kirim OTP'} <ArrowRight className="size-4" />
                  </Button>
                </form>

                <SocialAuthButtons
                  mode="register"
                  disabled={loading}
                  onGoogleCredential={(t) => void handleOAuth('google', t)}
                  onAppleCredential={(t, n) => void handleOAuth('apple', t, n)}
                  onError={(msg) => setErrorMsg(msg)}
                />
              </>
            ) : (
              <form onSubmit={handleVerify} className="space-y-4">
                <div className="space-y-2">
                  <Label>Kode Verifikasi 6 Digit</Label>
                  <InputOTP maxLength={6} value={otpCode} onChange={setOtpCode} disabled={loading}>
                    <InputOTPGroup>
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <InputOTPSlot key={i} index={i} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                </div>
                <Button type="submit" className="w-full" size="lg" disabled={loading || otpCode.length < 6}>
                  {loading ? 'Memverifikasi...' : 'Verifikasi & Lanjutkan'} <ArrowRight className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full"
                  onClick={() => {
                    setStep('form');
                    setOtpCode('');
                    setErrorMsg('');
                  }}
                >
                  Ubah Data Pendaftaran
                </Button>
              </form>
            )}

            <div className="pt-2 text-center text-xs text-muted-foreground">
              Sudah punya akun?{' '}
              <Link href={loginLinkHref} className="font-bold text-primary hover:underline">
                Masuk di sini
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<SessionCheck />}>
      <RegisterFormContent />
    </Suspense>
  );
}
