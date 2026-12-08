export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextRequest, NextResponse } from 'next/server';
import { auth, clerkClient } from '@clerk/nextjs/server';
import { createClient } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';

function getSupabaseAdmin() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ADMIN_KEY ||
    process.env.SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    '';
  if (!supabaseUrl || !supabaseKey) return null;
  return createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
};

export async function GET() {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const supabase = getSupabaseAdmin();
    if (!supabase) {
      return NextResponse.json({ success: true, fullName: '', email: '' }, { headers: NO_STORE_HEADERS });
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, clerk_user_id, full_name, email, business_name, google_place_id, review_url')
      .or(`clerk_user_id.eq.${userId},id.eq.${userId}`)
      .maybeSingle();

    return NextResponse.json(
      {
        success: true,
        fullName: profile?.full_name || '',
        email: profile?.email || '',
        businessName: profile?.business_name || '',
        placeId: profile?.google_place_id || '',
        reviewUrl: profile?.review_url || '',
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/profile GET] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to load profile' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId } = await auth();
    if (!userId) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
    }

    const body = await req.json().catch(() => ({}));
    const rawName = typeof body.fullName === 'string'
      ? body.fullName
      : typeof body.full_name === 'string'
      ? body.full_name
      : typeof body.adminName === 'string'
      ? body.adminName
      : '';

    const cleanedName = rawName.trim().slice(0, 100);
    if (!cleanedName) {
      return NextResponse.json(
        { success: false, error: 'Please enter your name.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = getSupabaseAdmin();
    if (supabase) {
      const { data: existing } = await supabase
        .from('profiles')
        .select('id, clerk_user_id')
        .or(`clerk_user_id.eq.${userId},id.eq.${userId}`)
        .maybeSingle();

      if (existing?.id) {
        await supabase
          .from('profiles')
          .update({
            full_name: cleanedName,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existing.id);
      } else {
        await supabase
          .from('profiles')
          .upsert(
            {
              id: userId,
              clerk_user_id: userId,
              full_name: cleanedName,
              plan_status: 'none',
              trial_ends_at: null,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'id' }
          );
      }
    }

    // Best-effort sync to Clerk user firstName / lastName
    try {
      const parts = cleanedName.split(/\s+/);
      const firstName = parts[0] || cleanedName;
      const lastName = parts.slice(1).join(' ') || '';
      const client = await clerkClient();
      await client.users.updateUser(userId, { firstName, lastName });
    } catch (clerkErr) {
      console.warn('[API /api/profile POST] Clerk name sync skipped:', clerkErr);
    }

    try {
      revalidatePath('/dashboard');
      revalidatePath('/dashboard/settings');
    } catch {
      // ignore
    }

    return NextResponse.json(
      { success: true, fullName: cleanedName },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err: any) {
    console.error('[API /api/profile POST] error:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save admin name' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export const PATCH = POST;
