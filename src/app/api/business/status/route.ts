export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { createClient } from '@supabase/supabase-js';
import { resolveReviewUrl } from '@/lib/google-places';
import { sanitizeAddress, sanitizePlaceId, sanitizeReviewUrl } from '@/lib/legacy-cleanup';
import { db } from '@/lib/db';
import { checkSubscriptionAccess } from '@/lib/subscription';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  'Pragma': 'no-cache',
  'Expires': '0',
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
    process.env.SUPABASE_ANON_KEY ||
    '';
  if (!supabaseUrl || !supabaseKey) return null;
  return createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function resolveBusinessStatus(userId: string) {
  // 1. Try finding business record in Prisma first
  const orConditions: any[] = [{ userId }, { clerkUserId: userId }];
  if (UUID_REGEX.test(userId)) {
    orConditions.push({ id: userId });
  }

  const prismaBusinesses = await db.business.findMany({
    where: {
      OR: orConditions,
    },
    orderBy: { updatedAt: 'desc' },
  }).catch(() => []);
  const prismaBiz: any = prismaBusinesses.find(b => b.negativeAlertPhone || b.aiTone || b.negativeAlertEmail) || prismaBusinesses[0] || null;

  const supabase = getSupabaseAdmin();
  let profile: any = null;
  let settings: any = null;

  if (supabase) {
    if (UUID_REGEX.test(userId)) {
      try {
        const { data: pById } = await supabase.from('profiles').select('*').eq('id', userId).maybeSingle();
        if (pById) profile = pById;
      } catch {}
    }

    if (!profile) {
      try {
        const { data: pByClerk } = await supabase.from('profiles').select('*').eq('clerk_user_id', userId).maybeSingle();
        if (pByClerk) profile = pByClerk;
      } catch {}
    }

    try {
      const { data: sByUserId } = await supabase.from('business_settings').select('*').eq('user_id', userId).maybeSingle();
      if (sByUserId) {
        settings = sByUserId;
      } else if (profile?.id) {
        const { data: sByProfId } = await supabase.from('business_settings').select('*').eq('user_id', profile.id).maybeSingle();
        if (sByProfId) settings = sByProfId;
      }
    } catch {}
  }

  const defaultReviewUrl = '';
  const placeId = profile?.google_place_id || settings?.place_id || prismaBiz?.placeId || '';
  const hasValidPlaceId = Boolean(placeId && !placeId.startsWith('demo_') && placeId.trim().length > 0);
  const directReviewUrl =
    profile?.review_url ||
    settings?.google_review_url ||
    (settings as any)?.review_url ||
    prismaBiz?.googleReviewUrl ||
    prismaBiz?.reviewUrl ||
    '';
  const effectiveReviewUrl = directReviewUrl ? (resolveReviewUrl(directReviewUrl) || directReviewUrl) : '';
  const hasDirectReviewUrl = Boolean(effectiveReviewUrl && effectiveReviewUrl.startsWith('http'));
  const hasPlaceId = hasValidPlaceId || hasDirectReviewUrl;

  const isGoogleConnected = Boolean(
    hasValidPlaceId ||
    hasDirectReviewUrl ||
    profile?.google_connected ||
    settings?.google_connected ||
    profile?.google_access_token ||
    profile?.google_refresh_token ||
    settings?.google_access_token ||
    settings?.google_refresh_token
  );
  const isPendingPlaceId = false;

  const outboundPhone = process.env.TWILIO_PHONE_NUMBER || process.env.NEXT_PUBLIC_TWILIO_PHONE_NUMBER || '';
  const isPlaceholderPhone = (p?: string | null) => {
    if (!p) return true;
    const clean = p.replace(/\D/g, '');
    return clean.includes('555') || p.includes('123 Main') || p === '(585) 360-2026' || p === '(585) 203-1280';
  };
  const rawPhone =
    prismaBiz?.phone ||
    profile?.phone ||
    profile?.notification_phone ||
    profile?.notify_negative_phone ||
    settings?.notification_phone ||
    settings?.notify_negative_phone ||
    settings?.phone ||
    '';
  const activePhone = (!rawPhone || isPlaceholderPhone(rawPhone))
    ? outboundPhone
    : rawPhone;

  const businessName = profile?.business_name || settings?.business_name || prismaBiz?.name || '';
  const cleanAddress = sanitizeAddress(profile?.formatted_address || (settings as any)?.formatted_address || prismaBiz?.address);
  const cleanPlaceId = sanitizePlaceId(hasValidPlaceId ? placeId : (prismaBiz?.placeId || ''));
  const cleanReviewUrl = sanitizeReviewUrl(effectiveReviewUrl);

  const rawReviewCount = Number(profile?.google_review_count ?? (settings as any)?.google_review_count ?? prismaBiz?.reviewCount) || 0;
  const reviewCount = (rawReviewCount === 284 || rawReviewCount === 128 || rawReviewCount === 48) ? 0 : rawReviewCount;
  const rawRating = Number(profile?.google_rating ?? (settings as any)?.google_rating ?? prismaBiz?.rating) || 0;
  const rating = (reviewCount === 0 || (rawRating === 4.9 && reviewCount === 0)) ? 0 : rawRating;

  const negativeAlertEmail = prismaBiz?.negativeAlertEmail || settings?.negative_alert_email || profile?.negative_alert_email || '';
  const negativeAlertPhone = prismaBiz?.negativeAlertPhone || settings?.negative_alert_phone || profile?.negative_alert_phone || '';
  const positiveAlertEmail = prismaBiz?.positiveAlertEmail || settings?.positive_alert_email || profile?.positive_alert_email || '';
  const positiveAlertPhone = prismaBiz?.positiveAlertPhone || settings?.positive_alert_phone || profile?.positive_alert_phone || '';

  const business = {
    ...(prismaBiz || {}),
    id: prismaBiz?.id || profile?.id || userId,
    businessId: prismaBiz?.id || profile?.id || userId,
    name: businessName,
    category: prismaBiz?.category || profile?.business_category || '',
    address: cleanAddress,
    phone: activePhone || outboundPhone || '',
    smsSenderNumber: activePhone || outboundPhone || '',
    emailSender: profile?.notification_email || profile?.email || settings?.notification_email || '',
    placeId: cleanPlaceId,
    reviewUrl: cleanReviewUrl,
    googleReviewUrl: cleanReviewUrl,
    reviewLink: cleanReviewUrl,
    rating,
    reviewCount,
    isGoogleConnected,
    google_connected: isGoogleConnected,
    isConnected: Boolean(isGoogleConnected || cleanReviewUrl || cleanPlaceId),
    isPendingPlaceId: false,
    negativeAlertEmail,
    negativeAlertPhone,
    positiveAlertEmail,
    positiveAlertPhone,
    negativeAlertsEnabled: prismaBiz?.negativeAlertsEnabled ?? true,
    negativeEmailAlertEnabled: prismaBiz?.negativeEmailAlertEnabled ?? true,
    negativeSmsAlertEnabled: prismaBiz?.negativeSmsAlertEnabled ?? false,
    positiveAlertsEnabled: prismaBiz?.positiveAlertsEnabled ?? true,
    positiveEmailAlertEnabled: prismaBiz?.positiveEmailAlertEnabled ?? true,
    positiveSmsAlertEnabled: prismaBiz?.positiveSmsAlertEnabled ?? false,
    brandVoice: prismaBiz?.brandVoice ?? 'friendly_professional',
    smsTemplate: prismaBiz?.smsTemplate ?? null,
    autoPublish5Star: prismaBiz?.autoPublish5Star ?? false,
  };

  const subCheck = await checkSubscriptionAccess(profile?.id || userId, {
    userEmail: profile?.email || prismaBiz?.email || '',
    supabaseClient: supabase,
  });
  const livePlanStatus = subCheck.status || 'no_subscription';

  if (supabase && profile?.id && profile.plan_status !== livePlanStatus) {
    const isProfileCurrentlyActive =
      Boolean(profile.stripe_subscription_id) && ['active', 'trialing', 'pro'].includes(profile.plan_status);
    if (!isProfileCurrentlyActive || subCheck.hasActiveAccess) {
      try {
        await supabase.from('profiles').update({ plan_status: livePlanStatus }).eq('id', profile.id);
      } catch {}
    }
  }

  const sanitizedProfile = profile ? {
    ...profile,
    formatted_address: cleanAddress,
    google_place_id: cleanPlaceId,
    review_url: cleanReviewUrl,
    google_connected: isGoogleConnected,
    plan_status: livePlanStatus,
  } : null;

  return {
    success: true,
    isGoogleConnected,
    google_connected: isGoogleConnected,
    planStatus: livePlanStatus,
    subscription: subCheck,
    hasActiveSubscription: subCheck.hasActiveAccess,
    hasPlaceId: Boolean(cleanPlaceId || cleanReviewUrl),
    isPendingPlaceId,
    businessName,
    placeId: cleanPlaceId,
    formattedAddress: cleanAddress,
    reviewUrl: cleanReviewUrl,
    googleReviewUrl: cleanReviewUrl,
    reviewLink: cleanReviewUrl,
    phone: activePhone || outboundPhone || '',
    outboundPhone: outboundPhone,
    outboundPhoneNumber: outboundPhone,
    twilioPhoneNumber: outboundPhone,
    rating,
    reviewCount,
    negativeAlertEmail,
    negativeAlertPhone,
    positiveAlertEmail,
    positiveAlertPhone,
    business,
    profile: sanitizedProfile,
    settings,
  };
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const clerkAuth = await auth().catch(() => null);
    const userId = clerkAuth?.userId || searchParams.get('userId') || searchParams.get('id') || searchParams.get('user_id');

    if (!userId || userId.startsWith('usr_mock')) {
      return NextResponse.json({
        success: false,
        isGoogleConnected: false,
        google_connected: false,
        error: 'User ID required or unauthenticated',
      }, { status: 401, headers: NO_CACHE_HEADERS });
    }

    const data = await resolveBusinessStatus(userId);
    return NextResponse.json(data, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[Business Status GET Error]:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to fetch business status' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const clerkAuth = await auth().catch(() => null);
    const userId = clerkAuth?.userId || body.userId || body.user_id || body.id;

    if (!userId || userId.startsWith('usr_mock')) {
      return NextResponse.json({ success: false, isGoogleConnected: false, error: 'User ID required' }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    const data = await resolveBusinessStatus(userId);
    return NextResponse.json(data, { headers: NO_CACHE_HEADERS });
  } catch (err: any) {
    console.error('[Business Status POST Error]:', err);
    return NextResponse.json({ success: false, error: err?.message || 'Failed to check status' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}
