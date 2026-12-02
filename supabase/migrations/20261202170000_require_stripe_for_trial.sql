-- Ensure new profiles never start with a free trial without a real Stripe subscription
ALTER TABLE public.profiles
  ALTER COLUMN plan_status SET DEFAULT 'none';

ALTER TABLE public.profiles
  ALTER COLUMN trial_ends_at DROP DEFAULT;

ALTER TABLE public.profiles
  ALTER COLUMN trial_ends_at SET DEFAULT NULL;

-- Ensure subscriptions table never defaults to 'trialing' without Stripe
ALTER TABLE public.subscriptions
  ALTER COLUMN status SET DEFAULT 'inactive';

-- Clean up any profiles that were auto-granted trialing/trial_ends_at without a Stripe subscription
UPDATE public.profiles
SET plan_status = 'none',
    trial_ends_at = NULL
WHERE stripe_subscription_id IS NULL
  AND (
    plan_status IN ('trialing', 'trial')
    OR trial_ends_at IS NOT NULL
  );
