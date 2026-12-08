import { auth, currentUser } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const ADMIN_NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

export interface AdminCheckResult {
  isAdmin: boolean;
  userId: string | null;
  email: string | null;
  role: 'admin' | 'user';
  source: 'clerk_metadata' | 'supabase_role' | 'supabase_plan_status' | 'none';
}

export function getAdminSupabaseClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ADMIN_KEY ||
    process.env.SERVICE_ROLE_KEY ||
    '';

  if (!supabaseUrl || !supabaseKey) return null;
  return createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/**
 * Server-only authoritative admin role check.
 * Verifies BOTH Clerk user metadata (publicMetadata / privateMetadata / sessionClaims)
 * AND Supabase `profiles` (`role = 'admin'` or `plan_status = 'admin'`) using the service role key.
 * Always fails closed (`isAdmin: false`) for unauthenticated users or lookup errors.
 */
export async function checkIsAdmin(): Promise<AdminCheckResult> {
  try {
    const { userId, sessionClaims } = await auth();
    if (!userId) {
      return { isAdmin: false, userId: null, email: null, role: 'user', source: 'none' };
    }

    // 1. Check Clerk session claims metadata if present
    const claimsMeta = (sessionClaims as any)?.metadata || (sessionClaims as any)?.publicMetadata || {};
    if (String(claimsMeta?.role || '').toLowerCase() === 'admin') {
      const user = await currentUser().catch(() => null);
      return {
        isAdmin: true,
        userId,
        email: user?.primaryEmailAddress?.emailAddress || null,
        role: 'admin',
        source: 'clerk_metadata',
      };
    }

    // 2. Check live Clerk user publicMetadata & privateMetadata
    const user = await currentUser().catch(() => null);
    const email = user?.primaryEmailAddress?.emailAddress || null;
    const publicRole = String((user?.publicMetadata as any)?.role || '').toLowerCase();
    const privateRole = String((user?.privateMetadata as any)?.role || '').toLowerCase();

    if (publicRole === 'admin' || privateRole === 'admin') {
      return {
        isAdmin: true,
        userId,
        email,
        role: 'admin',
        source: 'clerk_metadata',
      };
    }

    // 3. Check authoritative Supabase `profiles` table via service role key
    const supabase = getAdminSupabaseClient();
    if (supabase) {
      let profile: any = null;

      if (UUID_REGEX.test(userId)) {
        const { data } = await supabase
          .from('profiles')
          .select('id, clerk_user_id, email, role, plan_status')
          .eq('id', userId)
          .maybeSingle();
        if (data) profile = data;
      }

      if (!profile) {
        const { data } = await supabase
          .from('profiles')
          .select('id, clerk_user_id, email, role, plan_status')
          .eq('clerk_user_id', userId)
          .maybeSingle();
        if (data) profile = data;
      }

      if (profile) {
        const dbRole = String(profile.role || '').toLowerCase().trim();
        const dbPlanStatus = String(profile.plan_status || '').toLowerCase().trim();

        if (dbRole === 'admin') {
          return {
            isAdmin: true,
            userId,
            email: email || profile.email || null,
            role: 'admin',
            source: 'supabase_role',
          };
        }

        if (dbPlanStatus === 'admin') {
          return {
            isAdmin: true,
            userId,
            email: email || profile.email || null,
            role: 'admin',
            source: 'supabase_plan_status',
          };
        }
      }
    }

    return { isAdmin: false, userId, email, role: 'user', source: 'none' };
  } catch (err) {
    console.error('[admin-auth] checkIsAdmin error (failing closed):', err);
    return { isAdmin: false, userId: null, email: null, role: 'user', source: 'none' };
  }
}

/**
 * Guard for Next.js API route handlers under /api/admin/*.
 * Returns 401 when unauthenticated and 403 when authenticated as a non-admin user.
 */
export async function requireAdminApi(): Promise<
  | { ok: true; admin: AdminCheckResult }
  | { ok: false; response: NextResponse }
> {
  const result = await checkIsAdmin();
  if (!result.userId) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401, headers: ADMIN_NO_STORE_HEADERS }
      ),
    };
  }
  if (!result.isAdmin) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: 'Forbidden: Admin access required' },
        { status: 403, headers: ADMIN_NO_STORE_HEADERS }
      ),
    };
  }
  return { ok: true, admin: result };
}

/**
 * Guard for Server Component pages/layouts under /admin/*.
 * Redirects unauthenticated users to /sign-in and non-admin users to /dashboard.
 */
export async function requireAdminPage(): Promise<AdminCheckResult> {
  const result = await checkIsAdmin();
  if (!result.userId) {
    redirect('/sign-in');
  }
  if (!result.isAdmin) {
    redirect('/dashboard');
  }
  return result;
}
