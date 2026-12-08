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

  const { clerkUserId, profile, settings } = session;

  let business: any = null;

  if (clerkUserId) {
    business = await getInitialServerBusiness(clerkUserId);
  }

  // Always prefer authoritative Supabase profile & business_settings GBP fields on initial server hydration
  const authoritativePlaceId = profile?.google_place_id || settings?.place_id || business?.placeId || '';
  const authoritativeReviewUrl = profile?.review_url || settings?.google_review_url || business?.googleReviewUrl || business?.reviewUrl || '';
  const authoritativeName = profile?.business_name || settings?.business_name || business?.name || '';
  const authoritativeAddress = profile?.formatted_address || settings?.formatted_address || business?.address || '';
  const authoritativeRating = Number(profile?.google_rating ?? settings?.google_rating ?? business?.rating) || 0;
  const authoritativeReviewCount = Number(profile?.google_review_count ?? settings?.google_review_count ?? business?.reviewCount) || 0;
  const hasLinkedLocation = Boolean(
    (authoritativePlaceId && !authoritativePlaceId.startsWith('demo_')) ||
    (authoritativeReviewUrl && authoritativeReviewUrl.startsWith('http'))
  );
  const hasGoogleOAuth = Boolean(
    profile?.google_connected ||
    business?.isGoogleConnected
  );

  const hydratedBusiness = {
    ...(business || {}),
    id: business?.id || profile?.id || clerkUserId,
    userId: profile?.id || clerkUserId,
    clerkUserId,
    name: authoritativeName,
    address: authoritativeAddress,
    placeId: authoritativePlaceId,
    googleReviewUrl: authoritativeReviewUrl,
    reviewUrl: authoritativeReviewUrl,
    rating: authoritativeRating,
    reviewCount: authoritativeReviewCount,
    hasGoogleOAuth,
    isGoogleConnected: hasLinkedLocation,
    google_connected: hasLinkedLocation,
    isConnected: hasLinkedLocation,
  };

  console.log("[DASHBOARD_LOAD] Loaded business for user:", hydratedBusiness?.id, hydratedBusiness?.name);

  return (
    <DashboardClientLayout initialBusiness={JSON.parse(JSON.stringify(hydratedBusiness))}>
      {children}
    </DashboardClientLayout>
  );
}
