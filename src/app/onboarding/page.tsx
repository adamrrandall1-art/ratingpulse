'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useUser } from '@clerk/nextjs';
import { trackRedditEvent } from '@/lib/reddit-pixel';

export default function OnboardingRedirect() {
  const router = useRouter();
  const { user: clerkUser, isLoaded: clerkLoaded } = useUser();
  const handledRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const signupKey = 'rdt_signup_tracked';
    if (!sessionStorage.getItem(signupKey)) {
      sessionStorage.setItem(signupKey, 'true');
      trackRedditEvent('SignUp');
    }

    const params = new URLSearchParams(window.location.search);
    const startTrial = params.get('start_trial') === '1' || params.get('start_trial') === 'true';

    if (!startTrial) {
      router.replace('/dashboard/setup');
      return;
    }

    if (!clerkLoaded || !clerkUser || handledRef.current) return;
    handledRef.current = true;

    const startTrialCheckout = async () => {
      try {
        const statusRes = await fetch(
          `/api/subscription/status?userId=${encodeURIComponent(clerkUser.id)}&_t=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (statusRes.ok) {
          const statusData = await statusRes.json().catch(() => null);
          if (statusData?.stripeSubscriptionId || statusData?.hasStripeSubscription) {
            router.replace('/dashboard/setup');
            return;
          }
        }

        const userEmail = clerkUser.primaryEmailAddress?.emailAddress || '';
        const res = await fetch('/api/stripe/create-checkout-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: clerkUser.id,
            clerkUserId: clerkUser.id,
            email: userEmail,
            userEmail,
          }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.url) {
          window.location.href = data.url;
          return;
        }
      } catch (err) {
        console.error('[OnboardingRedirect] Auto trial checkout error:', err);
      }

      router.replace('/dashboard/setup?start_trial=1');
    };

    void startTrialCheckout();
  }, [router, clerkLoaded, clerkUser]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="text-center space-y-3">
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-slate-500 font-medium">Setting up your account...</p>
      </div>
    </div>
  );
}
