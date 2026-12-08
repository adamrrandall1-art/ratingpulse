export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextRequest, NextResponse } from 'next/server';
import { clerkClient } from '@clerk/nextjs/server';
import { revalidatePath } from 'next/cache';
import {
  requireAdminApi,
  getAdminSupabaseClient,
  ADMIN_NO_STORE_HEADERS,
} from '@/lib/admin-auth';

export async function POST(req: NextRequest) {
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
    const body = await req.json().catch(() => ({}));
    const targetProfileId = String(body.profileId || '').trim();
    const targetClerkUserId = String(body.clerkUserId || '').trim();
    const nextRole = String(body.role || '').trim().toLowerCase();

    if (!targetProfileId) {
      return NextResponse.json(
        { success: false, error: 'profileId is required' },
        { status: 400, headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    if (nextRole !== 'admin' && nextRole !== 'user') {
      return NextResponse.json(
        { success: false, error: 'role must be "admin" or "user"' },
        { status: 400, headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    // Prevent an admin from accidentally revoking their own admin access
    if (
      nextRole === 'user' &&
      ((targetClerkUserId && targetClerkUserId === guard.admin.userId) ||
        targetProfileId === guard.admin.userId)
    ) {
      return NextResponse.json(
        { success: false, error: 'You cannot revoke your own admin role.' },
        { status: 400, headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    const { data: updated, error } = await supabase
      .from('profiles')
      .update({
        role: nextRole,
        updated_at: new Date().toISOString(),
      })
      .eq('id', targetProfileId)
      .select('id, clerk_user_id, email, role, plan_status')
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { success: false, error: error.message },
        { status: 500, headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    // Best-effort sync to Clerk publicMetadata so sessionClaims stay aligned
    const clerkIdToSync = targetClerkUserId || updated?.clerk_user_id;
    if (clerkIdToSync) {
      try {
        const client = await clerkClient();
        await client.users.updateUserMetadata(clerkIdToSync, {
          publicMetadata: { role: nextRole },
        });
      } catch (clerkErr) {
        console.warn('[API /api/admin/users/role] Clerk metadata sync skipped:', clerkErr);
      }
    }

    try {
      revalidatePath('/admin');
    } catch {
      // ignore
    }

    return NextResponse.json(
      { success: true, user: updated },
      { headers: ADMIN_NO_STORE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/admin/users/role POST] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update role' },
      { status: 500, headers: ADMIN_NO_STORE_HEADERS }
    );
  }
}
