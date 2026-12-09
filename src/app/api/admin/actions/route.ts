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
import { detectTestAccount } from '@/lib/admin-data';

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
    const action = String(body.action || '').trim();
    const profileId = String(body.profileId || '').trim();

    if (!profileId) {
      return NextResponse.json(
        { success: false, error: 'profileId is required' },
        { status: 400, headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    const { data: profile, error: profErr } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', profileId)
      .maybeSingle();

    if (profErr || !profile) {
      return NextResponse.json(
        { success: false, error: profErr?.message || 'Profile not found' },
        { status: 404, headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    // Action 1: Refresh / reconcile GBP sync state
    if (action === 'refresh_gbp_state') {
      const placeId = String(profile.google_place_id || '').trim();
      const reviewUrl = String(profile.review_url || '').trim();
      const hasLinked = Boolean(
        (placeId && !placeId.startsWith('demo_')) || (reviewUrl && reviewUrl.startsWith('http'))
      );

      // If OAuth-only without a linked Place ID / review URL, clear false google_connected flag
      if (!hasLinked) {
        const { error: updErr } = await supabase
          .from('profiles')
          .update({
            google_connected: false,
            updated_at: new Date().toISOString(),
          })
          .eq('id', profileId);

        if (updErr) {
          return NextResponse.json(
            { success: false, error: updErr.message },
            { status: 500, headers: ADMIN_NO_STORE_HEADERS }
          );
        }

        try {
          revalidatePath('/admin');
        } catch {}

        return NextResponse.json(
          {
            success: true,
            message: 'Cleared stale google_connected flag (no Place ID or review URL linked).',
          },
          { headers: ADMIN_NO_STORE_HEADERS }
        );
      }

      // If Place ID is linked, refresh live metadata from Google Places API if configured
      const apiKey =
        process.env.GOOGLE_PLACES_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY || '';
      if (placeId && !placeId.startsWith('demo_') && apiKey) {
        try {
          const res = await fetch(
            `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
            {
              headers: {
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': 'id,displayName,formattedAddress,rating,userRatingCount',
              },
            }
          );
          if (res.ok) {
            const p = await res.json();
            await supabase
              .from('profiles')
              .update({
                business_name: p?.displayName?.text || profile.business_name,
                formatted_address: p?.formattedAddress || profile.formatted_address,
                google_rating: typeof p?.rating === 'number' ? p.rating : profile.google_rating,
                google_review_count:
                  typeof p?.userRatingCount === 'number'
                    ? p.userRatingCount
                    : profile.google_review_count,
                review_url:
                  profile.review_url ||
                  `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`,
                google_connected: true,
                updated_at: new Date().toISOString(),
              })
              .eq('id', profileId);

            try {
              revalidatePath('/admin');
            } catch {}

            return NextResponse.json(
              { success: true, message: 'Refreshed live Google Places listing metadata.' },
              { headers: ADMIN_NO_STORE_HEADERS }
            );
          }
        } catch (placesErr) {
          console.warn('[Admin refresh_gbp_state] Places API lookup warning:', placesErr);
        }
      }

      return NextResponse.json(
        { success: true, message: 'GBP listing link verified.' },
        { headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    // Action 2: Sync profile plan_status from subscriptions table
    if (action === 'sync_subscription_status') {
      const { data: latestSub } = await supabase
        .from('subscriptions')
        .select('*')
        .eq('user_id', profileId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      const nextPlanStatus = latestSub?.status
        ? String(latestSub.status).toLowerCase()
        : profile.stripe_subscription_id
        ? profile.plan_status || 'none'
        : 'none';

      const { error: updErr } = await supabase
        .from('profiles')
        .update({
          plan_status: nextPlanStatus,
          stripe_subscription_id: latestSub?.stripe_subscription_id || profile.stripe_subscription_id || null,
          stripe_customer_id: latestSub?.stripe_customer_id || profile.stripe_customer_id || null,
          trial_ends_at: nextPlanStatus === 'trialing' ? (latestSub?.current_period_end || profile.trial_ends_at) : null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', profileId);

      if (updErr) {
        return NextResponse.json(
          { success: false, error: updErr.message },
          { status: 500, headers: ADMIN_NO_STORE_HEADERS }
        );
      }

      try {
        revalidatePath('/admin');
      } catch {}

      return NextResponse.json(
        { success: true, message: `Synced subscription status to "${nextPlanStatus}".` },
        { headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    // Action 3: Safely cancel/reset a test account record (strictly restricted to test accounts)
    if (action === 'cancel_test_account') {
      if (!detectTestAccount(profile)) {
        return NextResponse.json(
          {
            success: false,
            error: 'Refused: Only flagged test accounts (+smoketest, +test, example.com, etc.) can be canceled here.',
          },
          { status: 400, headers: ADMIN_NO_STORE_HEADERS }
        );
      }

      const { error: updErr } = await supabase
        .from('profiles')
        .update({
          plan_status: 'canceled',
          trial_ends_at: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', profileId);

      if (updErr) {
        return NextResponse.json(
          { success: false, error: updErr.message },
          { status: 500, headers: ADMIN_NO_STORE_HEADERS }
        );
      }

      await supabase
        .from('subscriptions')
        .update({
          status: 'canceled',
          cancel_at_period_end: true,
          updated_at: new Date().toISOString(),
        })
        .eq('user_id', profileId);

      try {
        revalidatePath('/admin');
      } catch {}

      return NextResponse.json(
        { success: true, message: `Canceled test account (${profile.email || profileId}).` },
        { headers: ADMIN_NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { success: false, error: `Unknown action: ${action}` },
      { status: 400, headers: ADMIN_NO_STORE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/admin/actions POST] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Admin action failed' },
      { status: 500, headers: ADMIN_NO_STORE_HEADERS }
    );
  }
}
