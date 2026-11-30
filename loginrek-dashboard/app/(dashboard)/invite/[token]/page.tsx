'use client';

import React, { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  LogIn,
  LogOut,
  Mail,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import { API_BASE, apiJson, clearSession, getMediaUrl } from '@/lib/api';
import { useAdmin } from '@/components/dashboard/AdminProvider';
import { SessionCheck } from '@/components/dashboard/Session';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';

interface InvitationPreview {
  token: string;
  inviteUrl: string;
  type: 'email' | 'link';
  invitedEmail?: string;
  expiresAt: string;
  companyId: number;
  companyName: string;
  companySlug: string;
  companyLogoUrl?: string | null;
}

interface JoinedCompanyInfo {
  id: number;
  name: string;
  slug: string;
  logoUrl?: string | null;
  alreadyMember: boolean;
}

function formatExpiry(iso: string): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function InviteAcceptContent() {
  const params = useParams<{ token: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { authChecked, isAuthenticated, adminData, refreshContext } = useAdmin();

  const token = typeof params?.token === 'string' ? params.token.trim() : '';
  const shouldAutoAccept = searchParams.get('auto') === '1';

  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState('');
  const [previewErrorCode, setPreviewErrorCode] = useState('');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState('');
  const [joined, setJoined] = useState<JoinedCompanyInfo | null>(null);
  const autoAttemptedRef = useRef(false);

  const acceptInvitation = useCallback(async () => {
    if (!token) return;
    setJoining(true);
    setJoinError('');
    try {
      const res = await apiJson<{
        alreadyMember?: boolean;
        company?: { id: number; name: string; slug: string; logoUrl?: string | null };
      }>(`/invitations/join/${encodeURIComponent(token)}`, { method: 'POST' });
      if (!res.ok) {
        setJoinError(res.message || 'Gagal menerima undangan perusahaan.');
        return;
      }
      await refreshContext();
      setJoined({
        id: res.data?.company?.id ?? preview?.companyId ?? 0,
        name: res.data?.company?.name ?? preview?.companyName ?? 'Perusahaan',
        slug: res.data?.company?.slug ?? preview?.companySlug ?? '',
        logoUrl: res.data?.company?.logoUrl ?? preview?.companyLogoUrl ?? null,
        alreadyMember: Boolean(res.data?.alreadyMember),
      });
      setPreviewError('');
      setPreviewErrorCode('');
    } catch {
      setJoinError('Server tidak dapat dihubungi. Coba lagi beberapa saat.');
    } finally {
      setJoining(false);
    }
  }, [token, refreshContext, preview]);

  useEffect(() => {
    if (!token) {
      setLoadingPreview(false);
      setPreviewError('Tautan undangan tidak valid.');
      return;
    }
    let cancelled = false;
    fetch(`${API_BASE}/invitations/preview/${encodeURIComponent(token)}`, {
      headers: { Accept: 'application/json' },
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && json?.data) {
          setPreview(json.data as InvitationPreview);
        } else {
          setPreviewErrorCode(json?.code || '');
          setPreviewError(json?.message || 'Undangan tidak ditemukan atau sudah tidak berlaku.');
        }
      })
      .catch(() => {
        if (!cancelled) setPreviewError('Server tidak dapat dihubungi. Periksa koneksi Anda.');
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!authChecked || !isAuthenticated || !shouldAutoAccept || autoAttemptedRef.current) return;
    if (loadingPreview) return;
    if (preview || previewErrorCode === 'INVITATION_ACCEPTED') {
      autoAttemptedRef.current = true;
      void acceptInvitation();
    }
  }, [authChecked, isAuthenticated, shouldAutoAccept, loadingPreview, preview, previewErrorCode, acceptInvitation]);

  const authQuery = new URLSearchParams({ invite: token });
  if (preview?.invitedEmail) authQuery.set('email', preview.invitedEmail);
  const registerHref = `/register?${authQuery.toString()}`;
  const loginHref = `/login?${authQuery.toString()}`;

  const emailMismatch = Boolean(
    isAuthenticated &&
      preview?.type === 'email' &&
      preview.invitedEmail &&
      adminData.email &&
      preview.invitedEmail.toLowerCase() !== adminData.email.toLowerCase(),
  );

  const logoSrc = getMediaUrl(joined?.logoUrl ?? preview?.companyLogoUrl);
  const companyTitle = joined?.name ?? preview?.companyName ?? 'SapaKerja';
  const companySlug = joined?.slug ?? preview?.companySlug ?? '';

  const handleSwitchAccount = () => {
    clearSession();
    window.location.href = loginHref;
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
              Undangan Perusahaan
            </div>
          </div>
        </div>
        <div className="space-y-4 max-w-md">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[#2DD4BF]/30 bg-[#14B8A6]/15 px-3 py-1 text-xs font-bold text-[#5EEAD4]">
            <ShieldCheck className="size-3.5" /> Akun Pribadi · Multi-Perusahaan
          </div>
          <h1 className="text-3xl font-extrabold leading-tight">
            Bergabung ke tim perusahaan dengan satu akun SapaKerja.
          </h1>
          <p className="text-sm leading-relaxed text-[#D4E6E9]">
            Daftarkan akun pribadi Anda terlebih dahulu atau masuk dengan akun yang sudah ada — setelah verifikasi, Anda
            otomatis bergabung ke perusahaan.
          </p>
        </div>
        <div className="text-xs text-[#9FC5C9]">SapaKerja — Produk Bidtech</div>
      </div>

      {/* Right Invite Card */}
      <div className="flex items-center justify-center p-6 sm:p-10 dash-canvas-bg">
        <Card className="w-full max-w-md shadow-lg">
          {loadingPreview || (joining && !joined) ? (
            <CardContent className="p-8 text-center space-y-4">
              <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-accent text-primary">
                <Building2 className="size-6" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-foreground">
                  {joining ? 'Menerima Undangan...' : 'Memuat Undangan...'}
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  Mohon tunggu sebentar, sistem sedang memverifikasi tautan undangan Anda.
                </p>
              </div>
              {!joining && (
                <div className="space-y-2.5 pt-2">
                  <Skeleton className="h-16 w-full rounded-xl" />
                  <Skeleton className="h-10 w-full rounded-lg" />
                </div>
              )}
            </CardContent>
          ) : joined ? (
            <CardContent className="p-6 space-y-5">
              <div className="text-center space-y-2">
                <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
                  <CheckCircle2 className="size-7" />
                </div>
                <h2 className="text-xl font-extrabold text-foreground">
                  {joined.alreadyMember ? 'Anda Sudah Tergabung' : 'Berhasil Bergabung'}
                </h2>
                <p className="text-xs text-muted-foreground">
                  Akun Anda kini terdaftar sebagai karyawan di <strong className="text-foreground">{joined.name}</strong>.
                </p>
              </div>

              <div className="flex items-center gap-3 rounded-xl border border-border bg-surface-subtle p-3.5">
                {logoSrc ? (
                  <img src={logoSrc} alt={joined.name} className="size-11 rounded-xl object-cover shrink-0 bg-card" />
                ) : (
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary text-sm font-extrabold text-white">
                    {joined.name.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-foreground">{joined.name}</div>
                  {companySlug && (
                    <div className="truncate text-xs text-muted-foreground">@{companySlug}.sapakerja.com</div>
                  )}
                </div>
              </div>

              <Alert variant="info">
                <Smartphone />
                <AlertDescription>
                  Untuk absensi GPS &amp; selfie harian, buka aplikasi <strong>SapaKerja Mobile</strong> lalu masuk
                  dengan akun yang sama.
                </AlertDescription>
              </Alert>

              <Button type="button" className="w-full" size="lg" onClick={() => router.replace('/workspace')}>
                Buka Workspace <ArrowRight className="size-4" />
              </Button>
            </CardContent>
          ) : previewError ? (
            <CardContent className="p-6 space-y-5 text-center">
              <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-red-100 text-red-700">
                <AlertCircle className="size-7" />
              </div>
              <div className="space-y-1">
                <h2 className="text-lg font-extrabold text-foreground">Undangan Tidak Tersedia</h2>
                <p className="text-xs text-muted-foreground">{previewError}</p>
              </div>
              <div className="space-y-2">
                <Button asChild className="w-full" size="lg">
                  <Link href={isAuthenticated ? '/workspace' : '/login'}>
                    {isAuthenticated ? 'Ke Workspace' : 'Masuk ke SapaKerja'} <ArrowRight className="size-4" />
                  </Link>
                </Button>
                <Button asChild variant="ghost" size="sm" className="w-full">
                  <Link href="/">← Kembali ke Beranda</Link>
                </Button>
              </div>
            </CardContent>
          ) : preview ? (
            <>
              <CardHeader className="pb-3">
                <Badge variant="default" className="mb-2">
                  {preview.type === 'email' ? <Mail className="size-3" /> : <Building2 className="size-3" />}
                  {preview.type === 'email' ? 'Undangan Email' : 'Tautan Undangan 24 Jam'}
                </Badge>
                <CardTitle className="text-xl font-extrabold">Anda Diundang Bergabung</CardTitle>
                <CardDescription>
                  Terima undangan berikut untuk menjadi anggota perusahaan di SapaKerja.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center gap-3.5 rounded-xl border border-border bg-surface-subtle p-4">
                  {logoSrc ? (
                    <img
                      src={logoSrc}
                      alt={companyTitle}
                      className="size-13 shrink-0 rounded-xl border border-border bg-card object-cover"
                    />
                  ) : (
                    <div className="flex size-13 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0E7C86] to-[#0A5E66] text-base font-extrabold text-white">
                      {companyTitle.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-base font-extrabold text-foreground">{companyTitle}</div>
                    <div className="truncate text-xs text-muted-foreground">@{preview.companySlug}.sapakerja.com</div>
                    <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Clock className="size-3" /> Berlaku hingga {formatExpiry(preview.expiresAt)}
                    </div>
                  </div>
                </div>

                {preview.type === 'email' && preview.invitedEmail && (
                  <div className="rounded-lg bg-surface-subtle px-3 py-2 text-xs text-foreground">
                    Undangan khusus untuk email: <strong>{preview.invitedEmail}</strong>
                  </div>
                )}

                {joinError && (
                  <Alert variant="destructive">
                    <AlertCircle />
                    <AlertDescription>{joinError}</AlertDescription>
                  </Alert>
                )}

                {!authChecked ? (
                  <p className="text-center text-xs text-muted-foreground">Memeriksa sesi...</p>
                ) : !isAuthenticated ? (
                  <div className="space-y-2.5">
                    <Button asChild className="w-full" size="lg">
                      <Link href={registerHref}>
                        <UserPlus className="size-4" /> Daftar Akun Baru &amp; Gabung
                      </Link>
                    </Button>
                    <Button asChild variant="outline" className="w-full" size="lg">
                      <Link href={loginHref}>
                        <LogIn className="size-4" /> Sudah Punya Akun? Masuk &amp; Gabung
                      </Link>
                    </Button>
                  </div>
                ) : emailMismatch ? (
                  <div className="space-y-3">
                    <Alert variant="warning">
                      <AlertCircle />
                      <AlertDescription>
                        Undangan ini ditujukan untuk <strong>{preview.invitedEmail}</strong>, sedangkan Anda sedang
                        masuk sebagai <strong>{adminData.email}</strong>.
                      </AlertDescription>
                    </Alert>
                    <Button type="button" className="w-full" size="lg" onClick={handleSwitchAccount}>
                      <LogOut className="size-4" /> Keluar &amp; Masuk dengan Akun Lain
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="text-xs text-muted-foreground">
                      Masuk sebagai <strong className="text-foreground">{adminData.name || adminData.email}</strong> (
                      {adminData.email})
                    </div>
                    <Button
                      type="button"
                      className="w-full"
                      size="lg"
                      disabled={joining}
                      onClick={() => void acceptInvitation()}
                    >
                      {joining ? 'Memproses...' : 'Terima Undangan & Gabung'} <ArrowRight className="size-4" />
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="w-full" onClick={handleSwitchAccount}>
                      Ganti Akun Lain
                    </Button>
                  </div>
                )}

                <div className="border-t border-border/70 pt-3 text-center">
                  <Link href="/" className="text-xs text-muted-foreground hover:text-foreground">
                    ← Kembali ke Beranda SapaKerja
                  </Link>
                </div>
              </CardContent>
            </>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

export default function InviteAcceptPage() {
  return (
    <Suspense fallback={<SessionCheck />}>
      <InviteAcceptContent />
    </Suspense>
  );
}
