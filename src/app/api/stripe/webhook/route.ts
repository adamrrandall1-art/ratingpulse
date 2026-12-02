export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { stripe } from '@/lib/stripe';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getSupabaseClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseKey) return null;
  return createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
}

export async function POST(req: NextRequest) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!stripe) {
    console.error('[Stripe Webhook Error]: Stripe client is not configured.');
    return NextResponse.json({ error: 'Stripe is not configured' }, { status: 500 });
  }

  let event: Stripe.Event;

  try {
    const rawBody = await req.text();
    const headerList = await headers();
    const signature = headerList.get('stripe-signature') || req.headers.get('stripe-signature');

    if (!signature) {
      console.error('[Stripe Webhook Error]: Missing stripe-signature header');
      return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 });
    }

    if (!webhookSecret) {
      console.error('[Stripe Webhook Error]: Missing STRIPE_WEBHOOK_SECRET environment variable');
      return NextResponse.json({ error: 'STRIPE_WEBHOOK_SECRET is not configured' }, { status: 500 });
    }

    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err: any) {
    console.error(`[Stripe Webhook Signature Verification Failed]: ${err.message}`);
    return NextResponse.json({ error: `Webhook signature verification failed: ${err.message}` }, { status: 400 });
  }

  const supabase = getSupabaseClient();

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        const customerId = (session.customer as string) || '';
        const subscriptionId = (session.subscription as string) || '';
        const incomingUserId = session.client_reference_id || session.metadata?.userId || session.metadata?.user_id;
        const incomingClerkId = session.metadata?.clerkUserId || '';
        const customerEmail = session.customer_details?.email || session.customer_email || session.metadata?.email || session.metadata?.userEmail;

        console.log('[Stripe Webhook] checkout.session.completed received:', {
          customerId,
          subscriptionId,
          incomingUserId,
          incomingClerkId,
          customerEmail,
        });

        if (supabase && (incomingUserId || incomingClerkId || customerId)) {
          let resolvedProfileId: string | null = (incomingUserId && UUID_REGEX.test(incomingUserId)) ? incomingUserId : null;
          let candidateClerkId: string | null = incomingClerkId || (incomingUserId && !UUID_REGEX.test(incomingUserId) ? incomingUserId : null) || null;

          // Resolve profile strictly by exact Clerk user_id or UUID id (never by email)
          try {
            let prof: any = null;
            if (candidateClerkId) {
              const { data } = await supabase
                .from('profiles')
                .select('id, clerk_user_id, stripe_customer_id')
                .eq('clerk_user_id', candidateClerkId)
                .maybeSingle();
              if (data) prof = data;
            }
            if (!prof && resolvedProfileId) {
              const { data } = await supabase
                .from('profiles')
                .select('id, clerk_user_id, stripe_customer_id')
                .eq('id', resolvedProfileId)
                .maybeSingle();
              if (data) prof = data;
            }
            if (!prof && customerId) {
              const { data } = await supabase
                .from('profiles')
                .select('id, clerk_user_id, stripe_customer_id')
                .eq('stripe_customer_id', customerId)
                .maybeSingle();
              if (data) prof = data;
            }

            if (prof?.id && UUID_REGEX.test(prof.id)) {
              resolvedProfileId = prof.id;
              candidateClerkId = prof.clerk_user_id || candidateClerkId;
            }
          } catch (profLookupErr) {
            console.warn('[Stripe Webhook] Profile lookup warning:', profLookupErr);
          }

          let initialStatus = 'active';
          let trialEndsAt: string | null = null;
          let currentPeriodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

          if (subscriptionId && stripe) {
            try {
              const subObj = await stripe.subscriptions.retrieve(subscriptionId);
              if (subObj?.status === 'trialing') {
                initialStatus = 'trialing';
              } else if (subObj?.status) {
                initialStatus = subObj.status;
              }
              if ((subObj as any)?.trial_end) {
                trialEndsAt = new Date((subObj as any).trial_end * 1000).toISOString();
              } else if (initialStatus === 'trialing') {
                trialEndsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
              }
              if ((subObj as any)?.current_period_end) {
                currentPeriodEnd = new Date((subObj as any).current_period_end * 1000).toISOString();
              }
            } catch {}
          }

          // 1. Record / Upsert into subscriptions table with resolved profile.id UUID (only if valid UUID or null)
          try {
            await supabase.from('subscriptions').upsert([
              {
                user_id: (resolvedProfileId && UUID_REGEX.test(resolvedProfileId)) ? resolvedProfileId : null,
                stripe_customer_id: customerId,
                stripe_subscription_id: subscriptionId,
                status: initialStatus,
                plan: 'growth',
                current_period_end: currentPeriodEnd,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ], { onConflict: 'stripe_customer_id' });
          } catch (subErr) {
            console.warn('[Subscriptions table upsert warning]:', subErr);
          }

          // 2. Update profiles table strictly by exact Clerk user_id or UUID id (never by email)
          const updatePayload: Record<string, any> = {
            plan_status: initialStatus,
            updated_at: new Date().toISOString(),
          };
          if (trialEndsAt) updatePayload.trial_ends_at = trialEndsAt;
          if (customerId) updatePayload.stripe_customer_id = customerId;
          if (subscriptionId) updatePayload.stripe_subscription_id = subscriptionId;

          let query = supabase.from('profiles').update(updatePayload);
          if (resolvedProfileId && UUID_REGEX.test(resolvedProfileId)) {
            query = query.eq('id', resolvedProfileId);
          } else if (candidateClerkId) {
            query = query.eq('clerk_user_id', candidateClerkId);
          } else if (customerId) {
            query = query.eq('stripe_customer_id', customerId);
          }

          const { error } = await query;
          if (error) {
            console.error('[Stripe Webhook] Error updating profile on checkout.session.completed:', error);
          } else {
            console.log('[Stripe Webhook] Profile successfully updated:', {
              resolvedProfileId,
              candidateClerkId,
              plan_status: initialStatus,
              trial_ends_at: trialEndsAt,
            });
          }
        }
        break;
      }

      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;
        const subscriptionId = subscription.id;
        const status = subscription.status;
        const currentPeriodEnd = (subscription as any).current_period_end
          ? new Date((subscription as any).current_period_end * 1000).toISOString()
          : new Date().toISOString();
        const trialEndsAt = (subscription as any).trial_end
          ? new Date((subscription as any).trial_end * 1000).toISOString()
          : null;

        console.log(`[Stripe Webhook] ${event.type}:`, {
          customerId,
          subscriptionId,
          status,
          trialEndsAt,
        });

        if (supabase && customerId) {
          const mappedPlanStatus =
            status === 'active'
              ? 'active'
              : status === 'trialing'
              ? 'trialing'
              : status === 'past_due'
              ? 'past_due'
              : 'canceled';

          const clerkIdFromMeta = subscription.metadata?.clerkUserId || null;
          let subUserId: string | null = null;
          try {
            if (clerkIdFromMeta) {
              const { data: profByClerkMeta } = await supabase
                .from('profiles')
                .select('id')
                .eq('clerk_user_id', clerkIdFromMeta)
                .maybeSingle();
              if (profByClerkMeta?.id && UUID_REGEX.test(profByClerkMeta.id)) {
                subUserId = profByClerkMeta.id;
              }
            }
            if (!subUserId) {
              const rawCandidate = subscription.metadata?.userId || subscription.metadata?.user_id || null;
              if (rawCandidate && UUID_REGEX.test(rawCandidate)) {
                subUserId = rawCandidate;
              } else if (rawCandidate) {
                const { data: profByClerk } = await supabase
                  .from('profiles')
                  .select('id')
                  .eq('clerk_user_id', rawCandidate)
                  .maybeSingle();
                if (profByClerk?.id && UUID_REGEX.test(profByClerk.id)) {
                  subUserId = profByClerk.id;
                }
              }
            }
            if (!subUserId) {
              const { data: existingSub } = await supabase
                .from('subscriptions')
                .select('user_id')
                .eq('stripe_customer_id', customerId)
                .maybeSingle();
              if (existingSub?.user_id && UUID_REGEX.test(existingSub.user_id)) {
                subUserId = existingSub.user_id;
              }
            }
            if (!subUserId) {
              const { data: prof } = await supabase
                .from('profiles')
                .select('id')
                .eq('stripe_customer_id', customerId)
                .maybeSingle();
              if (prof?.id && UUID_REGEX.test(prof.id)) {
                subUserId = prof.id;
              }
            }
          } catch {}

          const profileUpdatePayload: Record<string, any> = {
            plan_status: mappedPlanStatus,
            stripe_customer_id: customerId,
            stripe_subscription_id: subscriptionId,
            updated_at: new Date().toISOString(),
          };
          if (trialEndsAt) {
            profileUpdatePayload.trial_ends_at = trialEndsAt;
          }

          let profileUpdateQuery = supabase.from('profiles').update(profileUpdatePayload);
          if (subUserId && UUID_REGEX.test(subUserId)) {
            profileUpdateQuery = profileUpdateQuery.eq('id', subUserId);
          } else if (clerkIdFromMeta) {
            profileUpdateQuery = profileUpdateQuery.eq('clerk_user_id', clerkIdFromMeta);
          } else {
            profileUpdateQuery = profileUpdateQuery.eq('stripe_customer_id', customerId);
          }

          await Promise.allSettled([
            supabase
              .from('subscriptions')
              .upsert({
                stripe_customer_id: customerId,
                stripe_subscription_id: subscriptionId,
                user_id: subUserId,
                status: mappedPlanStatus,
                plan: 'growth',
                current_period_end: currentPeriodEnd,
                updated_at: new Date().toISOString(),
              }, { onConflict: 'stripe_customer_id' }),

            profileUpdateQuery,
          ]);
        }
        break;
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId = subscription.customer as string;

        console.log('[Stripe Webhook] customer.subscription.deleted:', {
          customerId,
          subscriptionId: subscription.id,
        });

        if (supabase && customerId) {
          await Promise.allSettled([
            supabase
              .from('subscriptions')
              .update({
                status: 'canceled',
                updated_at: new Date().toISOString(),
              })
              .eq('stripe_customer_id', customerId),

            supabase
              .from('profiles')
              .update({
                plan_status: 'canceled',
                updated_at: new Date().toISOString(),
              })
              .eq('stripe_customer_id', customerId),
          ]);
        }
        break;
      }

      case 'invoice.payment_succeeded': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = (invoice.customer as string) || '';
        const subscriptionId = ((invoice as any).subscription as string) || '';

        console.log('[Stripe Webhook] invoice.payment_succeeded:', { customerId, subscriptionId });
        if (supabase && customerId) {
          await supabase
            .from('profiles')
            .update({
              plan_status: 'active',
              updated_at: new Date().toISOString(),
            })
            .eq('stripe_customer_id', customerId);
        }
        break;
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId = (invoice.customer as string) || '';

        console.warn('[Stripe Webhook] invoice.payment_failed:', { customerId });
        if (supabase && customerId) {
          await supabase
            .from('profiles')
            .update({
              plan_status: 'past_due',
              updated_at: new Date().toISOString(),
            })
            .eq('stripe_customer_id', customerId);
        }
        break;
      }

      default:
        console.log(`[Stripe Webhook] Unhandled event type: ${event.type}`);
    }

    return NextResponse.json({ received: true }, { status: 200 });
  } catch (err: any) {
    console.error(`[Stripe Webhook Handler Exception]: ${err.message}`);
    return NextResponse.json({ error: 'Webhook processing failed', details: err.message }, { status: 500 });
  }
}
