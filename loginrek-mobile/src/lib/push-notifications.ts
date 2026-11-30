import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { authApi } from '@/lib/api';

let registered = false;

/**
 * Mendaftarkan Expo Push Token perangkat ke backend secara aman (non-blocking).
 * Otomatis dilewati di Web atau bila izin notifikasi belum diberikan.
 */
export async function registerExpoPushToken(): Promise<void> {
  if (registered || Platform.OS === 'web') return;
  try {
    const Notifications = await import('expo-notifications');
    const perm = await Notifications.getPermissionsAsync();
    let status = perm.status;
    if (status !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    if (status !== 'granted') return;

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const tokenRes = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    );
    if (tokenRes?.data) {
      await authApi.updatePushToken(tokenRes.data);
      registered = true;
    }
  } catch {
    // Abaikan di Expo Go / emulator tanpa push service
  }
}
