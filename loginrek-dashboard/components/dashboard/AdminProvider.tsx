'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { API_ORIGIN, apiFetch, clearSession, AUTH_EXPIRED_EVENT } from '@/lib/api';
import type {
  ActiveMode,
  AdminContextValue,
  AdminData,
  AttendanceRecord,
  AttendanceView,
  CompanyMembership,
  Employee,
  EmployeesView,
  InAppNotification,
  IncomingInvitation,
} from '@/lib/types';

const AdminContext = createContext<AdminContextValue | null>(null);

// Profil bawaan sebelum sesi dimuat. Daftar karyawan/presensi kosong secara default: murni dari backend.
const initialAdminData: AdminData = {
  name: 'Admin Piposmart',
  role: 'HR Operations Lead',
  email: 'admin@loginrek.com',
  avatar: '',
};

/** Inisial nama (cth: "Admin Piposmart" -> "AP", "Budi Santoso" -> "BS"). */
export function getInitials(fullName?: string | null): string {
  if (!fullName || typeof fullName !== 'string') return 'AP';
  const nameWithoutTitles = fullName.split(',')[0].trim();
  if (!nameWithoutTitles) return 'AP';
  const words = nameWithoutTitles.split(/s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

/**
 * Baris presensi satu tanggal: catatan dari backend (dilengkapi data karyawan) + baris "Belum Hadir" untuk karyawan yang belum
 * punya catatan. Dipakai halaman daftar (/attendance) dan detail (/attendance/[id]); diletakkan di sini karena page.tsx tidak boleh mengekspor selain halaman.
 */
export function buildRecordsForDate(attendanceData: AttendanceRecord[], employeesData: Employee[], dateIso: string): AttendanceRecord[] {
  // 1. Explicit attendance records for this date
  const dateRecords = (attendanceData || []).filter(item => !item.date || item.date === dateIso);

  // 2. Enrich date records with employee info if any fields are missing
  const enrichedDateRecords = dateRecords.map((item) => {
    const matched = (employeesData || []).find(e => 
      (item.userId && Number(e.id) === Number(item.userId)) ||
      (item.employeeId && Number(e.id) === Number(item.employeeId)) ||
      (item.name && item.name !== 'Karyawan' && (e.name === item.name || e.fullName === item.name)) ||
      (item.email && e.email && item.email.toLowerCase() === e.email.toLowerCase())
    );
    if (!matched) return item;
    return {
      ...item,
      name: (item.name && item.name !== 'Karyawan') ? item.name : (matched.name || matched.fullName || item.name),
      type: (item.type && item.type !== '—') ? item.type : (matched.type || matched.employeeType || 'Karyawan'),
      department: (item.department && item.department !== 'Engineering') ? item.department : (matched.department || item.department),
      role: (item.role && item.role !== 'Karyawan') ? item.role : (matched.role || item.role),
      avatar: item.avatar || matched.avatar || '',
      nik: item.nik || matched.nik || `LR-${String(item.userId || matched.id).padStart(5, '0')}`,
    };
  });

  // 3. Track employees who already have an attendance record on this date
  const coveredKeys = new Set();
  enrichedDateRecords.forEach(r => {
    if (r.employeeId) coveredKeys.add(String(r.employeeId).toLowerCase());
    if (r.userId) coveredKeys.add(String(r.userId).toLowerCase());
    if (r.name) coveredKeys.add(String(r.name).toLowerCase());
    if (r.email) coveredKeys.add(String(r.email).toLowerCase());
  });

  // 4. For any employee in employeesData without a record on this date,
  //    show them with checkInTime: '—' and status: 'Belum Hadir'
  const defaultEmployeeRecords = (employeesData || [])
    .filter(emp => !coveredKeys.has(String(emp.id).toLowerCase()) && !coveredKeys.has(String(emp.name).toLowerCase()))
    .map(emp => ({
      id: `att-${emp.id}-${dateIso}`,
      employeeId: emp.id,
      name: emp.name,
      avatar: emp.avatar || '',
      initials: emp.initials || (emp.name ? emp.name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase() : 'EM'),
      type: emp.type || emp.employeeType || 'Karyawan',
      department: emp.department || 'Engineering',
      role: emp.role || 'Staff',
      nik: emp.nik || `ID-${emp.id}`,
      date: dateIso,
      checkInTime: '—',
      status: 'Belum Hadir',
    }));

  return [...enrichedDateRecords, ...defaultEmployeeRecords];
}

export function useAdmin(): AdminContextValue {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error('useAdmin harus dipakai di dalam <AdminProvider>');
  return ctx;
}

// Ubah path relatif dari backend (mis. /uploads/x.jpg) menjadi URL absolut.
function absoluteMedia(raw: string | null | undefined, { uploadsOnly = true }: { uploadsOnly?: boolean } = {}): string {
  if (!raw) return '';
  if (raw.startsWith('http') || raw.startsWith('data:')) return raw;
  if (!uploadsOnly || raw.startsWith('/uploads')) return `${API_ORIGIN}${raw}`;
  return raw;
}

const SESSION_MODE_KEY = 'sapakerja.tab.mode';
const SESSION_COMPANY_KEY = 'sapakerja.tab.companyId';

function loadAdminData(): AdminData {
  try {
    const user = localStorage.getItem('admin_user');
    if (user) {
      const u = JSON.parse(user);
      const rawAvatar = u.avatarUrl || u.avatar || '';
      return {
        ...initialAdminData,
        id: u.id,
        name: u.fullName || u.name || initialAdminData.name,
        email: u.email || initialAdminData.email,
        role:
          u.role ||
          (u.platformRole === 'super_admin'
            ? 'Super Admin'
            : u.platformRole === 'operator'
              ? 'Operator'
              : initialAdminData.role),
        avatar: absoluteMedia(rawAvatar, { uploadsOnly: false }),
        isAdmin: Boolean(u.isAdmin),
        platformRole: u.platformRole || 'none',
        isPrimarySuperAdmin: Boolean(u.isPrimarySuperAdmin),
        mustChangePassword: Boolean(u.mustChangePassword),
      };
    }
    const saved = localStorage.getItem('admin_profile');
    if (saved) return JSON.parse(saved);
  } catch {}
  return initialAdminData;
}

function loadCachedList<T>(key: string, fallback: T[]): T[] {
  try {
    const saved = localStorage.getItem(key);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return fallback;
}

/**
 * State bersama dashboard HR: sesi, profil admin, daftar karyawan, dan log presensi.
 * Dipasang di root layout (admin). Status awal sengaja netral (sama di server dan klien);
 * isi dari localStorage dibaca setelah mount agar tidak terjadi hydration mismatch.
 */
export default function AdminProvider({ children }: { children: React.ReactNode }) {
  // Sesi baru dianggap sah setelah token diverifikasi ke server (GET /auth/me) dan akunnya HR/admin.
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [contextLoaded, setContextLoaded] = useState(false);
  // Data pertama dari backend sudah dicoba diambil (berhasil atau gagal). Halaman detail/ubah menunggu ini sebelum mengalihkan
  // "data tidak ditemukan", karena cache localStorage baru dibaca setelah mount (aman untuk hydration).
  const [dataReady, setDataReady] = useState(false);
  const [adminData, setAdminData] = useState<AdminData>(initialAdminData);
  const [memberships, setMemberships] = useState<CompanyMembership[]>([]);
  // PRD 4.3: tidak disimpan di localStorage lintas sesi, tetapi disimpan di sessionStorage tab agar refresh F5 tidak menghapus workspace aktif.
  const [activeMode, setActiveModeState] = useState<ActiveMode>(null);
  const [activeCompanyId, setActiveCompanyIdState] = useState<number | null>(null);

  const setActiveMode = useCallback((mode: ActiveMode) => {
    setActiveModeState(mode);
    try {
      if (mode) sessionStorage.setItem(SESSION_MODE_KEY, mode);
      else sessionStorage.removeItem(SESSION_MODE_KEY);
    } catch {}
  }, []);

  const setActiveCompanyId = useCallback((companyId: number | null) => {
    setActiveCompanyIdState(companyId);
    try {
      if (companyId !== null) sessionStorage.setItem(SESSION_COMPANY_KEY, String(companyId));
      else sessionStorage.removeItem(SESSION_COMPANY_KEY);
    } catch {}
  }, []);
  const [notifications, setNotifications] = useState<InAppNotification[]>([]);
  const [incomingInvitations, setIncomingInvitations] = useState<IncomingInvitation[]>([]);
  const [attendanceData, setAttendanceData] = useState<AttendanceRecord[]>([]);
  const [employeesData, setEmployeesData] = useState<Employee[]>([]);
  // Filter/pencarian halaman presensi & karyawan hidup di sini (bukan di halaman) supaya tidak hilang saat berpindah rute.
  const [attendanceView, setAttendanceView] = useState<AttendanceView>(() => {
    const now = new Date();
    return { selectedDate: now, viewMonth: now.getMonth(), viewYear: now.getFullYear(), statusFilter: 'Semua', searchQuery: '', currentPage: 1 };
  });
  const [employeesView, setEmployeesView] = useState<EmployeesView>({ searchQuery: '', selectedType: 'Semua', currentPage: 1, itemsPerPage: 8, employeeToDelete: null });

  // fetchAttendances dijalankan dari setInterval; ref menjaga daftar karyawan terbaru tanpa mengulang interval.
  const employeesRef = useRef(employeesData);
  useEffect(() => {
    employeesRef.current = employeesData;
  }, [employeesData]);

  const activeMembership = useMemo(
    () => memberships.find((m) => m.companyId === activeCompanyId) ?? null,
    [memberships, activeCompanyId],
  );

  // Ambil konteks akun + keanggotaan perusahaan v2 (GET /auth/context) & notifikasi.
  const refreshContext = useCallback(async () => {
    try {
      const res = await apiFetch('/auth/context');
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
      const u = json?.data?.user;
      const list: CompanyMembership[] = Array.isArray(json?.data?.memberships) ? json.data.memberships : [];
      if (u) {
        const mappedUser: AdminData = {
          id: u.id,
          name: u.fullName || u.name || initialAdminData.name,
          email: u.email || initialAdminData.email,
          role: u.role || (u.platformRole === 'super_admin' ? 'Super Admin' : u.platformRole === 'operator' ? 'Operator' : 'Pengguna'),
          avatar: absoluteMedia(u.avatarUrl || u.avatar, { uploadsOnly: false }),
          isAdmin: Boolean(u.isAdmin),
          platformRole: u.platformRole || 'none',
          isPrimarySuperAdmin: Boolean(u.isPrimarySuperAdmin),
          mustChangePassword: Boolean(u.mustChangePassword),
        };
        setAdminData(mappedUser);
        try {
          localStorage.setItem('admin_user', JSON.stringify(u));
        } catch {}
      }
      setMemberships(list);

      // Pulihkan pilihan tab (sessionStorage) bila masih valid, atau auto-pilih bila hanya 1 perusahaan / langsung masuk halaman manajemen.
      const hasDevRole = u?.platformRole === 'super_admin' || u?.platformRole === 'operator';
      const manageable = list.filter((m) => (m.role === 'owner' || m.role === 'admin') && !m.isLocked);
      let savedMode: ActiveMode = null;
      let savedCompanyId: number | null = null;
      try {
        const m = sessionStorage.getItem(SESSION_MODE_KEY);
        if (m === 'manage' || m === 'developer') savedMode = m;
        const cid = sessionStorage.getItem(SESSION_COMPANY_KEY);
        if (cid && Number.isFinite(Number(cid))) savedCompanyId = Number(cid);
      } catch {}

      const validSavedCompany =
        savedCompanyId !== null && manageable.some((m) => m.companyId === savedCompanyId)
          ? savedCompanyId
          : null;

      let resolvedNotifCompanyId: number | null = null;
      if (savedMode === 'developer' && hasDevRole) {
        setActiveModeState('developer');
        setActiveCompanyIdState(null);
      } else if (validSavedCompany !== null) {
        setActiveModeState('manage');
        setActiveCompanyIdState(validSavedCompany);
        resolvedNotifCompanyId = validSavedCompany;
      } else if (!hasDevRole && manageable.length === 1) {
        setActiveModeState('manage');
        setActiveCompanyIdState(manageable[0].companyId);
        resolvedNotifCompanyId = manageable[0].companyId;
        try {
          sessionStorage.setItem(SESSION_MODE_KEY, 'manage');
          sessionStorage.setItem(SESSION_COMPANY_KEY, String(manageable[0].companyId));
        } catch {}
      } else if (
        manageable.length > 0 &&
        typeof window !== 'undefined' &&
        window.location.pathname !== '/workspace' &&
        !window.location.pathname.startsWith('/dev')
      ) {
        setActiveModeState('manage');
        setActiveCompanyIdState(manageable[0].companyId);
        resolvedNotifCompanyId = manageable[0].companyId;
      } else {
        // Tidak ada perusahaan yang bisa dikelola (mis. akun Karyawan biasa) atau sedang memilih di /workspace.
        setActiveModeState(hasDevRole && savedMode === 'developer' ? 'developer' : null);
        setActiveCompanyIdState(null);
        try {
          sessionStorage.removeItem(SESSION_MODE_KEY);
          sessionStorage.removeItem(SESSION_COMPANY_KEY);
        } catch {}
        if (!u?.isAdmin) {
          setEmployeesData([]);
          setAttendanceData([]);
        }
      }

      const notifUrl = resolvedNotifCompanyId ? `/notifications?companyId=${resolvedNotifCompanyId}` : '/notifications';
      const [notifRes, invRes] = await Promise.allSettled([
        apiFetch(notifUrl),
        apiFetch('/invitations/my'),
      ]);
      if (notifRes.status === 'fulfilled' && notifRes.value.ok) {
        const nj = await notifRes.value.json().catch(() => ({}));
        if (Array.isArray(nj?.data)) setNotifications(nj.data);
      }
      if (invRes.status === 'fulfilled' && invRes.value.ok) {
        const ij = await invRes.value.json().catch(() => ({}));
        if (Array.isArray(ij?.data)) setIncomingInvitations(ij.data);
      }
    } catch {
      // Backend offline
    } finally {
      setContextLoaded(true);
    }
  }, []);

  // Ambil data karyawan dari database backend Go (v2 per perusahaan bila activeCompanyId ada, atau fallback v1)
  const fetchEmployees = useCallback(async () => {
    try {
      if (activeCompanyId) {
        const res = await apiFetch(`/companies/${activeCompanyId}/members`);
        if (!res.ok) return;
        const json = await res.json();
        const list = Array.isArray(json?.data) ? json.data : [];
        const mappedEmployees: Employee[] = list.map((m: any) => ({
          id: m.userId ?? m.id,
          name: m.fullName || m.email,
          fullName: m.fullName,
          email: m.email,
          role: m.jobTitle || (m.role === 'owner' ? 'Owner' : m.role === 'admin' ? 'Admin' : 'Karyawan'),
          department: m.department || '-',
          type: m.employeeType || 'Karyawan',
          employeeType: m.employeeType || 'Karyawan',
          status: m.isLocked ? 'Terkunci' : 'Aktif',
        }));
        setEmployeesData(mappedEmployees);
        return;
      }
      if (!adminData.isAdmin) return;
      const res = await apiFetch('/employees');
      if (!res.ok) return;
      const json = await res.json();
      const list = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      const mappedEmployees = list.map((emp: Employee) => ({
        ...emp,
        type: emp.type || emp.employeeType || 'Karyawan',
        avatar: absoluteMedia(emp.avatar),
      }));
      setEmployeesData(mappedEmployees);
      try {
        localStorage.setItem('loginrek_employees_cache', JSON.stringify(mappedEmployees));
      } catch {}
    } catch {
      // Backend offline: tetap gunakan data yang sudah tersimpan di browser
    }
  }, [activeCompanyId, adminData.isAdmin]);

  // Ambil log presensi realtime dari database backend Go
  const fetchAttendances = useCallback(async () => {
    try {
      const path = activeCompanyId ? `/companies/${activeCompanyId}/attendances` : adminData.isAdmin ? '/attendances?all=true' : '';
      if (!path) return;
      const res = await apiFetch(path);
      if (!res.ok) return;
      const json = await res.json();
      const list = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : [];
      const employees = employeesRef.current;
      const mapped: AttendanceRecord[] = list.map((item: any) => {
        const empUser = item.user || {};
        const matchedEmp: Partial<Employee> =
          employees.find(
            (e: Employee) =>
              (item.userId && Number(e.id) === Number(item.userId)) ||
              (item.employeeId && Number(e.id) === Number(item.employeeId)) ||
              (e.email && empUser.email && e.email.toLowerCase() === empUser.email.toLowerCase()) ||
              (e.name && empUser.fullName && e.name.toLowerCase() === empUser.fullName.toLowerCase()),
          ) || {};

        const empName =
          empUser.fullName || empUser.name || item.name || item.fullName || matchedEmp.name || matchedEmp.fullName || 'Karyawan';
        const empType =
          item.type || item.employeeType || empUser.type || empUser.employeeType || matchedEmp.type || matchedEmp.employeeType || 'Karyawan';
        const empRole = empUser.role || item.role || matchedEmp.role || 'Karyawan';
        const empDept = empUser.department || item.department || matchedEmp.department || 'Engineering';
        const rawAvatar = empUser.avatarUrl || empUser.avatar || item.avatar || matchedEmp.avatar;
        const avatarUrl = rawAvatar ? absoluteMedia(rawAvatar) : undefined;

        return {
          id: item.id,
          userId: item.userId,
          name: empName,
          type: empType,
          email: empUser.email || item.email || matchedEmp.email,
          nik: item.nik || `LR-${String(item.userId).padStart(5, '0')}`,
          role: empRole,
          department: empDept,
          avatar: avatarUrl,
          checkInTime: item.clockInTime || '—',
          checkOutTime: item.checkOutTime || '—',
          status: item.status || (item.isLate ? 'Terlambat' : 'Tepat Waktu'),
          date: item.date,
          selfieUrl: item.photoPath ? absoluteMedia(item.photoPath) : null,
          distance: item.distanceMeters !== undefined ? `${item.distanceMeters}m` : '0m',
          latitude: item.latitude,
          longitude: item.longitude,
          isOfflineSync: item.isOfflineSync,
        };
      });
      setAttendanceData(mapped);
    } catch {
      // Backend offline: tetap gunakan data awal
    }
  }, [activeCompanyId, adminData.isAdmin]);

  // Saat dibuka: muat cache dari browser, lalu verifikasi token yang tersimpan via GET /auth/context (PRD 4.2 & 4.3).
  useEffect(() => {
    setAdminData(loadAdminData());
    setEmployeesData(loadCachedList<Employee>('loginrek_employees_cache', []));
    setAttendanceData(loadCachedList<AttendanceRecord>('loginrek_attendance_cache', []));

    let hasToken = false;
    try {
      hasToken = !!localStorage.getItem('admin_token');
    } catch {}
    if (!hasToken) {
      setAuthChecked(true);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/auth/context');
        const json = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok && json?.data?.user) {
          setIsAuthenticated(true);
          await refreshContext();
        } else {
          clearSession();
        }
      } catch {
        // Server tidak terjangkau: sesi belum bisa diverifikasi, minta login ulang
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshContext]);

  // Server menolak token (401): kembali ke login
  useEffect(() => {
    const onExpired = () => {
      setDataReady(false);
      setContextLoaded(false);
      setAdminData(initialAdminData);
      setMemberships([]);
      setEmployeesData([]);
      setAttendanceData([]);
      setActiveMode(null);
      setActiveCompanyId(null);
      setNotifications([]);
      setIncomingInvitations([]);
      setIsAuthenticated(false);
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, [setActiveMode, setActiveCompanyId]);

  useEffect(() => {
    if (!isAuthenticated) return;

    Promise.allSettled([fetchEmployees(), fetchAttendances()]).then(() => setDataReady(true));

    // Sinkronkan riwayat notifikasi khusus perusahaan aktif setiap kali berpindah perusahaan/mode.
    const notifUrl =
      activeMode !== 'developer' && activeCompanyId
        ? `/notifications?companyId=${activeCompanyId}`
        : '/notifications';
    void apiFetch(notifUrl)
      .then((res) => (res.ok ? res.json().catch(() => ({})) : null))
      .then((nj) => {
        if (nj && Array.isArray(nj.data)) setNotifications(nj.data);
      })
      .catch(() => {});

    // Auto-polling realtime setiap 3 detik agar setiap absensi dari HP langsung muncul otomatis
    const timer = setInterval(() => {
      fetchAttendances();
      fetchEmployees();
    }, 3000);

    return () => clearInterval(timer);
  }, [isAuthenticated, activeCompanyId, activeMode, fetchEmployees, fetchAttendances]);

  const handleLoginSuccess = useCallback(() => {
    setContextLoaded(false);
    setDataReady(false);
    setMemberships([]);
    setEmployeesData([]);
    setAttendanceData([]);
    setActiveMode(null);
    setActiveCompanyId(null);
    setNotifications([]);
    setIncomingInvitations([]);
    setIsAuthenticated(true);
    setAdminData(loadAdminData());
    void refreshContext();
  }, [refreshContext, setActiveMode, setActiveCompanyId]);

  const handleLogout = useCallback(() => {
    void apiFetch('/auth/logout', { method: 'POST' }).catch(() => {});
    setDataReady(false);
    setContextLoaded(false);
    clearSession();
    setAdminData(initialAdminData);
    setMemberships([]);
    setEmployeesData([]);
    setAttendanceData([]);
    setActiveMode(null);
    setActiveCompanyId(null);
    setNotifications([]);
    setIncomingInvitations([]);
    setIsAuthenticated(false);
  }, [setActiveMode, setActiveCompanyId]);

  const goToLogin = useCallback(() => setIsAuthenticated(false), []);

  // Perubahan daftar karyawan dari halaman Karyawan: simpan ke cache lalu sinkronkan ulang dari backend.
  const updateEmployees = useCallback(
    (updatedOrFn: Employee[] | ((prev: Employee[]) => Employee[])) => {
      setEmployeesData((prev) => {
        const next = typeof updatedOrFn === 'function' ? updatedOrFn(prev) : updatedOrFn;
        try {
          localStorage.setItem('loginrek_employees_cache', JSON.stringify(next));
        } catch {}
        return next;
      });
      fetchEmployees();
    },
    [fetchEmployees],
  );

  const value = useMemo(
    () => ({
      isAuthenticated,
      authChecked,
      contextLoaded,
      adminData,
      setAdminData,
      memberships,
      activeMode,
      setActiveMode,
      activeCompanyId,
      setActiveCompanyId,
      activeMembership,
      notifications,
      incomingInvitations,
      refreshContext,
      attendanceData,
      employeesData,
      updateEmployees,
      handleLoginSuccess,
      handleLogout,
      goToLogin,
      dataReady,
      attendanceView,
      setAttendanceView,
      employeesView,
      setEmployeesView,
    }),
    [
      isAuthenticated,
      authChecked,
      contextLoaded,
      adminData,
      memberships,
      activeMode,
      activeCompanyId,
      activeMembership,
      notifications,
      incomingInvitations,
      refreshContext,
      attendanceData,
      employeesData,
      updateEmployees,
      handleLoginSuccess,
      handleLogout,
      goToLogin,
      dataReady,
      attendanceView,
      employeesView,
    ],
  );

  return <AdminContext.Provider value={value}>{children}</AdminContext.Provider>;
}
