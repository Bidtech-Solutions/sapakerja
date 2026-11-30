'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import {
  CalendarClock,
  CalendarDays,
  Users,
  Sliders,
  LogOut,
  Menu,
  Building2,
  ArrowLeftRight,
  ShieldAlert,
  Bell,
  FileCheck2,
  Wallet,
  CreditCard,
  UserCog,
  CalendarHeart,
  Mail,
  Check,
  Search,
  ChevronDown,
  ChevronsUpDown,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';
import { apiJson, getMediaUrl } from '@/lib/api';
import { cn } from '@/lib/utils';
import { getInitials, useAdmin } from './AdminProvider';
import { SessionCheck } from './Session';
import {
  SidebarProvider,
  Sidebar,
  SidebarInset,
  SidebarTrigger,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  useSidebar,
} from '@/components/ui/sidebar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Separator } from '@/components/ui/separator';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from '@/components/ui/command';

type NavItemDef = {
  id: string;
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
};

type NavGroupDef = {
  label: string;
  items: NavItemDef[];
};

function resolveTopbarTitle(pathname: string): string {
  if (pathname.startsWith('/attendance')) return 'Riwayat Absensi';
  if (pathname.startsWith('/schedule')) return 'Jadwal Kerja & Ekspor';
  if (pathname.startsWith('/employees')) return 'Karyawan & Undangan';
  if (pathname.startsWith('/leaves')) return 'Perizinan & Cuti';
  if (pathname.startsWith('/payroll')) return 'Penggajian & Slip Gaji';
  if (pathname.startsWith('/billing')) return 'Paket & Tagihan';
  if (pathname.startsWith('/company')) return 'Profil Perusahaan';
  if (pathname.startsWith('/settings')) return 'Pengaturan Akun';
  if (pathname.startsWith('/dev/users')) return 'Pengguna SapaKerja';
  if (pathname.startsWith('/dev/companies')) return 'Daftar Perusahaan';
  if (pathname.startsWith('/dev/operators')) return 'Operator Platform';
  if (pathname.startsWith('/dev/holidays')) return 'Hari Libur Nasional';
  if (pathname.startsWith('/dev/audit-logs')) return 'Log Audit';
  return 'Dashboard HR';
}

const PUBLIC_AUTH_ROUTES = new Set(['/login', '/register', '/forgot-password']);

function SidebarInnerContent({
  navGroups,
  isDevMode,
  hasDevRole,
  canAccessHR,
  notifBadgeCount,
  onOpenNotifications,
  onSwitchDevMode,
}: {
  navGroups: NavGroupDef[];
  isDevMode: boolean;
  hasDevRole: boolean;
  canAccessHR: boolean;
  notifBadgeCount: number;
  onOpenNotifications: () => void;
  onSwitchDevMode: (toDev: boolean) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const { collapsed, setMobileOpen } = useSidebar();
  const {
    adminData,
    memberships,
    activeMembership,
    setActiveCompanyId,
    setActiveMode,
    handleLogout,
  } = useAdmin();

  const manageable = memberships.filter((m) => (m.role === 'owner' || m.role === 'admin') && !m.isLocked);
  const companyLogo = !isDevMode ? getMediaUrl(activeMembership?.companyLogoUrl) : null;

  const navigateTo = (href: string) => {
    router.push(href);
    setMobileOpen(false);
  };

  return (
    <>
      <SidebarHeader>
        {/* Brand Row */}
        <div className={cn('flex items-center gap-2.5 px-1 py-0.5', collapsed && 'lg:justify-center lg:px-0')}>
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0E7C86] to-[#14B8A6] shadow-[0_4px_14px_rgba(20,184,166,0.35)]">
            <img
              src="/images/sapakerja-simbol-putih.svg"
              alt="SapaKerja"
              width={20}
              height={20}
              className="size-5 object-contain"
            />
          </div>
          <div className={cn('min-w-0 flex-1', collapsed && 'lg:hidden')}>
            <div className="text-[15px] font-extrabold tracking-tight text-white leading-tight">
              SapaKerja
            </div>
            <div className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#5EEAD4]">
              {isDevMode
                ? 'Mode Developer'
                : activeMembership
                  ? `Paket ${activeMembership.planName}`
                  : canAccessHR
                    ? 'Portal HR'
                    : 'Akun Pribadi'}
            </div>
          </div>
        </div>

        {/* Workspace Switcher Dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(
                'flex w-full items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.05] px-2.5 py-2 text-left transition-colors hover:border-[#2DD4BF]/40 hover:bg-white/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF]',
                collapsed && 'lg:justify-center lg:px-0',
              )}
              title="Ganti Perusahaan atau Mode"
            >
              {companyLogo ? (
                <img
                  src={companyLogo}
                  alt={activeMembership?.companyName || 'Logo'}
                  className="size-7 shrink-0 rounded-lg bg-white object-cover"
                />
              ) : (
                <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[#14B8A6]/20 text-[11px] font-extrabold text-[#5EEAD4]">
                  {isDevMode
                    ? 'DV'
                    : activeMembership
                      ? getInitials(activeMembership.companyName)
                      : 'SK'}
                </div>
              )}
              <div className={cn('min-w-0 flex-1', collapsed && 'lg:hidden')}>
                <div className="truncate text-xs font-bold text-white">
                  {isDevMode
                    ? 'Mode Developer'
                    : activeMembership
                      ? activeMembership.companyName
                      : 'Pilih Perusahaan'}
                </div>
                <div className="truncate text-[10px] text-[#9FC5C9]">
                  {isDevMode
                    ? 'Panel Platform Internal'
                    : activeMembership
                      ? `${activeMembership.role === 'owner' ? 'Owner' : 'Admin'} · Ganti`
                      : 'Kelola Workspace'}
                </div>
              </div>
              <ChevronsUpDown className={cn('size-3.5 shrink-0 text-[#9FC5C9]', collapsed && 'lg:hidden')} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="w-64">
            <DropdownMenuLabel>Perusahaan Anda</DropdownMenuLabel>
            {manageable.length === 0 ? (
              <DropdownMenuItem onSelect={() => navigateTo('/workspace?switch=1')}>
                <Building2 /> Buat / Pilih Perusahaan
              </DropdownMenuItem>
            ) : (
              manageable.map((m) => (
                <DropdownMenuItem
                  key={m.companyId}
                  onSelect={() => {
                    setActiveMode('manage');
                    setActiveCompanyId(m.companyId);
                    toast.success(`Beralih ke ${m.companyName}`);
                    navigateTo('/attendance');
                  }}
                >
                  <Building2 className="text-primary" />
                  <span className="flex-1 truncate font-semibold">{m.companyName}</span>
                  {activeMembership?.companyId === m.companyId && !isDevMode && (
                    <Check className="size-3.5 text-primary" />
                  )}
                </DropdownMenuItem>
              ))
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigateTo('/workspace?switch=1')}>
              <ArrowLeftRight /> Semua Workspace
            </DropdownMenuItem>
            {hasDevRole && (
              <DropdownMenuItem
                onSelect={() => {
                  onSwitchDevMode(!isDevMode);
                  setMobileOpen(false);
                }}
              >
                {isDevMode ? <Building2 /> : <ShieldAlert className="text-indigo-600" />}
                <span>{isDevMode ? 'Kembali ke Mode Manajemen' : 'Buka Mode Developer'}</span>
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarHeader>

      <SidebarContent>
        {navGroups.map((group) => (
          <SidebarGroup key={group.label}>
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarMenu>
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = pathname === item.to || pathname.startsWith(`${item.to}/`);
                return (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      id={`menu-${item.id}`}
                      isActive={isActive}
                      tooltip={item.label}
                      onClick={() => navigateTo(item.to)}
                    >
                      <Icon className={cn('size-[18px] shrink-0 transition-colors', isActive ? 'text-[#5EEAD4]' : 'text-[#8EC0C5]')} />
                      <span
                        className={cn(
                          'truncate flex-1 text-left',
                          isActive ? 'text-white font-bold' : 'text-[#E2EFF1]',
                          collapsed && 'lg:hidden',
                        )}
                      >
                        {item.label}
                      </span>
                      {item.badge && item.badge > 0 ? (
                        <span
                          className={cn(
                            'rounded-full bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-bold text-amber-200 tabular-nums',
                            collapsed && 'lg:hidden',
                          )}
                        >
                          {item.badge}
                        </span>
                      ) : null}
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        ))}
      </SidebarContent>

      <SidebarFooter>
        {notifBadgeCount > 0 && (
          <SidebarMenuButton
            tooltip={`${notifBadgeCount} notifikasi baru`}
            onClick={() => {
              onOpenNotifications();
              setMobileOpen(false);
            }}
            className="border border-amber-400/40 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30 hover:text-white"
          >
            <Bell className="size-4 shrink-0 text-amber-300" />
            <span className={cn('truncate text-xs font-semibold text-amber-100', collapsed && 'lg:hidden')}>
              {notifBadgeCount} notifikasi baru
            </span>
          </SidebarMenuButton>
        )}

        <SidebarMenuButton
          tooltip={adminData.name || 'Pengaturan Akun'}
          onClick={() => navigateTo('/settings')}
          className="bg-white/[0.06] border border-white/12 py-2 hover:bg-white/[0.10]"
        >
          <Avatar className="size-7 shrink-0 border-white/20">
            <AvatarImage src={adminData.avatar || '/images/default-avatar.webp'} alt={adminData.name || 'Pengguna'} />
            <AvatarFallback className="bg-[#0C6F78] text-white text-[10px]">
              {getInitials(adminData.name || 'AK')}
            </AvatarFallback>
          </Avatar>
          <div className={cn('min-w-0 flex-1 text-left', collapsed && 'lg:hidden')}>
            <div className="truncate text-xs font-bold text-white">
              {adminData.name ? adminData.name.split(',')[0] : 'Pengguna'}
            </div>
            <div className="truncate text-[10px] text-[#9FC5C9]">
              {activeMembership
                ? activeMembership.role === 'owner'
                  ? 'Owner'
                  : activeMembership.role === 'admin'
                    ? 'Admin'
                    : 'Karyawan'
                : adminData.role || 'Akun SapaKerja'}
            </div>
          </div>
        </SidebarMenuButton>

        <SidebarMenuButton
          id="btn-logout"
          tooltip="Keluar Akun"
          onClick={handleLogout}
          className="text-[#FCA5A5] hover:bg-red-500/20 hover:text-red-100"
        >
          <LogOut className="size-4 shrink-0 text-[#FCA5A5]" />
          <span className={cn('truncate text-xs font-semibold text-[#FCA5A5]', collapsed && 'lg:hidden')}>Keluar Akun</span>
        </SidebarMenuButton>
      </SidebarFooter>
    </>
  );
}

function MobileBottomNav({
  isDevMode,
  canAccessHR,
}: {
  isDevMode: boolean;
  canAccessHR: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { setMobileOpen } = useSidebar();

  const items = isDevMode
    ? [
        { to: '/dev/users', label: 'Pengguna', icon: Users },
        { to: '/dev/companies', label: 'Perusahaan', icon: Building2 },
        { to: '/dev/holidays', label: 'Libur', icon: CalendarHeart },
        { to: '/dev/audit-logs', label: 'Audit', icon: ShieldAlert },
      ]
    : canAccessHR
      ? [
          { to: '/attendance', label: 'Presensi', icon: CalendarClock },
          { to: '/schedule', label: 'Jadwal', icon: CalendarDays },
          { to: '/employees', label: 'Karyawan', icon: Users },
          { to: '/billing', label: 'Tagihan', icon: CreditCard },
        ]
      : [{ to: '/settings', label: 'Akun', icon: Sliders }];

  return (
    <nav
      aria-label="Navigasi cepat mobile"
      className="fixed right-0 bottom-0 left-0 z-30 flex h-15 items-center justify-around border-t border-border bg-card/95 backdrop-blur-md px-1 lg:hidden"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const active = pathname === item.to || pathname.startsWith(`${item.to}/`);
        return (
          <button
            key={item.to}
            type="button"
            onClick={() => router.push(item.to)}
            className={cn(
              'flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-bold transition-colors',
              active ? 'text-primary' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <Icon className={cn('size-5', active && 'stroke-[2.4]')} />
            <span>{item.label}</span>
          </button>
        );
      })}
      <button
        type="button"
        onClick={() => setMobileOpen(true)}
        className="flex flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[10px] font-bold text-muted-foreground hover:text-foreground"
      >
        <Menu className="size-5" />
        <span>Lainnya</span>
      </button>
    </nav>
  );
}

export default function DashboardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const {
    authChecked,
    contextLoaded,
    isAuthenticated,
    adminData,
    memberships,
    activeMode,
    setActiveMode,
    activeCompanyId,
    setActiveCompanyId,
    activeMembership,
    notifications,
    incomingInvitations,
    refreshContext,
    handleLogout,
  } = useAdmin();

  const [notifOpen, setNotifOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [notifActionToken, setNotifActionToken] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    showBanner: boolean;
    invoiceNumber?: string;
    totalAmount?: number;
    status?: string;
  } | null>(null);

  const isPublicAuth =
    PUBLIC_AUTH_ROUTES.has(pathname) || pathname === '/invite' || pathname.startsWith('/invite/');
  const isWorkspace = pathname === '/workspace';
  const isSettings = pathname === '/settings';
  const isDevRoute = pathname.startsWith('/dev');

  const isSuperAdmin = adminData.platformRole === 'super_admin';
  const hasDevRole = isSuperAdmin || adminData.platformRole === 'operator';
  const isDevMode = hasDevRole && (activeMode === 'developer' || isDevRoute);

  const isManageableMembership = Boolean(
    activeMembership &&
      (activeMembership.role === 'owner' || activeMembership.role === 'admin') &&
      !activeMembership.isLocked,
  );
  const canAccessHR = isManageableMembership || Boolean(adminData.isAdmin && !activeCompanyId);
  const canAccessDev = hasDevRole && (pathname !== '/dev/operators' || isSuperAdmin);

  const hasLeaveModule = isManageableMembership
    ? activeMembership!.modules.includes('leave')
    : Boolean(adminData.isAdmin);
  const hasPayrollModule = isManageableMembership
    ? activeMembership!.modules.includes('payroll')
    : Boolean(adminData.isAdmin);
  const isBlockedByPlan =
    (pathname.startsWith('/leaves') && !hasLeaveModule) ||
    (pathname.startsWith('/payroll') && !hasPayrollModule);

  useEffect(() => {
    if (!isPublicAuth && authChecked && !isAuthenticated) {
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    if (!authChecked || !isAuthenticated || !contextLoaded || isPublicAuth || isWorkspace) {
      return;
    }
    if (isDevRoute) {
      if (!canAccessDev) {
        router.replace('/workspace?reason=dev_denied');
      }
      return;
    }
    if (!isSettings) {
      if (!canAccessHR) {
        router.replace('/workspace?reason=hr_only');
      } else if (isBlockedByPlan) {
        router.replace('/billing?reason=upgrade_required');
      }
    }
  }, [
    isPublicAuth,
    isWorkspace,
    isSettings,
    isDevRoute,
    authChecked,
    contextLoaded,
    isAuthenticated,
    canAccessDev,
    canAccessHR,
    isBlockedByPlan,
    pathname,
    router,
  ]);

  useEffect(() => {
    if (!isAuthenticated || !activeCompanyId || activeMode === 'developer' || !isManageableMembership) {
      return;
    }
    let cancelled = false;
    const loadBanner = () => {
      apiJson<{ showBanner: boolean; invoiceNumber?: string; totalAmount?: number; status?: string }>(
        `/companies/${activeCompanyId}/billing/banner`,
      ).then((r) => {
        if (!cancelled && r.ok && r.data) setBanner(r.data);
      });
    };
    loadBanner();
    window.addEventListener('sapakerja:billing-updated', loadBanner);
    return () => {
      cancelled = true;
      window.removeEventListener('sapakerja:billing-updated', loadBanner);
    };
  }, [isAuthenticated, activeCompanyId, activeMode, isManageableMembership]);

  // Pintasan Ctrl+K / ⌘K untuk Command Palette
  useEffect(() => {
    if (isPublicAuth || isWorkspace) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPublicAuth, isWorkspace]);

  if (isPublicAuth) return <>{children}</>;
  if (!authChecked || !isAuthenticated) return <SessionCheck />;
  if (isWorkspace) return <>{children}</>;
  if (!contextLoaded) return <SessionCheck />;
  if (isDevRoute && !canAccessDev) return <SessionCheck />;
  if (!isSettings && !isDevRoute && (!canAccessHR || isBlockedByPlan)) return <SessionCheck />;

  const unreadNotifications = notifications.filter((n) => !n.readAt);
  const pendingInviteCompanyIds = new Set(incomingInvitations.map((inv) => inv.companyId));
  const filteredNotifications = notifications.filter(
    (n) =>
      !(
        n.type === 'company_invitation' &&
        !n.readAt &&
        n.companyId != null &&
        pendingInviteCompanyIds.has(n.companyId)
      ),
  );
  const notifBadgeCount =
    incomingInvitations.length +
    unreadNotifications.filter(
      (n) => !(n.type === 'company_invitation' && n.companyId != null && pendingInviteCompanyIds.has(n.companyId)),
    ).length;

  const navGroups: NavGroupDef[] = isDevMode
    ? [
        {
          label: 'Panel Internal',
          items: [
            { id: 'dev-users', to: '/dev/users', label: 'Pengguna', icon: Users },
            { id: 'dev-companies', to: '/dev/companies', label: 'Perusahaan', icon: Building2 },
            ...(isSuperAdmin
              ? [{ id: 'dev-operators', to: '/dev/operators', label: 'Operator', icon: UserCog }]
              : []),
            { id: 'dev-holidays', to: '/dev/holidays', label: 'Hari Libur Nasional', icon: CalendarHeart },
            { id: 'dev-audit', to: '/dev/audit-logs', label: 'Log Audit', icon: ShieldAlert },
          ],
        },
        {
          label: 'Akun',
          items: [{ id: 'settings', to: '/settings', label: 'Pengaturan Akun', icon: Sliders }],
        },
      ]
    : canAccessHR
      ? [
          {
            label: 'Operasional',
            items: [
              { id: 'attendance', to: '/attendance', label: 'Riwayat Absensi', icon: CalendarClock },
              { id: 'schedule', to: '/schedule', label: 'Jadwal Kerja', icon: CalendarDays },
              ...(hasLeaveModule ? [{ id: 'leaves', to: '/leaves', label: 'Perizinan', icon: FileCheck2 }] : []),
              ...(hasPayrollModule ? [{ id: 'payroll', to: '/payroll', label: 'Penggajian', icon: Wallet }] : []),
            ],
          },
          {
            label: 'Organisasi',
            items: [
              { id: 'employees', to: '/employees', label: 'Karyawan & Undangan', icon: Users },
              { id: 'company', to: '/company', label: 'Profil Perusahaan', icon: Building2 },
              { id: 'billing', to: '/billing', label: 'Paket & Tagihan', icon: CreditCard },
            ],
          },
          {
            label: 'Akun',
            items: [{ id: 'settings', to: '/settings', label: 'Pengaturan Akun', icon: Sliders }],
          },
        ]
      : [
          {
            label: 'Akun',
            items: [{ id: 'settings', to: '/settings', label: 'Pengaturan Akun', icon: Sliders }],
          },
        ];

  const handleSwitchDevMode = (toDev: boolean) => {
    if (toDev) {
      setActiveMode('developer');
      setActiveCompanyId(null);
      router.push('/dev/users');
    } else {
      setActiveMode('manage');
      router.push(activeCompanyId ? '/attendance' : '/workspace?switch=1');
    }
  };

  const handleAcceptNotifInvite = async (token: string, companyName: string) => {
    setNotifActionToken(token);
    const r = await apiJson(`/invitations/join/${encodeURIComponent(token)}`, { method: 'POST' });
    setNotifActionToken(null);
    if (!r.ok) {
      toast.error(r.message || 'Gagal menerima undangan.');
      return;
    }
    toast.success(`Berhasil bergabung ke ${companyName}.`);
    await refreshContext();
  };

  const handleDeclineNotifInvite = async (token: string, companyName: string) => {
    setNotifActionToken(token);
    const r = await apiJson(`/invitations/decline/${encodeURIComponent(token)}`, { method: 'POST' });
    setNotifActionToken(null);
    if (!r.ok) {
      toast.error(r.message || 'Gagal menolak undangan.');
      return;
    }
    toast.info(`Undangan dari ${companyName} ditolak.`);
    await refreshContext();
  };

  const handleMarkNotifRead = async (id: number) => {
    await apiJson(`/notifications/${id}/read`, { method: 'POST' });
    await refreshContext();
  };

  const manageableCompanies = memberships.filter(
    (m) => (m.role === 'owner' || m.role === 'admin') && !m.isLocked,
  );

  return (
    <SidebarProvider>
      <a href="#dash-main-content" className="dash-skip-link">
        Lewati ke konten utama
      </a>

      <Sidebar>
        <SidebarInnerContent
          navGroups={navGroups}
          isDevMode={isDevMode}
          hasDevRole={hasDevRole}
          canAccessHR={canAccessHR}
          notifBadgeCount={notifBadgeCount}
          onOpenNotifications={() => setNotifOpen(true)}
          onSwitchDevMode={handleSwitchDevMode}
        />
      </Sidebar>

      <SidebarInset>
        {/* Sticky Glass Topbar */}
        <header className="sticky top-0 z-20 flex h-15 shrink-0 items-center justify-between gap-3 border-b border-border/90 bg-card/85 backdrop-blur-md px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            <SidebarTrigger />
            <Separator orientation="vertical" className="h-4" />
            <Breadcrumb className="min-w-0">
              <BreadcrumbList className="flex-nowrap overflow-hidden">
                <BreadcrumbItem className="hidden sm:inline-flex">
                  <span className="truncate max-w-[180px] text-xs font-medium text-muted-foreground">
                    {isDevMode
                      ? 'Mode Developer'
                      : activeMembership
                        ? activeMembership.companyName
                        : 'SapaKerja'}
                  </span>
                </BreadcrumbItem>
                <BreadcrumbSeparator className="hidden sm:inline-flex" />
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate text-sm">
                    {resolveTopbarTitle(pathname)}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
            {isDevMode ? (
              <Badge variant="info" className="hidden md:inline-flex">
                Developer
              </Badge>
            ) : activeMembership ? (
              <Badge variant="default" className="hidden md:inline-flex">
                {activeMembership.planName}
              </Badge>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            {/* Command Palette Trigger (Ctrl+K) */}
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="hidden md:inline-flex h-9 w-56 lg:w-64 items-center gap-2 rounded-lg border border-input bg-surface-subtle px-3 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              aria-label="Buka pencarian cepat"
            >
              <Search className="size-3.5 shrink-0" />
              <span className="truncate">Cari menu atau aksi...</span>
              <kbd className="ml-auto rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground">
                Ctrl K
              </kbd>
            </button>
            <Button
              type="button"
              variant="outline"
              size="iconSm"
              className="md:hidden"
              onClick={() => setCmdOpen(true)}
              aria-label="Pencarian cepat"
            >
              <Search className="size-4" />
            </Button>

            {/* Notification Popover */}
            <Popover open={notifOpen} onOpenChange={setNotifOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant={notifBadgeCount > 0 ? 'soft' : 'outline'}
                  size="sm"
                  className="relative gap-1.5"
                  aria-label="Buka notifikasi"
                >
                  <Bell className="size-3.5" />
                  <span className="hidden sm:inline">
                    {notifBadgeCount > 0 ? `${notifBadgeCount} baru` : 'Notifikasi'}
                  </span>
                  {notifBadgeCount > 0 && (
                    <span className="sm:hidden inline-flex size-4 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-white">
                      {notifBadgeCount > 9 ? '9+' : notifBadgeCount}
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[min(390px,calc(100vw-24px))] p-0 overflow-hidden">
                <div className="flex items-center justify-between border-b border-border bg-surface-subtle px-4 py-3">
                  <div>
                    <div className="text-sm font-bold text-foreground">Notifikasi &amp; Undangan</div>
                    {!isDevMode && activeMembership && (
                      <div className="text-[11px] font-semibold text-primary">
                        {activeMembership.companyName}
                      </div>
                    )}
                  </div>
                  {notifBadgeCount > 0 && <Badge variant="default">{notifBadgeCount} baru</Badge>}
                </div>

                <div className="max-h-[60vh] overflow-y-auto divide-y divide-border/70">
                  {incomingInvitations.map((inv) => {
                    const busyThis = notifActionToken === inv.token;
                    return (
                      <div key={`inv-${inv.id}`} className="bg-accent/35 p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
                            <Mail className="size-3.5 text-primary" />
                            Undangan: {inv.companyName}
                          </span>
                          <Badge variant="default">Baru</Badge>
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          Anda diundang bergabung sebagai Karyawan di{' '}
                          <strong className="text-foreground">{inv.companyName}</strong> (@{inv.companySlug}
                          .sapakerja.com).
                        </p>
                        {inv.isBillingLocked ? (
                          <p className="text-xs font-semibold text-destructive">
                            Perusahaan terkunci karena tagihan jatuh tempo.
                          </p>
                        ) : (
                          <div className="flex gap-2 pt-1">
                            <Button
                              type="button"
                              size="sm"
                              disabled={Boolean(notifActionToken)}
                              onClick={() => void handleAcceptNotifInvite(inv.token, inv.companyName)}
                            >
                              <Check className="size-3.5" />
                              {busyThis ? 'Memproses...' : 'Terima & Gabung'}
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={Boolean(notifActionToken)}
                              onClick={() => void handleDeclineNotifInvite(inv.token, inv.companyName)}
                            >
                              Tolak
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {filteredNotifications.length === 0 && incomingInvitations.length === 0 ? (
                    <div className="py-10 px-4 text-center text-xs text-muted-foreground">
                      Belum ada notifikasi baru.
                    </div>
                  ) : (
                    filteredNotifications.slice(0, 25).map((n) => {
                      const badge =
                        n.type === 'invitation_accepted'
                          ? { label: 'Diterima', variant: 'success' as const }
                          : n.type === 'invitation_declined'
                            ? { label: 'Ditolak', variant: 'destructive' as const }
                            : n.type === 'company_invitation'
                              ? { label: 'Undangan', variant: 'default' as const }
                              : n.type === 'member_joined_via_link'
                                ? { label: 'Anggota Baru', variant: 'default' as const }
                                : n.type === 'billing_reminder'
                                  ? { label: 'Tagihan', variant: 'warning' as const }
                                  : null;
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            if (!n.readAt) void handleMarkNotifRead(n.id);
                          }}
                          className={cn(
                            'w-full text-left px-4 py-3 transition-colors hover:bg-surface-subtle',
                            !n.readAt && 'bg-accent/40',
                          )}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-bold text-foreground">{n.title}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {badge && <Badge variant={badge.variant}>{badge.label}</Badge>}
                              {!n.readAt && <span className="size-2 rounded-full bg-primary" />}
                            </div>
                          </div>
                          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{n.body}</p>
                          <div className="mt-1.5 text-[10px] font-medium text-muted-foreground tabular-nums">
                            {new Date(n.createdAt).toLocaleString('id-ID', {
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </PopoverContent>
            </Popover>

            {/* Profile Dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="inline-flex h-9 items-center gap-2 rounded-lg border border-input bg-card px-2 text-xs font-semibold text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                >
                  <Avatar className="size-6">
                    <AvatarImage src={adminData.avatar || '/images/default-avatar.webp'} alt={adminData.name || 'Akun'} />
                    <AvatarFallback className="text-[10px]">
                      {getInitials(adminData.name || 'AK')}
                    </AvatarFallback>
                  </Avatar>
                  <span className="hidden sm:inline max-w-[110px] truncate">
                    {adminData.name ? adminData.name.split(' ')[0] : 'Akun'}
                  </span>
                  <ChevronDown className="size-3.5 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="normal-case font-normal">
                  <div className="text-xs font-bold text-foreground truncate">{adminData.name || 'Pengguna'}</div>
                  <div className="text-[11px] text-muted-foreground truncate">{adminData.email}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => router.push('/settings')}>
                  <Sliders /> Pengaturan Akun
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => router.push('/workspace?switch=1')}>
                  <ArrowLeftRight /> Pindah Workspace
                </DropdownMenuItem>
                {hasDevRole && (
                  <DropdownMenuItem onSelect={() => handleSwitchDevMode(!isDevMode)}>
                    {isDevMode ? <Building2 /> : <ShieldAlert />}
                    <span>{isDevMode ? 'Mode Manajemen' : 'Mode Developer'}</span>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={handleLogout}>
                  <LogOut /> Keluar Akun
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        {/* Global Billing Banner */}
        {banner?.showBanner && activeCompanyId && activeMode !== 'developer' && (
          <div
            className={cn(
              'flex flex-wrap items-center justify-between gap-3 border-b px-4 sm:px-6 py-2.5 text-xs font-medium',
              banner.status === 'overdue'
                ? 'border-red-200 bg-red-50 text-red-900'
                : 'border-amber-200 bg-amber-50 text-amber-900',
            )}
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="size-4 shrink-0" />
              <span>
                Tagihan <strong>{banner.invoiceNumber}</strong> sebesar{' '}
                <strong className="tabular-nums">
                  Rp{(banner.totalAmount || 0).toLocaleString('id-ID')}
                </strong>{' '}
                {banner.status === 'overdue' ? 'sudah jatuh tempo.' : 'menunggu pembayaran.'}
              </span>
            </div>
            <Link
              href="/billing"
              className="inline-flex items-center gap-1 font-bold underline underline-offset-4 hover:opacity-80"
            >
              Lihat Tagihan <ExternalLink className="size-3" />
            </Link>
          </div>
        )}

        {/* Main Workspace Canvas */}
        <main
          id="dash-main-content"
          className="flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-24 lg:pb-10"
        >
          {children}
        </main>
      </SidebarInset>

      {/* Mobile Bottom Tab Bar */}
      <MobileBottomNav isDevMode={isDevMode} canAccessHR={canAccessHR} />

      {/* Command Palette (cmdk Ctrl+K) */}
      <CommandDialog open={cmdOpen} onOpenChange={setCmdOpen}>
        <CommandInput placeholder="Ketik nama halaman, perusahaan, atau aksi cepat..." />
        <CommandList>
          <CommandEmpty>Tidak ada menu atau aksi yang cocok.</CommandEmpty>
          {navGroups.map((group) => (
            <CommandGroup key={group.label} heading={group.label}>
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <CommandItem
                    key={`cmd-${item.id}`}
                    value={`${item.label} ${item.to}`}
                    onSelect={() => {
                      setCmdOpen(false);
                      router.push(item.to);
                    }}
                  >
                    <Icon className="text-primary" />
                    <span>{item.label}</span>
                    <CommandShortcut>{item.to}</CommandShortcut>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          ))}

          {manageableCompanies.length > 0 && (
            <>
              <CommandSeparator />
              <CommandGroup heading="Pindah Perusahaan">
                {manageableCompanies.map((m) => (
                  <CommandItem
                    key={`cmd-co-${m.companyId}`}
                    value={`perusahaan ${m.companyName} ${m.companySlug}`}
                    onSelect={() => {
                      setCmdOpen(false);
                      setActiveMode('manage');
                      setActiveCompanyId(m.companyId);
                      toast.success(`Beralih ke ${m.companyName}`);
                      router.push('/attendance');
                    }}
                  >
                    <Building2 className="text-primary" />
                    <span>{m.companyName}</span>
                    <CommandShortcut>{m.planName}</CommandShortcut>
                  </CommandItem>
                ))}
              </CommandGroup>
            </>
          )}

          <CommandSeparator />
          <CommandGroup heading="Aksi Cepat">
            <CommandItem
              value="workspace pindah buat perusahaan"
              onSelect={() => {
                setCmdOpen(false);
                router.push('/workspace?switch=1');
              }}
            >
              <ArrowLeftRight />
              <span>Buka Halaman Workspace</span>
            </CommandItem>
            {hasDevRole && (
              <CommandItem
                value="mode developer operator super admin"
                onSelect={() => {
                  setCmdOpen(false);
                  handleSwitchDevMode(!isDevMode);
                }}
              >
                <ShieldAlert />
                <span>{isDevMode ? 'Kembali ke Mode Manajemen' : 'Buka Mode Developer'}</span>
              </CommandItem>
            )}
            <CommandItem
              value="keluar logout"
              onSelect={() => {
                setCmdOpen(false);
                handleLogout();
              }}
            >
              <LogOut className="text-destructive" />
              <span className="text-destructive">Keluar Akun</span>
            </CommandItem>
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </SidebarProvider>
  );
}
