export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextRequest, NextResponse } from 'next/server';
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
    const feedbackId = String(body.feedbackId || '').trim();
    const sourceTable = body.sourceTable === 'review_invites' ? 'review_invites' : 'feedback';
    const action = String(body.action || 'toggle_status').trim();

    if (!feedbackId) {
      return NextResponse.json(
        { success: false, error: 'feedbackId is required' },
        { status: 400, headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    if (action === 'rescope') {
      const targetProfileId = String(body.targetProfileId || '').trim();
      if (!targetProfileId) {
        return NextResponse.json(
          { success: false, error: 'targetProfileId is required to re-scope feedback' },
          { status: 400, headers: ADMIN_NO_STORE_HEADERS }
        );
      }

      const updatePayload: Record<string, any> =
        sourceTable === 'review_invites'
          ? { user_id: targetProfileId, updated_at: new Date().toISOString() }
          : { user_id: targetProfileId, business_id: targetProfileId };

      const { error } = await supabase
        .from(sourceTable)
        .update(updatePayload)
        .eq('id', feedbackId);

      if (error) {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 500, headers: ADMIN_NO_STORE_HEADERS }
        );
      }

      try {
        revalidatePath('/admin');
        revalidatePath('/dashboard/reviews');
      } catch {}

      return NextResponse.json(
        { success: true, feedbackId, targetProfileId },
        { headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    // Default action: toggle resolved / unresolved status
    const nextStatus = body.status === 'resolved' ? 'resolved' : 'unresolved';

    if (sourceTable === 'review_invites') {
      const { error } = await supabase
        .from('review_invites')
        .update({
          status: nextStatus === 'resolved' ? 'resolved' : 'feedback_submitted',
          resolution_status: nextStatus === 'resolved' ? 'resolved' : 'needs_follow_up',
          updated_at: new Date().toISOString(),
        })
        .eq('id', feedbackId);

      if (error) {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 500, headers: ADMIN_NO_STORE_HEADERS }
        );
      }
    } else {
      const { error } = await supabase
        .from('feedback')
        .update({ status: nextStatus })
        .eq('id', feedbackId);

      if (error) {
        return NextResponse.json(
          { success: false, error: error.message },
          { status: 500, headers: ADMIN_NO_STORE_HEADERS }
        );
      }
    }

    try {
      revalidatePath('/admin');
      revalidatePath('/dashboard/reviews');
    } catch {}

    return NextResponse.json(
      { success: true, feedbackId, status: nextStatus },
      { headers: ADMIN_NO_STORE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/admin/feedback/status POST] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to update feedback' },
      { status: 500, headers: ADMIN_NO_STORE_HEADERS }
    );
  }
}
