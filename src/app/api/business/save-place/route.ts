export const dynamic = 'force-dynamic';
export const fetchCache = 'force-no-store';
export const revalidate = 0;

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import { createClient } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import crypto from 'crypto';
import { resolveReviewUrl } from '@/lib/google-places';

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
  return createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleSavePlace(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const clerkAuth = await auth().catch(() => null);
    const userId = clerkAuth?.userId;

    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'Unauthorized. Please sign in to save your Google Business Profile.' },
        { status: 401 }
      );
    }

    console.log("[SETUP_SAVE] Incoming payload:", body);
    console.log("[SETUP_SAVE] Authenticated User ID:", userId);

    const explicitPlaceId = (body.placeId || body.place_id || '').trim();
    const rawInput = (
      body.input ||
      explicitPlaceId ||
      body.googleReviewUrl ||
      body.reviewUrl ||
      body.reviewLink ||
      ''
    ).trim();

    if (!rawInput && !body.name) {
      return NextResponse.json(
        { success: false, error: 'Please enter a Google Place ID or direct Google Review URL.' },
        { status: 400 }
      );
    }

    const isDirectUrl = !explicitPlaceId && (rawInput.startsWith('http://') || rawInput.startsWith('https://'));

    let placeId = explicitPlaceId || (!isDirectUrl ? rawInput : '');
    let googleReviewUrl = '';
    let fetchedDetails: {
      name?: string;
      formatted_address?: string;
      rating?: number | null;
      user_ratings_total?: number | null;
    } | null = null;

    if (placeId) {
      googleReviewUrl = `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`;

      const apiKey =
        process.env.GOOGLE_PLACES_API_KEY ||
        process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY ||
        '';

      if (apiKey) {
        // Try Places API (New) first
        try {
          const newRes = await fetch(
            `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
            {
              headers: {
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': 'id,displayName,formattedAddress,rating,userRatingCount',
              },
            }
          );
          if (newRes.ok) {
            const p = await newRes.json();
            if (p?.displayName?.text || p?.formattedAddress) {
              fetchedDetails = {
                name: p.displayName?.text || undefined,
                formatted_address: p.formattedAddress || undefined,
                rating: typeof p.rating === 'number' ? p.rating : null,
                user_ratings_total: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
              };
            }
          }
        } catch (err) {
          console.warn('[SETUP_SAVE] Google Places (New) lookup warning:', err);
        }

        // Fallback to classic Places Details API if needed
        if (!fetchedDetails) {
          try {
            const detailsUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
              placeId
            )}&fields=place_id,name,formatted_address,rating,user_ratings_total,url&key=${apiKey}`;
            const res = await fetch(detailsUrl);
            const data = await res.json();
            if (data.status === 'OK' && data.result) {
              fetchedDetails = {
                name: data.result.name || undefined,
                formatted_address: data.result.formatted_address || undefined,
                rating: typeof data.result.rating === 'number' ? data.result.rating : null,
                user_ratings_total:
                  typeof data.result.user_ratings_total === 'number' ? data.result.user_ratings_total : null,
              };
            }
          } catch (err) {
            console.warn('[SETUP_SAVE] Google Places API lookup warning:', err);
          }
        }
      }
    } else if (isDirectUrl) {
      googleReviewUrl = resolveReviewUrl(rawInput) || rawInput;
    }

    const supabase = getSupabaseAdmin();
    let profileId = userId;
    let businessRecord: any = null;

    if (supabase && userId) {
      let profile: any = null;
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

      profileId = profile?.id || (UUID_REGEX.test(userId) ? userId : crypto.randomUUID());

      // Never fall back to a generic placeholder business name
      const businessName =
        (fetchedDetails?.name || body.name || body.businessName || body.business_name || profile?.business_name || '').trim();
      const formattedAddress =
        (fetchedDetails?.formatted_address || body.formattedAddress || body.address || profile?.formatted_address || '').trim();
      const resolvedRating =
        typeof fetchedDetails?.rating === 'number'
          ? fetchedDetails.rating
          : typeof body.rating === 'number'
          ? body.rating
          : null;
      const resolvedReviewCount =
        typeof fetchedDetails?.user_ratings_total === 'number'
          ? fetchedDetails.user_ratings_total
          : typeof body.reviewCount === 'number'
          ? body.reviewCount
          : typeof body.userRatingCount === 'number'
          ? body.userRatingCount
          : null;

      const profileUpdates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
        google_connected: true,
      };

      if (googleReviewUrl) {
        profileUpdates.review_url = googleReviewUrl;
      }
      if (placeId) {
        profileUpdates.google_place_id = placeId;
      }
      if (businessName) {
        profileUpdates.business_name = businessName;
      }
      if (formattedAddress) {
        profileUpdates.formatted_address = formattedAddress;
      }
      if (resolvedRating !== null) {
        profileUpdates.google_rating = resolvedRating;
      }
      if (resolvedReviewCount !== null) {
        profileUpdates.google_review_count = resolvedReviewCount;
      }

      if (profile?.id) {
        const { error: profUpdateErr } = await supabase
          .from('profiles')
          .update(profileUpdates)
          .eq('id', profile.id);
        if (profUpdateErr) {
          console.error('[SETUP_SAVE] profiles update error:', profUpdateErr.message);
          return NextResponse.json(
            { success: false, error: `Failed to save profile to database: ${profUpdateErr.message}` },
            { status: 500 }
          );
        }
      } else {
        const { error: profInsertErr } = await supabase.from('profiles').upsert({
          id: profileId,
          clerk_user_id: userId,
          plan_status: 'none',
          trial_ends_at: null,
          ...profileUpdates,
        }, { onConflict: 'clerk_user_id' });
        if (profInsertErr) {
          console.error('[SETUP_SAVE] profiles upsert error:', profInsertErr.message);
          return NextResponse.json(
            { success: false, error: `Failed to create profile in database: ${profInsertErr.message}` },
            { status: 500 }
          );
        }
      }

      const settingsUpdates: Record<string, unknown> = {
        user_id: profileId,
        updated_at: new Date().toISOString(),
        google_connected: true,
      };
      if (googleReviewUrl) {
        settingsUpdates.google_review_url = googleReviewUrl;
      }
      if (placeId) {
        settingsUpdates.place_id = placeId;
      }
      if (businessName) {
        settingsUpdates.business_name = businessName;
      }
      if (formattedAddress) {
        settingsUpdates.formatted_address = formattedAddress;
      }
      if (resolvedRating !== null) {
        settingsUpdates.google_rating = resolvedRating;
      }
      if (resolvedReviewCount !== null) {
        settingsUpdates.google_review_count = resolvedReviewCount;
      }

      const { error: settErr } = await supabase
        .from('business_settings')
        .upsert(settingsUpdates, { onConflict: 'user_id' });
      if (settErr) {
        console.warn('[SETUP_SAVE] business_settings full upsert fallback:', settErr.message);
        // Retry with guaranteed core columns if optional columns don't exist in business_settings
        const { error: coreSettErr } = await supabase.from('business_settings').upsert({
          user_id: profileId,
          ...(businessName ? { business_name: businessName } : {}),
          ...(placeId ? { place_id: placeId } : {}),
          ...(googleReviewUrl ? { google_review_url: googleReviewUrl } : {}),
          updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id' });
        if (coreSettErr) {
          console.error('[SETUP_SAVE] business_settings core upsert error:', coreSettErr.message);
          return NextResponse.json(
            { success: false, error: `Failed to save business settings: ${coreSettErr.message}` },
            { status: 500 }
          );
        }
      }

      businessRecord = {
        id: profileId,
        userId: profileId,
        name: businessName,
        address: formattedAddress,
        rating: resolvedRating ?? 0,
        reviewCount: resolvedReviewCount ?? 0,
        googleReviewUrl,
        reviewUrl: googleReviewUrl,
        reviewLink: googleReviewUrl,
        placeId: placeId || profile?.google_place_id || '',
        isGoogleConnected: true,
        isConnected: true,
        placeIdStatus: 'OVERRIDDEN',
        phone: profile?.phone || profile?.notification_phone || '',
        updatedAt: new Date().toISOString(),
      };

      console.log("[SETUP_SAVE] Successfully persisted business record:", businessRecord);
    }

    try {
      revalidatePath('/dashboard/setup');
      revalidatePath('/dashboard/businesses');
      revalidatePath('/dashboard', 'layout');
      revalidatePath('/dashboard');
      revalidatePath('/dashboard/reviews');
      revalidatePath('/dashboard/invites');
      revalidatePath('/dashboard/settings');
    } catch (revErr) {
      console.warn('[SETUP_SAVE] Cache revalidation note:', revErr);
    }

    return NextResponse.json({
      success: true,
      isDirectUrl,
      placeId,
      googleReviewUrl,
      reviewUrl: googleReviewUrl,
      reviewLink: googleReviewUrl,
      isGoogleConnected: true,
      isConnected: true,
      hasPlaceId: true,
      isPendingPlaceId: false,
      business: businessRecord,
      details: fetchedDetails,
    });
  } catch (err: any) {
    console.error('[SETUP_SAVE error]:', err);
    return NextResponse.json(
      { success: false, error: err?.message || 'Failed to save place information' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return handleSavePlace(req);
}

export async function PUT(req: NextRequest) {
  return handleSavePlace(req);
}
