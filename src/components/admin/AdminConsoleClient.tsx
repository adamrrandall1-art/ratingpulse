'use client';

import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  Users,
  CreditCard,
  MapPin,
  MessageSquareWarning,
  ArrowLeft,
  RefreshCw,
  Search,
  ExternalLink,
  CheckCircle2,
  AlertTriangle,
  Clock,
  FlaskConical,
  Copy,
  Check,
  Star,
  Wrench,
  Ban,
} from 'lucide-react';
import { toast } from 'sonner';
import type {
  AdminAccountRow,
  AdminFeedbackRow,
  AdminDashboardMetrics,
} from '@/lib/admin-data';

type AdminTab = 'accounts' | 'billing' | 'gbp' | 'feedback';

interface AdminConsoleClientProps {
  adminEmail: string;
  adminUserId: string;
  initialMetrics: AdminDashboardMetrics;
  initialAccounts: AdminAccountRow[];
  initialFeedback: AdminFeedbackRow[];
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function AdminConsoleClient({
  adminEmail,
  adminUserId,
  initialMetrics,
  initialAccounts,
  initialFeedback,
}: AdminConsoleClientProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('accounts');
  const [metrics, setMetrics] = useState<AdminDashboardMetrics>(initialMetrics);
  const [accounts, setAccounts] = useState<AdminAccountRow[]>(initialAccounts);
  const [feedback, setFeedback] = useState<AdminFeedbackRow[]>(initialFeedback);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Filters & search per tab
  const [accountSearch, setAccountSearch] = useState('');
  const [accountFilter, setAccountFilter] = useState<'all' | 'real' | 'test'>('all');

  const [billingSearch, setBillingSearch] = useState('');
  const [billingFilter, setBillingFilter] = useState<'all' | 'trialing' | 'ending_soon' | 'active' | 'past_due' | 'canceled' | 'none'>('all');

  const [gbpSearch, setGbpSearch] = useState('');
  const [gbpFilter, setGbpFilter] = useState<'all' | 'linked' | 'oauth_only' | 'not_connected'>('all');

  const [feedbackSearch, setFeedbackSearch] = useState('');
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | 'unresolved' | 'resolved' | 'missing_scope'>('all');

  // Action & confirmation states
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmActionKey, setConfirmActionKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rescopeTargets, setRescopeTargets] = useState<Record<string, string>>({});

  const copyToClipboard = (val: string) => {
    if (!val) return;
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopiedId(val);
    toast.success('Copied ID to clipboard');
    setTimeout(() => setCopiedId(null), 1500);
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch(`/api/admin/overview?_t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Failed to refresh admin data');
      }
      setMetrics(data.metrics);
      setAccounts(data.accounts || []);
      setFeedback(data.feedback || []);
      toast.success('Admin data refreshed');
    } catch (err: any) {
      toast.error('Refresh failed', { description: err?.message });
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleToggleRole = async (row: AdminAccountRow) => {
    const isRowAdmin = row.role === 'admin' || row.plan_status === 'admin';
    const nextRole = isRowAdmin ? 'user' : 'admin';
    const key = `role:${row.id}`;
    setBusyKey(key);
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
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Failed to update role');
      toast.success(`Updated ${row.email || 'account'} to ${nextRole}`);
      setConfirmActionKey(null);
      await handleRefresh();
    } catch (err: any) {
      toast.error('Role update failed', { description: err?.message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleAdminAction = async (
    action: 'refresh_gbp_state' | 'sync_subscription_status' | 'cancel_test_account',
    profileId: string
  ) => {
    const key = `${action}:${profileId}`;
    setBusyKey(key);
    try {
      const res = await fetch('/api/admin/actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, profileId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Action failed');
      toast.success(data.message || 'Action completed');
      setConfirmActionKey(null);
      await handleRefresh();
    } catch (err: any) {
      toast.error('Action failed', { description: err?.message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleFeedbackStatus = async (row: AdminFeedbackRow) => {
    const nextStatus = row.is_resolved ? 'unresolved' : 'resolved';
    const key = `fb:${row.id}`;
    setBusyKey(key);
    try {
      const res = await fetch('/api/admin/feedback/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feedbackId: row.id,
          sourceTable: row.source_table,
          action: 'toggle_status',
          status: nextStatus,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Failed to update status');
      toast.success(`Marked feedback as ${nextStatus}`);
      await handleRefresh();
    } catch (err: any) {
      toast.error('Update failed', { description: err?.message });
    } finally {
      setBusyKey(null);
    }
  };

  const handleRescopeFeedback = async (row: AdminFeedbackRow) => {
    const targetProfileId = rescopeTargets[row.id];
    if (!targetProfileId) {
      toast.error('Select an owning business first');
      return;
    }
    const key = `rescope:${row.id}`;
    setBusyKey(key);
    try {
      const res = await fetch('/api/admin/feedback/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          feedbackId: row.id,
          sourceTable: row.source_table,
          action: 'rescope',
          targetProfileId,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Failed to re-scope feedback');
      toast.success('Feedback re-scoped to owning business');
      setConfirmActionKey(null);
      await handleRefresh();
    } catch (err: any) {
      toast.error('Re-scope failed', { description: err?.message });
    } finally {
      setBusyKey(null);
    }
  };

  // Filtered datasets
  const filteredAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    return accounts.filter((a) => {
      if (accountFilter === 'real' && a.is_test_account) return false;
      if (accountFilter === 'test' && !a.is_test_account) return false;
      if (!q) return true;
      return (
        String(a.email || '').toLowerCase().includes(q) ||
        String(a.full_name || '').toLowerCase().includes(q) ||
        String(a.business_name || '').toLowerCase().includes(q) ||
        String(a.google_place_id || '').toLowerCase().includes(q) ||
        String(a.utm_source || '').toLowerCase().includes(q) ||
        String(a.utm_campaign || '').toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q)
      );
    });
  }, [accounts, accountSearch, accountFilter]);

  const filteredBilling = useMemo(() => {
    const q = billingSearch.trim().toLowerCase();
    return accounts.filter((a) => {
      if (billingFilter === 'ending_soon' && !a.trial_ending_soon) return false;
      if (billingFilter !== 'all' && billingFilter !== 'ending_soon' && a.effective_plan_status !== billingFilter) {
        return false;
      }
      if (!q) return true;
      return (
        String(a.email || '').toLowerCase().includes(q) ||
        String(a.business_name || '').toLowerCase().includes(q) ||
        String(a.stripe_customer_id || '').toLowerCase().includes(q) ||
        String(a.stripe_subscription_id || '').toLowerCase().includes(q)
      );
    });
  }, [accounts, billingSearch, billingFilter]);

  const filteredGbp = useMemo(() => {
    const q = gbpSearch.trim().toLowerCase();
    return accounts.filter((a) => {
      if (gbpFilter !== 'all' && a.gbp_status !== gbpFilter) return false;
      if (!q) return true;
      return (
        String(a.email || '').toLowerCase().includes(q) ||
        String(a.business_name || '').toLowerCase().includes(q) ||
        String(a.google_place_id || '').toLowerCase().includes(q) ||
        String(a.formatted_address || '').toLowerCase().includes(q)
      );
    });
  }, [accounts, gbpSearch, gbpFilter]);

  const filteredFeedback = useMemo(() => {
    const q = feedbackSearch.trim().toLowerCase();
    return feedback.filter((f) => {
      if (feedbackFilter === 'unresolved' && f.is_resolved) return false;
      if (feedbackFilter === 'resolved' && !f.is_resolved) return false;
      if (feedbackFilter === 'missing_scope' && !f.is_missing_scope) return false;
      if (!q) return true;
      return (
        f.business_name.toLowerCase().includes(q) ||
        f.customer_name.toLowerCase().includes(q) ||
        f.feedback_text.toLowerCase().includes(q) ||
        String(f.owner_email || '').toLowerCase().includes(q) ||
        String(f.user_id || '').toLowerCase().includes(q) ||
        f.id.toLowerCase().includes(q)
      );
    });
  }, [feedback, feedbackSearch, feedbackFilter]);

  const tabs: { key: AdminTab; label: string; icon: React.ElementType; badge?: number }[] = [
    { key: 'accounts', label: 'Accounts', icon: Users, badge: metrics.totalUsers },
    { key: 'billing', label: 'Trials & Billing', icon: CreditCard, badge: metrics.trialingCount + metrics.activeCount },
    { key: 'gbp', label: 'GBP Sync', icon: MapPin, badge: metrics.gbpOAuthOnlyCount > 0 ? metrics.gbpOAuthOnlyCount : undefined },
    { key: 'feedback', label: 'Private Feedback', icon: MessageSquareWarning, badge: metrics.unresolvedFeedback },
  ];

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-slate-50 text-slate-900">
      {/* Top Bar — Royal Blue (#2563EB) & White */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-2xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shadow-sm shadow-blue-600/20 shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                  RatingPulse Admin
                </h1>
                <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-blue-50 text-[#2563EB] border border-blue-200">
                  Server-Verified
                </span>
              </div>
              <p className="text-[11px] text-slate-500 truncate">{adminEmail || 'Admin Console'}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#2563EB] ${isRefreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* Top-Level Navigation Tabs */}
        <nav className="flex flex-wrap gap-2 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setActiveTab(tab.key);
                  setConfirmActionKey(null);
                }}
                className={`flex-1 min-w-[135px] inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  isActive
                    ? 'bg-[#2563EB] text-white shadow-sm shadow-blue-600/20'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{tab.label}</span>
                {tab.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                      isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* ═══════════════════════════════════════════════════════════════
            TAB 1: ACCOUNTS
        ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'accounts' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Total Workspaces</div>
                <div className="text-2xl font-extrabold text-slate-900 mt-1">{metrics.totalUsers}</div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Real Customer Accounts</div>
                <div className="text-2xl font-extrabold text-[#2563EB] mt-1">{metrics.realUsers}</div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                  <FlaskConical className="w-3.5 h-3.5 text-amber-600" />
                  <span>Flagged Test Accounts</span>
                </div>
                <div className="text-2xl font-extrabold text-amber-600 mt-1">{metrics.testAccounts}</div>
              </div>
            </div>

            {/* Search & Filter Bar */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={accountSearch}
                  onChange={(e) => setAccountSearch(e.target.value)}
                  placeholder="Search email, business, Place ID, UTM source/campaign..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 shrink-0">
                {(['all', 'real', 'test'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setAccountFilter(f)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize cursor-pointer transition-colors ${
                      accountFilter === f
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {f === 'all' ? 'All' : f === 'real' ? 'Real Only' : 'Test Only'}
                  </button>
                ))}
              </div>
            </div>

            {/* Accounts Table */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="w-full max-w-full overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse min-w-[760px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
                      <th className="py-3 px-4 font-bold">Account &amp; Role</th>
                      <th className="py-3 px-4 font-bold">Business &amp; Place ID</th>
                      <th className="py-3 px-4 font-bold">Attribution (UTM)</th>
                      <th className="py-3 px-4 font-bold">Quick IDs &amp; Links</th>
                      <th className="py-3 px-4 font-bold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAccounts.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-500">
                          No accounts match your filter.
                        </td>
                      </tr>
                    ) : (
                      filteredAccounts.map((a) => {
                        const isRowAdmin = a.role === 'admin' || a.plan_status === 'admin';
                        const isSelf = a.clerk_user_id === adminUserId || a.id === adminUserId;
                        const cancelKey = `cancel_test_account:${a.id}`;
                        const roleKey = `role:${a.id}`;

                        return (
                          <tr key={a.id} className="hover:bg-blue-50/30 transition-colors align-top">
                            <td className="py-3.5 px-4 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-slate-900">{a.full_name || 'No Admin Name'}</span>
                                {isRowAdmin && (
                                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-[#2563EB]">
                                    Admin
                                  </span>
                                )}
                                {a.is_test_account && (
                                  <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                    Test
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-600 break-all">{a.email || '—'}</div>
                              <div className="text-[10px] text-slate-400">Created {formatShortDate(a.created_at)}</div>
                            </td>

                            <td className="py-3.5 px-4 space-y-1">
                              <div className="font-semibold text-slate-800">
                                {a.business_name || <span className="text-slate-400 italic">Not linked</span>}
                              </div>
                              {a.google_place_id ? (
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(a.google_place_id!)}
                                  className="inline-flex items-center gap-1 font-mono text-[10px] px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                                  title="Copy Place ID"
                                >
                                  <span className="truncate max-w-[150px]">{a.google_place_id}</span>
                                  {copiedId === a.google_place_id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                </button>
                              ) : (
                                <span className="text-[10px] text-slate-400">No Place ID</span>
                              )}
                            </td>

                            <td className="py-3.5 px-4">
                              {a.utm_source || a.utm_campaign ? (
                                <div className="flex flex-wrap gap-1">
                                  {a.utm_source && (
                                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-[#2563EB] border border-blue-200 text-[10px] font-semibold">
                                      src: {a.utm_source}
                                    </span>
                                  )}
                                  {a.utm_medium && (
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px]">
                                      med: {a.utm_medium}
                                    </span>
                                  )}
                                  {a.utm_campaign && (
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px]">
                                      camp: {a.utm_campaign}
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-400">Direct / Organic</span>
                              )}
                            </td>

                            <td className="py-3.5 px-4 space-y-1.5">
                              <div className="flex flex-wrap gap-1.5">
                                {a.clerk_user_id && (
                                  <button
                                    type="button"
                                    onClick={() => copyToClipboard(a.clerk_user_id!)}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-[10px] font-mono text-slate-700 cursor-pointer"
                                    title="Copy Clerk User ID"
                                  >
                                    <span>Clerk</span>
                                    <Copy className="w-2.5 h-2.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(a.id)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 hover:bg-emerald-100 text-[10px] font-mono text-emerald-800 border border-emerald-200 cursor-pointer"
                                  title="Copy Supabase Profile UUID"
                                >
                                  <span>Supabase</span>
                                  <Copy className="w-2.5 h-2.5" />
                                </button>
                                {a.stripe_customer_id && (
                                  <a
                                    href={`https://dashboard.stripe.com/customers/${encodeURIComponent(a.stripe_customer_id)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-indigo-50 hover:bg-indigo-100 text-[10px] font-semibold text-indigo-700 border border-indigo-200"
                                  >
                                    <span>Stripe</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                )}
                              </div>
                            </td>

                            <td className="py-3.5 px-4 text-right space-y-1.5">
                              <div className="flex flex-wrap justify-end gap-1.5">
                                {confirmActionKey === roleKey ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={busyKey === roleKey}
                                      onClick={() => handleToggleRole(a)}
                                      className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-[11px] font-bold cursor-pointer"
                                    >
                                      Confirm
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmActionKey(null)}
                                      className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isRowAdmin && isSelf}
                                    onClick={() => setConfirmActionKey(roleKey)}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-[11px] cursor-pointer disabled:opacity-40"
                                  >
                                    {isRowAdmin ? (isSelf ? 'Current Admin' : 'Revoke Admin') : 'Make Admin'}
                                  </button>
                                )}

                                {a.is_test_account && a.effective_plan_status !== 'canceled' && (
                                  confirmActionKey === cancelKey ? (
                                    <div className="inline-flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={busyKey === cancelKey}
                                        onClick={() => handleAdminAction('cancel_test_account', a.id)}
                                        className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold cursor-pointer"
                                      >
                                        Confirm Cancel
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmActionKey(null)}
                                        className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold cursor-pointer"
                                      >
                                        No
                                      </button>
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmActionKey(cancelKey)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold text-[11px] cursor-pointer"
                                    >
                                      <Ban className="w-3 h-3" />
                                      <span>Cancel Test</span>
                                    </button>
                                  )
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════
            TAB 2: TRIALS & SUBSCRIPTIONS
        ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'billing' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Trialing</div>
                <div className="text-2xl font-extrabold text-[#2563EB] mt-1">{metrics.trialingCount}</div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Active ($49/mo)</div>
                <div className="text-2xl font-extrabold text-emerald-600 mt-1">{metrics.activeCount}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">Est. MRR: ${metrics.mrrEstimate.toLocaleString()}</div>
              </div>
              <div className="bg-white rounded-2xl border border-amber-200 bg-amber-50/30 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-amber-800 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Trials Ending Soon</span>
                </div>
                <div className="text-2xl font-extrabold text-amber-700 mt-1">{metrics.trialsEndingSoonCount}</div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Past Due</div>
                <div className="text-2xl font-extrabold text-rose-600 mt-1">{metrics.pastDueCount}</div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs col-span-2 lg:col-span-1">
                <div className="text-xs font-semibold text-slate-500">Canceled</div>
                <div className="text-2xl font-extrabold text-slate-600 mt-1">{metrics.canceledCount}</div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={billingSearch}
                  onChange={(e) => setBillingSearch(e.target.value)}
                  placeholder="Search email, business, Stripe customer or subscription ID..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 shrink-0">
                {([
                  ['all', 'All'],
                  ['trialing', 'Trialing'],
                  ['ending_soon', 'Ending Soon'],
                  ['active', 'Active'],
                  ['past_due', 'Past Due'],
                  ['canceled', 'Canceled'],
                  ['none', 'Preview'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setBillingFilter(key)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      billingFilter === key
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="w-full max-w-full overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse min-w-[740px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
                      <th className="py-3 px-4 font-bold">Customer</th>
                      <th className="py-3 px-4 font-bold">Status</th>
                      <th className="py-3 px-4 font-bold">Trial Ends / Renewal</th>
                      <th className="py-3 px-4 font-bold">Stripe References</th>
                      <th className="py-3 px-4 font-bold text-right">Sync</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredBilling.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-500">
                          No billing records match your filter.
                        </td>
                      </tr>
                    ) : (
                      filteredBilling.map((a) => {
                        const syncKey = `sync_subscription_status:${a.id}`;
                        const badgeClass =
                          a.effective_plan_status === 'active'
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : a.effective_plan_status === 'trialing'
                            ? 'bg-blue-100 text-[#2563EB] border-blue-200'
                            : a.effective_plan_status === 'past_due'
                            ? 'bg-rose-100 text-rose-800 border-rose-200'
                            : a.effective_plan_status === 'canceled'
                            ? 'bg-slate-200 text-slate-700 border-slate-300'
                            : a.effective_plan_status === 'admin'
                            ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200';

                        return (
                          <tr key={a.id} className="hover:bg-blue-50/30 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="font-bold text-slate-900">{a.business_name || a.full_name || '—'}</div>
                              <div className="text-[11px] text-slate-500 break-all">{a.email || a.id}</div>
                            </td>
                            <td className="py-3.5 px-4">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border capitalize ${badgeClass}`}>
                                  {a.effective_plan_status === 'none' ? 'Preview' : a.effective_plan_status.replace('_', ' ')}
                                </span>
                                {a.trial_ending_soon && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                    Ending Soon
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-slate-700">
                              {a.trial_ends_at ? formatShortDate(a.trial_ends_at) : formatShortDate(a.current_period_end)}
                            </td>
                            <td className="py-3.5 px-4 space-y-1">
                              {a.stripe_customer_id ? (
                                <a
                                  href={`https://dashboard.stripe.com/customers/${encodeURIComponent(a.stripe_customer_id)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-[10px] text-[#2563EB] hover:underline"
                                >
                                  <span>{a.stripe_customer_id}</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              ) : (
                                <span className="text-[11px] text-slate-400">No Stripe customer</span>
                              )}
                              {a.stripe_subscription_id && (
                                <div>
                                  <a
                                    href={`https://dashboard.stripe.com/subscriptions/${encodeURIComponent(a.stripe_subscription_id)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 font-mono text-[10px] text-slate-600 hover:text-[#2563EB] hover:underline"
                                  >
                                    <span>{a.stripe_subscription_id}</span>
                                    <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                </div>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              <button
                                type="button"
                                disabled={busyKey === syncKey}
                                onClick={() => handleAdminAction('sync_subscription_status', a.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <RefreshCw className={`w-3 h-3 ${busyKey === syncKey ? 'animate-spin' : ''}`} />
                                <span>Sync</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════
            TAB 3: GBP SYNC
        ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'gbp' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
              <div className="bg-white rounded-2xl border border-emerald-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Linked GBP Location</span>
                </div>
                <div className="text-2xl font-extrabold text-emerald-700 mt-1">{metrics.gbpLinkedCount}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">Verified Place ID or review link saved</div>
              </div>
              <div className="bg-white rounded-2xl border border-amber-200 bg-amber-50/30 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-amber-800 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4" />
                  <span>OAuth Only (Incomplete)</span>
                </div>
                <div className="text-2xl font-extrabold text-amber-700 mt-1">{metrics.gbpOAuthOnlyCount}</div>
                <div className="text-[11px] text-amber-800/80 mt-0.5">Google authorized, no business location selected</div>
              </div>
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Not Connected</div>
                <div className="text-2xl font-extrabold text-slate-700 mt-1">{metrics.gbpNotConnectedCount}</div>
                <div className="text-[11px] text-slate-500 mt-0.5">Neither OAuth nor Place ID linked</div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={gbpSearch}
                  onChange={(e) => setGbpSearch(e.target.value)}
                  placeholder="Search business, email, Place ID, or address..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 shrink-0">
                {([
                  ['all', 'All'],
                  ['linked', 'Linked'],
                  ['oauth_only', 'OAuth Only'],
                  ['not_connected', 'Not Connected'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setGbpFilter(key)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      gbpFilter === key
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="w-full max-w-full overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse min-w-[740px]">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase tracking-wider text-[11px]">
                      <th className="py-3 px-4 font-bold">Workspace</th>
                      <th className="py-3 px-4 font-bold">GBP Sync State</th>
                      <th className="py-3 px-4 font-bold">OAuth vs. Location</th>
                      <th className="py-3 px-4 font-bold">Rating / Reviews</th>
                      <th className="py-3 px-4 font-bold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredGbp.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-500">
                          No GBP records match your filter.
                        </td>
                      </tr>
                    ) : (
                      filteredGbp.map((a) => {
                        const refreshKey = `refresh_gbp_state:${a.id}`;
                        return (
                          <tr key={a.id} className="hover:bg-blue-50/30 transition-colors">
                            <td className="py-3.5 px-4">
                              <div className="font-bold text-slate-900">{a.business_name || 'No Business Linked'}</div>
                              <div className="text-[11px] text-slate-500 break-all">{a.email || a.id}</div>
                            </td>
                            <td className="py-3.5 px-4">
                              {a.gbp_status === 'linked' ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                                  Linked &amp; Ready
                                </span>
                              ) : a.gbp_status === 'oauth_only' ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                                  OAuth Only (No Location)
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                                  <span className="w-2 h-2 rounded-full bg-slate-400" />
                                  Not Connected
                                </span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 space-y-1">
                              <div className="text-[11px] text-slate-600">
                                OAuth: <strong className={a.has_google_oauth ? 'text-emerald-700' : 'text-slate-400'}>{a.has_google_oauth ? 'Authorized' : 'None'}</strong>
                              </div>
                              <div className="text-[11px] text-slate-600 font-mono truncate max-w-[200px]">
                                Place ID: {a.google_place_id || <span className="font-sans text-amber-700 font-semibold">Missing</span>}
                              </div>
                            </td>
                            <td className="py-3.5 px-4 text-slate-700">
                              {a.has_linked_location ? (
                                <span>
                                  <strong>{a.google_rating > 0 ? a.google_rating.toFixed(1) : '—'} ★</strong> ({a.google_review_count})
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-3.5 px-4 text-right">
                              {confirmActionKey === refreshKey ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={busyKey === refreshKey}
                                    onClick={() => handleAdminAction('refresh_gbp_state', a.id)}
                                    className="px-2.5 py-1 rounded-lg bg-[#2563EB] text-white text-[11px] font-bold cursor-pointer"
                                  >
                                    Confirm
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmActionKey(null)}
                                    className="px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmActionKey(refreshKey)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer"
                                >
                                  <Wrench className="w-3 h-3 text-[#2563EB]" />
                                  <span>{a.gbp_status === 'oauth_only' ? 'Clear Stale Flag' : 'Refresh GBP'}</span>
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════
            TAB 4: PRIVATE FEEDBACK (1–3 STAR)
        ═══════════════════════════════════════════════════════════════ */}
        {activeTab === 'feedback' && (
          <div className="space-y-5">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-slate-500">Total Private Feedback</div>
                <div className="text-2xl font-extrabold text-slate-900 mt-1">{metrics.totalFeedback}</div>
              </div>
              <div className="bg-white rounded-2xl border border-amber-200 bg-amber-50/30 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-amber-800">Needs Follow-Up</div>
                <div className="text-2xl font-extrabold text-amber-700 mt-1">{metrics.unresolvedFeedback}</div>
              </div>
              <div className="bg-white rounded-2xl border border-emerald-200 p-4 shadow-2xs">
                <div className="text-xs font-semibold text-emerald-700">Resolved / Reviewed</div>
                <div className="text-2xl font-extrabold text-emerald-700 mt-1">{metrics.resolvedFeedback}</div>
              </div>
              <div
                className={`rounded-2xl border p-4 shadow-2xs ${
                  metrics.unscopedFeedback > 0
                    ? 'bg-rose-50 border-rose-300'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className={`text-xs font-semibold ${metrics.unscopedFeedback > 0 ? 'text-rose-800' : 'text-slate-500'}`}>
                  Missing Business Scope
                </div>
                <div className={`text-2xl font-extrabold mt-1 ${metrics.unscopedFeedback > 0 ? 'text-rose-700' : 'text-slate-700'}`}>
                  {metrics.unscopedFeedback}
                </div>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={feedbackSearch}
                  onChange={(e) => setFeedbackSearch(e.target.value)}
                  placeholder="Search business, customer, comment, or user/business ID..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-[#2563EB]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5 shrink-0">
                {([
                  ['all', 'All'],
                  ['unresolved', 'Unresolved'],
                  ['resolved', 'Resolved'],
                  ['missing_scope', 'Missing Scope'],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFeedbackFilter(key)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                      feedbackFilter === key
                        ? 'bg-[#2563EB] text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              {filteredFeedback.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">
                  No private feedback records match your filter.
                </div>
              ) : (
                filteredFeedback.map((fb) => {
                  const fbKey = `fb:${fb.id}`;
                  const rescopeKey = `rescope:${fb.id}`;
                  return (
                    <div
                      key={`${fb.source_table}-${fb.id}`}
                      className={`w-full max-w-full overflow-hidden bg-white rounded-2xl border p-4 sm:p-5 shadow-2xs space-y-3 ${
                        fb.is_missing_scope ? 'border-rose-300 bg-rose-50/20' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 min-w-0">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold">
                              <Star className="w-3 h-3 fill-amber-500 text-amber-500" />
                              {fb.rating}★
                            </span>
                            <span className="text-sm font-bold text-slate-900 break-words">
                              {fb.customer_name}
                            </span>
                            <span className="text-[11px] text-slate-400">•</span>
                            <span className="text-xs font-semibold text-[#2563EB] break-words">
                              {fb.business_name}
                            </span>
                            {fb.is_missing_scope && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-bold">
                                <AlertTriangle className="w-3 h-3" />
                                Missing Tenant Scope
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 flex flex-wrap gap-x-3 gap-y-1">
                            <span>{formatShortDate(fb.created_at)}</span>
                            {fb.owner_email && <span className="break-all">Owner: {fb.owner_email}</span>}
                            <span className="font-mono text-[10px]">
                              user_id: {fb.user_id || 'null'} | biz_id: {fb.business_id || 'null'}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                              fb.is_resolved
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {fb.is_resolved ? 'Resolved' : 'Unresolved'}
                          </span>
                          <button
                            type="button"
                            disabled={busyKey === fbKey}
                            onClick={() => handleToggleFeedbackStatus(fb)}
                            className="px-3 py-1.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {busyKey === fbKey
                              ? 'Saving...'
                              : fb.is_resolved
                              ? 'Reopen'
                              : 'Mark Resolved'}
                          </button>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800 leading-relaxed break-words">
                        {fb.feedback_text || <span className="italic text-slate-400">No written comment provided.</span>}
                      </div>

                      {/* Re-scope tool for missing/mismatched tenant scoping */}
                      <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                        <span className="text-[11px] text-slate-500">
                          Source: <code className="font-mono">{fb.source_table}</code> • Record ID: <code className="font-mono">{fb.id.slice(0, 8)}...</code>
                        </span>

                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <select
                            value={rescopeTargets[fb.id] || ''}
                            onChange={(e) =>
                              setRescopeTargets((prev) => ({ ...prev, [fb.id]: e.target.value }))
                            }
                            className="min-w-0 max-w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-700 focus:outline-none focus:border-[#2563EB]"
                          >
                            <option value="">Re-scope to business...</option>
                            {accounts.map((acc) => (
                              <option key={acc.id} value={acc.id}>
                                {acc.business_name || acc.email || acc.id}
                              </option>
                            ))}
                          </select>
                          {confirmActionKey === rescopeKey ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busyKey === rescopeKey}
                                onClick={() => handleRescopeFeedback(fb)}
                                className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-[11px] font-bold cursor-pointer"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmActionKey(null)}
                                className="px-2 py-1.5 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={!rescopeTargets[fb.id]}
                              onClick={() => setConfirmActionKey(rescopeKey)}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold cursor-pointer disabled:opacity-40"
                            >
                              Assign Owner
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
