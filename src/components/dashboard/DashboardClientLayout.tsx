'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Sparkles,
  ChevronDown,
  Building,
  LayoutDashboard,
  User,
  LogOut,
  Send,
  MessageSquare,
  TrendingUp,
  Settings,
} from 'lucide-react';
import { useRatingPulseStore, useRatingPulseZustand } from '@/lib/store';
import { useAuth } from '@/lib/auth-context';
import { useUser, useClerk } from '@clerk/nextjs';
import { trackRedditEvent } from '@/lib/reddit-pixel';
import { getStoredUtmParams, clearStoredUtmParams } from '@/lib/utm';
import { clearLocalWorkspaceState } from '@/lib/workspace-cleanup';
import { toast } from 'sonner';

interface DashboardClientLayoutProps {
  children: React.ReactNode;
  initialBusiness?: any;
}

export default function DashboardClientLayout({
  children,
  initialBusiness,
}: DashboardClientLayoutProps) {
  const pathname = usePathname();
  const { profile, setActiveBusiness, updateProfile } = useRatingPulseStore();
  const setLiveBusiness = useRatingPulseZustand((s) => s.setLiveBusiness);
  const { user, signOut } = useAuth();
  const { user: clerkUser, isLoaded: clerkLoaded, isSignedIn } = useUser();
  const { signOut: clerkSignOut } = useClerk();
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [redirectingToTrialCheckout, setRedirectingToTrialCheckout] = useState(false);
  const [startingBannerCheckout, setStartingBannerCheckout] = useState(false);
  const [subscriptionState, setSubscriptionState] = useState<{
    loaded: boolean;
    hasActiveAccess: boolean;
    status: string;
  }>({
    loaded: false,
    hasActiveAccess: false,
    status: 'none',
  });
  const dropdownRef = useRef<HTMLDivElement>(null);
  const trialCheckoutTriggeredRef = useRef(false);

  // Client-side session & bfcache guard: never allow signed-out or bfcache-restored dashboard views
  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (clerkLoaded && !isSignedIn) {
      window.location.replace('/sign-in');
      return;
    }

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        if (clerkLoaded && !isSignedIn) {
          window.location.replace('/sign-in');
        } else {
          // Force fresh server-verified check if restored from browser bfcache
          window.location.reload();
        }
      } else if (clerkLoaded && !isSignedIn) {
        window.location.replace('/sign-in');
      }
    };

    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [clerkLoaded, isSignedIn]);

  // Fetch live subscription status strictly by Clerk user_id so Preview Mode banner & send gating stay accurate
  useEffect(() => {
    if (!clerkLoaded || !clerkUser) return;
    let cancelled = false;

    const loadSubscriptionStatus = async () => {
      try {
        const res = await fetch(
          `/api/subscription/status?userId=${encodeURIComponent(clerkUser.id)}&_t=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => null);
        if (!data || cancelled) return;

        const nextStatus = String(data.status || 'none').toLowerCase();
        const hasAccess = Boolean(data.hasActiveAccess);
        setSubscriptionState({
          loaded: true,
          hasActiveAccess: hasAccess,
          status: nextStatus,
        });
        updateProfile({ plan_status: nextStatus });
      } catch {
        // ignore transient errors
      }
    };

    void loadSubscriptionStatus();
    return () => {
      cancelled = true;
    };
  }, [clerkLoaded, clerkUser, updateProfile]);

  const handleStartTrialFromBanner = async () => {
    if (startingBannerCheckout || !clerkUser) return;
    setStartingBannerCheckout(true);
    try {
      const userEmail = clerkUser.primaryEmailAddress?.emailAddress || user?.email || '';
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
      throw new Error(data?.error || 'Could not start Stripe Checkout');
    } catch (err: any) {
      toast.error('Checkout error', {
        description: err?.message || 'Unable to launch Stripe Checkout right now.',
      });
      setStartingBannerCheckout(false);
    }
  };

  const isPreviewMode =
    subscriptionState.loaded &&
    !subscriptionState.hasActiveAccess &&
    subscriptionState.status !== 'admin';

  // Auto-start Stripe 14-day free trial checkout when arriving with ?start_trial=1
  useEffect(() => {
    if (typeof window === 'undefined' || !clerkLoaded || !clerkUser) return;
    if (trialCheckoutTriggeredRef.current) return;

    const params = new URLSearchParams(window.location.search);
    const shouldStartTrial =
      params.get('start_trial') === '1' || params.get('start_trial') === 'true';
    if (!shouldStartTrial) return;

    trialCheckoutTriggeredRef.current = true;

    // Clean start_trial param from URL so navigating back doesn't loop
    try {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('start_trial');
      window.history.replaceState(null, '', cleanUrl.toString());
    } catch {}

    const initiateTrialCheckout = async () => {
      setRedirectingToTrialCheckout(true);
      try {
        // Only skip Stripe Checkout if the user already has a real Stripe subscription ID
        const statusRes = await fetch(
          `/api/subscription/status?userId=${encodeURIComponent(clerkUser.id)}&_t=${Date.now()}`,
          { cache: 'no-store' }
        );
        if (statusRes.ok) {
          const statusData = await statusRes.json().catch(() => null);
          if (statusData?.stripeSubscriptionId || statusData?.hasStripeSubscription) {
            setRedirectingToTrialCheckout(false);
            return;
          }
        }

        const userEmail = clerkUser.primaryEmailAddress?.emailAddress || user?.email || '';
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
        throw new Error(data?.error || 'Could not start Stripe Checkout');
      } catch (err: any) {
        console.error('[AutoTrialCheckout] Error:', err);
        toast.error('Could not launch trial checkout', {
          description: err?.message || 'You can start your 14-day free trial from Account & Billing.',
        });
        setRedirectingToTrialCheckout(false);
      }
    };

    void initiateTrialCheckout();
  }, [clerkLoaded, clerkUser, user?.email]);

  // Track Reddit Ads Pixel SignUp and Trial Start (Lead) conversions once
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 1. SignUp conversion: Triggered once when a brand-new Clerk user lands in the app
    if (clerkLoaded && clerkUser) {
      const signupKey = `rdt_signup_${clerkUser.id}`;
      const generalSignupKey = 'rdt_signup_tracked';
      if (!sessionStorage.getItem(signupKey) && !sessionStorage.getItem(generalSignupKey)) {
        const createdAtMs = clerkUser.createdAt ? new Date(clerkUser.createdAt).getTime() : 0;
        // User created within the last 15 minutes (safeguard against repeat logins)
        const isNewUser = createdAtMs > 0 && Date.now() - createdAtMs < 15 * 60 * 1000;
        if (isNewUser) {
          sessionStorage.setItem(signupKey, 'true');
          sessionStorage.setItem(generalSignupKey, 'true');
          trackRedditEvent('SignUp');
        }
      }
    }

    // 2. Trial Start (Lead) conversion: Triggered once when returning from Stripe Checkout with success params
    const params = new URLSearchParams(window.location.search);
    const isCheckoutSuccess =
      params.get('checkout') === 'success' ||
      params.get('upgraded') === 'true' ||
      Boolean(params.get('session_id'));

    if (isCheckoutSuccess) {
      const leadKey = `rdt_trial_lead_${params.get('session_id') || 'success'}`;
      const generalLeadKey = 'rdt_trial_lead_tracked';
      if (!sessionStorage.getItem(leadKey) && !sessionStorage.getItem(generalLeadKey)) {
        sessionStorage.setItem(leadKey, 'true');
        sessionStorage.setItem(generalLeadKey, 'true');
        trackRedditEvent('Lead', { currency: 'USD', value: 49 });
      }
    }
  }, [clerkLoaded, clerkUser]);

  // Save first-touch UTM attribution once the Clerk user is available
  useEffect(() => {
    if (!clerkLoaded || !clerkUser) return;
    const utm = getStoredUtmParams();
    if (!utm || !Object.values(utm).some(Boolean)) return;

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const saveAttribution = async (attempt: number) => {
      try {
        const res = await fetch('/api/attribution', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(utm),
        });
        const data = await res.json().catch(() => null);

        if (cancelled) return;

        if (res.ok && (data?.saved === true || data?.reason === 'already_attributed')) {
          clearStoredUtmParams();
          return;
        }

        // If profile row isn't created yet (e.g. Clerk webhook latency), retry once after 2 seconds
        if ((res.status === 404 || data?.reason === 'profile_not_found') && attempt === 0) {
          retryTimer = setTimeout(() => {
            if (!cancelled) {
              void saveAttribution(1);
            }
          }, 2000);
        }
      } catch {
        // Keep stored UTMs intact on transient network failure
      }
    };

    void saveAttribution(0);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [clerkLoaded, clerkUser]);

  // Immediately hydrate persistent business record into client store upon refresh
  useEffect(() => {
    if (initialBusiness && initialBusiness.id) {
      const isGoogleConnected = Boolean(initialBusiness.isGoogleConnected);
      const hasReviewUrl = Boolean(initialBusiness.googleReviewUrl || initialBusiness.reviewUrl);
      const hasPlaceId = Boolean(initialBusiness.placeId && !initialBusiness.placeId.startsWith('demo_'));
      const isConnected = Boolean(hasReviewUrl || hasPlaceId || isGoogleConnected);
      const normalizedBiz = {
        ...initialBusiness,
        isGoogleConnected,
        google_connected: isGoogleConnected,
        isConnected,
      };
      setLiveBusiness(normalizedBiz);
      setActiveBusiness(normalizedBiz);
    }
  }, [initialBusiness, setLiveBusiness, setActiveBusiness]);

  const displayName =
    user?.user_metadata?.full_name?.trim() ||
    profile?.full_name?.trim() ||
    (user?.email ? user.email.split('@')[0] : '') ||
    'Account';

  // Close dropdown on outside click
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setProfileDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSignOut = async () => {
    setProfileDropdownOpen(false);
    try {
      clearLocalWorkspaceState();
      if (signOut) {
        await signOut().catch(() => {});
      }
      await clerkSignOut({ redirectUrl: '/sign-in' });
      toast.success('Signed out successfully');
    } catch (err) {
      console.error('[SignOut] Clerk signOut error:', err);
    } finally {
      window.location.replace('/sign-in');
    }
  };

  const primaryNavItems = [
    { name: 'Dashboard', href: '/dashboard', active: pathname === '/dashboard' },
    { name: 'Businesses', href: '/dashboard/setup', active: pathname === '/dashboard/setup' || pathname === '/dashboard/businesses' },
    { name: 'Invites', href: '/dashboard/invites', active: pathname === '/dashboard/invites' },
    { name: 'Reviews', href: '/dashboard/reviews', active: pathname === '/dashboard/reviews' || pathname === '/dashboard/feedback' },
    { name: 'Reports', href: '/dashboard/analytics', active: pathname === '/dashboard/analytics' || pathname === '/dashboard/reports' },
    { name: 'Settings', href: '/dashboard/settings', active: pathname === '/dashboard/settings' },
  ];

  const isReviewsActive = pathname === '/dashboard/reviews' || pathname === '/dashboard/feedback';
  const isReportsActive = pathname === '/dashboard/analytics' || pathname === '/dashboard/reports';
  const isInvitesActive = pathname === '/dashboard/invites';
  const isSettingsActive = pathname === '/dashboard/settings';
  const isDashboardActive = pathname === '/dashboard';

  // Never render fallback/cached dashboard content before Clerk verifies an active session
  if (!clerkLoaded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="w-7 h-7 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (!isSignedIn) {
    return null;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans antialiased flex flex-col">
      {redirectingToTrialCheckout && (
        <div className="fixed inset-0 z-[100] bg-white/95 backdrop-blur-sm flex items-center justify-center p-6">
          <div className="max-w-sm w-full text-center space-y-4">
            <div className="w-10 h-10 border-3 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <h2 className="text-lg font-bold text-slate-900">Starting your 14-day free trial…</h2>
            <p className="text-xs text-slate-500">
              Redirecting you to secure Stripe Checkout ($0 due today).
            </p>
          </div>
        </div>
      )}
      {/* 1. TOP NAVIGATION BAR (Sticky) */}
      <header className="sticky top-0 z-50 bg-white/95 backdrop-blur border-b border-slate-200 shadow-2xs">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {/* Left: Brand Logo & Desktop Nav */}
          <div className="flex items-center gap-8">
            <Link
              href="/"
              className="cursor-pointer flex items-center gap-2.5 sm:gap-3 select-none hover:opacity-95 transition-opacity"
            >
              <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center text-white shadow-sm shrink-0">
                <Sparkles className="w-5 h-5 text-white" />
              </div>
              <span className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
                RATING<span className="text-blue-600">PULSE</span>
              </span>
            </Link>

            {/* Desktop Navigation Links */}
            <nav className="hidden md:flex items-center gap-6">
              {primaryNavItems.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className={`text-sm transition-colors ${
                    item.active
                      ? 'text-blue-600 font-semibold'
                      : 'text-slate-600 hover:text-slate-900 font-medium'
                  }`}
                >
                  {item.name}
                </Link>
              ))}
            </nav>
          </div>

          {/* Right: Actions & User Profile Menu */}
          <div className="flex items-center gap-2.5 sm:gap-3">
            {/* Desktop Quick-Action CTA */}
            <Link
              href="/dashboard/invites"
              className="hidden md:inline-flex bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs sm:text-sm px-3 sm:px-3.5 py-1.5 rounded-lg shadow-sm items-center gap-1.5 transition-colors shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send SMS Invite</span>
            </Link>

            <div className="relative" ref={dropdownRef}>
              <button
                type="button"
                onClick={() => setProfileDropdownOpen(!profileDropdownOpen)}
                className="flex items-center gap-2 p-1 sm:p-1.5 rounded-full hover:bg-slate-50 transition-colors cursor-pointer min-h-[44px] min-w-[44px] justify-center"
                aria-label="User profile menu"
              >
                <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 font-bold text-xs flex items-center justify-center ring-1 ring-slate-200 shrink-0">
                  {displayName.charAt(0).toUpperCase()}
                </div>
                <span className="hidden sm:inline-block text-xs font-semibold text-slate-700 max-w-[120px] truncate">
                  {displayName}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
              </button>

              {/* Profile Dropdown Menu */}
              {profileDropdownOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white rounded-xl border border-slate-200 shadow-xl p-1.5 z-50 text-xs text-slate-700 animate-in fade-in zoom-in-95 duration-100">
                  <div className="px-3 py-2 border-b border-slate-100 mb-1">
                    <div className="font-bold text-slate-900 truncate">{displayName}</div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      {initialBusiness?.name || profile.business_name || user?.email || 'RatingPulse Business'}
                    </div>
                  </div>

                  <Link
                    href="/dashboard/setup"
                    onClick={() => setProfileDropdownOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors"
                  >
                    <Building className="w-4 h-4 text-slate-400" />
                    <span>Switch Business</span>
                  </Link>

                  <Link
                    href="/dashboard"
                    onClick={() => setProfileDropdownOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors"
                  >
                    <LayoutDashboard className="w-4 h-4 text-slate-400" />
                    <span>Dashboard</span>
                  </Link>

                  <Link
                    href="/dashboard/settings"
                    onClick={() => setProfileDropdownOpen(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors"
                  >
                    <User className="w-4 h-4 text-slate-400" />
                    <span>Account</span>
                  </Link>

                  <div className="border-t border-slate-100 my-1" />

                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-rose-600 hover:bg-rose-50 transition-colors text-left cursor-pointer font-medium"
                  >
                    <LogOut className="w-4 h-4 text-rose-600" />
                    <span>Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* 1.5 PREVIEW MODE BANNER (plan_status === 'none' / no active Stripe subscription) */}
      {isPreviewMode && (
        <div className="bg-blue-50 border-b border-blue-200/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-8 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start sm:items-center gap-2.5 text-xs sm:text-sm text-blue-950">
              <Sparkles className="w-4 h-4 text-blue-600 shrink-0 mt-0.5 sm:mt-0" />
              <p className="leading-snug">
                <strong className="font-bold">You&apos;re in Preview Mode.</strong>{' '}
                Explore the dashboard free, or start your 14-day full-access trial ($0 today, $49/mo after 14 days, credit card required) to send live SMS &amp; email review invites.
              </p>
            </div>
            <button
              type="button"
              onClick={handleStartTrialFromBanner}
              disabled={startingBannerCheckout}
              className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-60"
            >
              {startingBannerCheckout ? (
                <>
                  <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Redirecting…</span>
                </>
              ) : (
                <span>Start 14-Day Free Trial</span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* 2. MAIN DASHBOARD CANVAS */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 pb-24 pt-4 sm:px-6 md:px-8 md:py-8">
        {children}
      </main>

      {/* 3. MOBILE FIXED BOTTOM NAVIGATION DOCK */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-white/95 backdrop-blur-md border-t border-slate-200 px-3 py-1.5 flex justify-around items-center safe-area-pb shadow-[0_-4px_12px_rgba(0,0,0,0.05)]">
        {/* Dashboard */}
        <Link
          href="/dashboard"
          className={`flex flex-col items-center justify-center flex-1 py-1 min-h-[44px] transition-colors ${
            isDashboardActive ? 'text-blue-600' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <LayoutDashboard className="w-5 h-5" />
          <span className={`text-[10px] mt-1 ${isDashboardActive ? 'font-bold' : 'font-medium'}`}>
            Overview
          </span>
        </Link>

        {/* Reviews */}
        <Link
          href="/dashboard/reviews"
          className={`flex flex-col items-center justify-center flex-1 py-1 min-h-[44px] transition-colors ${
            isReviewsActive ? 'text-blue-600' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <MessageSquare className="w-5 h-5" />
          <span className={`text-[10px] mt-1 ${isReviewsActive ? 'font-bold' : 'font-medium'}`}>
            Reviews
          </span>
        </Link>

        {/* Center Elevated Action: Send SMS Invite */}
        <Link
          href="/dashboard/invites"
          className="flex flex-col items-center justify-center -mt-5 px-2 group min-h-[44px]"
        >
          <div
            className={`w-12 h-12 rounded-full flex items-center justify-center shadow-lg ring-4 ring-white transition-transform active:scale-95 ${
              isInvitesActive
                ? 'bg-blue-700 shadow-blue-600/40 text-white'
                : 'bg-blue-600 hover:bg-blue-700 shadow-blue-500/30 text-white'
            }`}
          >
            <Send className="w-5 h-5" />
          </div>
          <span
            className={`text-[10px] mt-1 ${
              isInvitesActive ? 'font-bold text-blue-600' : 'font-semibold text-slate-700'
            }`}
          >
            Send Invite
          </span>
        </Link>

        {/* Reports */}
        <Link
          href="/dashboard/analytics"
          className={`flex flex-col items-center justify-center flex-1 py-1 min-h-[44px] transition-colors ${
            isReportsActive ? 'text-blue-600' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <TrendingUp className="w-5 h-5" />
          <span className={`text-[10px] mt-1 ${isReportsActive ? 'font-bold' : 'font-medium'}`}>
            Reports
          </span>
        </Link>

        {/* Settings */}
        <Link
          href="/dashboard/settings"
          className={`flex flex-col items-center justify-center flex-1 py-1 min-h-[44px] transition-colors ${
            isSettingsActive ? 'text-blue-600' : 'text-slate-500 hover:text-slate-900'
          }`}
        >
          <Settings className="w-5 h-5" />
          <span className={`text-[10px] mt-1 ${isSettingsActive ? 'font-bold' : 'font-medium'}`}>
            Settings
          </span>
        </Link>
      </nav>
    </div>
  );
}
