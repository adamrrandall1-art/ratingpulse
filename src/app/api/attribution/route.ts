export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { getSupabaseAdmin } from '@/lib/subscription';

const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json().catch(() => ({}));
    const utm: Record<string, string | null> = {};
    for (const key of UTM_KEYS) {
      const v = typeof body?.[key] === 'string' ? body[key].trim().toLowerCase().slice(0, 255) : '';
      utm[key] = v || null;
    }
    if (!utm.utm_source) {
      return NextResponse.json({ ok: false, error: 'utm_source is required' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ ok: false, error: 'Database not configured' }, { status: 500 });
    }

    // First-touch only: update only when utm_source is still null
    const { data, error } = await supabase
      .from('profiles')
      .update({ ...utm, utm_captured_at: new Date().toISOString() })
      .eq('clerk_user_id', userId)
      .is('utm_source', null)
      .select('id');

    if (error) {
      console.error('[attribution] update error:', error.message);
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({ ok: true, updated: (data?.length ?? 0) > 0 });
  } catch (err: any) {
    return NextResponse.json({ ok: false, error: err?.message || 'Internal error' }, { status: 500 });
  }
}
