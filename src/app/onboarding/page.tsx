'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { trackRedditEvent } from '@/lib/reddit-pixel';

export default function OnboardingRedirect() {
  const router = useRouter();

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const signupKey = 'rdt_signup_tracked';
      if (!sessionStorage.getItem(signupKey)) {
        sessionStorage.setItem(signupKey, 'true');
        trackRedditEvent('SignUp');
      }
    }
    router.replace('/dashboard/setup');
  }, [router]);

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="text-center space-y-3">
        <div className="w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-slate-500 font-medium">Redirecting to Business Setup...</p>
      </div>
    </div>
  );
}
