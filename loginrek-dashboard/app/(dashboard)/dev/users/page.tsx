'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Eye, Users, ShieldCheck, UserCog } from 'lucide-react';
import { apiJson } from '@/lib/api';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { DataTable, type DataTableColumnDef } from '@/components/ui/data-table';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';

type DevUser = {
  id: number;
  fullName: string;
  email: string;
  platformRole: string;
  isPrimarySuperAdmin: boolean;
};

type DevUserDetail = {
  user: DevUser;
  identities: { id: number; provider: string; providerEmail: string }[];
  companies: { companyId: number; companyName: string; companySlug: string; role: string }[];
};

function platformRoleLabel(role: string): string {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'operator') return 'Operator';
  return 'Pengguna';
}

export default function DevUsersPage() {
  const [total, setTotal] = useState(0);
  const [users, setUsers] = useState<DevUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<DevUserDetail | null>(null);

  useEffect(() => {
    apiJson<{ total: number; users: DevUser[] }>('/dev/users')
      .then((r) => {
        if (r.ok && r.data) {
          setTotal(r.data.total);
          setUsers(r.data.users || []);
        } else {
          toast.error(r.message || 'Gagal memuat pengguna.');
        }
      })
      .finally(() => setLoading(false));
  }, []);

  const openDetail = async (id: number) => {
    const r = await apiJson<DevUserDetail>(`/dev/users/${id}`);
    if (r.ok && r.data) setSelected(r.data);
    else toast.error(r.message || 'Gagal membuka detail pengguna.');
  };

  const superAdmins = users.filter((u) => u.platformRole === 'super_admin').length;
  const operators = users.filter((u) => u.platformRole === 'operator').length;

  const columns: DataTableColumnDef<DevUser>[] = useMemo(
    () => [
      {
        accessorKey: 'id',
        header: 'ID',
        cell: ({ row }) => <span className="font-mono text-xs font-bold tabular-nums">#{row.original.id}</span>,
      },
      {
        accessorKey: 'fullName',
        header: 'Nama',
        cell: ({ row }) => (
          <div>
            <div className="font-semibold text-foreground">{row.original.fullName}</div>
            <div className="text-[11px] text-muted-foreground">{row.original.email}</div>
          </div>
        ),
      },
      {
        accessorKey: 'platformRole',
        header: 'Peran Platform',
        cell: ({ row }) => {
          const u = row.original;
          const variant = u.platformRole === 'super_admin' ? 'default' : u.platformRole === 'operator' ? 'success' : 'secondary';
          return (
            <Badge variant={variant}>
              {platformRoleLabel(u.platformRole)}
              {u.isPrimarySuperAdmin ? ' (Utama)' : ''}
            </Badge>
          );
        },
      },
      {
        id: 'detail',
        header: () => <div className="text-right">Detail</div>,
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={() => void openDetail(row.original.id)}>
              <Eye className="size-3.5" /> Lihat
            </Button>
          </div>
        ),
      },
    ],
    [],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-sky-700">Mode Developer</div>
          <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Pengguna SapaKerja</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Setiap akses detail pengguna dicatat otomatis pada log audit keamanan platform.
          </p>
        </div>
        <Badge variant="info" className="px-3 py-1 text-xs tabular-nums">
          Total: {total} pengguna
        </Badge>
      </div>

      {/* 3 Bento KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="p-4 flex-row items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-muted-foreground">Total Pengguna</div>
            <div className="mt-1 text-2xl font-extrabold tabular-nums">{total}</div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl bg-accent text-primary">
            <Users className="size-5" />
          </div>
        </Card>
        <Card className="p-4 flex-row items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-muted-foreground">Super Admin</div>
            <div className="mt-1 text-2xl font-extrabold tabular-nums">{superAdmins}</div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
            <ShieldCheck className="size-5" />
          </div>
        </Card>
        <Card className="p-4 flex-row items-center justify-between">
          <div>
            <div className="text-xs font-semibold text-muted-foreground">Operator</div>
            <div className="mt-1 text-2xl font-extrabold tabular-nums">{operators}</div>
          </div>
          <div className="flex size-10 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
            <UserCog className="size-5" />
          </div>
        </Card>
      </div>

      <DataTable
        columns={columns}
        data={users}
        loading={loading}
        skeletonRows={5}
        searchPlaceholder="Cari nama, email, atau peran..."
        emptyTitle="Belum ada pengguna terdaftar"
        emptyDescription="Data pengguna platform SapaKerja akan tampil di tabel ini."
        emptyIcon={<Users className="size-5" />}
      />

      {/* Slide-over Detail Drawer (Sheet) */}
      <Sheet open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right">
          {selected && (
            <>
              <SheetHeader>
                <SheetTitle>{selected.user.fullName}</SheetTitle>
                <SheetDescription>{selected.user.email}</SheetDescription>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
                <div className="flex items-center justify-between rounded-xl border border-border bg-surface-subtle p-3.5 text-xs">
                  <span className="text-muted-foreground font-semibold">Peran Platform</span>
                  <Badge variant={selected.user.platformRole === 'super_admin' ? 'default' : 'secondary'}>
                    {platformRoleLabel(selected.user.platformRole)}
                    {selected.user.isPrimarySuperAdmin ? ' (Utama)' : ''}
                  </Badge>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    OAuth Terhubung ({selected.identities.length})
                  </div>
                  {selected.identities.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Tidak ada akun OAuth yang tertaut.</p>
                  ) : (
                    <div className="space-y-2">
                      {selected.identities.map((id) => (
                        <div key={id.id} className="rounded-xl border border-border bg-card p-3 text-xs">
                          <strong className="capitalize">{id.provider}</strong> — {id.providerEmail}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Perusahaan Terdaftar ({selected.companies.length})
                  </div>
                  {selected.companies.length === 0 ? (
                    <p className="text-xs text-muted-foreground">Belum bergabung di perusahaan mana pun.</p>
                  ) : (
                    <div className="space-y-2">
                      {selected.companies.map((c) => (
                        <div
                          key={c.companyId}
                          className="flex items-center justify-between rounded-xl border border-border bg-card p-3 text-xs"
                        >
                          <div>
                            <div className="font-bold text-foreground">{c.companyName}</div>
                            <div className="text-[11px] text-muted-foreground">@{c.companySlug}.sapakerja.com</div>
                          </div>
                          <Badge variant="default" className="capitalize">
                            {c.role}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
