import { auth, currentUser } from '@clerk/nextjs/server';
import db, { getAdminClient, safeUpsertProfile } from '@/lib/db';
import { randomUUID } from 'crypto';

export async function getOrCreateUserSession() {
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) return null;

  const clerkUser = await currentUser().catch(() => null);
  const email = clerkUser?.emailAddresses?.[0]?.emailAddress || '';
  const fullName = [clerkUser?.firstName, clerkUser?.lastName].filter(Boolean).join(' ') || 'Business Owner';

  const supabaseAdmin = getAdminClient();

  // 1. Look for profile strictly by clerkUserId
  let profile: any = null;

  if (supabaseAdmin) {
    try {
      const { data: remoteProfile, error: fetchError } = await supabaseAdmin
        .from('profiles')
        .select('*')
        .eq('clerk_user_id', clerkUserId)
        .maybeSingle();

      if (fetchError) {
        console.error('[auth-sync] Failed to fetch profile from Supabase by clerk_user_id:', fetchError);
      } else if (remoteProfile) {
        profile = {
          ...remoteProfile,
          clerkUserId: remoteProfile.clerk_user_id || remoteProfile.clerkUserId,
          email: remoteProfile.email || remoteProfile.notification_email || email,
          fullName: remoteProfile.full_name || remoteProfile.fullName || fullName,
        };
      }
    } catch (err) {
      console.error('[auth-sync] Error querying Supabase for profile:', err);
    }
  }

  // Fallback to db.profile.findFirst if not found via direct Supabase call
  if (!profile) {
    profile = await db.profile.findFirst({
      where: { clerkUserId: clerkUserId },
    }).catch(() => null);
  }

  // 2. If no profile exists for this Clerk user, insert with ignoreDuplicates: true (ON CONFLICT DO NOTHING)
  // so signing back in can NEVER overwrite existing GBP settings, Place ID, or Stripe fields.
  if (!profile) {
    console.log(`[AUTH-SYNC] Provisioning new isolated profile for Clerk User: ${clerkUserId}`);

    if (supabaseAdmin) {
      try {
        const nowIso = new Date().toISOString();
        const newProfilePayload = {
          id: randomUUID(),
          clerk_user_id: clerkUserId,
          email: email || null,
          notification_email: email || null,
          full_name: fullName,
          business_name: '',
          business_category: 'Local Business',
          plan_status: 'none',
          trial_ends_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const { error: insertErr } = await supabaseAdmin
          .from('profiles')
          .upsert(newProfilePayload, { onConflict: 'clerk_user_id', ignoreDuplicates: true });

        if (insertErr) {
          console.warn('[auth-sync] profiles ignoreDuplicates upsert warning:', insertErr.message);
          // Fallback to safeUpsertProfile only if column schema differed
          const savedProfile = await safeUpsertProfile(supabaseAdmin, {
            clerkUserId,
            email,
            fullName,
            businessName: '',
            businessCategory: 'Local Business',
          });
          if (savedProfile) {
            profile = {
              ...savedProfile,
              clerkUserId: savedProfile.clerk_user_id || savedProfile.clerkUserId || clerkUserId,
              email: savedProfile.email || savedProfile.notification_email || email,
              fullName: savedProfile.full_name || savedProfile.fullName || fullName,
            };
          }
        }

        // Re-read authoritative row from Supabase (preserves existing row on conflict)
        if (!profile) {
          const { data: persistedProfile } = await supabaseAdmin
            .from('profiles')
            .select('*')
            .eq('clerk_user_id', clerkUserId)
            .maybeSingle();

          if (persistedProfile) {
            profile = {
              ...persistedProfile,
              clerkUserId: persistedProfile.clerk_user_id || persistedProfile.clerkUserId || clerkUserId,
              email: persistedProfile.email || persistedProfile.notification_email || email,
              fullName: persistedProfile.full_name || persistedProfile.fullName || fullName,
            };
            console.log(`[AUTH-SYNC] Loaded persisted profile in Supabase:`, profile.id);
          }
        }
      } catch (err) {
        console.error('[auth-sync] Exception during profile insert in Supabase:', err);
      }
    }
  }

  // Safety fallback for offline/test environments
  if (!profile) {
    const fallbackId = randomUUID();
    profile = {
      id: fallbackId,
      clerkUserId: clerkUserId,
      clerk_user_id: clerkUserId,
      fullName: fullName,
      full_name: fullName,
      email: email,
      business_name: '',
      business_category: 'Local Business',
      google_place_id: '',
      review_url: '',
      google_rating: 0,
      google_review_count: 0,
      google_connected: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
  }

  // 3. Find business_settings strictly linked to this user's profile
  let settings: any = null;
  if (profile?.id) {
    if (supabaseAdmin) {
      try {
        const { data: remoteSettings, error: settingsError } = await supabaseAdmin
          .from('business_settings')
          .select('*')
          .eq('user_id', profile.id)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (settingsError) {
          console.error('[auth-sync] Failed to fetch business_settings from Supabase:', settingsError);
        } else if (remoteSettings) {
          settings = remoteSettings;
        }
      } catch (err) {
        console.error('[auth-sync] Error querying Supabase for business_settings:', err);
      }
    }

    if (!settings) {
      settings = await db.businessSettings.findFirst({
        where: { userId: profile.id },
      }).catch(() => null);
    }
  }

  // 4. If no settings exist for this user, auto-provision a fresh, clean settings row keyed to profile.id
  if (!settings && profile?.id) {
    console.log(`[AUTH-SYNC] Provisioning default business_settings for Profile: ${profile.id}`);
    const newSettingsId = randomUUID();
    const settingsPayload: any = {
      id: newSettingsId,
      user_id: profile.id,
      business_name: profile.business_name || '',
      brand_voice: 'friendly_professional',
      notify_negative_enabled: true,
      email_alerts_enabled: true,
      notify_negative_email: email || '',
      notify_negative_phone: '',
      google_review_url: '',
      place_id: '',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    if (supabaseAdmin) {
      try {
        // ON CONFLICT (user_id) DO NOTHING so re-login NEVER overwrites existing GBP settings
        const { error: settingsInsertError } = await supabaseAdmin
          .from('business_settings')
          .upsert(settingsPayload, { onConflict: 'user_id', ignoreDuplicates: true });

        if (settingsInsertError) {
          console.error('[auth-sync] business_settings ignoreDuplicates upsert failed:', settingsInsertError);
          // If schema mismatch error (e.g. column does not exist), retry with minimal base columns
          if (settingsInsertError.code === '42703' || settingsInsertError.message?.includes('column')) {
            const minPayload = {
              id: newSettingsId,
              user_id: profile.id,
              business_name: profile.business_name || '',
              brand_voice: 'friendly_professional',
              google_review_url: '',
              place_id: '',
            };
            const { error: retryError } = await supabaseAdmin
              .from('business_settings')
              .upsert(minPayload, { onConflict: 'user_id', ignoreDuplicates: true });
            if (retryError) {
              console.error('[auth-sync] business_settings retry upsert failed:', retryError);
            }
          }
        }

        // Re-select authoritative business_settings row from Supabase
        const { data: persistedSettings } = await supabaseAdmin
          .from('business_settings')
          .select('*')
          .eq('user_id', profile.id)
          .maybeSingle();

        if (persistedSettings) {
          settings = persistedSettings;
          console.log(`[AUTH-SYNC] Loaded persisted business_settings in Supabase:`, settings.id);
        }
      } catch (err) {
        console.error('[auth-sync] Exception during business_settings insert in Supabase:', err);
      }
    }

    if (!settings) {
      try {
        settings = await db.businessSettings.create({
          data: {
            id: newSettingsId,
            userId: profile.id,
            businessName: profile.business_name || '',
            brandVoice: 'friendly_professional',
            notifyNegativeEnabled: true,
            emailAlertsEnabled: true,
            notifyNegativeEmail: email,
            notifyNegativePhone: '',
            googleReviewUrl: '',
            placeId: '',
            googleConnected: false,
          },
        });
      } catch (err) {
        console.error('[auth-sync] db.businessSettings.create failed:', err);
      }
    }
  }

  if (!settings && profile?.id) {
    const fallbackSettingsId = randomUUID();
    settings = {
      id: fallbackSettingsId,
      userId: profile.id,
      user_id: profile.id,
      businessName: profile.business_name || '',
      business_name: profile.business_name || '',
      brandVoice: 'friendly_professional',
      brand_voice: 'friendly_professional',
      notifyNegativeEnabled: true,
      emailAlertsEnabled: true,
      notifyNegativeEmail: email,
      notifyNegativePhone: '',
      googleReviewUrl: '',
      placeId: '',
    };
  }

  return { clerkUserId, profile, settings };
}
