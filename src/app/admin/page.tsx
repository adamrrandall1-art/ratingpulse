export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import React from 'react';
import { requireAdminPage, getAdminSupabaseClient } from '@/lib/admin-auth';
import AdminConsoleClient, { AdminUserRow, AdminMetrics } from '@/components/admin/AdminConsoleClient';

export default async function AdminPage() {
  const admin = await requireAdminPage();
  const supabase = getAdminSupabaseClient();

  let users: AdminUserRow[] = [];
  let metrics: AdminMetrics = {
    totalUsers: 0,
    activeSubscribers: 0,
    connectedBusinesses: 0,
    totalInvites: 0,
    unresolvedFeedback: 0,
  };

  if (supabase) {
    try {
      const [profilesRes, invitesCountRes, feedbackCountRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, clerk_user_id, email, full_name, business_name, role, plan_status, google_place_id, created_at')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('review_invites')
          .select('id', { count: 'exact', head: true }),
        supabase
          .from('feedback')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'unresolved'),
      ]);

      users = (profilesRes.data || []) as AdminUserRow[];
      metrics = {
        totalUsers: users.length,
        activeSubscribers: users.filter((u) =>
          ['active', 'trialing', 'pro'].includes(String(u.plan_status || '').toLowerCase())
        ).length,
        connectedBusinesses: users.filter((u) =>
          Boolean(u.google_place_id && !String(u.google_place_id).startsWith('demo_'))
        ).length,
        totalInvites: invitesCountRes.count ?? 0,
        unresolvedFeedback: feedbackCountRes.count ?? 0,
      };
    } catch (err) {
      console.error('[AdminPage] Failed to load initial admin metrics:', err);
    }
  }

  return (
    <AdminConsoleClient
      adminEmail={admin.email || ''}
      adminUserId={admin.userId || ''}
      initialMetrics={metrics}
      initialUsers={users}
    />
  );
}
