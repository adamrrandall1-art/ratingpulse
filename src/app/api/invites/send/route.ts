import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { db } from '@/lib/db';
import { sendTwilioSms, twilioPhoneNumber, formatE164, appendComplianceFooter } from '@/lib/twilio';
import { checkQuietHours } from '@/lib/compliance/quietHours';
import { createClient } from '@supabase/supabase-js';
import { resolveReviewUrl } from '@/lib/google-places';
import { isLegacyTestReviewUrl } from '@/lib/legacy-cleanup';

import { checkSubscriptionAccess } from '@/lib/subscription';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toE164(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (digits.length > 7) return `+${digits}`;
  return null;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawTo =
      body.toPhone ||
      body.phone ||
      body.recipientPhone ||
      body.to ||
      body.phoneNumber ||
      body.customerPhone ||
      body.recipient ||
      body.customer_phone ||
      body.phone_number ||
      body.mobile;

    if (!rawTo || typeof rawTo !== 'string' || !rawTo.trim()) {
      return NextResponse.json(
        { success: false, error: 'Recipient phone number is required.' },
        { status: 400 }
      );
    }

    const formattedTo = toE164(rawTo.trim()) || formatE164(rawTo.trim());
    if (!formattedTo || formattedTo.length < 10) {
      return NextResponse.json(
        { success: false, error: 'Invalid phone number format.' },
        { status: 400 }
      );
    }

    // TCPA Quiet Hours Compliance Check (8:00 AM - 9:00 PM local time)
    const timeZone = body.timeZone || body.timezone || 'America/New_York';
    const { isWithinAllowedWindow, currentHour } = checkQuietHours(timeZone);
    if (!isWithinAllowedWindow) {
      console.warn(`[SMS Invites] TCPA Quiet Hours: Blocked message at local hour ${currentHour}:00 in ${timeZone}`);
      return NextResponse.json(
        {
          success: false,
          error: `SMS delivery is restricted during TCPA quiet hours (current local hour: ${currentHour}:00). Allowed delivery window is 8:00 AM – 9:00 PM local time.`,
          quietHoursBlocked: true,
          currentHour,
        },
        { status: 403 }
      );
    }

    const isDemoMode   = Boolean(body.isDemoMode ?? body.isSimulationMode ?? body.demoMode ?? false);
    const customerName = (body.customerName as string) || (body.name as string) || 'Valued Customer';
    const rawBusinessName = String(
      (body.businessName as string) || ((body.business as any)?.name as string) || ''
    ).trim();
    const isPlaceholderBiz =
      !rawBusinessName || rawBusinessName.toLowerCase() === 'no business connected';
    const businessName = isDemoMode
      ? "RatingPulse"
      : (isPlaceholderBiz ? 'our business' : rawBusinessName);
    const placeId      = isDemoMode
      ? 'ChIJawEUC_oN04kRB70LP1wHuPg'
      : ((body.placeId as string) || (body.google_place_id as string) || '');
    const userId       = (body.userId       as string) || '';
    const appUrl       = process.env.NEXT_PUBLIC_APP_URL || 'https://ratingpulse.co';
    const serviceType  = (body.serviceType  as string) || 'General Service';

    // 1. Resolve authenticated user & verify subscription / trial access before dispatching SMS
    const authData = await auth().catch(() => null);
    const clerkUserId = authData?.userId || (userId as string) || null;
    if (!clerkUserId && !isDemoMode) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    // Resolve Supabase profile and business
    const profile = clerkUserId
      ? await db.profile.findFirst({
          where: {
            OR: [
              { clerkUserId },
              ...(UUID_REGEX.test(clerkUserId) ? [{ id: clerkUserId }] : []),
            ],
          },
        }).catch(() => null)
      : null;

    // Subscription & 14-day free trial gating
    const subCheck = await checkSubscriptionAccess(profile?.id || clerkUserId, {
      isDemoMode,
      userEmail: profile?.notification_email || profile?.email,
    });

    if (!subCheck.hasActiveAccess) {
      return NextResponse.json(
        {
          success: false,
          error: 'Active subscription or 14-day free trial required to send invites.',
          requiresSubscription: true,
          status: subCheck.status,
        },
        { status: 403 }
      );
    }

    // Active Google review link for 4-5 star redirect in the funnel
    const activeGoogleReviewUrl =
      resolveReviewUrl(body.googleReviewUrl as string) ||
      resolveReviewUrl(body.business?.googleReviewUrl as string) ||
      resolveReviewUrl(body.business?.reviewUrl as string) ||
      resolveReviewUrl(body.reviewUrl as string) ||
      resolveReviewUrl(body.reviewLink as string) ||
      resolveReviewUrl(placeId) ||
      resolveReviewUrl(profile?.review_url) ||
      resolveReviewUrl(profile?.google_place_id) ||
      '';

    const hasConfiguredReviewUrl = Boolean(
      isDemoMode ||
      (activeGoogleReviewUrl && activeGoogleReviewUrl.startsWith('http') && !isLegacyTestReviewUrl(activeGoogleReviewUrl))
    );

    if (!hasConfiguredReviewUrl) {
      return NextResponse.json(
        {
          success: false,
          error: 'Please connect your business or configure a Google Review URL before sending review invites.',
          requiresBusiness: true,
        },
        { status: 400 }
      );
    }

    // 2. Generate unique invite token / ID
    const inviteToken = crypto.randomUUID();
    const funnelUrl = `${appUrl}/r/${inviteToken}`;

    // 3. Set destination link in SMS text body to RatingPulse review funnel
    let rawMessage: string;
    if (body.message && typeof body.message === 'string') {
      let customMsg = body.message;
      if (/\{\{review_link\}\}|\{review_link\}|\[review_link\]/i.test(customMsg)) {
        customMsg = customMsg.replace(/\{\{review_link\}\}|\{review_link\}|\[review_link\]/gi, funnelUrl);
      } else if (activeGoogleReviewUrl && customMsg.includes(activeGoogleReviewUrl)) {
        customMsg = customMsg.replace(activeGoogleReviewUrl, funnelUrl);
      } else if (!customMsg.includes('/r/')) {
        customMsg = `${customMsg.trim()} ${funnelUrl}`;
      }
      rawMessage = customMsg;
    } else {
      rawMessage = `Hi ${customerName}, thanks for visiting ${businessName}! Could you take 30 seconds to leave us a quick review on Google? ${funnelUrl}`;
    }

    const messageBody = appendComplianceFooter(rawMessage);

    const result = await sendTwilioSms(formattedTo, messageBody);

    if (!result.success) {
      return NextResponse.json(
        {
          success: false,
          error: result.error || 'Failed to dispatch SMS through carrier.',
        },
        { status: 500 }
      );
    }

    const business = await db.business.findFirst({
      where: {
        OR: [
          { userId: profile?.id },
          { clerkUserId },
        ],
      },
    }).catch(() => null) || await db.businessSettings.findFirst({
      where: {
        OR: [
          { userId: profile?.id },
        ],
      },
    }).catch(() => null);

    // Create the review_invites record
    const newInvite = await db.reviewInvite.create({
      data: {
        id: inviteToken,
        token: inviteToken,
        userId: profile?.id,
        businessId: business?.id,
        customerName: (body.recipientName as string) || (body.customerName as string) || customerName || 'Customer',
        phone: formattedTo,
        customerPhone: formattedTo,
        channel: 'sms',
        status: 'sent',
        sentAt: new Date(),
        createdAt: new Date(),
        placeId: placeId || null,
        businessName: businessName,
        reviewLink: funnelUrl,
        serviceType: serviceType,
      },
    });

    return NextResponse.json(
      {
        success: true,
        invite: newInvite,
        messageId: result.messageId,
        status: result.status,
        from: twilioPhoneNumber,
        to: formattedTo,
        simulated: result.simulated,
      },
      { status: 200 }
    );
  } catch (error: any) {
    console.error('API invites send error:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal server error while sending SMS invite' },
      { status: 500 }
    );
  }
}
