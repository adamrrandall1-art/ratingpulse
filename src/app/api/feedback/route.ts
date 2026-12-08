export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextRequest, NextResponse } from 'next/server';
import { auth, currentUser } from '@clerk/nextjs/server';
import { createClient } from '@supabase/supabase-js';
import { sendFeedbackAlert } from '@/lib/resend';
import { sendTwilioSms, formatE164 } from '@/lib/twilio';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
};

function getAdminClient() {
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

/**
 * Safely resolve a profile row from either a Supabase UUID or a Clerk user_... ID
 * without ever passing a non-UUID string to a UUID column filter.
 */
async function findProfileByAnyId(supabaseAdmin: any, rawId: string) {
  const id = (rawId || '').trim();
  if (!id) return null;

  if (UUID_REGEX.test(id)) {
    const { data } = await supabaseAdmin
      .from('profiles')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (data) return data;
  }

  const { data: byClerk } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('clerk_user_id', id)
    .maybeSingle();
  if (byClerk) return byClerk;

  return null;
}

export async function POST(req: NextRequest) {
  let dbSaved = false;
  let emailSent = false;
  let smsSent = false;
  let dbErrorDetails: string | null = null;

  try {
    const body = await req.json().catch(() => ({}));
    const {
      customer_name,
      customerName,
      customer_email,
      customerEmail,
      customer_phone,
      customerPhone,
      rating,
      stars,
      rating_received,
      feedback_text,
      feedbackText,
      comment,
      user_id,
      userId,
      business_id,
      businessId,
      invite_id,
      inviteId,
      token,
      id,
      business_name,
      businessName,
      ownerEmail,
      businessOwnerEmail,
      ownerPhone,
      notificationPhone,
      notification_phone,
      phone,
    } = body;

    // 1. Star Rating Parsing & Numeric Coercion (if <= 3 or absent, treat as negative)
    const rawRating = rating ?? stars ?? rating_received ?? body.effectiveRating;
    const numericRating =
      rawRating !== undefined && rawRating !== null && rawRating !== '' ? Number(rawRating) : null;
    const isNegative = numericRating === null || isNaN(numericRating) || numericRating <= 3;
    const effectiveRating = numericRating !== null && !isNaN(numericRating) ? numericRating : 3;

    const effectiveText = String(feedback_text || feedbackText || comment || '').trim();
    const effectiveName = String(customer_name || customerName || 'Anonymous Customer').trim();
    const effectiveEmail =
      customer_email || customerEmail || (customerPhone?.includes('@') ? customerPhone : null);
    const effectiveCustomerPhone = customer_phone || customerPhone || null;

    // 2. Initialize Supabase Admin Client using SUPABASE_SERVICE_ROLE_KEY to bypass RLS
    const supabaseAdmin = getAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json(
        { success: false, error: 'Database client not configured' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    // 3. Trace User / Owner ID from invite_id, token, business_id, user_id, or owner email
    const targetInviteId = String(invite_id || inviteId || token || id || '').trim();
    const targetBusinessId = String(business_id || businessId || '').trim();
    const rawUserId = String(user_id || userId || '').trim();

    let resolvedProfile: any = null;
    let resolvedUserId: string | null = null;
    let inviteBusinessName: string | null = null;
    let matchedInviteRowId: string | null = null;

    // 3a. Lookup via review_invites table if invite ID/token is present
    if (targetInviteId) {
      try {
        let inviteData: any = null;
        if (UUID_REGEX.test(targetInviteId)) {
          const { data } = await supabaseAdmin
            .from('review_invites')
            .select('id, user_id, business_id, business_name, customer_name, customer_phone')
            .eq('id', targetInviteId)
            .maybeSingle();
          inviteData = data;
        }
        if (!inviteData) {
          const { data } = await supabaseAdmin
            .from('review_invites')
            .select('id, user_id, business_id, business_name, customer_name, customer_phone')
            .eq('token', targetInviteId)
            .maybeSingle();
          inviteData = data;
        }

        if (inviteData) {
          matchedInviteRowId = inviteData.id || null;
          if (inviteData.business_name) {
            inviteBusinessName = inviteData.business_name;
          }
          const invOwnerCandidate = inviteData.user_id || inviteData.business_id || '';
          if (invOwnerCandidate) {
            resolvedProfile = await findProfileByAnyId(supabaseAdmin, String(invOwnerCandidate));
            resolvedUserId = resolvedProfile?.id || (UUID_REGEX.test(String(invOwnerCandidate)) ? String(invOwnerCandidate) : null);
          }

          // Update invite record using its actual database row ID (works for both UUID id & non-UUID token)
          if (matchedInviteRowId) {
            const nowIso = new Date().toISOString();
            const inviteUpdate = {
              rating_received: effectiveRating,
              feedback_text: effectiveText,
              status: 'feedback_submitted',
              resolution_status: 'needs_follow_up',
              review_received_at: nowIso,
              updated_at: nowIso,
            };
            const { error: invUpdErr } = await supabaseAdmin
              .from('review_invites')
              .update(inviteUpdate)
              .eq('id', matchedInviteRowId);

            if (invUpdErr) {
              console.warn('[Feedback Flow]: review_invites update warning:', invUpdErr.message);
            } else {
              dbSaved = true;
            }
          }
        }
      } catch (invEx: any) {
        console.warn('[Feedback Flow]: Exception querying review_invites:', invEx?.message);
      }
    }

    // 3b. Lookup via rawUserId (supports BOTH Supabase UUID and Clerk user_... ID)
    if (!resolvedProfile && rawUserId) {
      resolvedProfile = await findProfileByAnyId(supabaseAdmin, rawUserId);
      if (resolvedProfile?.id) {
        resolvedUserId = resolvedProfile.id;
      } else if (UUID_REGEX.test(rawUserId)) {
        resolvedUserId = rawUserId;
      }
    }

    // 3c. Lookup via targetBusinessId (supports UUID, Clerk ID, or business_settings.id)
    if (!resolvedProfile && targetBusinessId) {
      resolvedProfile = await findProfileByAnyId(supabaseAdmin, targetBusinessId);
      if (resolvedProfile?.id) {
        resolvedUserId = resolvedProfile.id;
      } else {
        try {
          const { data: bsRow } = await supabaseAdmin
            .from('business_settings')
            .select('user_id')
            .eq('id', targetBusinessId)
            .maybeSingle();
          if (bsRow?.user_id) {
            resolvedProfile = await findProfileByAnyId(supabaseAdmin, String(bsRow.user_id));
            resolvedUserId = resolvedProfile?.id || (UUID_REGEX.test(String(bsRow.user_id)) ? String(bsRow.user_id) : null);
          }
        } catch {
          // ignore if targetBusinessId is not a business_settings.id
        }
        if (!resolvedUserId && UUID_REGEX.test(targetBusinessId)) {
          resolvedUserId = targetBusinessId;
        }
      }
    }

    // 3d. Lookup by owner email if provided
    let effectiveOwnerEmail =
      ownerEmail ||
      businessOwnerEmail ||
      process.env.ADMIN_ALERT_EMAIL ||
      '';

    if (!resolvedProfile && effectiveOwnerEmail && !effectiveOwnerEmail.includes('ratingpulse.co')) {
      try {
        const { data: profByEmail } = await supabaseAdmin
          .from('profiles')
          .select('*')
          .or(`email.eq.${effectiveOwnerEmail},notification_email.eq.${effectiveOwnerEmail}`)
          .maybeSingle();

        if (profByEmail?.id) {
          resolvedProfile = profByEmail;
          resolvedUserId = profByEmail.id;
        }
      } catch (emailEx: any) {
        console.warn('[Feedback Flow]: Email lookup exception:', emailEx?.message);
      }
    }

    // 4. Load business_settings for the resolved owner
    let profile: any = resolvedProfile;
    let settings: any = null;

    if (resolvedUserId) {
      try {
        if (!profile && UUID_REGEX.test(resolvedUserId)) {
          const { data: profData } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('id', resolvedUserId)
            .maybeSingle();
          profile = profData;
        }

        const settingsKeys = [resolvedUserId, profile?.clerk_user_id].filter(Boolean);
        for (const key of settingsKeys) {
          const { data: settData } = await supabaseAdmin
            .from('business_settings')
            .select('*')
            .eq('user_id', key)
            .maybeSingle();
          if (settData) {
            settings = settData;
            break;
          }
        }
      } catch (loadErr: any) {
        console.warn('[Feedback Flow]: Error querying user settings:', loadErr?.message);
      }
    }

    // 5. Fallback only if no owner could be resolved at all
    if (!profile && !resolvedUserId) {
      try {
        const { data: firstProfile } = await supabaseAdmin
          .from('profiles')
          .select('*')
          .limit(1)
          .maybeSingle();

        if (firstProfile) {
          profile = firstProfile;
          resolvedUserId = firstProfile.id;
          const { data: firstSettings } = await supabaseAdmin
            .from('business_settings')
            .select('*')
            .eq('user_id', firstProfile.id)
            .maybeSingle();
          settings = firstSettings;
        }
      } catch (firstErr: any) {
        console.warn('[Feedback Flow]: Could not fetch fallback profile:', firstErr?.message);
      }
    }

    // 6. Resolve Destination Phone & Email with Hierarchy
    const destinationPhone =
      settings?.notify_negative_phone ||
      settings?.notification_phone ||
      profile?.notify_negative_phone ||
      profile?.notification_phone ||
      profile?.phone ||
      notification_phone ||
      notificationPhone ||
      ownerPhone ||
      phone ||
      '';

    if (settings?.notification_email || profile?.notification_email || profile?.email) {
      const candidateEmail = settings?.notification_email || profile?.notification_email || profile?.email;
      if (candidateEmail && !candidateEmail.includes('ratingpulse.co')) {
        effectiveOwnerEmail = candidateEmail;
      }
    }

    let isNegativeAlertEnabled = true;
    let isNegativeSmsEnabled = true;
    let isNegativeEmailEnabled = true;

    if (
      settings?.notify_negative_enabled === false ||
      (settings?.notify_negative_enabled === undefined && profile?.notify_negative_enabled === false)
    ) {
      isNegativeAlertEnabled = false;
    }
    if (
      settings?.notify_negative_sms === false ||
      (settings?.notify_negative_sms === undefined &&
        profile?.notify_negative_sms === false &&
        profile?.sms_alerts_enabled === false)
    ) {
      isNegativeSmsEnabled = false;
    }
    if (
      settings?.notify_negative_email === false ||
      (settings?.notify_negative_email === undefined && profile?.notify_negative_email === false)
    ) {
      isNegativeEmailEnabled = false;
    }

    // 7. Insert Feedback Row using Admin Client with schema-resilient fallbacks
    let insertedData: any[] | null = null;
    const nowIso = new Date().toISOString();
    const ownerUuid = resolvedUserId && UUID_REGEX.test(resolvedUserId) ? resolvedUserId : null;

    const fullPayload: Record<string, any> = {
      customer_name: effectiveName,
      customer_email: effectiveEmail,
      customer_phone: effectiveCustomerPhone,
      rating: effectiveRating,
      feedback_text: effectiveText,
      status: 'unresolved',
      user_id: ownerUuid,
      business_id: ownerUuid,
      created_at: nowIso,
    };

    try {
      const { data, error } = await supabaseAdmin
        .from('feedback')
        .insert([fullPayload])
        .select();

      if (!error && data) {
        insertedData = data;
        dbSaved = true;
      } else {
        console.warn('[Feedback Flow]: Full feedback insert failed, retrying minimal schema:', error?.message);
        // Retry without optional columns (customer_phone / business_id) in case table schema omits them
        const minimalPayload: Record<string, any> = {
          customer_name: effectiveName,
          customer_email: effectiveEmail,
          rating: effectiveRating,
          feedback_text: effectiveText,
          status: 'unresolved',
          user_id: ownerUuid,
          created_at: nowIso,
        };
        const { data: minData, error: minErr } = await supabaseAdmin
          .from('feedback')
          .insert([minimalPayload])
          .select();

        if (!minErr && minData) {
          insertedData = minData;
          dbSaved = true;
        } else {
          dbErrorDetails = minErr?.message || error?.message || 'Feedback insert failed';
          console.error('[Feedback Flow Error]: Minimal feedback insert also failed:', dbErrorDetails);

          // Final fallback: if feedback table is a view over review_invites or missing, persist into review_invites
          if (!matchedInviteRowId && ownerUuid) {
            const { data: invFallback, error: invFbErr } = await supabaseAdmin
              .from('review_invites')
              .insert([
                {
                  user_id: ownerUuid,
                  customer_name: effectiveName,
                  customer_phone: effectiveCustomerPhone || effectiveEmail || '',
                  rating_received: effectiveRating,
                  feedback_text: effectiveText,
                  status: 'feedback_submitted',
                  resolution_status: 'needs_follow_up',
                  review_received_at: nowIso,
                  created_at: nowIso,
                  updated_at: nowIso,
                },
              ])
              .select();

            if (!invFbErr && invFallback) {
              insertedData = invFallback;
              dbSaved = true;
              dbErrorDetails = null;
            }
          }
        }
      }
    } catch (insertEx: any) {
      console.error('[Feedback Flow Error]: Database insert exception:', insertEx);
      dbErrorDetails = insertEx?.message || 'Database insert exception';
    }

    // Resolve dynamic business name
    const resolvedBusinessName =
      business_name && business_name !== 'RatingPulse Business'
        ? business_name
        : businessName && businessName !== 'RatingPulse Business'
          ? businessName
          : inviteBusinessName || profile?.business_name || 'your business';

    const feedbackRecordId = insertedData?.[0]?.id || matchedInviteRowId || targetInviteId || '';
    const feedbackDirectLink = `https://ratingpulse.co/dashboard/reviews?tab=private${
      feedbackRecordId ? `&id=${feedbackRecordId}` : ''
    }`;

    // 8. Dispatch Email Alert
    if (isNegative && isNegativeAlertEnabled && isNegativeEmailEnabled && effectiveOwnerEmail) {
      try {
        const emailResult = await sendFeedbackAlert({
          businessOwnerEmail: effectiveOwnerEmail,
          customerName: effectiveName,
          customerEmail: effectiveEmail || 'Not provided',
          customerPhone: effectiveCustomerPhone || 'Not provided',
          rating: effectiveRating,
          feedbackText: effectiveText,
          businessName: resolvedBusinessName,
          feedbackId: feedbackRecordId,
        });
        emailSent = emailResult?.success ?? false;
      } catch (mailErr: any) {
        console.error('[Feedback Flow Error]: Email alert dispatch exception:', mailErr);
      }
    }

    // 9. Dispatch SMS Alert (E.164)
    if (isNegative && isNegativeAlertEnabled && isNegativeSmsEnabled && destinationPhone) {
      try {
        const sanitizedPhone = formatE164(destinationPhone);
        if (sanitizedPhone) {
          const bizTitle = resolvedBusinessName || 'your business';
          const commentText = effectiveText
            ? effectiveText.length > 120
              ? `${effectiveText.slice(0, 120)}...`
              : effectiveText
            : 'No comment left';
          const smsText = `⚠️ RatingPulse Alert: ${effectiveName} left a ${effectiveRating}★ review for ${bizTitle}:\n"${commentText}"\n\nView & reply:\n${feedbackDirectLink}\n\nReply STOP to unsubscribe.`;
          const smsResult = await sendTwilioSms(sanitizedPhone, smsText);
          smsSent = smsResult.success;
        }
      } catch (smsErr: any) {
        console.error('[Feedback Flow Error]: SMS alert dispatch exception:', smsErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        data: insertedData,
        feedbackId: feedbackRecordId,
        dbSaved,
        emailSent,
        smsSent,
        ...(dbErrorDetails ? { dbWarning: dbErrorDetails } : {}),
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err: any) {
    console.error('[Feedback Flow Error]: Critical route error:', err);
    return NextResponse.json(
      { success: false, error: err.message || 'Internal server error' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function GET(req: NextRequest) {
  try {
    const clerkAuth = await auth().catch(() => null);
    const { searchParams } = new URL(req.url);
    const queryUserId = (searchParams.get('userId') || '').trim();
    const clerkUserId = (clerkAuth?.userId || '').trim();

    if (!clerkUserId && !queryUserId) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const supabaseAdmin = getAdminClient();
    if (!supabaseAdmin) {
      return NextResponse.json({ success: true, feedback: [] }, { headers: NO_STORE_HEADERS });
    }

    // Build deduplicated candidate owner IDs (both Supabase UUIDs and Clerk user_... IDs)
    const rawIds = Array.from(new Set([clerkUserId, queryUserId].filter(Boolean)));
    const uuidSet = new Set<string>();
    const allIdSet = new Set<string>();

    for (const id of rawIds) {
      allIdSet.add(id);
      if (UUID_REGEX.test(id)) uuidSet.add(id);

      try {
        const prof = await findProfileByAnyId(supabaseAdmin, id);
        if (prof?.id) {
          allIdSet.add(String(prof.id));
          if (UUID_REGEX.test(String(prof.id))) uuidSet.add(String(prof.id));
        }
        if (prof?.clerk_user_id) {
          allIdSet.add(String(prof.clerk_user_id));
        }
      } catch {
        // ignore
      }
    }

    // Fallback: resolve profile by authenticated Clerk user's email if no UUID found yet
    if (uuidSet.size === 0 && clerkUserId) {
      try {
        const user = await currentUser();
        const email = user?.primaryEmailAddress?.emailAddress?.trim();
        if (email) {
          const { data: profByEmail } = await supabaseAdmin
            .from('profiles')
            .select('id, clerk_user_id')
            .eq('email', email)
            .maybeSingle();
          if (profByEmail?.id) {
            allIdSet.add(String(profByEmail.id));
            if (UUID_REGEX.test(String(profByEmail.id))) uuidSet.add(String(profByEmail.id));
          }
        }
      } catch {
        // ignore
      }
    }

    const mergedMap = new Map<string, any>();

    // 1. Query public.feedback across all resolved UUID owner IDs
    for (const uid of Array.from(uuidSet)) {
      try {
        const { data, error } = await supabaseAdmin
          .from('feedback')
          .select('*')
          .or(`user_id.eq.${uid},business_id.eq.${uid}`)
          .order('created_at', { ascending: false });

        if (!error && Array.isArray(data)) {
          data.forEach((row: any) => mergedMap.set(String(row.id), row));
        } else if (error) {
          // Fallback if business_id column doesn't exist on feedback
          const { data: byUserOnly } = await supabaseAdmin
            .from('feedback')
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: false });
          if (Array.isArray(byUserOnly)) {
            byUserOnly.forEach((row: any) => mergedMap.set(String(row.id), row));
          }
        }
      } catch {
        // ignore
      }
    }

    // 2. Also query public.review_invites for low-star / submitted private feedback rows
    //    (covers records where feedback was stored on the invite row or via fallback)
    for (const uid of Array.from(uuidSet)) {
      try {
        const { data: invRows } = await supabaseAdmin
          .from('review_invites')
          .select('*')
          .eq('user_id', uid)
          .order('created_at', { ascending: false });

        if (Array.isArray(invRows)) {
          invRows.forEach((inv: any) => {
            const hasComment = Boolean(inv.feedback_text && String(inv.feedback_text).trim().length > 0);
            const ratingVal = Number(inv.rating_received ?? inv.rating ?? 0);
            const isLowStar = ratingVal >= 1 && ratingVal <= 3;
            const isSubmitted = inv.status === 'feedback_submitted' || inv.resolution_status === 'needs_follow_up';

            if (hasComment || isLowStar || isSubmitted) {
              const key = String(inv.id);
              if (!mergedMap.has(key)) {
                mergedMap.set(key, {
                  id: inv.id,
                  user_id: inv.user_id,
                  business_id: inv.business_id || inv.user_id,
                  customer_name: inv.customer_name || 'Anonymous Customer',
                  customer_phone: inv.customer_phone || '',
                  customer_email: inv.customer_email || '',
                  rating: isLowStar ? ratingVal : 3,
                  rating_received: isLowStar ? ratingVal : 3,
                  feedback_text: inv.feedback_text || '',
                  status: inv.status === 'resolved' || inv.resolution_status === 'resolved' ? 'resolved' : 'unresolved',
                  resolution_status: inv.resolution_status || 'needs_follow_up',
                  notes: inv.notes || '',
                  created_at: inv.review_received_at || inv.updated_at || inv.created_at || new Date().toISOString(),
                });
              }
            }
          });
        }
      } catch {
        // ignore
      }
    }

    const feedback = Array.from(mergedMap.values()).sort(
      (a, b) =>
        new Date(b.created_at || b.review_received_at || 0).getTime() -
        new Date(a.created_at || a.review_received_at || 0).getTime()
    );

    return NextResponse.json({ success: true, feedback }, { status: 200, headers: NO_STORE_HEADERS });
  } catch (error: any) {
    console.warn('[FEEDBACK_GET_ERROR]', error);
    return NextResponse.json({ success: true, feedback: [] }, { status: 200, headers: NO_STORE_HEADERS });
  }
}
