export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextResponse } from 'next/server';
import { requireAdminApi, ADMIN_NO_STORE_HEADERS } from '@/lib/admin-auth';
import { loadAdminDashboardData } from '@/lib/admin-data';

export async function GET() {
  const guard = await requireAdminApi();
  if (!guard.ok) return guard.response;

  try {
    const data = await loadAdminDashboardData();
    return NextResponse.json(
      {
        success: true,
        admin: {
          userId: guard.admin.userId,
          email: guard.admin.email,
          source: guard.admin.source,
        },
        ...data,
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
