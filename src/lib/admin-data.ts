import { getAdminSupabaseClient } from '@/lib/admin-auth';

export type GbpSyncStatus = 'linked' | 'oauth_only' | 'not_connected';

export interface AdminAccountRow {
  id: string;
  clerk_user_id: string | null;
  email: string | null;
  full_name: string | null;
  business_name: string | null;
  google_place_id: string | null;
  review_url: string | null;
  formatted_address: string | null;
  google_rating: number;
  google_review_count: number;
  role: string;
  plan_status: string;
  effective_plan_status: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  trial_ends_at: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  trial_ending_soon: boolean;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  has_google_oauth: boolean;
  has_linked_location: boolean;
  gbp_status: GbpSyncStatus;
  is_test_account: boolean;
  created_at: string | null;
}

export interface AdminFeedbackRow {
  id: string;
  source_table: 'feedback' | 'review_invites';
  user_id: string | null;
  business_id: string | null;
  business_name: string;
  owner_email: string | null;
  customer_name: string;
  customer_email: string | null;
  customer_phone: string | null;
  rating: number;
  feedback_text: string;
  status: string;
  is_resolved: boolean;
  is_missing_scope: boolean;
  created_at: string;
}

export interface AdminDashboardMetrics {
  totalUsers: number;
  realUsers: number;
  testAccounts: number;
  trialingCount: number;
  activeCount: number;
  pastDueCount: number;
  canceledCount: number;
  trialsEndingSoonCount: number;
  mrrEstimate: number;
  gbpLinkedCount: number;
  gbpOAuthOnlyCount: number;
  gbpNotConnectedCount: number;
  totalFeedback: number;
  unresolvedFeedback: number;
  resolvedFeedback: number;
  unscopedFeedback: number;
}

export interface AdminDashboardData {
  metrics: AdminDashboardMetrics;
  accounts: AdminAccountRow[];
  feedback: AdminFeedbackRow[];
}

export function detectTestAccount(row: {
  email?: string | null;
  full_name?: string | null;
  business_name?: string | null;
  google_place_id?: string | null;
}): boolean {
  const email = String(row.email || '').toLowerCase();
  const name = String(row.full_name || '').toLowerCase();
  const biz = String(row.business_name || '').toLowerCase();
  const place = String(row.google_place_id || '').toLowerCase();

  return (
    email.includes('+smoketest') ||
    email.includes('+test') ||
    email.includes('smoketest') ||
    email.startsWith('test@') ||
    email.endsWith('@example.com') ||
    email.endsWith('@test.com') ||
    name.includes('smoke test') ||
    biz.includes('smoke test') ||
    place.startsWith('demo_')
  );
}

export async function loadAdminDashboardData(): Promise<AdminDashboardData> {
  const emptyMetrics: AdminDashboardMetrics = {
    totalUsers: 0,
    realUsers: 0,
    testAccounts: 0,
    trialingCount: 0,
    activeCount: 0,
    pastDueCount: 0,
    canceledCount: 0,
    trialsEndingSoonCount: 0,
    mrrEstimate: 0,
    gbpLinkedCount: 0,
    gbpOAuthOnlyCount: 0,
    gbpNotConnectedCount: 0,
    totalFeedback: 0,
    unresolvedFeedback: 0,
    resolvedFeedback: 0,
    unscopedFeedback: 0,
  };

  const supabase = getAdminSupabaseClient();
  if (!supabase) {
    return { metrics: emptyMetrics, accounts: [], feedback: [] };
  }

  const [profilesRes, subsRes, feedbackRes, invitesRes] = await Promise.allSettled([
    supabase
      .from('profiles')
      .select(
        'id, clerk_user_id, email, full_name, business_name, google_place_id, review_url, formatted_address, google_rating, google_review_count, google_connected, google_access_token, google_refresh_token, role, plan_status, stripe_customer_id, stripe_subscription_id, trial_ends_at, utm_source, utm_medium, utm_campaign, utm_content, utm_term, created_at'
      )
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('subscriptions')
      .select('id, user_id, stripe_customer_id, stripe_subscription_id, status, current_period_end, cancel_at_period_end, created_at')
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('feedback')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200),
    supabase
      .from('review_invites')
      .select('id, user_id, business_id, business_name, customer_name, customer_phone, rating_received, feedback_text, status, resolution_status, review_received_at, created_at')
      .order('created_at', { ascending: false })
      .limit(200),
  ]);

  const rawProfiles =
    profilesRes.status === 'fulfilled' && Array.isArray(profilesRes.value.data)
      ? profilesRes.value.data
      : [];
  const rawSubs =
    subsRes.status === 'fulfilled' && Array.isArray(subsRes.value.data)
      ? subsRes.value.data
      : [];
  const rawFeedback =
    feedbackRes.status === 'fulfilled' && Array.isArray(feedbackRes.value.data)
      ? feedbackRes.value.data
      : [];
  const rawInvites =
    invitesRes.status === 'fulfilled' && Array.isArray(invitesRes.value.data)
      ? invitesRes.value.data
      : [];

  // Index latest subscription by user_id and stripe_customer_id
  const subByUser = new Map<string, any>();
  const subByCust = new Map<string, any>();
  for (const s of rawSubs) {
    if (s.user_id && !subByUser.has(String(s.user_id))) subByUser.set(String(s.user_id), s);
    if (s.stripe_customer_id && !subByCust.has(String(s.stripe_customer_id))) {
      subByCust.set(String(s.stripe_customer_id), s);
    }
  }

  const nowMs = Date.now();
  const fiveDaysMs = 5 * 24 * 60 * 60 * 1000;

  const profileLookup = new Map<string, any>();

  const accounts: AdminAccountRow[] = rawProfiles.map((p: any) => {
    const sub =
      subByUser.get(String(p.id)) ||
      (p.stripe_customer_id ? subByCust.get(String(p.stripe_customer_id)) : null) ||
      null;

    const placeId = p.google_place_id ? String(p.google_place_id).trim() : null;
    const reviewUrl = p.review_url ? String(p.review_url).trim() : null;
    const hasLinkedLocation = Boolean(
      (placeId && !placeId.startsWith('demo_')) ||
        (reviewUrl && reviewUrl.startsWith('http'))
    );
    const hasGoogleOAuth = Boolean(
      p.google_connected ||
        (p.google_access_token && String(p.google_access_token).trim().length > 0) ||
        (p.google_refresh_token && String(p.google_refresh_token).trim().length > 0)
    );
    const gbpStatus: GbpSyncStatus = hasLinkedLocation
      ? 'linked'
      : hasGoogleOAuth
      ? 'oauth_only'
      : 'not_connected';

    const stripeSubId = sub?.stripe_subscription_id || p.stripe_subscription_id || null;
    const stripeCustId = sub?.stripe_customer_id || p.stripe_customer_id || null;
    const rawSubStatus = String(sub?.status || '').toLowerCase().trim();
    const rawProfStatus = String(p.plan_status || '').toLowerCase().trim();
    const role = String(p.role || (rawProfStatus === 'admin' ? 'admin' : 'user')).toLowerCase();

    let effectiveStatus = 'none';
    if (role === 'admin' || rawProfStatus === 'admin') {
      effectiveStatus = 'admin';
    } else if (rawSubStatus && ['active', 'trialing', 'past_due', 'canceled', 'unpaid'].includes(rawSubStatus)) {
      effectiveStatus = rawSubStatus;
    } else if (['past_due', 'canceled', 'unpaid'].includes(rawProfStatus)) {
      effectiveStatus = rawProfStatus;
    } else if (stripeSubId && ['active', 'trialing', 'pro'].includes(rawProfStatus)) {
      effectiveStatus = rawProfStatus === 'pro' ? 'active' : rawProfStatus;
    }

    const trialEndStr = p.trial_ends_at || (effectiveStatus === 'trialing' ? sub?.current_period_end : null) || null;
    const trialEndMs = trialEndStr ? new Date(trialEndStr).getTime() : NaN;
    const trialEndingSoon =
      effectiveStatus === 'trialing' &&
      !isNaN(trialEndMs) &&
      trialEndMs - nowMs <= fiveDaysMs;

    const row: AdminAccountRow = {
      id: String(p.id),
      clerk_user_id: p.clerk_user_id || null,
      email: p.email || null,
      full_name: p.full_name || null,
      business_name: p.business_name || null,
      google_place_id: placeId,
      review_url: reviewUrl,
      formatted_address: p.formatted_address || null,
      google_rating: Number(p.google_rating) || 0,
      google_review_count: Number(p.google_review_count) || 0,
      role,
      plan_status: rawProfStatus || 'none',
      effective_plan_status: effectiveStatus,
      stripe_customer_id: stripeCustId,
      stripe_subscription_id: stripeSubId,
      trial_ends_at: trialEndStr,
      current_period_end: sub?.current_period_end || null,
      cancel_at_period_end: Boolean(sub?.cancel_at_period_end),
      trial_ending_soon: trialEndingSoon,
      utm_source: p.utm_source || null,
      utm_medium: p.utm_medium || null,
      utm_campaign: p.utm_campaign || null,
      utm_content: p.utm_content || null,
      utm_term: p.utm_term || null,
      has_google_oauth: hasGoogleOAuth,
      has_linked_location: hasLinkedLocation,
      gbp_status: gbpStatus,
      is_test_account: detectTestAccount(p),
      created_at: p.created_at || null,
    };

    profileLookup.set(row.id, row);
    if (row.clerk_user_id) profileLookup.set(row.clerk_user_id, row);
    return row;
  });

  // Merge private feedback from `feedback` + low-star/`feedback_text` rows from `review_invites`
  const feedbackMap = new Map<string, AdminFeedbackRow>();

  for (const fb of rawFeedback) {
    const uid = fb.user_id ? String(fb.user_id) : null;
    const bid = fb.business_id ? String(fb.business_id) : null;
    const owner = (uid && profileLookup.get(uid)) || (bid && profileLookup.get(bid)) || null;
    const isMissingScope = !owner || (!uid && !bid);
    const statusStr = String(fb.status || 'unresolved').toLowerCase();

    feedbackMap.set(String(fb.id), {
      id: String(fb.id),
      source_table: 'feedback',
      user_id: uid,
      business_id: bid,
      business_name: owner?.business_name || (isMissingScope ? 'Unscoped / Missing Owner' : 'Unnamed Business'),
      owner_email: owner?.email || null,
      customer_name: fb.customer_name || 'Anonymous Customer',
      customer_email: fb.customer_email || null,
      customer_phone: fb.customer_phone || null,
      rating: Number(fb.rating) || 3,
      feedback_text: fb.feedback_text || '',
      status: statusStr,
      is_resolved: statusStr === 'resolved' || statusStr === 'reviewed',
      is_missing_scope: isMissingScope,
      created_at: fb.created_at || new Date().toISOString(),
    });
  }

  for (const inv of rawInvites) {
    const hasComment = Boolean(inv.feedback_text && String(inv.feedback_text).trim().length > 0);
    const ratingVal = Number(inv.rating_received ?? 0);
    const isLowStar = ratingVal >= 1 && ratingVal <= 3;
    const isSubmitted = inv.status === 'feedback_submitted' || inv.resolution_status === 'needs_follow_up';

    if ((hasComment || isLowStar || isSubmitted) && !feedbackMap.has(String(inv.id))) {
      const uid = inv.user_id ? String(inv.user_id) : null;
      const bid = inv.business_id ? String(inv.business_id) : null;
      const owner = (uid && profileLookup.get(uid)) || (bid && profileLookup.get(bid)) || null;
      const isMissingScope = !owner || (!uid && !bid);
      const statusStr =
        inv.status === 'resolved' || inv.resolution_status === 'resolved' ? 'resolved' : 'unresolved';

      feedbackMap.set(String(inv.id), {
        id: String(inv.id),
        source_table: 'review_invites',
        user_id: uid,
        business_id: bid,
        business_name:
          owner?.business_name ||
          inv.business_name ||
          (isMissingScope ? 'Unscoped / Missing Owner' : 'Unnamed Business'),
        owner_email: owner?.email || null,
        customer_name: inv.customer_name || 'Anonymous Customer',
        customer_email: null,
        customer_phone: inv.customer_phone || null,
        rating: isLowStar ? ratingVal : 3,
        feedback_text: inv.feedback_text || '',
        status: statusStr,
        is_resolved: statusStr === 'resolved',
        is_missing_scope: isMissingScope,
        created_at: inv.review_received_at || inv.created_at || new Date().toISOString(),
      });
    }
  }

  const feedback = Array.from(feedbackMap.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  const testAccounts = accounts.filter((a) => a.is_test_account).length;
  const trialingCount = accounts.filter((a) => a.effective_plan_status === 'trialing').length;
  const activeCount = accounts.filter((a) => a.effective_plan_status === 'active').length;
  const pastDueCount = accounts.filter((a) => a.effective_plan_status === 'past_due').length;
  const canceledCount = accounts.filter((a) => a.effective_plan_status === 'canceled').length;
  const trialsEndingSoonCount = accounts.filter((a) => a.trial_ending_soon).length;

  const metrics: AdminDashboardMetrics = {
    totalUsers: accounts.length,
    realUsers: accounts.length - testAccounts,
    testAccounts,
    trialingCount,
    activeCount,
    pastDueCount,
    canceledCount,
    trialsEndingSoonCount,
    mrrEstimate: activeCount * 49,
    gbpLinkedCount: accounts.filter((a) => a.gbp_status === 'linked').length,
    gbpOAuthOnlyCount: accounts.filter((a) => a.gbp_status === 'oauth_only').length,
    gbpNotConnectedCount: accounts.filter((a) => a.gbp_status === 'not_connected').length,
    totalFeedback: feedback.length,
    unresolvedFeedback: feedback.filter((f) => !f.is_resolved).length,
    resolvedFeedback: feedback.filter((f) => f.is_resolved).length,
    unscopedFeedback: feedback.filter((f) => f.is_missing_scope).length,
  };

  return { metrics, accounts, feedback };
}
