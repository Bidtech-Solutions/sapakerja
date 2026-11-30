import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import {
  formatClockInLine,
  formatDayLabel,
  normalizeClockIn,
  toLocalISODate,
} from '@/lib/attendance-format';

/**
 * Sesi pengguna di perangkat: token API (tokenStorage) dan cache profil + rekap absen (userStore).
 * Keduanya BUKAN sumber autentikasi; identitas dan kata sandi hanya diverifikasi server.
 */

/**
 * Penyimpanan token API di Keychain (iOS) / Keystore (Android)
 * dan fallback localStorage jika dibuka di browser web.
 */
const KEY = 'loginrek.accessToken';

export const tokenStorage = {
  get: async (): Promise<string | null> => {
    if (Platform.OS === 'web') {
      return typeof window !== 'undefined' ? window.localStorage.getItem(KEY) : null;
    }
    return SecureStore.getItemAsync(KEY);
  },
  set: async (token: string): Promise<void> => {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(KEY, token);
      }
      return;
    }
    return SecureStore.setItemAsync(KEY, token);
  },
  clear: async (): Promise<void> => {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(KEY);
      }
      return;
    }
    return SecureStore.deleteItemAsync(KEY);
  },
};

export interface AttendanceRecord {
  id: string;
  /** Teks tanggal siap tampil (cache lama). Tampilan memakai `date` bila ada, lihat attendance-format. */
  day: string;
  /** Teks jam siap tampil (cache lama). Tampilan memakai `clockIn` bila ada. */
  time: string;
  /** Nilai internal netral bahasa; label tampilan lewat statusLabel(). */
  status: 'Tepat Waktu' | 'Terlambat';
  /** Tanggal presensi "YYYY-MM-DD" (waktu lokal). */
  date?: string;
  /** Jam masuk "HH.mm". */
  clockIn?: string;
  photoUri?: string;
}

export interface UserAccount {
  id: string;
  email: string;
  fullName: string;
  role: string;
  onTimeCount: number;
  lateCount: number;
  todayCheckIn: {
    date?: string;
    companyId?: number | null;
    time: string;
    isLate: boolean;
    status?: string;
    photoUri?: string;
  } | null;
  history: AttendanceRecord[];
  avatarUrl?: string;
}

const USER_STORAGE_KEY = 'loginrek.currentUser';

/**
 * Cache sesi user di perangkat (profil + rekap absen). BUKAN sumber autentikasi:
 * identitas & kata sandi hanya diverifikasi server (POST /auth/login); di sini tidak
 * ada daftar akun maupun kata sandi.
 */
export const userStore = {
  // Ambil user yang sedang aktif login; null bila belum login
  getCurrentUser: async (): Promise<UserAccount | null> => {
    try {
      const raw =
        Platform.OS === 'web'
          ? typeof window !== 'undefined'
            ? window.localStorage.getItem(USER_STORAGE_KEY)
            : null
          : await SecureStore.getItemAsync(USER_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as UserAccount) : null;
    } catch {
      return null;
    }
  },

  // Simpan/update data user aktif
  setCurrentUser: async (user: UserAccount): Promise<void> => {
    const serialized = JSON.stringify(user);
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(USER_STORAGE_KEY, serialized);
      }
      return;
    }
    await SecureStore.setItemAsync(USER_STORAGE_KEY, serialized);
  },

  // Catat presensi hari ini dan update rekap bulanan secara otomatis
  recordAttendance: async (
    timeFormatted: string,
    isLate: boolean,
    photoUri?: string,
    companyId?: number | null,
  ): Promise<UserAccount | null> => {
    const user = await userStore.getCurrentUser();
    if (!user) return null;

    const status: 'Tepat Waktu' | 'Terlambat' = isLate ? 'Terlambat' : 'Tepat Waktu';
    const now = new Date();
    const localDate = toLocalISODate(now);

    const newRecord: AttendanceRecord = {
      id: String(Date.now()),
      day: formatDayLabel(now, true),
      time: formatClockInLine(timeFormatted),
      date: localDate,
      clockIn: normalizeClockIn(timeFormatted),
      status,
      photoUri: photoUri && photoUri !== 'fallback' ? photoUri : undefined,
    };

    const updatedUser: UserAccount = {
      ...user,
      todayCheckIn: {
        date: localDate,
        companyId: companyId ?? null,
        time: timeFormatted,
        isLate,
        status,
        photoUri,
      },
      onTimeCount: !isLate ? user.onTimeCount + 1 : user.onTimeCount,
      lateCount: isLate ? user.lateCount + 1 : user.lateCount,
      history: [newRecord, ...user.history.slice(0, 4)],
    };

    await userStore.setCurrentUser(updatedUser);
    return updatedUser;
  },

  // Update foto profil akun aktif
  updateAvatar: async (avatarUri: string): Promise<UserAccount | null> => {
    const user = await userStore.getCurrentUser();
    if (!user) return null;

    const updatedUser: UserAccount = {
      ...user,
      avatarUrl: avatarUri,
    };

    await userStore.setCurrentUser(updatedUser);
    return updatedUser;
  },

  // Hapus data session user
  clearCurrentUser: async (): Promise<void> => {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.localStorage.removeItem(USER_STORAGE_KEY);
      }
      return;
    }
    await SecureStore.deleteItemAsync(USER_STORAGE_KEY);
  },
};
