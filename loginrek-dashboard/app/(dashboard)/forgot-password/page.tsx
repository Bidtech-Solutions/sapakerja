'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { AtSign, Lock, ArrowRight, AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';
import { API_BASE } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Progress } from '@/components/ui/progress';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { InputOTP, InputOTPGroup, InputOTPSlot } from '@/components/ui/input-otp';

const RESEND_COOLDOWN_SECONDS = 60;

export default function ForgotPasswordPage() {
  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => {
      setCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const busy = loading || resending;
  const stepPct = step === 'request' ? 33 : step === 'reset' ? 66 : 100;

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const normalizedEmail = email.trim().toLowerCase();
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/password/forgot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email: normalizedEmail }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setEmail(normalizedEmail);
        setCode('');
        setStep('reset');
        setCooldown(RESEND_COOLDOWN_SECONDS);
        toast.success(json?.data?.message || 'Kode reset 6 digit telah dikirim ke email Anda.');
      } else {
        setErrorMsg(json?.message || 'Gagal mengirim kode reset.');
      }
    } catch {
      setErrorMsg('Server tidak dapat dihubungi.');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (busy || cooldown > 0) return;
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) return;
    setResending(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/password/forgot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email: normalizedEmail }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setCode('');
        setCooldown(RESEND_COOLDOWN_SECONDS);
        toast.success(json?.data?.message || 'Kode reset baru telah dikirim.');
      } else {
        setErrorMsg(json?.message || 'Gagal mengirim ulang kode reset.');
      }
    } catch {
      setErrorMsg('Server tidak dapat dihubungi.');
    } finally {
      setResending(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const cleanedCode = code.replace(/\D/g, '');
    if (cleanedCode.length !== 6) {
      setErrorMsg('Masukkan kode verifikasi 6 digit.');
      return;
    }
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await fetch(`${API_BASE}/auth/password/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          code: cleanedCode,
          newPassword,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok) {
        setCode('');
        setNewPassword('');
        setStep('done');
        toast.success('Kata sandi berhasil diperbarui.');
      } else {
        setErrorMsg(json?.message || 'Kode tidak valid atau kedaluwarsa.');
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
              Pemulihan Akses Akun
            </div>
          </div>
        </div>
        <div className="space-y-4 max-w-md">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#2DD4BF]/30 bg-[#14B8A6]/15 px-3 py-1 text-xs font-bold text-[#5EEAD4]">
            <ShieldCheck className="size-3.5" /> Keamanan Terverifikasi OTP
          </div>
          <h1 className="text-3xl font-extrabold leading-tight">Pulihkan kata sandi akun Anda dengan aman.</h1>
          <p className="text-sm leading-relaxed text-[#D4E6E9]">
            Setelah kata sandi diubah, seluruh sesi di perangkat lain akan otomatis dicabut untuk melindungi keamanan
            perusahaan Anda.
          </p>
        </div>
        <div className="text-xs text-[#9FC5C9]">SapaKerja — Produk Bidtech</div>
      </div>

      {/* Right Card */}
      <div className="flex items-center justify-center p-6 sm:p-10 dash-canvas-bg">
        <Card className="w-full max-w-md shadow-lg">
          <CardHeader className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] font-bold uppercase tracking-wider text-primary">
                <span>
                  {step === 'request' ? 'Tahap 1 dari 3' : step === 'reset' ? 'Tahap 2 dari 3' : 'Tahap 3 dari 3'}
                </span>
                <span>{stepPct}%</span>
              </div>
              <Progress value={stepPct} className="h-1.5" />
            </div>
            <div>
              <CardTitle className="text-xl font-extrabold">
                {step === 'request'
                  ? 'Lupa Kata Sandi'
                  : step === 'reset'
                    ? 'Verifikasi OTP & Sandi Baru'
                    : 'Kata Sandi Diperbarui'}
              </CardTitle>
              <CardDescription className="mt-1">
                {step === 'request'
                  ? 'Masukkan email utama akun SapaKerja Anda untuk menerima kode reset 6 digit.'
                  : step === 'reset'
                    ? `Masukkan kode 6 digit yang dikirim ke ${email} dan buat kata sandi baru.`
                    : 'Anda kini dapat masuk kembali memakai kata sandi baru.'}
              </CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {errorMsg && (
              <Alert variant="destructive">
                <AlertCircle />
                <AlertDescription>{errorMsg}</AlertDescription>
              </Alert>
            )}

            {step === 'request' && (
              <form onSubmit={handleRequest} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="fp-email">Alamat Email</Label>
                  <div className="relative">
                    <AtSign className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="fp-email"
                      type="email"
                      placeholder="nama@perusahaan.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="pl-9"
                      required
                    />
                  </div>
                </div>
                <Button type="submit" className="w-full" size="lg" disabled={busy}>
                  {loading ? 'Mengirim...' : 'Kirim Kode Reset'} <ArrowRight className="size-4" />
                </Button>
              </form>
            )}

            {step === 'reset' && (
              <form onSubmit={handleReset} className="space-y-4">
                <div className="space-y-2">
                  <Label>Kode Verifikasi 6 Digit</Label>
                  <InputOTP maxLength={6} value={code} onChange={setCode} disabled={busy}>
                    <InputOTPGroup>
                      {[0, 1, 2, 3, 4, 5].map((i) => (
                        <InputOTPSlot key={i} index={i} />
                      ))}
                    </InputOTPGroup>
                  </InputOTP>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="fp-newpw">Kata Sandi Baru (min. 6 karakter)</Label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      id="fp-newpw"
                      type="password"
                      minLength={6}
                      placeholder="Kata sandi baru"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="pl-9"
                      required
                    />
                  </div>
                </div>

                <Button type="submit" className="w-full" size="lg" disabled={busy}>
                  {loading ? 'Menyimpan...' : 'Simpan Kata Sandi Baru'} <ArrowRight className="size-4" />
                </Button>

                <div className="flex items-center justify-between pt-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy || cooldown > 0}
                    onClick={() => void handleResend()}
                  >
                    {cooldown > 0 ? `Kirim Ulang (${cooldown}d)` : 'Kirim Ulang OTP'}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setStep('request');
                      setCode('');
                      setErrorMsg('');
                    }}
                  >
                    Ganti Email
                  </Button>
                </div>
              </form>
            )}

            {step === 'done' && (
              <div className="flex flex-col items-center text-center space-y-4 py-4">
                <div className="flex size-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="size-8" />
                </div>
                <Button asChild className="w-full" size="lg">
                  <Link href="/login">
                    Masuk ke SapaKerja <ArrowRight className="size-4" />
                  </Link>
                </Button>
              </div>
            )}

            <div className="border-t border-border/70 pt-3 text-center">
              <Link href="/login" className="text-xs font-semibold text-primary hover:underline">
                ← Kembali ke Halaman Masuk
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
