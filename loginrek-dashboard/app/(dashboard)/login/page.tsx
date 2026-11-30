'use client';

import React, { Suspense, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import {
  ShieldCheck,
  AtSign,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  KeyRound,
  Building2,
  MapPin,
  CalendarDays,
  Wallet,
} from 'lucide-react';
import { API_BASE } from '@/lib/api';
import { SessionCheck } from '@/components/dashboard/Session';
import { useAdmin } from '@/components/dashboard/AdminProvider';
import { SocialAuthButtons } from '@/components/dashboard/GoogleSignInButton';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';

function LoginView({
  onLoginSuccess,
  inviteToken,
  prefillEmail,
}: {
  onLoginSuccess: () => void;
  inviteToken: string;
  prefillEmail: string;
}) {
  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [email, setEmail] = useState(prefillEmail);
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const registerHref = inviteToken
    ? `/register?invite=${encodeURIComponent(inviteToken)}${prefillEmail ? `&email=${encodeURIComponent(prefillEmail)}` : ''}`
    : '/register';

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setErrorMsg('Mohon masukkan email dan kata sandi.');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    try {
      const response = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          password,
          deviceName: 'web-dashboard',
        }),
      });
      const json = await response.json().catch(() => ({}));
      if (response.ok && json?.data?.token) {
        localStorage.setItem('admin_token', json.data.token);
        localStorage.setItem('admin_user', JSON.stringify(json.data.user));
        toast.success('Berhasil masuk ke SapaKerja.');
        onLoginSuccess();
        return;
      }
      setErrorMsg(
        response.status >= 500
          ? 'Terjadi kesalahan pada server. Coba lagi beberapa saat.'
          : json?.message || 'Email atau kata sandi salah.',
      );
    } catch {
      setErrorMsg('Server tidak dapat dihubungi. Periksa koneksi lalu coba lagi.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleRequestOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setErrorMsg('Mohon masukkan alamat email utama.');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/login-code/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setOtpSent(true);
        toast.success(json?.data?.message || 'Kode masuk 6 digit telah dikirim ke email Anda.');
      } else {
        setErrorMsg(json?.message || 'Gagal mengirim kode masuk.');
      }
    } catch {
      setErrorMsg('Server tidak dapat dihubungi.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpCode.trim().length < 6) {
      setErrorMsg('Masukkan kode verifikasi 6 digit.');
      return;
    }
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/login-code/verify`, {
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
        toast.success('Verifikasi berhasil.');
        onLoginSuccess();
        return;
      }
      setErrorMsg(json?.message || 'Kode masuk tidak valid atau kedaluwarsa.');
    } catch {
      setErrorMsg('Server tidak dapat dihubungi.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleOAuth = async (provider: 'google' | 'apple', idToken: string, fullName?: string) => {
    setIsLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/oauth/${provider}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          idToken,
          ...(fullName ? { fullName } : {}),
          deviceName: 'web-dashboard',
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.data?.token) {
        localStorage.setItem('admin_token', json.data.token);
        localStorage.setItem('admin_user', JSON.stringify(json.data.user));
        toast.success('Berhasil masuk ke SapaKerja.');
        onLoginSuccess();
        return;
      }
      if (res.status === 409) {
        setErrorMsg(
          `Email ${provider === 'google' ? 'Google' : 'Apple'} ini sudah terdaftar dengan metode lain. Masuk dengan email & sandi lalu tautkan di Pengaturan.`,
        );
      } else {
        setErrorMsg(json?.message || `Gagal masuk dengan ${provider}.`);
      }
    } catch {
      setErrorMsg('Server tidak dapat dihubungi.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="grid min-h-screen w-full grid-cols-1 lg:grid-cols-2">
      {/* Left Atmospheric Teal Showcase */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#07181D] via-[#0B2A32] to-[#0E4A52] p-12 text-white">
        <div
          className="pointer-events-none absolute -top-24 -right-24 size-96 rounded-full opacity-25 blur-3xl"
          style={{ background: 'radial-gradient(circle, #2DD4BF, transparent 70%)' }}
        />
        <div
          className="pointer-events-none absolute -bottom-24 -left-24 size-80 rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, #0E7C86, transparent 70%)' }}
        />

        <div className="relative flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#0E7C86] to-[#14B8A6] shadow-lg">
            <img src="/images/sapakerja-simbol-putih.svg" alt="SapaKerja" width={22} height={22} className="size-5" />
          </div>
          <div>
            <div className="text-base font-extrabold tracking-tight">SapaKerja</div>
            <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#5EEAD4]">
              Portal HR Multi-Perusahaan
            </div>
          </div>
        </div>

        <div className="relative space-y-6 max-w-lg">
          <Badge className="border-[#2DD4BF]/30 bg-[#14B8A6]/15 text-[#5EEAD4]">
            <ShieldCheck className="size-3" /> SapaKerja B2B Workspace
          </Badge>
          <h1 className="text-4xl font-extrabold leading-[1.15] tracking-tight">
            Pantau kehadiran &amp; kelola tim dalam satu layar.
          </h1>
          <p className="text-sm leading-relaxed text-[#D4E6E9]">
            Satu akun SapaKerja untuk mengelola satu atau banyak perusahaan dengan validasi lokasi server, jadwal
            fleksibel, dan rekap otomatis.
          </p>

          <div className="grid grid-cols-3 gap-3 pt-2">
            {[
              { icon: MapPin, title: 'GPS + Selfie', desc: 'Anti manipulasi lokasi' },
              { icon: CalendarDays, title: 'Jadwal & Cuti', desc: 'SKB 3 Menteri otomatis' },
              { icon: Wallet, title: 'Slip Gaji PDF', desc: 'Langsung ke mobile' },
            ].map((f) => {
              const Icon = f.icon;
              return (
                <div
                  key={f.title}
                  className="rounded-xl border border-white/10 bg-white/[0.06] p-3.5 backdrop-blur-xs"
                >
                  <Icon className="size-4 text-[#5EEAD4] mb-2" />
                  <div className="text-xs font-bold text-white">{f.title}</div>
                  <div className="text-[11px] text-[#D4E6E9] mt-0.5">{f.desc}</div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="relative flex items-center justify-between text-xs text-[#9FC5C9]">
          <span>SapaKerja — Produk Bidtech</span>
          <span className="font-mono text-[11px] text-[#5EEAD4]">v2.0</span>
        </div>
      </div>

      {/* Right Auth Form Panel */}
      <div className="flex flex-col items-center justify-center p-6 sm:p-10 dash-canvas-bg">
        <div className="w-full max-w-md space-y-5">
          <div className="flex items-center gap-2.5 lg:hidden">
            <div className="flex size-9 items-center justify-center rounded-xl bg-primary">
              <img src="/images/sapakerja-simbol-putih.svg" alt="SapaKerja" width={20} height={20} className="size-5" />
            </div>
            <span className="text-base font-extrabold text-foreground">SapaKerja</span>
          </div>

          <Card className="shadow-lg">
            <CardHeader className="pb-4">
              <CardTitle className="text-xl font-extrabold">Masuk ke SapaKerja</CardTitle>
              <CardDescription>
                Masuk dengan akun Anda untuk mengelola perusahaan atau membuat profil usaha baru.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {inviteToken && (
                <Alert variant="info">
                  <Building2 />
                  <AlertDescription>
                    Anda membuka tautan undangan perusahaan. Masuk sekarang untuk langsung bergabung.
                  </AlertDescription>
                </Alert>
              )}

              {errorMsg && (
                <Alert variant="destructive">
                  <AlertCircle />
                  <AlertDescription>{errorMsg}</AlertDescription>
                </Alert>
              )}

              <Tabs
                value={mode}
                onValueChange={(v) => {
                  setMode(v as 'password' | 'otp');
                  setErrorMsg('');
                }}
              >
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="password">
                    <Lock className="size-3.5" /> Kata Sandi
                  </TabsTrigger>
                  <TabsTrigger value="otp">
                    <KeyRound className="size-3.5" /> Kode OTP
                  </TabsTrigger>
                </TabsList>
              </Tabs>

              {mode === 'password' ? (
                <form onSubmit={handlePasswordSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="login-email">Email</Label>
                    <div className="relative">
                      <AtSign className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="login-email"
                        type="email"
                        placeholder="nama@perusahaan.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="pl-9"
                        required
                      />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="login-password">Kata Sandi</Label>
                      <Link href="/forgot-password" className="text-xs font-semibold text-primary hover:underline">
                        Lupa kata sandi?
                      </Link>
                    </div>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        placeholder="Masukkan kata sandi"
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
                  <Button type="submit" className="w-full" size="lg" disabled={isLoading}>
                    {isLoading ? 'Memproses...' : 'Masuk'}
                    <ArrowRight className="size-4" />
                  </Button>
                </form>
              ) : (
                <form onSubmit={otpSent ? handleVerifyOTP : handleRequestOTP} className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="otp-email">Email Utama</Label>
                    <div className="relative">
                      <AtSign className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                      <Input
                        id="otp-email"
                        type="email"
                        placeholder="nama@perusahaan.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        disabled={otpSent}
                        className="pl-9"
                        required
                      />
                    </div>
                  </div>

                  {otpSent && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <Label>Kode Verifikasi 6 Digit</Label>
                        <button
                          type="button"
                          onClick={() => {
                            setOtpSent(false);
                            setOtpCode('');
                          }}
                          className="text-xs font-semibold text-primary hover:underline"
                        >
                          Ganti email
                        </button>
                      </div>
                      <InputOTP maxLength={6} value={otpCode} onChange={setOtpCode}>
                        <InputOTPGroup>
                          {[0, 1, 2, 3, 4, 5].map((i) => (
                            <InputOTPSlot key={i} index={i} />
                          ))}
                        </InputOTPGroup>
                      </InputOTP>
                    </div>
                  )}

                  <Button type="submit" className="w-full" size="lg" disabled={isLoading}>
                    {isLoading ? 'Memproses...' : otpSent ? 'Verifikasi & Masuk' : 'Kirim Kode OTP'}
                    <ArrowRight className="size-4" />
                  </Button>
                </form>
              )}

              <SocialAuthButtons
                mode="login"
                disabled={isLoading}
                onGoogleCredential={(t) => void handleOAuth('google', t)}
                onAppleCredential={(t, n) => void handleOAuth('apple', t, n)}
                onError={(msg) => setErrorMsg(msg)}
              />

              <div className="pt-2 text-center text-xs text-muted-foreground">
                Belum punya akun SapaKerja?{' '}
                <Link href={registerHref} className="font-bold text-primary hover:underline">
                  Daftar sekarang
                </Link>
              </div>
              <div className="border-t border-border/70 pt-3 text-center">
                <Link href="/" className="text-xs text-muted-foreground hover:text-foreground">
                  ← Kembali ke Beranda SapaKerja
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function LoginPageContainer() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const inviteToken = (searchParams.get('invite') || '').trim();
  const prefillEmail = (searchParams.get('email') || '').trim();
  const nextParam = (searchParams.get('next') || '').trim();

  const postAuthTarget = inviteToken
    ? `/invite/${encodeURIComponent(inviteToken)}?auto=1`
    : nextParam.startsWith('/') && !nextParam.startsWith('//')
      ? nextParam
      : '/workspace';

  const { authChecked, isAuthenticated, handleLoginSuccess } = useAdmin();

  useEffect(() => {
    if (authChecked && isAuthenticated) {
      router.replace(postAuthTarget);
    }
  }, [authChecked, isAuthenticated, postAuthTarget, router]);

  if (!authChecked || isAuthenticated) return <SessionCheck />;

  return (
    <LoginView
      inviteToken={inviteToken}
      prefillEmail={prefillEmail}
      onLoginSuccess={() => {
        handleLoginSuccess();
        router.replace(postAuthTarget);
      }}
    />
  );
}

export default function Page() {
  return (
    <Suspense fallback={<SessionCheck />}>
      <LoginPageContainer />
    </Suspense>
  );
}
