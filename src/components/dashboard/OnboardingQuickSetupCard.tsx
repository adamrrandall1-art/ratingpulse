'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useUser } from '@clerk/nextjs';
import {
  CheckCircle2,
  User,
  MapPin,
  ArrowRight,
  Sparkles,
  Loader2,
  Save,
  Link2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useRatingPulseStore } from '@/lib/store';

interface OnboardingQuickSetupCardProps {
  isBusinessLinked: boolean;
  isOAuthOnly: boolean;
}

const isPlaceholderName = (val?: string | null) => {
  const cleaned = (val || '').trim().toLowerCase();
  return !cleaned || cleaned === 'business owner' || cleaned === 'user' || cleaned === 'admin';
};

export default function OnboardingQuickSetupCard({
  isBusinessLinked,
  isOAuthOnly,
}: OnboardingQuickSetupCardProps) {
  const { user: clerkUser } = useUser();
  const { profile, updateProfile, setActiveBusiness, isDemoMode } = useRatingPulseStore();

  const resolvedExistingName =
    (!isPlaceholderName(profile?.full_name) ? profile?.full_name?.trim() : '') ||
    (!isPlaceholderName(clerkUser?.fullName) ? clerkUser?.fullName?.trim() : '') ||
    '';

  const [adminName, setAdminName] = useState(resolvedExistingName);
  const [isAdminNameSaved, setIsAdminNameSaved] = useState(Boolean(resolvedExistingName));
  const [isSavingName, setIsSavingName] = useState(false);

  const [placeInput, setPlaceInput] = useState('');
  const [isSavingPlace, setIsSavingPlace] = useState(false);

  useEffect(() => {
    if (resolvedExistingName && !adminName) {
      setAdminName(resolvedExistingName);
      setIsAdminNameSaved(true);
    }
  }, [resolvedExistingName, adminName]);

  // Never show in Demo Mode, and hide automatically once both steps are complete
  if (isDemoMode || (isBusinessLinked && isAdminNameSaved)) {
    return null;
  }

  const completedSteps = (isAdminNameSaved ? 1 : 0) + (isBusinessLinked ? 1 : 0);

  const handleSaveAdminName = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = adminName.trim();
    if (!cleaned) {
      toast.error('Please enter your name');
      return;
    }

    setIsSavingName(true);
    try {
      const res = await fetch('/api/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: cleaned }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Could not save your name');
      }

      await updateProfile({ full_name: cleaned });
      setIsAdminNameSaved(true);
      toast.success('Admin name saved!', {
        description: `Welcome, ${cleaned.split(/\s+/)[0]}!`,
      });
    } catch (err: any) {
      toast.error('Failed to save name', {
        description: err?.message || 'Please try again.',
      });
    } finally {
      setIsSavingName(false);
    }
  };

  const handleQuickConnectPlace = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = placeInput.trim();
    if (!trimmed) {
      toast.error('Enter a Google Place ID or direct Google Review URL');
      return;
    }

    setIsSavingPlace(true);
    try {
      const res = await fetch('/api/business/save-place', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ input: trimmed }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || 'Could not link Google Business Profile');
      }

      const savedPlaceId = data.placeId || data.business?.placeId || '';
      const savedReviewUrl = data.googleReviewUrl || data.reviewUrl || data.business?.googleReviewUrl || '';
      const savedName = data.businessName || data.business?.name || 'My Business';
      const savedAddress = data.formattedAddress || data.business?.address || '';
      const savedRating = Number(data.rating ?? data.business?.rating) || 0;
      const savedReviewCount = Number(data.reviewCount ?? data.business?.reviewCount) || 0;

      setActiveBusiness({
        name: savedName,
        address: savedAddress,
        placeId: savedPlaceId,
        googleReviewUrl: savedReviewUrl,
        reviewUrl: savedReviewUrl,
        rating: savedRating,
        reviewCount: savedReviewCount,
        isGoogleConnected: true,
        isConnected: true,
      });

      await updateProfile({
        business_name: savedName,
        google_place_id: savedPlaceId,
        formatted_address: savedAddress,
        review_url: savedReviewUrl,
        google_rating: savedRating,
        google_review_count: savedReviewCount,
        google_connected: true,
      });

      setPlaceInput('');
      toast.success(`Connected ${savedName}!`, {
        description: 'Your Google Business Profile and 1-tap review link are now active.',
      });
    } catch (err: any) {
      toast.error('Could not link business', {
        description: err?.message || 'Check your Place ID or search by name in Business Settings.',
      });
    } finally {
      setIsSavingPlace(false);
    }
  };

  return (
    <section className="w-full max-w-full overflow-hidden bg-gradient-to-br from-blue-50/80 via-white to-indigo-50/50 rounded-2xl border border-blue-200/80 p-4 sm:p-6 shadow-xs space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700 mb-1">
            <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span>Quick Start Setup ({completedSteps}/2 Complete)</span>
          </div>
          <h2 className="text-base sm:text-lg font-bold text-slate-900 break-words">
            Finish setting up your RatingPulse workspace
          </h2>
          <p className="text-xs text-slate-600 mt-0.5 break-words">
            Complete these two quick steps right here—no hunting through settings tabs required.
          </p>
        </div>
      </div>

      {/* 2-Step Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Step 1: Admin Name */}
        <div
          className={`w-full max-w-full min-w-0 rounded-xl border p-4 space-y-3 ${
            isAdminNameSaved
              ? 'bg-emerald-50/50 border-emerald-200'
              : 'bg-white border-slate-200 shadow-2xs'
          }`}
        >
          <div className="flex items-start justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  isAdminNameSaved
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-blue-100 text-blue-700'
                }`}
              >
                {isAdminNameSaved ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <User className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                  1. Set Your Admin Name
                </h3>
                <p className="text-[11px] text-slate-500 break-words">
                  {isAdminNameSaved
                    ? `Saved as ${adminName}`
                    : 'Personalizes your dashboard profile and owner notifications.'}
                </p>
              </div>
            </div>
            {isAdminNameSaved && (
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 shrink-0">
                Done
              </span>
            )}
          </div>

          {!isAdminNameSaved && (
            <form onSubmit={handleSaveAdminName} className="flex flex-col sm:flex-row gap-2 min-w-0">
              <input
                type="text"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="e.g. Alex Rivera"
                className="flex-1 min-w-0 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={isSavingName}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50 shrink-0"
              >
                {isSavingName ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>Save Name</span>
              </button>
            </form>
          )}
        </div>

        {/* Step 2: Connect Google Business Profile Location / Place ID */}
        <div
          className={`w-full max-w-full min-w-0 rounded-xl border p-4 space-y-3 ${
            isBusinessLinked
              ? 'bg-emerald-50/50 border-emerald-200'
              : 'bg-white border-slate-200 shadow-2xs'
          }`}
        >
          <div className="flex items-start justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  isBusinessLinked
                    ? 'bg-emerald-100 text-emerald-700'
                    : 'bg-blue-100 text-blue-700'
                }`}
              >
                {isBusinessLinked ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <MapPin className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                  2. Link Your Google Business Location
                </h3>
                <p className="text-[11px] text-slate-500 break-words">
                  {isBusinessLinked
                    ? 'Your Google Business Profile listing and 1-tap review link are active.'
                    : isOAuthOnly
                    ? 'Google account authorized—now paste your Place ID or search your listing to finish.'
                    : 'Paste your Google Place ID below or search by business name to auto-generate your 1-tap review link.'}
                </p>
              </div>
            </div>
            {isBusinessLinked && (
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 shrink-0">
                Done
              </span>
            )}
          </div>

          {!isBusinessLinked && (
            <div className="space-y-2.5">
              <form onSubmit={handleQuickConnectPlace} className="flex flex-col sm:flex-row gap-2 min-w-0">
                <input
                  type="text"
                  value={placeInput}
                  onChange={(e) => setPlaceInput(e.target.value)}
                  placeholder="Paste Google Place ID (ChIJ...) or Review URL"
                  className="flex-1 min-w-0 w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
                <button
                  type="submit"
                  disabled={isSavingPlace}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50 shrink-0"
                >
                  {isSavingPlace ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Link2 className="w-3.5 h-3.5" />
                  )}
                  <span>Link Listing</span>
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                <span className="text-slate-500">Don&apos;t have your Place ID handy?</span>
                <Link
                  href="/dashboard/settings"
                  className="inline-flex items-center gap-1 font-bold text-blue-600 hover:text-blue-700 hover:underline"
                >
                  <span>Search by Business Name</span>
                  <ArrowRight className="w-3 h-3" />
                </Link>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
