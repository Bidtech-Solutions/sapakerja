import { Platform } from 'react-native';
import Constants from 'expo-constants';

/**
 * Base URL REST API (Go, prefix /api/v1).
 *
 * EXPO_PUBLIC_API_URL (di-set lewat .env di root repo untuk dev atau eas.json untuk build)
 * bila ada, jika tidak memakai API production.
 * Di perangkat fisik (Android/iOS) saat __DEV__, jika EXPO_PUBLIC_API_URL masih memakai
 * localhost/127.0.0.1 atau kosong, host otomatis diarahkan ke IP laptop dari Expo hostUri
 * (mis. 192.168.x.x:3333) agar HP bisa langsung terhubung tanpa gagal ke localhost HP sendiri.
 */
const PROD_API_URL = 'https://api.sapakerja.com/api/v1';

function extractExpoDevHost(): string | null {
  const hostUri =
    Constants.expoConfig?.hostUri ??
    (Constants as unknown as { manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } })
      .manifest2?.extra?.expoGo?.debuggerHost ??
    null;
  if (!hostUri) return null;
  const host = hostUri.split(':')[0]?.trim();
  if (!host || host === 'localhost' || host === '127.0.0.1') return null;
  // Jika memakai Expo Tunnel (*.exp.direct), jangan jadikan host API lokal
  if (host.endsWith('.exp.direct') || host.endsWith('.ngrok.io') || host.endsWith('.ngrok-free.app')) {
    return null;
  }
  return host;
}

function resolveApiUrl(): string {
  const explicitUrl = process.env.EXPO_PUBLIC_API_URL?.trim();
  const apiPort = process.env.EXPO_PUBLIC_API_PORT?.trim() || '3333';

  if (Platform.OS !== 'web' && __DEV__) {
    const devHost = extractExpoDevHost();
    if (!explicitUrl) {
      if (devHost) return `http://${devHost}:${apiPort}/api/v1`;
      if (Platform.OS === 'android') return `http://10.0.2.2:${apiPort}/api/v1`;
    } else if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(explicitUrl)) {
      const targetHost = devHost ?? (Platform.OS === 'android' ? '10.0.2.2' : null);
      if (targetHost) {
        return explicitUrl.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1)/i, `$1${targetHost}`);
      }
    }
  }

  return explicitUrl || PROD_API_URL;
}

export const env = {
  appEnv: process.env.EXPO_PUBLIC_APP_ENV ?? (__DEV__ ? 'development' : 'preview'),
  apiUrl: resolveApiUrl(),
  requestTimeoutMs: 15000,
} as const;

/**
 * Ubah path media relatif (misal '/uploads/avatars/...') menjadi URL HTTP lengkap
 * agar dapat di-load oleh React Native Image di HP fisik maupun web.
 */
export function getMediaUrl(mediaPath?: string | null): string | null {
  if (!mediaPath) return null;
  if (
    mediaPath.startsWith('http://') ||
    mediaPath.startsWith('https://') ||
    mediaPath.startsWith('data:') ||
    mediaPath.startsWith('file://')
  ) {
    return mediaPath;
  }
  const base = env.apiUrl.replace(/\/api\/v1\/?$/, '');
  const cleanPath = mediaPath.startsWith('/') ? mediaPath : `/${mediaPath}`;
  return `${base}${cleanPath}`;
}

/**
 * Client HTTP tipis di atas fetch untuk REST API loginrek.
 * Semua respons sukses dari server dibungkus `{ data: ... }`.
 * Error validasi/auth berbentuk `{ errors: [{ message, field? }] }`.
 */
export class ApiError extends Error {
  constructor(
    public status: number,
    public errors: { message: string; field?: string }[],
  ) {
    super(errors[0]?.message ?? `HTTP ${status}`);
  }
}

let accessToken: string | null = null;
let tokenLoader: (() => Promise<string | null>) | null = null;
let unauthorizedHandler: (() => void) | null = null;

/** Set/clear token Bearer di memori. Persistensi: lihat tokenStorage di src/lib/session.ts. */
export function setAccessToken(token: string | null) {
  accessToken = token;
}

/** Daftarkan loader penyimpanan token agar sesi otomatis pulih saat halaman di-reload (mis. Expo Web). */
export function setTokenLoader(loader: (() => Promise<string | null>) | null) {
  tokenLoader = loader;
}

/** Dipanggil saat server menolak token yang sedang dipakai (401): kedaluwarsa / dicabut. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  unauthorizedHandler = handler;
}

function isPublicAuthPath(path: string): boolean {
  return (
    path.startsWith('/auth/login') ||
    path.startsWith('/auth/register') ||
    path.startsWith('/auth/verify-email') ||
    path.startsWith('/auth/oauth/') ||
    path.startsWith('/auth/password/')
  );
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  if (!accessToken && tokenLoader && !isPublicAuthPath(path)) {
    try {
      const stored = await tokenLoader();
      if (stored) accessToken = stored;
    } catch {
      // Abaikan error baca storage; server akan membalas 401 bila token memang kosong.
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), env.requestTimeoutMs);

  try {
    const res = await fetch(`${env.apiUrl}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && accessToken) unauthorizedHandler?.();
      const errMsg = json.message || (Array.isArray(json.errors) && json.errors[0]?.message) || res.statusText || ('HTTP ' + res.status);
      throw new ApiError(res.status, [{ message: errMsg }]);
    }
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

/* ---- Endpoint auth ------------------------------------------------------ */

export type User = {
  id: number;
  fullName: string | null;
  email: string;
  initials: string;
  role?: string | null;
  department?: string | null;
  employeeType?: string | null;
  avatarUrl?: string | null;
};

export type CompanyMembership = {
  memberId: number;
  companyId: number;
  companyName: string;
  companySlug: string;
  companyLogoUrl?: string | null;
  role: 'owner' | 'admin' | 'employee';
  isLocked: boolean;
  planCode: string;
  planName: string;
  modules: string[];
};

export type PlanInfo = {
  id: number;
  code: string;
  name: string;
  pricePerEmployee: number;
  freeQuota: number;
  modules: string[];
};

export type CompanyMemberItem = {
  id: number;
  companyId: number;
  userId: number;
  fullName: string;
  email: string;
  role: 'owner' | 'admin' | 'employee';
  jobTitle?: string | null;
  department?: string | null;
  employeeType: string;
  isLocked: boolean;
  joinedAt: string;
};

export type CompanyInvitation = {
  id: number;
  companyId: number;
  type: 'email' | 'link';
  email?: string;
  token: string;
  inviteUrl?: string;
  expiresAt: string;
};

export type IncomingInvitation = {
  id: number;
  companyId: number;
  companyName: string;
  companySlug: string;
  companyLogoUrl?: string | null;
  token: string;
  inviteUrl: string;
  role: string;
  expiresAt: string;
  createdAt: string;
  isBillingLocked: boolean;
};

export type InAppNotificationItem = {
  id: number;
  companyId?: number | null;
  companyName?: string;
  type: string;
  title: string;
  body: string;
  readAt?: string | null;
  createdAt: string;
};

export type LinkedIdentity = {
  id: number;
  provider: 'google' | 'apple';
  providerEmail: string;
  isSignupProvider: boolean;
};

export const authApi = {
  login: (email: string, password: string, deviceName = 'mobile') =>
    api<{ data: { user: User; token: string; expiresAt: string | null } }>('/auth/login', {
      method: 'POST',
      body: { email, password, deviceName },
    }),
  oauthGoogle: (idToken: string, deviceName = 'mobile') =>
    api<{ data: { user: User; token: string; expiresAt: string | null; isNewUser?: boolean } }>(
      '/auth/oauth/google',
      {
        method: 'POST',
        body: { idToken, deviceName },
      },
    ),
  oauthApple: (idToken: string, fullName?: string, deviceName = 'mobile') =>
    api<{ data: { user: User; token: string; expiresAt: string | null; isNewUser?: boolean } }>(
      '/auth/oauth/apple',
      {
        method: 'POST',
        body: { idToken, fullName, deviceName },
      },
    ),
  linkIdentity: (provider: 'google' | 'apple', idToken: string) =>
    api<{ data: { identity: LinkedIdentity; emailReplaced: boolean; user: User } }>(
      '/auth/identities/link',
      {
        method: 'POST',
        body: { provider, idToken },
      },
    ),
  register: (fullName: string, email: string, password: string) =>
    api<{ data: { message: string; email: string } }>('/auth/register', {
      method: 'POST',
      body: { fullName, email, password },
    }),
  verifyEmail: (email: string, code: string, deviceName = 'mobile') =>
    api<{ data: { user: User; token: string; expiresAt: string | null } }>('/auth/verify-email', {
      method: 'POST',
      body: { email, code, deviceName },
    }),
  requestLoginCode: (email: string) =>
    api<{ data: { message: string } }>('/auth/login-code/request', {
      method: 'POST',
      body: { email },
    }),
  verifyLoginCode: (email: string, code: string, deviceName = 'mobile') =>
    api<{ data: { user: User; token: string; expiresAt: string | null } }>('/auth/login-code/verify', {
      method: 'POST',
      body: { email, code, deviceName },
    }),
  forgotPassword: (email: string) =>
    api<{ data: { message: string } }>('/auth/password/forgot', {
      method: 'POST',
      body: { email },
    }),
  resetPassword: (email: string, code: string, newPassword: string) =>
    api<{ data: { message: string } }>('/auth/password/reset', {
      method: 'POST',
      body: { email, code, newPassword },
    }),
  me: () => api<{ data: User }>('/auth/me'),
  context: () => api<{ data: { user: User; memberships: CompanyMembership[] } }>('/auth/context'),
  logout: () => api<{ message: string }>('/auth/logout', { method: 'POST' }),
  updateProfile: (payload: { currentPassword?: string; newPassword?: string; fullName?: string; avatarUrl?: string }) =>
    api<{ success: boolean; message: string; user?: any }>('/auth/profile', {
      method: 'PUT',
      body: payload,
    }),
  listIdentities: () => api<{ data: LinkedIdentity[] }>('/auth/identities'),
  unlinkIdentity: (provider: string) => api<{ data: { message: string } }>(`/auth/identities/${provider}`, { method: 'DELETE' }),
  requestEmailChange: (newEmail: string) =>
    api<{ data: { message: string; newEmail: string } }>('/auth/email/change-request', {
      method: 'POST',
      body: { newEmail },
    }),
  verifyEmailChange: (newEmail: string, code: string) =>
    api<{ data: { message: string; user: User } }>('/auth/email/change-verify', {
      method: 'POST',
      body: { newEmail, code },
    }),
  updatePushToken: (token: string) =>
    api<{ data: { message: string } }>('/auth/push-token', {
      method: 'PUT',
      body: { token },
    }),
  deleteAccount: () => api<{ data: { message: string } }>('/auth/account', { method: 'DELETE' }),
};

export type CompanyDetail = {
  id: number;
  name: string;
  slug: string;
  address: string;
  npwp?: string | null;
  logoUrl?: string | null;
  latitude: number | null;
  longitude: number | null;
  radiusMeters: number;
  timezone: string;
  followNationalHolidays?: boolean;
  lateToleranceMinutes: number;
  autoCheckoutEnabled: boolean;
};

export const companyApi = {
  listPlans: () => api<{ data: PlanInfo[] }>('/plans'),
  get: (companyId: number) => api<{ data: CompanyDetail }>(`/companies/${companyId}`),
  checkIn: (
    companyId: number,
    payload: {
      date?: string;
      clockInTime?: string;
      photo?: string;
      latitude?: number;
      longitude?: number;
      isOfflineSync?: boolean;
    },
  ) =>
    api<{
      data: {
        message: string;
        attendance: AttendanceResponse;
      };
    }>(`/companies/${companyId}/attendances/check-in`, {
      method: 'POST',
      body: payload,
    }),
  create: (payload: {
    name: string;
    slug: string;
    address?: string;
    latitude?: number;
    longitude?: number;
    npwp?: string;
    logoUrl?: string;
    planCode?: string;
    followNationalHolidays?: boolean;
  }) =>
    api<{ data: { id: number; name: string; slug: string; logoUrl?: string | null } }>('/companies', {
      method: 'POST',
      body: payload,
    }),
  uploadLogo: (companyId: number, logo: string) =>
    api<{ data: CompanyDetail }>(`/companies/${companyId}/logo`, {
      method: 'POST',
      body: { logo },
    }),
  deleteLogo: (companyId: number) =>
    api<{ data: CompanyDetail }>(`/companies/${companyId}/logo`, {
      method: 'DELETE',
    }),
  joinByToken: (token: string) =>
    api<{
      data: {
        alreadyMember: boolean;
        company?: { id: number; name: string; slug: string; logoUrl?: string | null };
      };
    }>(`/invitations/join/${encodeURIComponent(token)}`, {
      method: 'POST',
    }),
  myInvitations: () => api<{ data: IncomingInvitation[] }>('/invitations/my'),
  declineInvitation: (token: string) =>
    api<{ data: { message: string } }>(`/invitations/decline/${encodeURIComponent(token)}`, {
      method: 'POST',
    }),
  notifications: (companyId?: number | null) => {
    const qs = companyId ? `?companyId=${encodeURIComponent(String(companyId))}` : '';
    return api<{ data: InAppNotificationItem[] }>(`/notifications${qs}`);
  },
  markNotificationRead: (notificationId: number) =>
    api<{ data: { id: number; readAt: string } }>(`/notifications/${notificationId}/read`, {
      method: 'POST',
    }),
  listMembers: (companyId: number) => api<{ data: CompanyMemberItem[] }>(`/companies/${companyId}/members`),
  updateMemberRole: (companyId: number, memberId: number, role: 'admin' | 'employee') =>
    api<{ data: { memberId: number; role: string } }>(`/companies/${companyId}/members/${memberId}/role`, {
      method: 'PUT',
      body: { role },
    }),
  removeMember: (companyId: number, memberId: number) =>
    api<{ data: { message: string } }>(`/companies/${companyId}/members/${memberId}`, { method: 'DELETE' }),
  inviteByEmail: (companyId: number, email: string) =>
    api<{ data: CompanyInvitation }>(`/companies/${companyId}/invitations/email`, {
      method: 'POST',
      body: { email },
    }),
  createInviteLink: (companyId: number) =>
    api<{ data: CompanyInvitation }>(`/companies/${companyId}/invitations/link`, { method: 'POST' }),
  createAliasAccount: (companyId: number, payload: { fullName: string; username: string; password: string }) =>
    api<{ data: { user: User } }>(`/companies/${companyId}/members/create-account`, {
      method: 'POST',
      body: { ...payload, emailType: 'company_alias' },
    }),
  leavesMy: (companyId: number) =>
    api<{
      data: {
        id: number;
        type: string;
        startDate: string;
        endDate: string;
        description: string;
        photoPath?: string;
        status: string;
        reviewNote?: string;
        reviewedAt?: string | null;
        createdAt?: string;
      }[];
    }>(`/companies/${companyId}/leaves/my`),
  leavesCreate: (
    companyId: number,
    payload: { type: string; startDate: string; endDate: string; description: string; photo?: string },
  ) =>
    api<{ data: { id: number; status: string } }>(`/companies/${companyId}/leaves`, {
      method: 'POST',
      body: payload,
    }),
  leavesCompany: (companyId: number, status?: 'pending' | 'approved' | 'rejected') => {
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return api<{
      data: {
        id: number;
        type: string;
        startDate: string;
        endDate: string;
        description: string;
        status: string;
        photoPath?: string;
        user?: { fullName?: string; email?: string };
      }[];
    }>(`/companies/${companyId}/leaves${qs}`);
  },
  leaveReview: (companyId: number, leaveId: number, decision: 'approved' | 'rejected', note?: string) =>
    api<{ data: { id: number; status: string } }>(
      `/companies/${companyId}/leaves/${leaveId}/review`,
      {
        method: 'POST',
        body: { decision, note: note ?? '' },
      },
    ),
  schedule: (companyId: number, month?: string) => {
    const qs = month ? `?month=${encodeURIComponent(month)}` : '';
    return api<{
      data: {
        date: string;
        isWorkday: boolean;
        isNationalHoliday: boolean;
        holidayName?: string;
        clockIn: string;
        clockOut: string;
        crossesMidnight: boolean;
        source: string;
      }[];
    }>(`/companies/${companyId}/schedule${qs}`);
  },
  payslipsMy: (companyId: number) =>
    api<{
      data: {
        id: number;
        period: string;
        totalEarnings: number;
        totalDeductions: number;
        netSalary: number;
        notes?: string;
        createdAt?: string;
        items?: {
          id: number;
          kind: 'earning' | 'deduction';
          calcType: 'fixed' | 'percentage';
          name: string;
          description?: string;
          percentage?: number;
          amount: number;
        }[];
      }[];
    }>(`/companies/${companyId}/payslips/my`),
  announcements: (companyId: number) =>
    api<{
      data: {
        id: number;
        title: string;
        body: string;
        createdByName: string;
        createdAt: string;
      }[];
    }>(`/companies/${companyId}/announcements`),
  billingBanner: (companyId: number) =>
    api<{
      data: {
        showBanner: boolean;
        invoiceId?: number;
        invoiceNumber?: string;
        status?: string;
        totalAmount?: number;
        dueDate?: string;
        devSimulationEnabled?: boolean;
        xenditMode?: 'xendit' | 'mock';
        xenditSandbox?: boolean;
      };
    }>(`/companies/${companyId}/billing/banner`),
  invoices: (companyId: number) =>
    api<{
      data: {
        id: number;
        invoiceNumber: string;
        periodStart: string;
        periodEnd: string;
        subtotalDecimal?: number;
        roundingFee?: number;
        totalAmount: number;
        status: string;
        dueDate?: string;
        xenditInvoiceId?: string | null;
        xenditCheckoutUrl?: string | null;
      }[];
    }>(`/companies/${companyId}/invoices`),
  personalInvoices: () =>
    api<{
      data: {
        id: number;
        invoiceNumber: string;
        periodStart?: string;
        periodEnd?: string;
        totalAmount: number;
        status: string;
        xenditInvoiceId?: string | null;
        xenditCheckoutUrl?: string | null;
      }[];
    }>('/invoices/personal'),
  createInvoiceQRIS: (invoiceId: number, refresh = false) =>
    api<{
      data: {
        invoiceId: number;
        invoiceNumber: string;
        companyName: string;
        merchantName: string;
        totalAmount: number;
        status: string;
        alreadyPaid?: boolean;
        qrId?: string;
        qrString?: string;
        qrImageDataUrl?: string;
        expiresAt?: string;
        xenditMode?: 'xendit' | 'mock';
        xenditSandbox?: boolean;
      };
    }>(`/invoices/${invoiceId}/qris`, {
      method: 'POST',
      body: { refresh },
    }),
  createInvoiceCheckout: (invoiceId: number, refresh = false) =>
    api<{
      data: {
        invoiceId: number;
        invoiceNumber: string;
        alreadyPaid?: boolean;
        xenditInvoiceId?: string;
        xenditCheckoutUrl?: string;
        xenditMode?: 'xendit' | 'mock';
      };
    }>(`/invoices/${invoiceId}/checkout`, {
      method: 'POST',
      body: { refresh },
    }),
  syncInvoiceStatus: (invoiceId: number) =>
    api<{
      data: {
        synced: boolean;
        expired?: boolean;
        xenditStatus: string;
        message: string;
      };
    }>(`/invoices/${invoiceId}/sync-status`, {
      method: 'POST',
    }),
  devGenerateInvoice: (companyId: number, mode: 'sample' | 'prorata' = 'sample', amount = 10000) =>
    api<{
      data: {
        invoice: {
          id: number;
          invoiceNumber: string;
          totalAmount: number;
          status: string;
          xenditCheckoutUrl?: string | null;
        };
        xenditMode: 'xendit' | 'mock';
        xenditError?: string;
      };
    }>(`/companies/${companyId}/billing/dev/generate`, {
      method: 'POST',
      body: { mode, amount },
    }),
  devEnforceOverdue: (companyId: number) =>
    api<{ data: { invoiceNumber: string; lockedCount: number; message: string } }>(
      `/companies/${companyId}/billing/dev/enforce-overdue`,
      { method: 'POST' },
    ),
  devSimulatePaid: (companyId: number, invoiceId: number) =>
    api<{
      data: {
        message: string;
        xenditMode?: 'xendit' | 'mock';
        xenditSandbox?: boolean;
        xenditSimulated?: boolean;
        xenditSimError?: string;
      };
    }>(`/companies/${companyId}/billing/dev/simulate-paid`, {
      method: 'POST',
      body: { invoiceId },
    }),
};


/* ---- Endpoint attendances ----------------------------------------------- */

export type AttendanceResponse = {
  id: number;
  userId: number;
  date: string;
  clockInTime: string;
  status: string;
  isLate: boolean;
  photoPath: string | null;
  latitude: number | null;
  longitude: number | null;
  distanceMeters: number;
  officeName: string;
  isOfflineSync: boolean;
  createdAt: string;
};

export const attendanceApi = {
  getToday: (companyId?: number | null) => {
    const qs = companyId ? `?companyId=${encodeURIComponent(String(companyId))}` : '';
    return api<{
      data: {
        hasAttended: boolean;
        attendance: AttendanceResponse | null;
        serverTime: string;
        today: string;
      };
    }>(`/attendances/today${qs}`);
  },

  myHistory: (params?: {
    page?: number;
    limit?: number;
    all?: boolean;
    month?: string;
    date?: string;
    companyId?: number | null;
  }) => {
    const q = new URLSearchParams();
    if (params?.page) q.append('page', String(params.page));
    if (params?.limit) q.append('limit', String(params.limit));
    if (params?.all) q.append('all', 'true');
    if (params?.month) q.append('month', params.month);
    if (params?.date) q.append('date', params.date);
    if (params?.companyId) q.append('companyId', String(params.companyId));
    const qs = q.toString();
    return api<{
      data: AttendanceResponse[];
      meta?: { total: number; perPage: number; currentPage: number; lastPage: number };
    }>(`/attendances/my${qs ? `?${qs}` : ''}`);
  },

  checkIn: (payload: {
    clockInTime: string;
    isLate?: boolean;
    photo?: string;
    latitude?: number;
    longitude?: number;
    distanceMeters?: number;
    officeName?: string;
    isOfflineSync?: boolean;
    date?: string;
  }) =>
    api<{
      data: {
        message: string;
        attendance: AttendanceResponse;
      };
    }>('/attendances/check-in', {
      method: 'POST',
      body: payload,
    }),

  list: (params?: { page?: number; limit?: number; all?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.page) q.append('page', String(params.page));
    if (params?.limit) q.append('limit', String(params.limit));
    if (params?.all) q.append('all', 'true');
    const qs = q.toString();
    return api<{ data: AttendanceResponse[] }>(`/attendances${qs ? `?${qs}` : ''}`);
  },
};
