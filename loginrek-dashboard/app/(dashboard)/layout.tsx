import type { Metadata } from 'next';
import AdminProvider from '@/components/dashboard/AdminProvider';
import DashboardShell from '@/components/dashboard/DashboardShell';
import { TooltipProvider } from '@/components/ui/tooltip';
import { Toaster } from '@/components/ui/sonner';
import '@/styles/dashboard.css';

// Dashboard HR bersifat privat: jangan diindeks mesin pencari.
export const metadata: Metadata = {
  title: { default: 'SapaKerja • Portal HR', template: '%s • SapaKerja HR' },
  description: 'Portal administrasi HR SapaKerja.',
  robots: { index: false, follow: false, nocache: true },
};

/**
 * Dashboard HR hanya berbahasa Indonesia, apa pun bahasa situs publik: `lang="id"` pada pembungkus.
 * Seluruh token shadcn/ui dan gaya dashboard dibungkus di bawah `.dash` agar tidak bentrok dengan situs publik (`.site`).
 */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="dash dash-root" lang="id">
      <TooltipProvider>
        <AdminProvider>
          <DashboardShell>{children}</DashboardShell>
        </AdminProvider>
      </TooltipProvider>
      <Toaster />
    </div>
  );
}
