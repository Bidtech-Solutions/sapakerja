import { Platform } from 'react-native';
import { create } from 'zustand';
import type { CompanyMembership } from '@/lib/api';

export type MobileAppMode = 'general' | 'manage' | null;

const TAB_STORAGE_KEY = 'sapakerja.mobile.tab.workspace';

type PersistedTabState = {
  memberships: CompanyMembership[];
  activeCompanyId: number | null;
  activeMode: MobileAppMode;
};

function readTabState(): PersistedTabState {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(TAB_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PersistedTabState>;
        return {
          memberships: Array.isArray(parsed.memberships) ? parsed.memberships : [],
          activeCompanyId:
            typeof parsed.activeCompanyId === 'number' ? parsed.activeCompanyId : null,
          activeMode:
            parsed.activeMode === 'general' || parsed.activeMode === 'manage'
              ? parsed.activeMode
              : null,
        };
      }
    } catch {}
  }
  return { memberships: [], activeCompanyId: null, activeMode: null };
}

function writeTabState(next: PersistedTabState) {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(TAB_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  }
}

function clearTabState() {
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(TAB_STORAGE_KEY);
    } catch {}
  }
}

type WorkspaceState = {
  memberships: CompanyMembership[];
  activeCompanyId: number | null;
  activeMode: MobileAppMode;
  setMemberships: (list: CompanyMembership[]) => void;
  selectWorkspace: (companyId: number | null, mode: MobileAppMode) => void;
  reset: () => void;
};

const initial = readTabState();

/**
 * State workspace & mode di memori sesi.
 * Di Web disimpan di sessionStorage (khusus tab aktif) agar refresh F5 tidak menghapus
 * paket aktif (StartUp/UMKM) atau mengembalikan tab bar dari 5 tab ke 3 tab.
 */
export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  memberships: initial.memberships,
  activeCompanyId: initial.activeCompanyId,
  activeMode: initial.activeMode,
  setMemberships: (memberships) => {
    const state = get();
    const next: PersistedTabState = {
      memberships,
      activeCompanyId: state.activeCompanyId,
      activeMode: state.activeMode,
    };
    writeTabState(next);
    set({ memberships });
  },
  selectWorkspace: (activeCompanyId, activeMode) => {
    const state = get();
    const next: PersistedTabState = {
      memberships: state.memberships,
      activeCompanyId,
      activeMode,
    };
    writeTabState(next);
    set({ activeCompanyId, activeMode });
  },
  reset: () => {
    clearTabState();
    set({ memberships: [], activeCompanyId: null, activeMode: null });
  },
}));
