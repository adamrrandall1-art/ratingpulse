export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import {
  requireAdminApi,
  getAdminSupabaseClient,
  ADMIN_NO_STORE_HEADERS,
} from '@/lib/admin-auth';

export async function GET() {
  const guard = await requireAdminApi();
  if (!guard.ok) return guard.response;

  const supabase = getAdminSupabaseClient();
  if (!supabase) {
    return NextResponse.json(
      { success: false, error: 'Database admin client unavailable' },
      { status: 500, headers: ADMIN_NO_STORE_HEADERS }
    );
  }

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

    const users = profilesRes.data || [];
    const activeSubscribers = users.filter((u: any) =>
      ['active', 'trialing', 'pro'].includes(String(u.plan_status || '').toLowerCase())
    ).length;
    const connectedBusinesses = users.filter((u: any) =>
      Boolean(u.google_place_id && !String(u.google_place_id).startsWith('demo_'))
    ).length;

    return NextResponse.json(
      {
        success: true,
        admin: {
          userId: guard.admin.userId,
          email: guard.admin.email,
          source: guard.admin.source,
        },
        metrics: {
          totalUsers: users.length,
          activeSubscribers,
          connectedBusinesses,
          totalInvites: invitesCountRes.count ?? 0,
          unresolvedFeedback: feedbackCountRes.count ?? 0,
        },
        users,
      },
      { headers: ADMIN_NO_STORE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/admin/overview GET] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load admin overview' },
      { status: 500, headers: ADMIN_NO_STORE_HEADERS }
    );
  }
}
