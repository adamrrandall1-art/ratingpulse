export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getSupabaseAdmin } from '@/lib/subscription';

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ ok: false, saved: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const utm: Record<(typeof UTM_KEYS)[number], string | null> = {
      utm_source: null,
      utm_medium: null,
      utm_campaign: null,
      utm_content: null,
      utm_term: null,
    };
    for (const key of UTM_KEYS) {
      const v = typeof body?.[key] === 'string' ? body[key].trim().toLowerCase().slice(0, 255) : '';
      utm[key] = v || null;
    }
    if (!Object.values(utm).some(Boolean)) {
      return NextResponse.json(
        { ok: false, saved: false, error: 'At least one UTM parameter is required' },
        { status: 400 }
      );
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ ok: false, saved: false, error: 'Database not configured' }, { status: 500 });
    }

    // Look up matching profile row (keyed by clerk_user_id, with UUID id fallback)
    let profile: { id: string; utm_source: string | null } | null = null;
    const { data: byClerk, error: clerkLookupErr } = await supabase
      .from('profiles')
      .select('id, utm_source')
      .eq('clerk_user_id', userId)
      .maybeSingle();

    if (clerkLookupErr) {
      console.error('[attribution] profile lookup error:', clerkLookupErr.message);
      return NextResponse.json({ ok: false, saved: false, error: clerkLookupErr.message }, { status: 500 });
    }

    if (byClerk) {
      profile = byClerk;
    } else if (UUID_REGEX.test(userId)) {
      const { data: byId, error: idLookupErr } = await supabase
        .from('profiles')
        .select('id, utm_source')
        .eq('id', userId)
        .maybeSingle();

      if (idLookupErr) {
        console.error('[attribution] profile id lookup error:', idLookupErr.message);
        return NextResponse.json({ ok: false, saved: false, error: idLookupErr.message }, { status: 500 });
      }
      if (byId) profile = byId;
    }

    if (!profile) {
      return NextResponse.json(
        { ok: false, saved: false, reason: 'profile_not_found' },
        { status: 404 }
      );
    }

    // Preserve first-touch attribution if utm_source is already set
    if (profile.utm_source) {
      return NextResponse.json(
        { ok: true, saved: false, reason: 'already_attributed' },
        { status: 200 }
      );
    }

    // First-touch only: atomically update only when utm_source is still null
    const { data: updatedRows, error: updateError } = await supabase
      .from('profiles')
      .update(utm)
      .eq('id', profile.id)
      .is('utm_source', null)
      .select('id');

    if (updateError) {
      console.error('[attribution] update error:', updateError.message);
      return NextResponse.json({ ok: false, saved: false, error: updateError.message }, { status: 500 });
    }

    const saved = (updatedRows?.length ?? 0) > 0;
    return NextResponse.json(
      saved ? { ok: true, saved: true } : { ok: true, saved: false, reason: 'already_attributed' },
      { status: 200 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, saved: false, error: err?.message || 'Internal error' },
      { status: 500 }
    );
  }
}
