// Origin backend. Kosongkan NEXT_PUBLIC_API_URL ("") agar request relatif ke host yang sama (reverse proxy).
// Nilai dibakar ke bundle saat build (variabel berprefix NEXT_PUBLIC_).
export const API_ORIGIN = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333';
export const API_BASE = `${API_ORIGIN}/api/v1`;

/** Resolve relative backend upload path (mis. /uploads/logos/...) menjadi URL penuh. */
export function getMediaUrl(path?: string | null): string | null {
  if (!path) return null;
  const trimmed = path.trim();
  if (!trimmed) return null;
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  const clean = trimmed.replace(/^\/+/, '');
  return API_ORIGIN ? `${API_ORIGIN}/${clean}` : `/${clean}`;
}

// Dipicu bila server menolak token (401) agar App kembali ke halaman login.
export const AUTH_EXPIRED_EVENT = 'loginrek:auth-expired';

const SESSION_KEYS = [
  'admin_token',
  'admin_user',
  'admin_profile',
  'loginrek_employees_cache',
  'loginrek_attendance_cache',
];

export function clearSession() {
  SESSION_KEYS.forEach((key) => localStorage.removeItem(key));
}

/**
 * fetch ke REST API dengan header Authorization otomatis.
 * Path relatif terhadap API_BASE, mis. apiFetch('/employees').
 * Hanya 401 (sesi tidak sah/dicabut) yang menghapus sesi; 403 dikembalikan ke pemanggil (RBAC/terkunci).
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = localStorage.getItem('admin_token');
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });

  if (res.status === 401) {
    clearSession();
    window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
  }
  return res;
}

/** Helper JSON untuk endpoint v2 dengan ekstraksi pesan error seragam. */
export async function apiJson<T = unknown>(
  path: string,
  init: RequestInit = {},
): Promise<{ ok: boolean; status: number; data: T | null; message: string; code?: string }> {
  const res = await apiFetch(path, init);
  const json = await res.json().catch(() => ({}));
  const errMsg =
    json?.message ||
    (Array.isArray(json?.errors) && json.errors[0]?.message) ||
    (!res.ok ? `HTTP ${res.status}` : '');
  return {
    ok: res.ok,
    status: res.status,
    data: (json?.data ?? json ?? null) as T | null,
    message: errMsg,
    code: json?.code,
  };
}
