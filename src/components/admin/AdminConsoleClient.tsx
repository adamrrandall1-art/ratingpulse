'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  Users,
  Building2,
  Send,
  AlertTriangle,
  ArrowLeft,
  RefreshCw,
  Crown,
} from 'lucide-react';
import { toast } from 'sonner';

export interface AdminUserRow {
  id: string;
  clerk_user_id?: string | null;
  email?: string | null;
  full_name?: string | null;
  business_name?: string | null;
  role?: string | null;
  plan_status?: string | null;
  google_place_id?: string | null;
  created_at?: string | null;
}

export interface AdminMetrics {
  totalUsers: number;
  activeSubscribers: number;
  connectedBusinesses: number;
  totalInvites: number;
  unresolvedFeedback: number;
}

interface AdminConsoleClientProps {
  adminEmail: string;
  adminUserId: string;
  initialMetrics: AdminMetrics;
  initialUsers: AdminUserRow[];
}

export default function AdminConsoleClient({
  adminEmail,
  adminUserId,
  initialMetrics,
  initialUsers,
}: AdminConsoleClientProps) {
  const [metrics, setMetrics] = useState<AdminMetrics>(initialMetrics);
  const [users, setUsers] = useState<AdminUserRow[]>(initialUsers);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch(`/api/admin/overview?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to refresh admin data');
      }
      setMetrics(data.metrics);
      setUsers(data.users || []);
      toast.success('Admin metrics refreshed');
    } catch (err: any) {
      toast.error('Refresh failed', { description: err?.message });
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleToggleRole = async (row: AdminUserRow) => {
    const isCurrentlyAdmin =
      String(row.role || '').toLowerCase() === 'admin' ||
      String(row.plan_status || '').toLowerCase() === 'admin';
    const nextRole = isCurrentlyAdmin ? 'user' : 'admin';

    setUpdatingId(row.id);
    try {
      const res = await fetch('/api/admin/users/role', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: row.id,
          clerkUserId: row.clerk_user_id || '',
          role: nextRole,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Could not update role');
      }

      setUsers((prev) =>
        prev.map((u) => (u.id === row.id ? { ...u, role: nextRole } : u))
      );
      toast.success(`Updated ${row.email || 'user'} to ${nextRole}`);
    } catch (err: any) {
      toast.error('Role update failed', { description: err?.message });
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-slate-50 text-slate-900">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-slate-900 truncate">RatingPulse Admin</h1>
              <p className="text-[11px] text-slate-500 truncate">{adminEmail || 'Authenticated Admin'}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Metrics Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Total Users</span>
              <Users className="w-4 h-4 text-blue-600" />
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-2">{metrics.totalUsers}</div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Active / Trial</span>
              <Crown className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-2">{metrics.activeSubscribers}</div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Linked GBP</span>
              <Building2 className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-2">{metrics.connectedBusinesses}</div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Total Invites</span>
              <Send className="w-4 h-4 text-blue-600" />
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-2">{metrics.totalInvites}</div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs col-span-2 lg:col-span-1">
            <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
              <span>Open Feedback</span>
              <AlertTriangle className="w-4 h-4 text-amber-600" />
            </div>
            <div className="text-2xl font-extrabold text-slate-900 mt-2">{metrics.unresolvedFeedback}</div>
          </div>
        </div>

        {/* Users & Role Management Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-slate-900">User Accounts &amp; Roles</h2>
              <p className="text-xs text-slate-500">
                Server-verified accounts from Supabase profiles &amp; Clerk metadata.
              </p>
            </div>
          </div>

          <div className="w-full max-w-full overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
                  <th className="py-3 px-4 font-bold">User</th>
                  <th className="py-3 px-4 font-bold">Business</th>
                  <th className="py-3 px-4 font-bold">Plan</th>
                  <th className="py-3 px-4 font-bold">Role</th>
                  <th className="py-3 px-4 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((row) => {
                  const isRowAdmin =
                    String(row.role || '').toLowerCase() === 'admin' ||
                    String(row.plan_status || '').toLowerCase() === 'admin';
                  const isSelf =
                    row.clerk_user_id === adminUserId || row.id === adminUserId;

                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{row.full_name || '—'}</div>
                        <div className="text-[11px] text-slate-500">{row.email || row.id}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-800">{row.business_name || 'Not linked'}</div>
                        {row.google_place_id && (
                          <div className="text-[10px] font-mono text-slate-400 truncate max-w-[180px]">
                            {row.google_place_id}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700 capitalize">
                          {row.plan_status || 'none'}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                            isRowAdmin
                              ? 'bg-purple-100 text-purple-800 border border-purple-200'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {isRowAdmin ? 'Admin' : 'User'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          disabled={updatingId === row.id || (isRowAdmin && isSelf)}
                          onClick={() => handleToggleRole(row)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-[11px] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                          {updatingId === row.id
                            ? 'Updating...'
                            : isRowAdmin
                            ? isSelf
                              ? 'Current Admin'
                              : 'Revoke Admin'
                            : 'Make Admin'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
}
