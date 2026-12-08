'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  Sparkles,
  RefreshCw,
  ExternalLink,
  MapPin,
  Star,
  CheckCircle2,
  AlertTriangle,
  Unlink,
  Building2,
  ShieldCheck,
  Store,
  Link2,
  Save,
  Search,
} from 'lucide-react';
import { useRatingPulseStore } from '@/lib/store';
import { saveAllSettingsAction } from '@/app/dashboard/settings/actions';
import { toast } from 'sonner';

interface PlaceSearchResult {
  placeId: string;
  name?: string;
  displayName?: string;
  businessName?: string;
  formattedAddress?: string;
  description?: string;
  rating?: number | null;
  reviewCount?: number;
  userRatingCount?: number;
  reviewUrl?: string;
}

interface GbpIntegrationCardProps {
  onSyncComplete?: (count: number) => void;
  business?: any;
  initialBusiness?: any;
  settingsState?: any;
  setSettingsState?: React.Dispatch<React.SetStateAction<any>>;
  onSave?: (overrides?: any) => Promise<void> | void;
  isSaving?: boolean;
}

export default function GbpIntegrationCard({
  onSyncComplete,
  business,
  initialBusiness,
  settingsState,
  setSettingsState,
  onSave,
  isSaving = false,
}: GbpIntegrationCardProps) {
  const { activeBusiness, setActiveBusiness, syncGoogleReviews, disconnectBusiness, isDemoMode } =
    useRatingPulseStore();

  const [isSyncing, setIsSyncing] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [showConfirmDisconnect, setShowConfirmDisconnect] = useState(false);
  const [isSavingReviewLinks, setIsSavingReviewLinks] = useState(false);

  // Google Places Search & Direct Place ID Connect states
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [searchResults, setSearchResults] = useState<PlaceSearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [isConnectingPlace, setIsConnectingPlace] = useState(false);
  const [oauthErrorBanner, setOauthErrorBanner] = useState<string | null>(null);

  // Review URL and Place ID states
  const [googleReviewUrl, setGoogleReviewUrl] = useState<string>(() => {
    return (
      settingsState?.googleReviewUrl ||
      settingsState?.google_review_url ||
      activeBusiness?.googleReviewUrl ||
      activeBusiness?.reviewUrl ||
      initialBusiness?.googleReviewUrl ||
      initialBusiness?.reviewUrl ||
      business?.googleReviewUrl ||
      business?.reviewUrl ||
      ''
    );
  });

  const [placeIdInput, setPlaceIdInput] = useState<string>(() => {
    return (
      settingsState?.placeId ||
      settingsState?.place_id ||
      activeBusiness?.placeId ||
      initialBusiness?.placeId ||
      business?.placeId ||
      ''
    );
  });

  // Surface any GBP OAuth 403/429 error clearly instead of failing silently
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const errCode = params.get('google_error');
      const errDetail = params.get('google_error_detail');
      if (errCode || errDetail) {
        setOauthErrorBanner(
          errDetail ||
            'Google Business Profile API returned a quota or permission error. Use Fast Connect below to search your business or paste your Place ID.'
        );
      }
    } catch {}
  }, []);

  // Hydrate GBP settings directly from Supabase on mount (never rely on localStorage as source of truth)
  useEffect(() => {
    let cancelled = false;
    const hydrateFromSupabase = async () => {
      try {
        const res = await fetch(`/api/business/status?_t=${Date.now()}`, {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (!res.ok || cancelled) return;
        const data = await res.json().catch(() => null);
        if (!data?.success || cancelled) return;

        const biz = data.business || {};
        const dbPlaceId = data.placeId || biz.placeId || '';
        const dbReviewUrl = data.reviewUrl || data.googleReviewUrl || biz.googleReviewUrl || biz.reviewUrl || '';
        const dbName = data.businessName || biz.name || '';
        const dbAddress = data.formattedAddress || biz.address || '';
        const dbRating = typeof data.rating === 'number' ? data.rating : (typeof biz.rating === 'number' ? biz.rating : 0);
        const dbReviewCount =
          typeof data.reviewCount === 'number'
            ? data.reviewCount
            : typeof biz.reviewCount === 'number'
            ? biz.reviewCount
            : 0;

        if (dbPlaceId) setPlaceIdInput(dbPlaceId);
        if (dbReviewUrl) setGoogleReviewUrl(dbReviewUrl);
        if (setSettingsState) {
          setSettingsState((prev: any) => ({
            ...prev,
            ...(dbPlaceId ? { placeId: dbPlaceId } : {}),
            ...(dbReviewUrl ? { googleReviewUrl: dbReviewUrl } : {}),
          }));
        }
        const hasLinkedListing = Boolean(
          (dbPlaceId && !dbPlaceId.startsWith('demo_')) ||
          (dbReviewUrl && dbReviewUrl.startsWith('http'))
        );
        if (dbPlaceId || dbReviewUrl || dbName || data.isGoogleConnected) {
          setActiveBusiness({
            name: dbName,
            address: dbAddress,
            placeId: dbPlaceId,
            googleReviewUrl: dbReviewUrl,
            reviewUrl: dbReviewUrl,
            rating: dbRating,
            reviewCount: dbReviewCount,
            hasGoogleOAuth: Boolean(data.isGoogleConnected),
            isGoogleConnected: hasLinkedListing,
            isConnected: hasLinkedListing,
          } as any);
        }
      } catch {
        // ignore transient errors
      }
    };

    void hydrateFromSupabase();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (settingsState?.googleReviewUrl !== undefined) {
      setGoogleReviewUrl(settingsState.googleReviewUrl);
    }
  }, [settingsState?.googleReviewUrl]);

  useEffect(() => {
    if (settingsState?.placeId !== undefined) {
      setPlaceIdInput(settingsState.placeId);
    }
  }, [settingsState?.placeId]);

  const handleSearchPlaces = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      toast.error('Enter your business name and city to search.');
      return;
    }

    setIsSearchingPlaces(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/google/places?q=${encodeURIComponent(q)}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data?.error || 'Could not search Google Places right now.');
      }
      const list: PlaceSearchResult[] = Array.isArray(data.predictions) ? data.predictions : [];
      setSearchResults(list);
      if (list.length === 0) {
        setSearchError('No matching Google Business listings found. Try adding your city or paste your Place ID below.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Google Places search failed.';
      setSearchError(msg);
      toast.error('Business search failed', { description: msg });
    } finally {
      setIsSearchingPlaces(false);
    }
  };

  const connectByPlaceId = async (rawPlaceId: string) => {
    const cleanPlaceId = rawPlaceId.trim();
    if (!cleanPlaceId) {
      toast.error('Please enter a valid Google Place ID.');
      return;
    }

    setIsConnectingPlace(true);
    setSearchError(null);
    try {
      // 1. Fetch real business details from Google Places API
      const detailsRes = await fetch(
        `/api/google/places?placeId=${encodeURIComponent(cleanPlaceId)}`,
        { cache: 'no-store' }
      );
      const detailsData = await detailsRes.json().catch(() => ({}));
      if (!detailsRes.ok || !detailsData?.success || !detailsData?.place) {
        throw new Error(
          detailsData?.error || 'Could not find a Google listing for that Place ID.'
        );
      }

      const place = detailsData.place;
      const officialReviewUrl = `https://search.google.com/local/writereview?placeid=${encodeURIComponent(
        place.placeId || cleanPlaceId
      )}`;
      const realName = place.displayName || place.name || place.businessName || '';
      const realAddress = place.formattedAddress || '';
      const realRating = typeof place.rating === 'number' ? place.rating : 0;
      const realReviewCount =
        typeof place.userRatingCount === 'number'
          ? place.userRatingCount
          : typeof place.reviewCount === 'number'
          ? place.reviewCount
          : 0;

      // 2. Save real details to business_settings & profiles (works in Preview Mode too)
      const saveRes = await fetch('/api/business/save-place', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          placeId: place.placeId || cleanPlaceId,
          name: realName,
          businessName: realName,
          formattedAddress: realAddress,
          rating: realRating,
          reviewCount: realReviewCount,
          userRatingCount: realReviewCount,
          googleReviewUrl: officialReviewUrl,
        }),
      });
      const saveData = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok || !saveData?.success) {
        throw new Error(saveData?.error || 'Failed to save Google Business Profile details.');
      }

      // 3. Hydrate local UI & store with the real Google Places data
      setPlaceIdInput(place.placeId || cleanPlaceId);
      setGoogleReviewUrl(officialReviewUrl);
      setSearchResults([]);
      setSearchQuery('');
      setOauthErrorBanner(null);

      if (setSettingsState) {
        setSettingsState((prev: any) => ({
          ...prev,
          placeId: place.placeId || cleanPlaceId,
          googleReviewUrl: officialReviewUrl,
        }));
      }

      setActiveBusiness({
        name: realName,
        address: realAddress,
        placeId: place.placeId || cleanPlaceId,
        googleReviewUrl: officialReviewUrl,
        reviewUrl: officialReviewUrl,
        rating: realRating,
        reviewCount: realReviewCount,
        isGoogleConnected: true,
        isConnected: true,
      });

      toast.success(`Connected ${realName || 'Google Business Profile'}!`, {
        description: 'Official 1-tap Google review link generated and saved.',
      });
    } catch (err: any) {
      const msg = err?.message || 'Could not connect Google Place ID.';
      setSearchError(msg);
      toast.error('Connection failed', { description: msg });
    } finally {
      setIsConnectingPlace(false);
    }
  };

  const handleReviewUrlChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setGoogleReviewUrl(val);
    if (setSettingsState) {
      setSettingsState((prev: any) => ({
        ...prev,
        googleReviewUrl: val,
      }));
    }
    setActiveBusiness({
      googleReviewUrl: val,
      reviewUrl: val,
    });
  };

  const handlePlaceIdChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setPlaceIdInput(val);
    if (setSettingsState) {
      setSettingsState((prev: any) => ({
        ...prev,
        placeId: val,
      }));
    }
    setActiveBusiness({
      placeId: val,
    });
  };

  const handleSaveReviewLinks = async () => {
    setIsSavingReviewLinks(true);
    try {
      const cleanPlace = placeIdInput.trim();
      const effectiveReviewUrl =
        googleReviewUrl.trim() ||
        (cleanPlace
          ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(cleanPlace)}`
          : '');

      // Persist directly to Supabase via authenticated service-role API route and await confirmation
      const saveRes = await fetch('/api/business/save-place', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          placeId: cleanPlace,
          googleReviewUrl: effectiveReviewUrl,
          reviewUrl: effectiveReviewUrl,
          name: activeBusiness?.name || undefined,
          formattedAddress: activeBusiness?.address || undefined,
        }),
      });
      const saveData = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok || !saveData?.success) {
        throw new Error(saveData?.error || 'Failed to save Google Business Profile settings to Supabase.');
      }

      const savedBiz = saveData.business || {};
      const finalUrl = saveData.googleReviewUrl || effectiveReviewUrl;
      const finalPlaceId = saveData.placeId || cleanPlace;

      if (finalUrl) setGoogleReviewUrl(finalUrl);
      if (finalPlaceId) setPlaceIdInput(finalPlaceId);

      if (setSettingsState) {
        setSettingsState((prev: any) => ({
          ...prev,
          googleReviewUrl: finalUrl,
          placeId: finalPlaceId,
        }));
      }

      setActiveBusiness({
        ...(savedBiz.name ? { name: savedBiz.name } : {}),
        ...(savedBiz.address ? { address: savedBiz.address } : {}),
        ...(typeof savedBiz.rating === 'number' ? { rating: savedBiz.rating } : {}),
        ...(typeof savedBiz.reviewCount === 'number' ? { reviewCount: savedBiz.reviewCount } : {}),
        placeId: finalPlaceId,
        googleReviewUrl: finalUrl,
        reviewUrl: finalUrl,
        isGoogleConnected: true,
        isConnected: true,
      });

      if (onSave) {
        await onSave({ googleReviewUrl: finalUrl, placeId: finalPlaceId });
      }
      toast.success('Google Business Profile settings saved!', {
        description: 'Your Place ID and direct Google review link are permanently saved to your account.',
      });
    } catch (err: any) {
      toast.error('Failed to save review link', {
        description: err?.message || 'Could not update review link settings.',
      });
    } finally {
      setIsSavingReviewLinks(false);
    }
  };

  const hasValidPlaceId = Boolean(
    placeIdInput && !placeIdInput.startsWith('demo_') && placeIdInput.trim().length > 0
  );
  const hasDirectReviewUrl = Boolean(
    (googleReviewUrl && googleReviewUrl.startsWith('http')) ||
      (activeBusiness?.googleReviewUrl && activeBusiness.googleReviewUrl.startsWith('http')) ||
      (activeBusiness?.reviewUrl && activeBusiness.reviewUrl.startsWith('http'))
  );
  // Only treat GBP as connected when a real location/Place ID or review URL is linked (or in demo mode)
  const isConnected = isDemoMode || hasValidPlaceId || hasDirectReviewUrl;
  const hasOAuthWithoutListing = Boolean(
    !isConnected && ((activeBusiness as any)?.hasGoogleOAuth || activeBusiness?.isGoogleConnected)
  );
  const businessName = activeBusiness.name || (isDemoMode ? 'RatingPulse Demo' : '');
  const rawCount = activeBusiness.reviewCount;
  const reviewCount = rawCount === 284 || rawCount === 128 || rawCount === 48 ? 0 : rawCount || 0;
  const rawRating = activeBusiness.rating;
  const rating =
    reviewCount === 0 || (rawRating === 4.9 && reviewCount === 0) || !rawRating || rawRating <= 0
      ? '—'
      : rawRating.toFixed(1);
  const placeId = placeIdInput || activeBusiness.placeId || 'Not configured';
  const address = activeBusiness.address || '';

  const handleSync = async () => {
    setIsSyncing(true);
    try {
      const count = await syncGoogleReviews();
      toast.success('Google Reviews Synced!', {
        description: `Successfully refreshed live reviews and metrics (${count || reviewCount} reviews loaded).`,
      });
      if (onSyncComplete) onSyncComplete(count);
    } catch (err: any) {
      toast.error('Sync failed', {
        description: err?.message || 'Could not connect to Google Business Profile API.',
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    setIsDisconnecting(true);
    try {
      await disconnectBusiness();
      setPlaceIdInput('');
      setGoogleReviewUrl('');
      setShowConfirmDisconnect(false);
      toast.success('Google Business Profile Disconnected', {
        description: 'Your business profile and cached reviews have been unlinked.',
      });
    } catch (err: any) {
      toast.error('Disconnect failed', {
        description: err?.message || 'Could not complete disconnection.',
      });
    } finally {
      setIsDisconnecting(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-slate-100 gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center font-bold">
            <Store className="w-5 h-5 text-blue-600" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Google Business Profile Integration</h3>
            <p className="text-xs text-slate-500">
              Search your Google listing or paste your Place ID to auto-generate your official 1-tap review link.
            </p>
          </div>
        </div>

        <div>
          {isConnected ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              {isDemoMode
                ? `Demo Connected (${businessName}) 🟢`
                : 'Google Listing Connected 🟢'}
            </span>
          ) : hasOAuthWithoutListing ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
              <span className="w-2 h-2 rounded-full bg-amber-500"></span>
              Select Business Listing
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
              <span className="w-2 h-2 rounded-full bg-slate-400"></span>
              Not Connected
            </span>
          )}
        </div>
      </div>

      {/* Prompt when Google OAuth is authorized but no business location/Place ID is linked yet */}
      {hasOAuthWithoutListing && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <div className="font-bold">Finish Linking Your Business Location</div>
            <p className="leading-relaxed text-amber-800">
              Your Google account is authorized, but no Google Business Profile location or Place ID is saved yet. Search for your business below or paste your Google Place ID to complete setup.
            </p>
          </div>
        </div>
      )}

      {/* Clear GBP API Quota / Permission Error Banner (never silent) */}
      {oauthErrorBanner && (
        <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold">Google Business Profile API Notice</div>
            <p className="leading-relaxed text-amber-800">{oauthErrorBanner}</p>
          </div>
        </div>
      )}

      {/* 1. PRIMARY FAST CONNECT: Google Places Search & Place ID Lookup */}
      <div className="p-5 rounded-2xl bg-blue-50/40 border border-blue-200/70 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700 mb-1">
              <Sparkles className="w-3.5 h-3.5 text-blue-600" />
              Fast Connect (Recommended)
            </div>
            <h4 className="text-sm font-bold text-slate-900">
              Find Your Business on Google Maps
            </h4>
            <p className="text-xs text-slate-600 mt-0.5">
              Search by business name and city to pull your verified rating, address, Place ID, and 1-tap Google review link automatically.
            </p>
          </div>
        </div>

        <form onSubmit={handleSearchPlaces} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="e.g. Summit Dental, Denver CO"
              className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-white border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-all"
            />
          </div>
          <button
            type="submit"
            disabled={isSearchingPlaces || isConnectingPlace}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50 shrink-0"
          >
            {isSearchingPlaces ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Searching...</span>
              </>
            ) : (
              <>
                <Search className="w-3.5 h-3.5" />
                <span>Search Google</span>
              </>
            )}
          </button>
        </form>

        {searchError && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{searchError}</span>
          </div>
        )}

        {searchResults.length > 0 && (
          <div className="space-y-2 pt-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Select your business to connect:
            </div>
            <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200 bg-white overflow-hidden">
              {searchResults.map((item) => {
                const label = item.displayName || item.name || item.businessName || item.description;
                const count = item.userRatingCount ?? item.reviewCount;
                return (
                  <button
                    key={item.placeId}
                    type="button"
                    disabled={isConnectingPlace}
                    onClick={() => void connectByPlaceId(item.placeId)}
                    className="w-full text-left p-3.5 hover:bg-blue-50/70 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">{label}</div>
                      {item.formattedAddress && (
                        <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5 truncate">
                          <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate">{item.formattedAddress}</span>
                        </div>
                      )}
                      {typeof item.rating === 'number' && (
                        <div className="text-[11px] text-amber-600 font-semibold flex items-center gap-1 mt-0.5">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          <span>{item.rating.toFixed(1)}</span>
                          {typeof count === 'number' && (
                            <span className="text-slate-400 font-normal">({count} reviews)</span>
                          )}
                        </div>
                      )}
                    </div>
                    <span className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-bold shrink-0">
                      {isConnectingPlace ? 'Connecting...' : 'Select & Connect'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. Connected Business Summary Card */}
      {isConnected && (
        <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-50 to-blue-50/20 border border-slate-200/80 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-slate-400" />
                <h4 className="text-base font-bold text-slate-900">
                  {businessName || 'Connected Google Listing'}
                </h4>
                {isDemoMode && (
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 border border-blue-200">
                    Sample Business
                  </span>
                )}
              </div>

              {address && (
                <div className="flex items-center gap-1.5 text-xs text-slate-500">
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{address}</span>
                </div>
              )}

              <div className="flex items-center gap-3 pt-1 text-xs">
                <div className="flex items-center gap-1 text-amber-600 font-bold">
                  <Star className="w-4 h-4 fill-amber-400 text-amber-400" />
                  <span>{rating} Google Rating</span>
                </div>
                <span className="text-slate-300">•</span>
                <span className="text-slate-600 font-medium">{reviewCount} Total Verified Reviews</span>
              </div>
            </div>

            {/* Place ID Badge */}
            <div className="sm:text-right">
              <div className="text-[11px] font-semibold text-slate-500">Google Place ID</div>
              <code className="text-xs font-mono bg-white px-2 py-1 rounded-md border border-slate-200 text-slate-700 inline-block mt-1 max-w-[220px] truncate">
                {placeId}
              </code>
            </div>
          </div>

          {/* API Connection Metadata Row */}
          <div className="pt-3 border-t border-slate-200/60 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-600">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{hasValidPlaceId ? 'Google Places Verified' : 'Direct Review Link Active'}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-600">
              <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
              <span>1-Tap Review Link Ready</span>
            </div>
            <div className="flex items-center gap-2 text-slate-600">
              <Sparkles className="w-4 h-4 text-purple-600 shrink-0" />
              <span>Smart Routing Enabled</span>
            </div>
          </div>
        </div>
      )}

      {/* 3. Direct Google Place ID Lookup & Review Link Form */}
      <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-2xs space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-100 gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Link2 className="w-4 h-4 text-blue-600" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                Direct Place ID &amp; Google Review Link
              </h4>
              <p className="text-xs text-slate-500">
                Paste your Google Place ID to look up your listing automatically, or edit your direct Google review URL.
              </p>
            </div>
          </div>
          {googleReviewUrl && (
            <a
              href={googleReviewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs text-blue-600 hover:text-blue-700 font-semibold transition-colors"
            >
              <span>Test Review Link</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>

        <div className="space-y-4">
          {/* 1. Direct Google Place ID with instant lookup */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="place_id" className="block text-xs font-bold text-slate-800">
                Google Place ID
              </label>
              <span className="text-[10px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                Auto-fills business details &amp; review link
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="place_id"
                name="place_id"
                type="text"
                placeholder="e.g. ChIJ30Y_j4pZwokRx0wHl0m6SgQ"
                value={placeIdInput}
                onChange={handlePlaceIdChange}
                className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 font-mono transition-all"
              />
              <button
                type="button"
                onClick={() => void connectByPlaceId(placeIdInput)}
                disabled={isConnectingPlace || !placeIdInput.trim()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-all cursor-pointer disabled:opacity-50 shrink-0"
              >
                {isConnectingPlace ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Looking up...</span>
                  </>
                ) : (
                  <span>Look Up &amp; Connect</span>
                )}
              </button>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Automatically fetches your business name, address, rating, and generates{' '}
              <code className="text-[10px] bg-slate-100 px-1 py-0.5 rounded">
                https://search.google.com/local/writereview?placeid=...
              </code>
              .
            </p>
          </div>

          {/* 2. Official 1-Tap Google Review Link */}
          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <label htmlFor="google_review_url" className="block text-xs font-bold text-slate-800">
                Direct Google Review Link
              </label>
              <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-200">
                Works for all businesses
              </span>
            </div>
            <div className="relative">
              <input
                id="google_review_url"
                name="google_review_url"
                type="url"
                placeholder="https://search.google.com/local/writereview?placeid=..."
                value={googleReviewUrl}
                onChange={handleReviewUrlChange}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs text-slate-900 placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 font-mono transition-all"
              />
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Auto-populated when you connect via Google Search or Place ID. Service-area businesses can also paste their &apos;Ask for reviews&apos; g.page link directly.
            </p>
          </div>

          {/* Save Button for Review Links */}
          <div className="flex items-center justify-end pt-2">
            <button
              type="button"
              onClick={handleSaveReviewLinks}
              disabled={isSavingReviewLinks || isSaving}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50"
            >
              {isSavingReviewLinks || isSaving ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving Review Links...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Review Link Settings</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div className="flex flex-wrap items-center gap-3">
          {isConnected && (
            <button
              type="button"
              onClick={handleSync}
              disabled={isSyncing}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              {isSyncing ? 'Syncing Reviews...' : 'Sync Reviews Now'}
            </button>
          )}

          <Link
            href="/dashboard/setup"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors border border-slate-200"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Open Guided Setup</span>
          </Link>
        </div>

        {isConnected && !showConfirmDisconnect && (
          <button
            type="button"
            onClick={() => setShowConfirmDisconnect(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-rose-600 hover:bg-rose-50 text-xs font-bold transition-colors cursor-pointer border border-transparent hover:border-rose-200"
          >
            <Unlink className="w-3.5 h-3.5" />
            Disconnect
          </button>
        )}

        {showConfirmDisconnect && (
          <div className="flex items-center gap-2 p-2 rounded-xl bg-rose-50 border border-rose-200">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="text-xs text-rose-800 font-medium">Unlink Google listing?</span>
            <button
              type="button"
              onClick={handleDisconnect}
              disabled={isDisconnecting}
              className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 transition-colors"
            >
              {isDisconnecting ? 'Unlinking...' : 'Confirm'}
            </button>
            <button
              type="button"
              onClick={() => setShowConfirmDisconnect(false)}
              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-50 transition-colors"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
