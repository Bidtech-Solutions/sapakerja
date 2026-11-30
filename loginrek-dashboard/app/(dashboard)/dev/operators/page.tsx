'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { UserCog, ShieldCheck } from 'lucide-react';
import { apiJson } from '@/lib/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type OperatorRow = {
  id: number;
  fullName: string;
  email: string;
  platformRole: string;
  isPrimarySuperAdmin: boolean;
};

function platformRoleLabel(role: string): string {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'operator') return 'Operator';
  return 'Pengguna';
}

export default function DevOperatorsPage() {
  const [operators, setOperators] = useState<OperatorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [targetUserId, setTargetUserId] = useState('');
  const [role, setRole] = useState<'operator' | 'super_admin' | 'none'>('operator');

  const loadOps = useCallback(async () => {
    try {
      const r = await apiJson<OperatorRow[]>('/dev/operators');
      if (r.ok && Array.isArray(r.data)) setOperators(r.data);
      else if (!r.ok) toast.error(r.message || 'Khusus Super Admin.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOps();
  }, [loadOps]);

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetUserId.trim()) return;
    setSaving(true);
    const r = await apiJson(`/dev/operators/${targetUserId.trim()}/role`, {
      method: 'PUT',
      body: JSON.stringify({ platformRole: role }),
    });
    setSaving(false);
    if (!r.ok) {
      toast.error(r.message || 'Gagal memperbarui peran platform.');
      return;
    }
    setTargetUserId('');
    toast.success('Peran platform berhasil diperbarui.');
    void loadOps();
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] font-bold uppercase tracking-[0.08em] text-sky-700">Mode Developer</div>
        <h1 className="text-2xl font-extrabold tracking-tight text-foreground">Kelola Operator &amp; Super Admin</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Khusus Super Admin. Peran Super Admin utama tidak dapat dicabut.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* Left: Form + Role Guide */}
        <div className="lg:col-span-4 space-y-4">
          <Card>
            <CardHeader className="border-b border-border/70">
              <div className="flex items-center gap-2">
                <UserCog className="size-4 text-primary" />
                <div>
                  <CardTitle>Tetapkan Peran Platform</CardTitle>
                  <CardDescription>Masukkan User ID dari halaman Pengguna</CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-5">
              <form onSubmit={handleAssign} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="op-user-id">User ID</Label>
                  <Input
                    id="op-user-id"
                    type="number"
                    className="tabular-nums"
                    placeholder="Mis. 2"
                    value={targetUserId}
                    onChange={(e) => setTargetUserId(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="op-role">Peran Platform</Label>
                  <Select value={role} onValueChange={(v) => setRole(v as typeof role)}>
                    <SelectTrigger id="op-role">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="operator">Operator</SelectItem>
                      <SelectItem value="super_admin">Super Admin</SelectItem>
                      <SelectItem value="none">Cabut Peran Platform</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <Button type="submit" className="w-full" disabled={saving}>
                  {saving ? 'Menyimpan...' : 'Simpan Peran'}
                </Button>
              </form>
            </CardContent>
          </Card>

          <Alert variant="info">
            <ShieldCheck />
            <div>
              <AlertTitle>Panduan Hak Akses</AlertTitle>
              <AlertDescription className="mt-1 space-y-1">
                <div><strong>Super Admin:</strong> Akses penuh termasuk mengelola Operator.</div>
                <div><strong>Operator:</strong> Melihat pengguna, perusahaan, hari libur, dan log audit.</div>
              </AlertDescription>
            </div>
          </Alert>
        </div>

        {/* Right: Table */}
        <Card className="lg:col-span-8 overflow-hidden">
          <CardHeader className="border-b border-border/70">
            <CardTitle>Daftar Operator &amp; Super Admin ({operators.length})</CardTitle>
            <CardDescription>Akun internal dengan akses ke Mode Developer</CardDescription>
          </CardHeader>
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>ID</TableHead>
                <TableHead>Nama &amp; Email</TableHead>
                <TableHead>Peran</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                Array.from({ length: 3 }).map((_, i) => (
                  <TableRow key={`op-sk-${i}`}>
                    <TableCell><Skeleton className="h-4 w-10" /></TableCell>
                    <TableCell><Skeleton className="h-4 w-48" /></TableCell>
                    <TableCell><Skeleton className="h-5 w-24 rounded-full" /></TableCell>
                  </TableRow>
                ))
              ) : operators.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={3} className="py-10 text-center text-xs text-muted-foreground">
                    Belum ada operator platform terdaftar.
                  </TableCell>
                </TableRow>
              ) : (
                operators.map((op) => (
                  <TableRow key={op.id}>
                    <TableCell className="font-mono text-xs font-bold tabular-nums">#{op.id}</TableCell>
                    <TableCell>
                      <div className="font-semibold text-foreground">{op.fullName}</div>
                      <div className="text-[11px] text-muted-foreground">{op.email}</div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={op.platformRole === 'super_admin' ? 'default' : 'success'}>
                        {platformRoleLabel(op.platformRole)}
                        {op.isPrimarySuperAdmin ? ' (Utama)' : ''}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </Card>
      </div>
    </div>
  );
}
