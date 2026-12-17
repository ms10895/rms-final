import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Check,
  KeyRound,
  Plus,
  Search,
  ShieldCheck,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { formatPKR } from '../../lib/currency';
import { ROLE_LABELS } from '../../lib/permissions';
import { cn } from '../../lib/utils';
import { useRmsStore } from '../../store/useRmsStore';
import type {
  PermissionItem,
  RoleWithPermissions,
  StaffAccountRecord,
  UserRole,
} from '../../types/rms';
import { Button, Card, StatusTag } from '../ui/Primitives';

const createStaffSchema = z.object({
  name: z.string().trim().min(2, 'Full name is required'),
  email: z.string().trim().email('Valid email is required'),
  roleCode: z.enum(['OWNER', 'ADMIN', 'MANAGER', 'WAITER', 'KITCHEN', 'CASHIER']),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  designation: z.string().trim().min(2, 'Designation is required'),
  phone: z.string().trim().optional(),
  shiftLabel: z.string().trim().optional(),
  monthlySalaryRs: z.number().min(0).max(5000000),
});

type CreateStaffForm = z.infer<typeof createStaffSchema>;

const resetPasswordSchema = z.object({
  newPassword: z.string().min(8, 'Password must be at least 8 characters'),
});

type ResetPasswordForm = z.infer<typeof resetPasswordSchema>;

export const UsersRolesView: React.FC<{ initialTab?: 'accounts' | 'roster' | 'matrix' }> = ({
  initialTab = 'accounts',
}) => {
  const { authUser, apiFetch, fetchBootstrap, pushToast } = useRmsStore();
  const [tab, setTab] = useState<'accounts' | 'roster' | 'matrix'>(initialTab);
  const [users, setUsers] = useState<StaffAccountRecord[]>([]);
  const [roles, setRoles] = useState<RoleWithPermissions[]>([]);
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<StaffAccountRecord | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const canManageUsers = authUser?.role === 'OWNER' || authUser?.role === 'ADMIN';

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, rRes] = await Promise.all([apiFetch('/api/users'), apiFetch('/api/roles')]);
      if (uRes.ok) {
        const uData = (await uRes.json()) as { users: StaffAccountRecord[] };
        setUsers(uData.users);
      }
      if (rRes.ok) {
        const rData = (await rRes.json()) as {
          roles: RoleWithPermissions[];
          permissions: PermissionItem[];
        };
        setRoles(rData.roles);
        setPermissions(rData.permissions);
      }
    } catch {
      pushToast({
        title: 'Load Failed',
        description: 'Unable to fetch staff accounts from MySQL.',
        variant: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [apiFetch, pushToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const createForm = useForm<CreateStaffForm>({
    resolver: zodResolver(createStaffSchema),
    defaultValues: {
      name: '',
      email: '',
      roleCode: 'WAITER',
      password: '',
      designation: 'Dining Hall Server',
      phone: '+92 300 ',
      shiftLabel: 'Evening Rush (3 PM - 12 AM)',
      monthlySalaryRs: 45000,
    },
  });

  const resetForm = useForm<ResetPasswordForm>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { newPassword: '' },
  });

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.role.toLowerCase().includes(q) ||
        u.designation.toLowerCase().includes(q)
    );
  }, [users, search]);

  const handleCreateUser = async (values: CreateStaffForm) => {
    setBusyId('create');
    try {
      const res = await apiFetch('/api/users', {
        method: 'POST',
        body: JSON.stringify(values),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create staff account');
      }
      pushToast({
        title: 'Staff Account Created',
        description: `${values.name} provisioned as ${ROLE_LABELS[values.roleCode]}.`,
        variant: 'success',
      });
      createForm.reset();
      setCreateOpen(false);
      await Promise.all([loadData(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Provisioning Error',
        description: error instanceof Error ? error.message : 'Unable to create user.',
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleActive = async (user: StaffAccountRecord) => {
    setBusyId(user.id);
    try {
      const res = await apiFetch(`/api/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !user.isActive }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to update account status');

      pushToast({
        title: user.isActive ? 'Account Deactivated' : 'Account Activated',
        description: `${user.name} access updated.`,
        variant: 'info',
      });
      await Promise.all([loadData(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Action Blocked',
        description: error instanceof Error ? error.message : 'Unable to modify account.',
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleRoleChange = async (user: StaffAccountRecord, nextRole: UserRole) => {
    if (user.role === nextRole) return;
    setBusyId(user.id);
    try {
      const res = await apiFetch(`/api/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ roleCode: nextRole }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to change role');

      pushToast({
        title: 'Role Updated',
        description: `${user.name} reassigned to ${ROLE_LABELS[nextRole]}.`,
        variant: 'success',
      });
      await Promise.all([loadData(), fetchBootstrap()]);
    } catch (error) {
      pushToast({
        title: 'Role Update Failed',
        description: error instanceof Error ? error.message : 'Unable to update role.',
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleResetPassword = async (values: ResetPasswordForm) => {
    if (!resetTarget) return;
    setBusyId(resetTarget.id);
    try {
      const res = await apiFetch(`/api/users/${resetTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ newPassword: values.newPassword }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to set password');

      pushToast({
        title: 'Password Updated',
        description: `Credentials saved for ${resetTarget.name}. Active sessions revoked.`,
        variant: 'success',
      });
      resetForm.reset();
      setResetTarget(null);
      await loadData();
    } catch (error) {
      pushToast({
        title: 'Password Reset Failed',
        description: error instanceof Error ? error.message : 'Unable to update password.',
        variant: 'error',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <Card className="p-6 bg-ember-gradient text-white border-transparent flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-[#FF8C32] font-semibold">
            <ShieldCheck className="w-4 h-4" />
            <span>Role-Based Access Control & Staff Roster</span>
          </div>
          <h2 className="text-xl font-bold font-display">
            Users, Employees & Permission Matrix
          </h2>
          <p className="text-xs text-white/75 max-w-2xl">
            Manage authenticated accounts, assign restaurant roles, activate or revoke staff
            access immediately, and inspect server-enforced permissions.
          </p>
        </div>

        {canManageUsers && (
          <Button
            variant="primary"
            onClick={() => setCreateOpen(true)}
            className="whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Staff Account</span>
          </Button>
        )}
      </Card>

      {/* Tabs + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 w-fit">
          {[
            { id: 'accounts', label: `Staff Accounts (${users.length})` },
            { id: 'roster', label: 'Shifts & Payroll (PKR)' },
            { id: 'matrix', label: 'Permissions Matrix' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id as typeof tab)}
              className={cn(
                'px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
                tab === item.id
                  ? 'bg-[#FF6B00] text-white'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-[#0A0A0A] dark:hover:text-white'
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        {tab !== 'matrix' && (
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, email, role..."
              className="w-full h-9 pl-9 pr-3 rounded-xl text-xs bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00]"
            />
          </div>
        )}
      </div>

      {/* Staff Accounts Tab */}
      {tab === 'accounts' && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F8F8F8] dark:bg-[#161616] text-neutral-500">
                  <th className="py-3 px-4 font-semibold">Staff Member</th>
                  <th className="py-3 px-4 font-semibold">Role</th>
                  <th className="py-3 px-4 font-semibold">Credentials</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  {canManageUsers && <th className="py-3 px-4 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-neutral-500">
                      Loading staff accounts...
                    </td>
                  </tr>
                ) : filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-neutral-500">
                      No matching staff accounts found.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => {
                    const isSelf = authUser?.id === u.id;
                    const ownerProtected = u.role === 'OWNER' && authUser?.role !== 'OWNER';
                    return (
                      <tr key={u.id} className="hover:bg-neutral-50/70 dark:hover:bg-[#161616]">
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-[#0A0A0A] dark:text-white flex items-center gap-2">
                            <span>{u.name}</span>
                            {isSelf && <StatusTag tone="orange" label="You" />}
                          </div>
                          <p className="text-[11px] text-neutral-500 font-mono-tabular">{u.email}</p>
                        </td>
                        <td className="py-3.5 px-4">
                          {canManageUsers && !ownerProtected && !isSelf ? (
                            <select
                              value={u.role}
                              disabled={busyId === u.id}
                              onChange={(e) => void handleRoleChange(u, e.target.value as UserRole)}
                              className="h-8 px-2.5 rounded-lg text-xs font-medium bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 focus:outline-none focus:border-[#FF6B00] cursor-pointer"
                            >
                              {(Object.keys(ROLE_LABELS) as UserRole[]).map((roleCode) => (
                                <option
                                  key={roleCode}
                                  value={roleCode}
                                  disabled={roleCode === 'OWNER' && authUser?.role !== 'OWNER'}
                                >
                                  {ROLE_LABELS[roleCode]}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-semibold text-neutral-700 dark:text-neutral-200">
                              {ROLE_LABELS[u.role]}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          {u.passwordSet ? (
                            <StatusTag tone="emerald" label="Password Set" />
                          ) : (
                            <StatusTag tone="amber" label="Needs Password" />
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          {u.isActive ? (
                            <StatusTag tone="emerald" label="Active" />
                          ) : (
                            <StatusTag tone="red" label="Deactivated" />
                          )}
                        </td>
                        {canManageUsers && (
                          <td className="py-3.5 px-4 text-right">
                            <div className="inline-flex items-center gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={ownerProtected || busyId === u.id}
                                onClick={() => {
                                  resetForm.reset({ newPassword: '' });
                                  setResetTarget(u);
                                }}
                                className="whitespace-nowrap"
                              >
                                <KeyRound className="w-3.5 h-3.5" />
                                <span>{u.passwordSet ? 'Reset Password' : 'Set Password'}</span>
                              </Button>
                              {!isSelf && !ownerProtected && (
                                <Button
                                  size="sm"
                                  variant={u.isActive ? 'ghost' : 'secondary'}
                                  disabled={busyId === u.id}
                                  onClick={() => void handleToggleActive(u)}
                                  className="whitespace-nowrap"
                                >
                                  {u.isActive ? (
                                    <>
                                      <UserX className="w-3.5 h-3.5 text-red-500" />
                                      <span>Disable</span>
                                    </>
                                  ) : (
                                    <>
                                      <UserCheck className="w-3.5 h-3.5 text-emerald-500" />
                                      <span>Enable</span>
                                    </>
                                  )}
                                </Button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Employees Roster Tab */}
      {tab === 'roster' && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F8F8F8] dark:bg-[#161616] text-neutral-500">
                  <th className="py-3 px-4 font-semibold">Employee</th>
                  <th className="py-3 px-4 font-semibold">Designation</th>
                  <th className="py-3 px-4 font-semibold">Phone</th>
                  <th className="py-3 px-4 font-semibold">Shift Schedule</th>
                  <th className="py-3 px-4 font-semibold text-right">Monthly Salary</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-neutral-50/70 dark:hover:bg-[#161616]">
                    <td className="py-3.5 px-4 font-semibold text-[#0A0A0A] dark:text-white">
                      {u.name}
                    </td>
                    <td className="py-3.5 px-4 text-neutral-600 dark:text-neutral-300">
                      {u.designation}
                    </td>
                    <td className="py-3.5 px-4 font-mono-tabular text-neutral-500">
                      {u.phone || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-neutral-600 dark:text-neutral-300">
                      {u.shiftLabel}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-tabular font-bold text-[#FF6B00]">
                      {u.monthlySalaryRs > 0 ? formatPKR(u.monthlySalaryRs) : 'Owner Equity'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Permissions Matrix Tab */}
      {tab === 'matrix' && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-[#F8F8F8] dark:bg-[#161616] text-neutral-500">
                  <th className="py-3 px-4 font-semibold">Permission</th>
                  <th className="py-3 px-4 font-semibold">Module</th>
                  {roles.map((r) => (
                    <th key={r.id} className="py-3 px-3 font-semibold text-center whitespace-nowrap">
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800/80">
                {permissions.map((perm) => (
                  <tr key={perm.id} className="hover:bg-neutral-50/70 dark:hover:bg-[#161616]">
                    <td className="py-3 px-4">
                      <p className="font-mono-tabular font-semibold text-[#0A0A0A] dark:text-white">
                        {perm.code}
                      </p>
                      <p className="text-[11px] text-neutral-500">{perm.description}</p>
                    </td>
                    <td className="py-3 px-4 text-neutral-500">{perm.module}</td>
                    {roles.map((r) => {
                      const granted = r.permissions.includes(perm.code);
                      return (
                        <td key={r.id} className="py-3 px-3 text-center">
                          {granted ? (
                            <span className="inline-flex w-6 h-6 rounded-lg bg-[#FFF0E5] dark:bg-[#FF6B00]/20 text-[#FF6B00] items-center justify-center">
                              <Check className="w-3.5 h-3.5" />
                            </span>
                          ) : (
                            <span className="text-neutral-300 dark:text-neutral-700">—</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* Create Staff Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">Provision New Staff Account</h3>
              <button
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#1C1C1C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={createForm.handleSubmit(handleCreateUser)} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Full Name</label>
                  <input
                    {...createForm.register('name')}
                    className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                    placeholder="Tariq Mahmood"
                  />
                  {createForm.formState.errors.name && (
                    <p className="text-[11px] text-red-500 mt-1">
                      {createForm.formState.errors.name.message}
                    </p>
                  )}
                </div>
                <div>
                  <label className="block font-semibold mb-1">Email</label>
                  <input
                    type="email"
                    {...createForm.register('email')}
                    className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                    placeholder="tariq@emberplate.pk"
                  />
                  {createForm.formState.errors.email && (
                    <p className="text-[11px] text-red-500 mt-1">
                      {createForm.formState.errors.email.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Role</label>
                  <select
                    {...createForm.register('roleCode')}
                    className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                  >
                    {(Object.keys(ROLE_LABELS) as UserRole[])
                      .filter((r) => authUser?.role === 'OWNER' || r !== 'OWNER')
                      .map((roleCode) => (
                        <option key={roleCode} value={roleCode}>
                          {ROLE_LABELS[roleCode]}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Initial Password (min 8 chars)</label>
                  <input
                    type="password"
                    {...createForm.register('password')}
                    className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                    placeholder="••••••••"
                  />
                  {createForm.formState.errors.password && (
                    <p className="text-[11px] text-red-500 mt-1">
                      {createForm.formState.errors.password.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Designation</label>
                  <input
                    {...createForm.register('designation')}
                    className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Phone</label>
                  <input
                    {...createForm.register('phone')}
                    className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Shift Schedule</label>
                  <input
                    {...createForm.register('shiftLabel')}
                    className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Monthly Salary (PKR)</label>
                  <input
                    type="number"
                    {...createForm.register('monthlySalaryRs', { valueAsNumber: true })}
                    className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800 font-mono-tabular"
                  />
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busyId === 'create'}>
                  {busyId === 'create' ? 'Creating...' : 'Create Staff Account'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold">
                {resetTarget.passwordSet ? 'Reset Staff Password' : 'Activate Staff Password'}
              </h3>
              <button
                onClick={() => setResetTarget(null)}
                className="p-1.5 rounded-lg text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#1C1C1C] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-neutral-500">
              Setting a new password for <span className="font-semibold text-[#0A0A0A] dark:text-white">{resetTarget.name}</span> ({resetTarget.email}) revokes any open sessions for this user.
            </p>
            <form onSubmit={resetForm.handleSubmit(handleResetPassword)} className="space-y-4 text-xs">
              <div>
                <label className="block font-semibold mb-1">New Password (min 8 characters)</label>
                <input
                  type="password"
                  {...resetForm.register('newPassword')}
                  className="w-full h-10 px-3 rounded-xl bg-[#F8F8F8] dark:bg-[#1C1C1C] border border-neutral-200 dark:border-neutral-800"
                  placeholder="Enter new password"
                />
                {resetForm.formState.errors.newPassword && (
                  <p className="text-[11px] text-red-500 mt-1">
                    {resetForm.formState.errors.newPassword.message}
                  </p>
                )}
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setResetTarget(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busyId === resetTarget.id}>
                  {busyId === resetTarget.id ? 'Saving...' : 'Save Password'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
