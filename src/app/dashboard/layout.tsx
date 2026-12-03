export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import React from 'react';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { auth } from '@clerk/nextjs/server';
import { db } from '@/lib/db';
import { getOrCreateUserSession } from '@/lib/auth-sync';
import { getInitialServerBusiness } from '@/lib/server-business';
import DashboardClientLayout from '@/components/dashboard/DashboardClientLayout';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Strictly enforce Clerk authentication on the server; never render dashboard data when userId is null
  await auth.protect();
  const { userId } = await auth();
  if (!userId) {
    redirect('/sign-in');
  }

  const session = await getOrCreateUserSession();
  if (!session || !session.clerkUserId) {
    redirect('/sign-in');
  }

  const { clerkUserId, profile } = session;

  let business = null;

  if (clerkUserId) {
    const businesses = await db.business.findMany({
      where: {
        OR: [
          { clerkUserId: clerkUserId },
          { userId: profile?.id || clerkUserId },
          { userId: clerkUserId },
          { id: profile?.id || clerkUserId },
          { id: clerkUserId },
        ],
      },
      orderBy: { updatedAt: 'desc' },
    });

    const activeBusiness = businesses.find(b => b.negativeAlertPhone || b.aiTone || b.negativeAlertEmail) || businesses[0];

    if (activeBusiness) {
      business = activeBusiness;
    } else {
      // Check active business cookie fallback before creating, ensuring ownership
      const cookieStore = await cookies().catch(() => null);
      const activeId =
        cookieStore?.get('activeBusinessId')?.value ||
        cookieStore?.get('rp_active_business_id')?.value;
      if (activeId) {
        const cookieBiz = await db.business.findFirst({
          where: { id: activeId },
          orderBy: { updatedAt: 'desc' },
        });
        if (cookieBiz && (cookieBiz.userId === clerkUserId || cookieBiz.clerkUserId === clerkUserId || (profile?.id && cookieBiz.userId === profile.id))) {
          business = cookieBiz;
        }
      }

      if (!business) {
        // Only create if NO record exists at all for a brand new user
        business = await db.business.create({
          data: {
            id: clerkUserId,
            userId: profile?.id || clerkUserId,
            clerkUserId: clerkUserId,
            name: profile?.business_name || '',
            isGoogleConnected: false,
          },
        });
      }
    }
  }

  if (!business && clerkUserId) {
    business = await getInitialServerBusiness(clerkUserId);
  }

  console.log("[DASHBOARD_LOAD] Loaded business for user:", business?.id, business?.name);

  return (
    <DashboardClientLayout initialBusiness={business ? JSON.parse(JSON.stringify(business)) : null}>
      {children}
    </DashboardClientLayout>
  );
}
