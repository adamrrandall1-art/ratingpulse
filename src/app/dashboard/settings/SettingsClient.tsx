'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Settings,
  ShieldCheck,
  Sparkles,
  Smartphone,
  CreditCard,
  CheckCircle2,
  RefreshCw,
  Save,
  ExternalLink,
  Store,
  User,
  KeyRound,
  Lock,
  Flame,
  Globe,
} from 'lucide-react';
import { useRatingPulseStore, isBusinessConnected } from '@/lib/store';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { useAuth } from '@/lib/auth-context';
import { useUser } from '@clerk/nextjs';
import { toast } from 'sonner';
import { saveAllSettingsAction, saveSettingsAction } from './actions';

import GbpIntegrationCard from '@/components/settings/GbpIntegrationCard';
import AiPersonaCard, { BrandVoiceType } from '@/components/settings/AiPersonaCard';
import MessagingChannelsCard from '@/components/settings/MessagingChannelsCard';
import ComplianceSettingsCard from '@/components/settings/ComplianceSettingsCard';
import BillingSection from '@/components/dashboard/BillingSection';

type TabKey = 'gbp' | 'ai' | 'ai-persona' | 'channels' | 'compliance' | 'billing';

const STORAGE_KEY = 'rp_persisted_settings_v1';
const TAB_STORAGE_KEY = 'rp_settings_tab';

const SETTINGS_TABS: { key: TabKey; label: string; icon: React.ElementType }[] = [
  { key: 'gbp', label: 'Google Business Profile', icon: Store },
  { key: 'ai', label: 'AI Reply Persona', icon: Sparkles },
  { key: 'channels', label: 'SMS & Email Channels', icon: Smartphone },
  { key: 'compliance', label: 'Legal & Quiet Hours', icon: ShieldCheck },
  { key: 'billing', label: 'Account & Billing', icon: CreditCard },
];

interface SettingsClientProps {
  initialBusiness?: any;
  initialNotificationSettings?: any;
  initialSettings?: any;
  initialProfile?: any;
  settingsId?: string;
}

export default function SettingsClient({
  initialBusiness,
  initialNotificationSettings,
  initialSettings,
  initialProfile,
  settingsId,
}: SettingsClientProps) {
  const { user: clerkUser } = useUser();
  const { user: supabaseUser } = useAuth();
  const user = clerkUser
    ? {
        id: clerkUser.id,
        email: clerkUser.primaryEmailAddress?.emailAddress || '',
        user_metadata: { full_name: clerkUser.fullName || '' },
      }
    : supabaseUser;

  const {
    activeBusiness,
    setActiveBusiness,
    profile,
    settings,
    updateSettings,
    updateProfile,
    isDemoMode,
    toggleDemoMode,
  } = useRatingPulseStore();

  const router = useRouter();

  const [activeTab, setActiveTabState] = useState<TabKey>(() => {
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const queryTab = params.get('tab') || params.get('activeTab');
        if (queryTab && ['gbp', 'ai', 'ai-persona', 'channels', 'compliance', 'billing'].includes(queryTab)) {
          return (queryTab === 'ai-persona' ? 'ai' : queryTab) as TabKey;
        }
        const savedTab = sessionStorage.getItem(TAB_STORAGE_KEY) || localStorage.getItem(TAB_STORAGE_KEY);
        if (savedTab && ['gbp', 'ai', 'ai-persona', 'channels', 'compliance', 'billing'].includes(savedTab)) {
          return (savedTab === 'ai-persona' ? 'ai' : savedTab) as TabKey;
        }
      } catch {}
    }
    return 'gbp';
  });

  const setActiveTab = (tab: TabKey) => {
    const canonicalTab = (tab === 'ai-persona' ? 'ai' : tab) as TabKey;
    setActiveTabState(canonicalTab);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem(TAB_STORAGE_KEY, canonicalTab);
        localStorage.setItem(TAB_STORAGE_KEY, canonicalTab);
        const url = new URL(window.location.href);
        url.searchParams.set('tab', canonicalTab);
        window.history.replaceState(null, '', url.toString());
      } catch {}
    }
  };

  // Admin Account States
  const [fullName, setFullName] = useState(
    initialProfile?.full_name || profile.full_name || user?.user_metadata?.full_name || ''
  );
  const [adminEmail, setAdminEmail] = useState(
    initialProfile?.email || user?.email || profile.email || ''
  );

  // Helper to persist to localStorage safely
  const persistToLocalStorage = (data: Partial<any>) => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.warn('Failed to write settings to localStorage:', e);
    }
  };

  // Build default settings from initialBusiness and initialSettings
  const buildInitialSettings = (biz: any, initSettings?: any) => {
    const rawSmsAlert =
      initSettings?.notifyNegativeEnabled ??
      initSettings?.notify_negative_enabled ??
      biz?.negativeAlertSmsEnabled ??
      biz?.smsAlertsEnabled ??
      biz?.negativeSmsAlertEnabled ??
      true;

    const tone =
      initSettings?.brandVoice ||
      initSettings?.brand_voice ||
      biz?.brandVoice ||
      biz?.brand_voice ||
      biz?.aiPersonality ||
      biz?.aiTone ||
      'friendly_professional';

    const bizKw = initSettings?.seoKeywords || initSettings?.seo_keywords || initSettings?.customKeywords || biz?.seoKeywords || biz?.customKeywords || '';

    const rawEmailAlert =
      initSettings?.emailAlertsEnabled ??
      initSettings?.email_alerts_enabled ??
      biz?.negativeAlertEmailEnabled ??
      biz?.emailAlertsEnabled ??
      biz?.negativeEmailAlertEnabled;

    const emailAlertBool =
      typeof rawEmailAlert === 'boolean'
        ? rawEmailAlert
        : (typeof rawEmailAlert === 'string'
          ? (rawEmailAlert === 'true' || rawEmailAlert === 'on' || rawEmailAlert === '1')
          : (rawEmailAlert !== undefined && rawEmailAlert !== null ? Boolean(rawEmailAlert) : true));

    const negEmail =
      initSettings?.notifyNegativeEmail ||
      biz?.negativeAlertEmail ||
      biz?.notifyNegativeEmail ||
      '';

    const negPhone =
      initSettings?.notifyNegativePhone ||
      biz?.negativeAlertPhone ||
      biz?.notifyNegativePhone ||
      '';

    const rawPosEmail =
      initSettings?.notifyPositiveEmail ??
      initSettings?.positiveAlertEmail ??
      biz?.positiveAlertEmail ??
      biz?.notifyPositiveEmail ??
      '';
    const posEmail = (typeof rawPosEmail === 'string' && rawPosEmail !== 'true' && rawPosEmail !== 'false')
      ? rawPosEmail
      : '';

    const posPhone =
      initSettings?.notifyPositivePhone ||
      initSettings?.positiveAlertPhone ||
      biz?.positiveAlertPhone ||
      biz?.notifyPositivePhone ||
      '';

    const rawPosSms =
      initSettings?.notifyPositiveSms ??
      initSettings?.positiveAlertSmsEnabled ??
      initSettings?.positiveSmsAlertEnabled ??
      biz?.positiveAlertSmsEnabled ??
      biz?.positiveSmsAlertEnabled;

    const posSmsBool =
      typeof rawPosSms === 'boolean'
        ? rawPosSms
        : (typeof rawPosSms === 'string'
          ? (rawPosSms === 'true' || rawPosSms === 'on' || rawPosSms === '1')
          : Boolean(rawPosSms));

    const rawPosEmailEnabled =
      initSettings?.notifyPositiveEmailEnabled ??
      initSettings?.positiveAlertEmailEnabled ??
      initSettings?.positiveEmailAlertEnabled ??
      initSettings?.notifyPositiveEnabled ??
      biz?.positiveAlertEmailEnabled ??
      biz?.positiveEmailAlertEnabled;
    const posEmailEnabledBool =
      rawPosEmailEnabled !== undefined && rawPosEmailEnabled !== null
        ? Boolean(rawPosEmailEnabled)
        : true;

    return {
      id: initSettings?.id || biz?.id || '',
      negativeAlertEmail: negEmail,
      negativeAlertPhone: negPhone,
      positiveAlertEmail: posEmail,
      notifyPositiveEmail: posEmail,
      positiveAlertPhone: posPhone,
      notifyPositivePhone: posPhone,
      negativeAlertSmsEnabled: Boolean(rawSmsAlert),
      smsAlertsEnabled: Boolean(rawSmsAlert),
      negativeAlertEmailEnabled: emailAlertBool,
      negativeEmailAlertEnabled: emailAlertBool,
      emailAlertsEnabled: emailAlertBool,
      positiveAlertSmsEnabled: posSmsBool,
      positiveSmsAlertEnabled: posSmsBool,
      notifyPositiveSms: posSmsBool,
      positiveAlertEmailEnabled: posEmailEnabledBool,
      positiveEmailAlertEnabled: posEmailEnabledBool,
      notifyPositiveEmailEnabled: posEmailEnabledBool,
      negativeAlertsEnabled: biz?.negativeAlertsEnabled ?? initSettings?.notifyNegativeEnabled ?? true,
      positiveAlertsEnabled: biz?.positiveAlertsEnabled ?? true,
      notifyPositiveEnabled: biz?.positiveAlertsEnabled ?? true,
      aiTone: tone,
      aiPersonality: tone,
      brandVoice: tone,
      customInstructions: initSettings?.customInstructions || initSettings?.custom_instructions || biz?.aiInstructions || initSettings?.aiInstructions || '',
      aiInstructions: initSettings?.customInstructions || initSettings?.custom_instructions || biz?.aiInstructions || initSettings?.aiInstructions || '',
      replySignature: initSettings?.replySignature || initSettings?.reply_signature || biz?.aiSignature || initSettings?.aiSignature || '',
      aiSignature: initSettings?.replySignature || initSettings?.reply_signature || biz?.aiSignature || initSettings?.aiSignature || '',
      autoReplyEnabled: Boolean(biz?.autoReplyEnabled ?? biz?.autoPublish5Star ?? initSettings?.autoReplyEnabled ?? false),
      selectedModel: biz?.selectedModel || initSettings?.selectedModel || 'gemini-1.5-flash',
      smsTemplate: biz?.smsTemplate || initSettings?.sms_template || settings.sms_template || 'Hi {{customer_name}}, thank you for choosing {{business_name}}! Could you take 30 seconds to share your experience with us on Google? {{review_link}}',
      keywords: bizKw
        ? (typeof bizKw === 'string' ? bizKw.split(',').map((k: string) => k.trim()).filter(Boolean) : (Array.isArray(bizKw) ? bizKw : []))
        : (initialSettings?.keywords || initialSettings?.custom_keywords || settings.custom_keywords || []),
      googleReviewUrl: initSettings?.googleReviewUrl || initSettings?.google_review_url || biz?.googleReviewUrl || biz?.reviewUrl || '',
      placeId: initSettings?.placeId || initSettings?.place_id || biz?.placeId || '',
      seoKeywords: typeof bizKw === 'string' ? bizKw : (Array.isArray(bizKw) ? bizKw.join(', ') : ''),
      customKeywords: typeof bizKw === 'string' ? bizKw : (Array.isArray(bizKw) ? bizKw.join(', ') : ''),
    };
  };

  // Unified Atomic Settings State initialized from server data first
  const [settingsState, setSettingsState] = useState(() => {
    return buildInitialSettings(initialBusiness, initialSettings);
  });

  const updateSettingsField = (field: string, value: any) => {
    setSettingsState((prev: any) => {
      const next = { ...prev, [field]: value };
      if (field === 'googleReviewUrl' || field === 'google_review_url') {
        next.googleReviewUrl = value;
      }
      if (field === 'placeId' || field === 'place_id') {
        next.placeId = value;
      }
      if (field === 'negativeAlertSmsEnabled' || field === 'smsAlertsEnabled' || field === 'negativeSmsAlertEnabled') {
        const boolVal = Boolean(value);
        next.negativeAlertSmsEnabled = boolVal;
        next.smsAlertsEnabled = boolVal;
        next.negativeSmsAlertEnabled = boolVal;
      }
      if (field === 'negativeAlertEmailEnabled' || field === 'negativeEmailAlertEnabled' || field === 'emailAlertsEnabled') {
        const boolVal = typeof value === 'boolean' ? value : (value === 'true' || value === 'on' || value === '1');
        next.negativeAlertEmailEnabled = boolVal;
        next.negativeEmailAlertEnabled = boolVal;
        next.emailAlertsEnabled = boolVal;
      }
      if (field === 'positiveAlertSmsEnabled' || field === 'positiveSmsAlertEnabled' || field === 'notifyPositiveSms') {
        const boolVal = typeof value === 'boolean' ? value : (value === 'true' || value === 'on' || value === '1');
        next.positiveAlertSmsEnabled = boolVal;
        next.positiveSmsAlertEnabled = boolVal;
        next.notifyPositiveSms = boolVal;
      }
      if (field === 'positiveAlertPhone' || field === 'notifyPositivePhone') {
        next.positiveAlertPhone = value;
        next.notifyPositivePhone = value;
      }
      if (field === 'positiveAlertEmailEnabled' || field === 'positiveEmailAlertEnabled' || field === 'notifyPositiveEmailEnabled') {
        const boolVal = typeof value === 'boolean' ? value : (value === 'true' || value === 'on' || value === '1');
        next.positiveAlertEmailEnabled = boolVal;
        next.positiveEmailAlertEnabled = boolVal;
        next.notifyPositiveEmailEnabled = boolVal;
      }
      if (field === 'positiveAlertEmail' || field === 'notifyPositiveEmail' || field === 'positiveEmailAddress') {
        const strVal = (typeof value === 'string' && value !== 'true' && value !== 'false') ? value : (value === '' ? '' : prev.positiveAlertEmail);
        next.positiveAlertEmail = strVal;
        next.notifyPositiveEmail = strVal;
        next.positiveEmailAddress = strVal;
      }
      if (field === 'aiTone' || field === 'brandVoice' || field === 'aiPersonality') {
        next.aiTone = value;
        next.brandVoice = value;
        next.aiPersonality = value;
      }
      if (field === 'autoReplyEnabled' || field === 'autoPublish5Star') {
        next.autoReplyEnabled = Boolean(value);
        next.autoPublish5Star = Boolean(value);
      }
      if (field === 'keywords' || field === 'seoKeywords' || field === 'customKeywords') {
        const kwArr = Array.isArray(value)
          ? value
          : (typeof value === 'string' ? value.split(',').map((k: string) => k.trim()).filter(Boolean) : []);
        next.keywords = kwArr;
        next.seoKeywords = kwArr.join(',');
        next.customKeywords = kwArr.join(',');
      }
      if (field === 'aiInstructions' || field === 'customInstructions') {
        next.aiInstructions = value;
        next.customInstructions = value;
      }
      if (field === 'aiSignature' || field === 'replySignature' || field === 'signature') {
        next.aiSignature = value;
        next.replySignature = value;
      }
      persistToLocalStorage(next);
      return next;
    });
  };

  const setUnifiedSettingsState: React.Dispatch<React.SetStateAction<any>> = (action: any) => {
    setSettingsState((prev: any) => {
      const next = typeof action === 'function' ? action(prev) : action;
      const isSms = next.negativeAlertSmsEnabled ?? next.smsAlertsEnabled ?? prev.negativeAlertSmsEnabled;
      const rawIsEmail = next.negativeAlertEmailEnabled ?? next.emailAlertsEnabled ?? next.negativeEmailAlertEnabled ?? prev.negativeAlertEmailEnabled;
      const isEmail = typeof rawIsEmail === 'boolean' ? rawIsEmail : (rawIsEmail === 'true' || rawIsEmail === 'on' || rawIsEmail === '1');
      const tone = next.aiPersonality ?? next.aiTone ?? next.brandVoice ?? prev.aiTone;
      const rawPosSms = next.positiveAlertSmsEnabled ?? next.positiveSmsAlertEnabled ?? next.notifyPositiveSms ?? prev.positiveAlertSmsEnabled;
      const isPosSms = typeof rawPosSms === 'boolean' ? rawPosSms : (rawPosSms === 'true' || rawPosSms === 'on' || rawPosSms === '1');
      const posPhone = next.positiveAlertPhone ?? next.notifyPositivePhone ?? prev.positiveAlertPhone;
      const rawPosEmail = next.positiveAlertEmail ?? next.notifyPositiveEmail ?? prev.positiveAlertEmail;
      const safePosEmail = (typeof rawPosEmail === 'string' && rawPosEmail !== 'true' && rawPosEmail !== 'false') ? rawPosEmail : '';
      const rawPosEmailEnabled = next.positiveAlertEmailEnabled ?? next.positiveEmailAlertEnabled ?? next.notifyPositiveEmailEnabled ?? prev.positiveAlertEmailEnabled;
      const isPosEmailEnabled = rawPosEmailEnabled !== undefined && rawPosEmailEnabled !== null ? Boolean(rawPosEmailEnabled) : true;
      const rawKw = next.keywords ?? prev.keywords;
      const kwList = Array.isArray(rawKw)
        ? rawKw
        : (typeof rawKw === 'string' ? rawKw.split(',').map((k: string) => k.trim()).filter(Boolean) : []);
      const kwString = next.seoKeywords ?? next.customKeywords ?? (kwList.length > 0 ? kwList.join(', ') : prev.seoKeywords);
      const customInst = next.customInstructions ?? next.aiInstructions ?? prev.customInstructions ?? prev.aiInstructions ?? '';
      const replySig = next.replySignature ?? next.aiSignature ?? next.signature ?? prev.replySignature ?? prev.aiSignature ?? '';
      const merged = {
        ...prev,
        ...next,
        negativeAlertSmsEnabled: Boolean(isSms),
        smsAlertsEnabled: Boolean(isSms),
        negativeAlertEmailEnabled: isEmail,
        negativeEmailAlertEnabled: isEmail,
        emailAlertsEnabled: isEmail,
        positiveAlertSmsEnabled: isPosSms,
        positiveSmsAlertEnabled: isPosSms,
        notifyPositiveSms: isPosSms,
        positiveAlertPhone: posPhone,
        notifyPositivePhone: posPhone,
        positiveAlertEmail: safePosEmail,
        notifyPositiveEmail: safePosEmail,
        positiveAlertEmailEnabled: isPosEmailEnabled,
        positiveEmailAlertEnabled: isPosEmailEnabled,
        notifyPositiveEmailEnabled: isPosEmailEnabled,
        keywords: kwList,
        seoKeywords: kwString,
        customKeywords: kwString,
        customInstructions: customInst,
        aiInstructions: customInst,
        replySignature: replySig,
        aiSignature: replySig,
        aiTone: tone,
        aiPersonality: tone,
        brandVoice: tone,
      };
      persistToLocalStorage(merged);
      return merged;
    });
  };

  // Synchronize state upon server hydration and prop updates
  useEffect(() => {
    const fresh = buildInitialSettings(initialBusiness, initialSettings);

    setSettingsState((prev: any) => {
      const merged = {
        ...prev,
        ...fresh,
      };
      persistToLocalStorage(merged);
      return merged;
    });

    if (fresh.brandVoice) {
      setBrandVoiceState(fresh.brandVoice);
    }

    if (initialBusiness) {
      const initPlaceId = initialBusiness.placeId || initialBusiness.google_place_id || '';
      const initReviewUrl = initialBusiness.googleReviewUrl || initialBusiness.reviewUrl || initialBusiness.review_url || '';
      const hasLinked = Boolean(
        (initPlaceId && !initPlaceId.startsWith('demo_')) ||
        (initReviewUrl && initReviewUrl.startsWith('http'))
      );
      setActiveBusiness((prev: any) => ({
        ...(prev || {}),
        ...initialBusiness,
        isGoogleConnected: hasLinked,
        google_connected: hasLinked,
        isConnected: hasLinked,
      }));
    }
  }, [initialBusiness, initialSettings, setActiveBusiness]);

  // Booleans for checkboxes/toggles bound directly to unified settingsState
  const negativeAlertsEnabled = settingsState.negativeAlertsEnabled;
  const setNegativeAlertsEnabled = (val: boolean) => updateSettingsField('negativeAlertsEnabled', val);

  const negativeEmailAlertEnabled = settingsState.negativeAlertEmailEnabled;
  const setNegativeEmailAlertEnabled = (val: boolean) => {
    updateSettingsField('negativeAlertEmailEnabled', val);
    updateSettingsField('negativeEmailAlertEnabled', val);
  };

  const negativeSmsAlertEnabled = Boolean(settingsState.negativeAlertSmsEnabled ?? settingsState.smsAlertsEnabled);
  const setNegativeSmsAlertEnabled = (val: boolean) => updateSettingsField('negativeAlertSmsEnabled', val);

  const positiveAlertsEnabled = settingsState.positiveAlertsEnabled;
  const setPositiveAlertsEnabled = (val: boolean) => updateSettingsField('positiveAlertsEnabled', val);

  const positiveEmailAlertEnabled = settingsState.positiveAlertEmailEnabled;
  const setPositiveEmailAlertEnabled = (val: boolean) => {
    updateSettingsField('positiveAlertEmailEnabled', val);
    updateSettingsField('positiveEmailAlertEnabled', val);
  };

  const positiveSmsAlertEnabled = settingsState.positiveAlertSmsEnabled;
  const setPositiveSmsAlertEnabled = (val: boolean) => {
    updateSettingsField('positiveAlertSmsEnabled', val);
    updateSettingsField('positiveSmsAlertEnabled', val);
  };

  // Form input states wired to unified settingsState
  const negativeAlertEmail = settingsState.negativeAlertEmail;
  const setNegativeAlertEmail = (val: string) => updateSettingsField('negativeAlertEmail', val);

  const negativeAlertPhone = settingsState.negativeAlertPhone;
  const setNegativeAlertPhone = (val: string) => updateSettingsField('negativeAlertPhone', val);

  const positiveAlertEmail = (typeof settingsState.positiveAlertEmail === 'string' && settingsState.positiveAlertEmail !== 'true' && settingsState.positiveAlertEmail !== 'false')
    ? settingsState.positiveAlertEmail
    : '';
  const setPositiveAlertEmail = (val: string) => {
    updateSettingsField('positiveAlertEmail', val);
    updateSettingsField('notifyPositiveEmail', val);
  };

  const positiveAlertPhone = settingsState.positiveAlertPhone;
  const setPositiveAlertPhone = (val: string) => updateSettingsField('positiveAlertPhone', val);

  // Aliases for full compatibility
  const notifyNegativeEnabled = negativeAlertsEnabled;
  const setNotifyNegativeEnabled = setNegativeAlertsEnabled;
  const notifyNegativeEmail = negativeEmailAlertEnabled;
  const setNotifyNegativeEmail = setNegativeEmailAlertEnabled;
  const notifyNegativeSms = negativeSmsAlertEnabled;
  const setNotifyNegativeSms = setNegativeSmsAlertEnabled;
  const negativeEmailAddress = negativeAlertEmail;
  const setNegativeEmailAddress = setNegativeAlertEmail;
  const negativePhone = negativeAlertPhone;
  const setNegativePhone = setNegativeAlertPhone;

  const notifyPositiveEnabled = positiveAlertsEnabled;
  const setNotifyPositiveEnabled = setPositiveAlertsEnabled;
  const notifyPositiveEmail = positiveAlertEmail;
  const setNotifyPositiveEmail = setPositiveAlertEmail;
  const notifyPositiveEmailEnabled = positiveEmailAlertEnabled;
  const setNotifyPositiveEmailEnabled = setPositiveEmailAlertEnabled;
  const notifyPositiveSms = positiveSmsAlertEnabled;
  const setNotifyPositiveSms = setPositiveSmsAlertEnabled;
  const positiveEmailAddress = positiveAlertEmail;
  const setPositiveEmailAddress = setPositiveAlertEmail;

  // AI & Automation Preferences wired to unified settingsState
  const [brandVoice, setBrandVoiceState] = useState<string>(
    initialSettings?.brandVoice || initialBusiness?.brandVoice || initialBusiness?.brand_voice || 'friendly_professional'
  );

  const setBrandVoice = (val: string) => {
    setBrandVoiceState(val);
    updateSettingsField('brandVoice', val);
    updateSettingsField('aiTone', val);
    updateSettingsField('aiPersonality', val);
  };

  const aiTone = brandVoice || settingsState.aiTone;
  const setAiTone = setBrandVoice;

  const aiInstructions = settingsState.customInstructions || settingsState.aiInstructions || '';
  const setAiInstructions = (val: string) => {
    updateSettingsField('aiInstructions', val);
    updateSettingsField('customInstructions', val);
  };

  const aiSignature = settingsState.replySignature || settingsState.aiSignature || '';
  const setAiSignature = (val: string) => {
    updateSettingsField('aiSignature', val);
    updateSettingsField('replySignature', val);
  };

  const autoPublish5Star = settingsState.autoReplyEnabled;
  const setAutoPublish5Star = (val: boolean) => updateSettingsField('autoReplyEnabled', val);

  const autoReplyEnabled = settingsState.autoReplyEnabled;
  const setAutoReplyEnabled = (val: boolean) => updateSettingsField('autoReplyEnabled', val);

  const smsTemplate = settingsState.smsTemplate;
  const setSmsTemplate = (val: string) => updateSettingsField('smsTemplate', val);

  const selectedModel = settingsState.selectedModel;
  const setSelectedModel = (val: string) => updateSettingsField('selectedModel', val);

  const keywords = settingsState.keywords;
  const setKeywords = (val: string[]) => updateSettingsField('keywords', val);

  // Status & Modal States
  const [isSaved, setIsSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSavingNotifications, setIsSavingNotifications] = useState(false);
  const [isNotificationsSaved, setIsNotificationsSaved] = useState(false);
  const [isSavingAiPersona, setIsSavingAiPersona] = useState(false);
  const [isAiPersonaSaved, setIsAiPersonaSaved] = useState(false);
  const [isSendingPasswordReset, setIsSendingPasswordReset] = useState(false);
  const [sendingTestInvite, setSendingTestInvite] = useState(false);
  const sendingTestWelcome = sendingTestInvite;
  const setSendingTestWelcome = setSendingTestInvite;

  const handleToggleNotification = (field: string, value: boolean) => {
    const boolVal = typeof value === 'boolean' ? value : (value === 'true' || value === 'on' || value === '1');
    if (field === 'negativeAlertsEnabled' || field === 'notifyNegativeEnabled') setNegativeAlertsEnabled(boolVal);
    if (field === 'negativeEmailAlertEnabled' || field === 'notifyNegativeEmail' || field === 'negativeAlertEmailEnabled' || field === 'emailAlertsEnabled') {
      updateSettingsField('negativeAlertEmailEnabled', boolVal);
      updateSettingsField('negativeEmailAlertEnabled', boolVal);
      updateSettingsField('emailAlertsEnabled', boolVal);
    }
    if (field === 'negativeSmsAlertEnabled' || field === 'notifyNegativeSms' || field === 'negativeAlertSmsEnabled' || field === 'smsAlertsEnabled') {
      updateSettingsField('negativeAlertSmsEnabled', boolVal);
    }
    if (field === 'positiveAlertsEnabled' || field === 'notifyPositiveEnabled') setPositiveAlertsEnabled(boolVal);
    if (field === 'positiveEmailAlertEnabled' || field === 'notifyPositiveEmail') setPositiveEmailAlertEnabled(boolVal);
    if (field === 'positiveSmsAlertEnabled' || field === 'notifyPositiveSms') setPositiveSmsAlertEnabled(boolVal);
  };

  const handleSendTestReviewInvite = async () => {
    const targetEmail =
      settingsState.negativeAlertEmail ||
      settingsState.positiveAlertEmail ||
      profile.email ||
      user?.email ||
      'admin@business.com';
    const bizName =
      activeBusiness?.name ||
      initialBusiness?.name ||
      profile.business_name ||
      'Our Business';
    const targetBusinessId =
      activeBusiness?.id ||
      initialBusiness?.id ||
      profile?.id ||
      user?.id ||
      'demo';
    const baseUrl = typeof window !== 'undefined' ? window.location.origin : (process.env.NEXT_PUBLIC_APP_URL || 'https://ratingpulse.co');
    const gatingUrl = `${baseUrl}/review/${targetBusinessId}`;
    const rawGoogleReviewUrl =
      activeBusiness?.googleReviewUrl ||
      initialBusiness?.googleReviewUrl ||
      'https://g.page/r/Cc5qbA6YaZ6-EBM/review';

    setSendingTestInvite(true);

    try {
      const res = await fetch('/api/email/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: targetEmail,
          name: fullName || 'Valued Customer',
          businessName: bizName,
          businessId: targetBusinessId,
          reviewUrl: gatingUrl,
          reviewGateUrl: gatingUrl,
          googleReviewUrl: rawGoogleReviewUrl,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to dispatch sample review invite email');
      }

      toast.success('Sample Review Invite Sent! 📨', {
        description: `A sample customer review request email has been delivered to ${targetEmail}.`,
        duration: 5000,
      });
    } catch (err: any) {
      console.error('Test review invite error:', err);
      toast.error('Could not send sample review invite', {
        description: err.message || 'Please check your connection and Resend configuration.',
      });
    } finally {
      setSendingTestInvite(false);
    }
  };

  const handleSendTestWelcome = handleSendTestReviewInvite;

  const handlePasswordReset = async () => {
    const emailToReset = adminEmail || user?.email;
    if (!emailToReset) {
      toast.error('No account email found to send reset instructions.');
      return;
    }

    setIsSendingPasswordReset(true);
    try {
      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase.auth.resetPasswordForEmail(emailToReset, {
          redirectTo: typeof window !== 'undefined' ? `${window.location.origin}/reset-password` : undefined,
        });
        if (error) throw error;
      }

      toast.success('Password Reset Email Sent', {
        description: `Instructions to reset your password have been sent to ${emailToReset}.`,
      });
    } catch (err: any) {
      toast.error('Password reset failed', {
        description: err?.message || 'Could not send reset email. Please try again.',
      });
    } finally {
      setIsSendingPasswordReset(false);
    }
  };

  // Single Unified Atomic Save Handler - No form submit page refresh, no .reset(), no state wiping
  const handleSave = async (
    eOrOverrides?: React.MouseEvent | React.FormEvent | unknown,
    maybeEvent?: React.MouseEvent | React.FormEvent
  ) => {
    let customOverrides: Record<string, any> | undefined = undefined;
    let eventObj: any = undefined;

    if (eOrOverrides && typeof (eOrOverrides as any).preventDefault === 'function') {
      eventObj = eOrOverrides;
    } else if (eOrOverrides && typeof eOrOverrides === 'object') {
      customOverrides = eOrOverrides as Record<string, any>;
      if (maybeEvent && typeof (maybeEvent as any).preventDefault === 'function') {
        eventObj = maybeEvent;
      }
    }

    if (eventObj) {
      if (typeof eventObj.preventDefault === 'function') eventObj.preventDefault();
      if (typeof eventObj.stopPropagation === 'function') eventObj.stopPropagation();
    }

    if (isSaving) return;
    setIsSaving(true);
    setIsSavingNotifications(true);
    setIsSavingAiPersona(true);

    try {
      const mergedState = {
        ...settingsState,
        ...(customOverrides || {}),
      };

      if (customOverrides?.brandVoice || customOverrides?.aiTone || customOverrides?.tone) {
        const toneVal = customOverrides.brandVoice || customOverrides.aiTone || customOverrides.tone;
        setBrandVoiceState(toneVal);
        mergedState.brandVoice = toneVal;
        mergedState.aiTone = toneVal;
        mergedState.aiPersonality = toneVal;
      }

      // 1. Immediately persist current state to localStorage before network dispatch
      persistToLocalStorage(mergedState);
      setSettingsState((prev: any) => ({
        ...prev,
        ...mergedState,
      }));

      console.log('[SAVE_PAYLOAD] Submitting current settings:', mergedState);

      const targetBusinessId = initialBusiness?.id || activeBusiness?.id;
      const isSmsToSend = Boolean(mergedState.negativeAlertSmsEnabled ?? mergedState.smsAlertsEnabled);
      const toneToSave =
        mergedState.brandVoice ||
        mergedState.aiTone ||
        mergedState.aiPersonality ||
        brandVoice ||
        settingsState.brandVoice ||
        settingsState.aiTone ||
        'friendly_professional';
      const kwList = mergedState.keywords || [];
      const kwString = Array.isArray(kwList) && kwList.length > 0
        ? kwList.join(', ')
        : (typeof mergedState.seoKeywords === 'string' ? mergedState.seoKeywords : (mergedState.customKeywords || ''));

      const rawEmailSetting =
        mergedState.emailAlertsEnabled ??
        mergedState.negativeAlertEmailEnabled ??
        mergedState.negativeEmailAlertEnabled;

      const emailAlertsToSend =
        typeof rawEmailSetting === 'boolean'
          ? rawEmailSetting
          : (typeof rawEmailSetting === 'string'
            ? (rawEmailSetting === 'true' || rawEmailSetting === 'on' || rawEmailSetting === '1')
            : (rawEmailSetting !== undefined && rawEmailSetting !== null ? Boolean(rawEmailSetting) : false));

      const targetSettingsId = settingsId || initialSettings?.id || initialSettings?.settingsId || settingsState?.id;
      const { id: _ignoredMergedId, ...restMergedState } = mergedState;

      const posPhoneToSend = mergedState.notifyPositivePhone ?? mergedState.positiveAlertPhone ?? '';
      const posSmsToSend = Boolean(mergedState.notifyPositiveSms ?? mergedState.positiveAlertSmsEnabled ?? mergedState.positiveSmsAlertEnabled);
      const rawPosEmailInput = mergedState.notifyPositiveEmail ?? mergedState.positiveAlertEmail ?? '';
      const posEmailToSend = (typeof rawPosEmailInput === 'string' && rawPosEmailInput !== 'true' && rawPosEmailInput !== 'false')
        ? rawPosEmailInput
        : '';
      const rawPosEmailEnabledInput =
        mergedState.notifyPositiveEmailEnabled ??
        mergedState.positiveAlertEmailEnabled ??
        mergedState.positiveEmailAlertEnabled ??
        mergedState.notifyPositiveEnabled;
      const posEmailEnabledToSend = rawPosEmailEnabledInput !== undefined && rawPosEmailEnabledInput !== null
        ? Boolean(rawPosEmailEnabledInput)
        : true;

      const res = await saveAllSettingsAction({
        settingsId: targetSettingsId,
        id: targetSettingsId,
        businessId: targetBusinessId,
        ...restMergedState,
        notifyPositiveEmail: posEmailToSend,
        positiveAlertEmail: posEmailToSend,
        notifyPositiveEmailEnabled: posEmailEnabledToSend,
        positiveAlertEmailEnabled: posEmailEnabledToSend,
        positiveEmailAlertEnabled: posEmailEnabledToSend,
        notifyPositivePhone: posPhoneToSend,
        positiveAlertPhone: posPhoneToSend,
        notifyPositiveSms: posSmsToSend,
        positiveAlertSmsEnabled: posSmsToSend,
        positiveSmsAlertEnabled: posSmsToSend,
        negativeAlertEmailEnabled: emailAlertsToSend,
        negativeEmailAlertEnabled: emailAlertsToSend,
        emailAlertsEnabled: emailAlertsToSend,
        negativeAlertSmsEnabled: isSmsToSend,
        smsAlertsEnabled: isSmsToSend,
        negativeSmsAlertEnabled: isSmsToSend,
        notifySms: isSmsToSend,
        enableSmsAlerts: isSmsToSend,
        googleReviewUrl: mergedState.googleReviewUrl !== undefined ? mergedState.googleReviewUrl : (activeBusiness?.googleReviewUrl || initialBusiness?.googleReviewUrl || ''),
        placeId: mergedState.placeId !== undefined ? mergedState.placeId : (activeBusiness?.placeId || initialBusiness?.placeId || ''),
        customKeywords: kwString,
        keywords: kwList,
        seoKeywords: kwString,
        smsTemplate: mergedState.smsTemplate,
        aiSignature: mergedState.replySignature || mergedState.aiSignature || '',
        replySignature: mergedState.replySignature || mergedState.aiSignature || '',
        aiInstructions: mergedState.customInstructions || mergedState.aiInstructions || '',
        customInstructions: mergedState.customInstructions || mergedState.aiInstructions || '',
        brandVoice: toneToSave,
        aiTone: toneToSave,
        aiPersonality: toneToSave,
        selectedModel: mergedState.selectedModel,
        autoReplyEnabled: mergedState.autoReplyEnabled,
        autoPublish5Star: mergedState.autoReplyEnabled,
      });

      if (!res || !res.success) {
        throw new Error((res as any)?.error || 'Failed to save settings to the database.');
      }

      setIsSaved(true);
      setIsNotificationsSaved(true);
      setIsAiPersonaSaved(true);

      const returnedProfile = (res as any)?.profile;
      const returnedRecord = (res as any)?.settings || (res as any)?.business;
      const returnedPosPhone = returnedProfile?.notifyPositivePhone ?? returnedProfile?.notify_positive_phone ?? returnedRecord?.positiveAlertPhone ?? posPhoneToSend;
      const returnedPosSms = returnedProfile?.notifyPositiveSms !== undefined
        ? Boolean(returnedProfile.notifyPositiveSms)
        : (returnedProfile?.notify_positive_sms !== undefined
          ? Boolean(returnedProfile.notify_positive_sms)
          : (returnedRecord?.positiveAlertSmsEnabled !== undefined ? Boolean(returnedRecord.positiveAlertSmsEnabled) : posSmsToSend));
      const rawRetPosEmail = returnedProfile?.notifyPositiveEmail ?? returnedProfile?.notify_positive_email ?? returnedRecord?.positiveAlertEmail ?? posEmailToSend;
      const returnedPosEmail = (typeof rawRetPosEmail === 'string' && rawRetPosEmail !== 'true' && rawRetPosEmail !== 'false') ? rawRetPosEmail : '';
      const rawRetPosEmailEnabled = returnedProfile?.notifyPositiveEnabled ?? returnedProfile?.notify_positive_enabled ?? returnedRecord?.positiveAlertEmailEnabled ?? posEmailEnabledToSend;
      const returnedPosEmailEnabled = rawRetPosEmailEnabled !== undefined && rawRetPosEmailEnabled !== null ? Boolean(rawRetPosEmailEnabled) : true;

      if (returnedRecord || returnedProfile) {
        const returnedSms =
          returnedRecord?.negativeAlertSmsEnabled ??
          returnedRecord?.smsAlertsEnabled ??
          returnedRecord?.negativeSmsAlertEnabled ??
          returnedRecord?.notifyNegativeEnabled;

        const returnedEmail =
          returnedRecord?.emailAlertsEnabled ??
          returnedRecord?.negativeAlertEmailEnabled ??
          returnedRecord?.negativeEmailAlertEnabled ??
          emailAlertsToSend;
        const returnedEmailBool = typeof returnedEmail === 'boolean' ? returnedEmail : (returnedEmail === 'true' || returnedEmail === 'on');
        const returnedTone = returnedRecord?.brandVoice ?? returnedRecord?.brand_voice ?? returnedRecord?.aiPersonality ?? returnedRecord?.aiTone ?? toneToSave;
        setBrandVoiceState(returnedTone);
        const returnedKw = returnedRecord?.seoKeywords || returnedRecord?.customKeywords;
        const returnedKwList = returnedKw
          ? returnedKw.split(',').map((k: string) => k.trim()).filter(Boolean)
          : (settingsState.keywords || []);

        setSettingsState((prev: any) => {
          const updated = {
            ...prev,
            negativeAlertEmail: returnedRecord?.negativeAlertEmail ?? returnedRecord?.notifyNegativeEmail ?? prev.negativeAlertEmail,
            negativeAlertPhone: returnedRecord?.negativeAlertPhone ?? returnedRecord?.notifyNegativePhone ?? prev.negativeAlertPhone,
            positiveAlertEmail: returnedPosEmail,
            notifyPositiveEmail: returnedPosEmail,
            positiveAlertEmailEnabled: returnedPosEmailEnabled,
            positiveEmailAlertEnabled: returnedPosEmailEnabled,
            notifyPositiveEmailEnabled: returnedPosEmailEnabled,
            positiveAlertPhone: returnedPosPhone,
            notifyPositivePhone: returnedPosPhone,
            negativeAlertSmsEnabled: returnedSms !== undefined ? Boolean(returnedSms) : prev.negativeAlertSmsEnabled,
            smsAlertsEnabled: returnedSms !== undefined ? Boolean(returnedSms) : prev.smsAlertsEnabled,
            negativeAlertEmailEnabled: returnedEmailBool,
            negativeEmailAlertEnabled: returnedEmailBool,
            emailAlertsEnabled: returnedEmailBool,
            positiveAlertSmsEnabled: returnedPosSms,
            positiveSmsAlertEnabled: returnedPosSms,
            notifyPositiveSms: returnedPosSms,
            negativeAlertsEnabled: returnedRecord?.negativeAlertsEnabled ?? prev.negativeAlertsEnabled,
            positiveAlertsEnabled: returnedRecord?.positiveAlertsEnabled ?? prev.positiveAlertsEnabled,
            googleReviewUrl: returnedRecord?.googleReviewUrl ?? returnedRecord?.google_review_url ?? mergedState.googleReviewUrl ?? prev.googleReviewUrl,
            placeId: returnedRecord?.placeId ?? returnedRecord?.place_id ?? mergedState.placeId ?? prev.placeId,
            aiTone: returnedTone,
            aiPersonality: returnedTone,
            brandVoice: returnedTone,
            aiInstructions: returnedRecord?.aiInstructions ?? prev.aiInstructions,
            aiSignature: returnedRecord?.aiSignature ?? prev.aiSignature,
            autoReplyEnabled: returnedRecord?.autoReplyEnabled ?? prev.autoReplyEnabled,
            selectedModel: returnedRecord?.selectedModel ?? prev.selectedModel,
            smsTemplate: returnedRecord?.smsTemplate ?? prev.smsTemplate,
            keywords: returnedKwList,
            seoKeywords: returnedKw || prev.seoKeywords || kwString,
            customKeywords: returnedKw || prev.customKeywords || kwString,
          };
          persistToLocalStorage(updated);
          return updated;
        });

        if (returnedRecord) {
          setActiveBusiness((prev: any) => {
            const nextReviewUrl =
              returnedRecord?.googleReviewUrl ??
              returnedRecord?.google_review_url ??
              mergedState.googleReviewUrl ??
              prev?.googleReviewUrl ??
              prev?.reviewUrl ??
              '';
            const nextPlaceId =
              returnedRecord?.placeId ??
              returnedRecord?.place_id ??
              mergedState.placeId ??
              prev?.placeId ??
              '';
            const hasLinked = Boolean(
              (nextPlaceId && !String(nextPlaceId).startsWith('demo_')) ||
              (nextReviewUrl && String(nextReviewUrl).startsWith('http'))
            );
            return {
              ...(prev || {}),
              ...returnedRecord,
              googleReviewUrl: nextReviewUrl,
              reviewUrl: nextReviewUrl,
              placeId: nextPlaceId,
              isGoogleConnected: hasLinked,
              google_connected: hasLinked,
              isConnected: hasLinked,
            };
          });
        }
      }


      toast.success('Settings saved successfully');

      setTimeout(() => {
        setIsSaved(false);
        setIsNotificationsSaved(false);
        setIsAiPersonaSaved(false);
      }, 2500);
    } catch (error: any) {
      console.error('Failed to save settings:', error);
      const errorMessage = error?.message || (typeof error === 'string' ? error : 'Failed to save settings');
      toast.error('Failed to save settings', {
        description: errorMessage,
        duration: 8000,
      });
    } finally {
      setIsSaving(false);
      setIsSavingNotifications(false);
      setIsSavingAiPersona(false);
    }
  };

  const handleSaveSettings = handleSave;
  const handleSaveAiPersona = handleSave;
  const handleSaveNotificationPreferences = handleSave;

  return (
    <div className="w-full max-w-5xl overflow-x-hidden space-y-6 pb-16">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 gap-4 min-w-0">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2.5">
            <Settings className="w-6 h-6 text-blue-600 shrink-0" />
            <span className="break-words">Business Settings &amp; Integrations</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Manage connected Google profiles, customize AI reply personality, and configure delivery channels.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSaveSettings(e); }}
            disabled={isSaving}
            className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-600/20 flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
          >
            {isSaving ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin text-white" />
                <span>Saving...</span>
              </>
            ) : isSaved ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-white" />
                <span>Saved!</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4 text-white" />
                <span>Save All Changes</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Demo Sandbox Alert (only if demo mode is active) */}
      {isDemoMode && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 shadow-2xs flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Sparkles className="w-5 h-5 text-amber-600 shrink-0" />
            <div>
              <h3 className="text-xs font-bold text-amber-900">Preview Demo Sandbox Active</h3>
              <p className="text-[11px] text-amber-700">You are browsing sample preview data. Click exit to return to Live Production mode.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              toggleDemoMode(false);
              toast.success('Switched to Live Production');
            }}
            className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 transition cursor-pointer"
          >
            Exit Demo
          </button>
        </div>
      )}

      {/* 3. Modern Tab Navigation */}
      <div className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center md:gap-2 p-2 bg-slate-100/90 rounded-2xl border border-slate-200/80">
        {SETTINGS_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.key || (tab.key === 'ai' && activeTab === 'ai-persona');

          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`w-full md:w-auto flex items-center justify-center md:justify-start gap-2 px-3 md:px-4 py-2.5 rounded-xl text-xs font-bold text-center md:text-left md:whitespace-nowrap transition-all cursor-pointer ${
                isActive
                  ? 'bg-white text-blue-700 shadow-xs border border-blue-200/80 ring-1 ring-blue-100'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 border border-transparent'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-blue-600' : 'text-slate-400'}`} />
              <span className="leading-tight">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 4. Tab Contents */}
      <div className="space-y-6">
        {/* TAB 1: GOOGLE BUSINESS PROFILE */}
        {activeTab === 'gbp' && (
          <div className="space-y-6 animate-in fade-in duration-150">
            <GbpIntegrationCard
              business={initialBusiness}
              initialBusiness={initialBusiness}
              settingsState={settingsState}
              setSettingsState={setUnifiedSettingsState}
              onSave={handleSave}
              isSaving={isSaving}
            />
          </div>
        )}

        {/* TAB 2: AI REPLY PERSONA */}
        {(activeTab === 'ai' || activeTab === 'ai-persona') && (
          <div className="space-y-6 animate-in fade-in duration-150">
            <AiPersonaCard
              business={initialBusiness}
              initialBusiness={initialBusiness}
              settingsState={settingsState}
              setSettingsState={setUnifiedSettingsState}
              brandVoice={brandVoice}
              setBrandVoice={setBrandVoice}
              aiTone={brandVoice}
              setAiTone={setBrandVoice}
              aiPersonality={brandVoice}
              setAiPersonality={setBrandVoice}
              customInstructions={aiInstructions}
              setCustomInstructions={setAiInstructions}
              aiInstructions={aiInstructions}
              setAiInstructions={setAiInstructions}
              replySignature={aiSignature}
              setReplySignature={setAiSignature}
              aiSignature={aiSignature}
              setAiSignature={setAiSignature}
              keywords={settingsState.keywords || []}
              setKeywords={setKeywords}
              seoKeywords={settingsState.seoKeywords || (settingsState.keywords || []).join(', ')}
              setSeoKeywords={(val) => {
                updateSettingsField('seoKeywords', val);
                const arr = typeof val === 'string' ? val.split(',').map((k: string) => k.trim()).filter(Boolean) : (Array.isArray(val) ? val : []);
                updateSettingsField('keywords', arr);
              }}
              autoPublish5Star={autoPublish5Star}
              setAutoPublish5Star={setAutoPublish5Star}
              autoReplyEnabled={autoReplyEnabled}
              setAutoReplyEnabled={setAutoReplyEnabled}
              selectedModel={selectedModel}
              setSelectedModel={setSelectedModel}
              businessName={profile.business_name}
              onSaveAiPersona={handleSaveAiPersona}
              isSavingAiPersona={isSavingAiPersona || isSaving}
              isAiPersonaSaved={isAiPersonaSaved || isSaved}
            />
          </div>
        )}

        {/* TAB 3: SMS & EMAIL CHANNELS */}
        {activeTab === 'channels' && (
          <div className="space-y-6 animate-in fade-in duration-150">
            <MessagingChannelsCard
              business={initialBusiness}
              initialBusiness={initialBusiness}
              smsTemplate={smsTemplate}
              setSmsTemplate={setSmsTemplate}
              settingsState={settingsState}
              setSettingsState={setUnifiedSettingsState}
              negativeAlertsEnabled={settingsState.negativeAlertsEnabled}
              setNegativeAlertsEnabled={(val) => updateSettingsField('negativeAlertsEnabled', val)}
              negativeAlertEmailEnabled={settingsState.negativeAlertEmailEnabled}
              setNegativeAlertEmailEnabled={(val) => updateSettingsField('negativeAlertEmailEnabled', val)}
              negativeEmailAlertEnabled={settingsState.negativeAlertEmailEnabled}
              setNegativeEmailAlertEnabled={(val) => updateSettingsField('negativeAlertEmailEnabled', val)}
              negativeAlertSmsEnabled={Boolean(settingsState.negativeAlertSmsEnabled ?? settingsState.smsAlertsEnabled)}
              smsAlertsEnabled={Boolean(settingsState.negativeAlertSmsEnabled ?? settingsState.smsAlertsEnabled)}
              setNegativeAlertSmsEnabled={(val) => updateSettingsField('negativeAlertSmsEnabled', val)}
              setSmsAlertsEnabled={(val) => updateSettingsField('negativeAlertSmsEnabled', val)}
              negativeSmsAlertEnabled={Boolean(settingsState.negativeAlertSmsEnabled ?? settingsState.smsAlertsEnabled)}
              setNegativeSmsAlertEnabled={(val) => updateSettingsField('negativeAlertSmsEnabled', val)}
              negativeAlertEmail={settingsState.negativeAlertEmail}
              setNegativeAlertEmail={(val) => updateSettingsField('negativeAlertEmail', val)}
              negativeAlertPhone={settingsState.negativeAlertPhone}
              setNegativeAlertPhone={(val) => updateSettingsField('negativeAlertPhone', val)}
              positiveAlertsEnabled={settingsState.positiveAlertsEnabled}
              setPositiveAlertsEnabled={(val) => updateSettingsField('positiveAlertsEnabled', val)}
              positiveAlertEmailEnabled={settingsState.positiveAlertEmailEnabled}
              setPositiveAlertEmailEnabled={(val) => updateSettingsField('positiveAlertEmailEnabled', val)}
              positiveEmailAlertEnabled={settingsState.positiveAlertEmailEnabled}
              setPositiveEmailAlertEnabled={(val) => updateSettingsField('positiveAlertEmailEnabled', val)}
              positiveAlertSmsEnabled={settingsState.positiveAlertSmsEnabled}
              setPositiveAlertSmsEnabled={(val) => updateSettingsField('positiveAlertSmsEnabled', val)}
              positiveSmsAlertEnabled={settingsState.positiveAlertSmsEnabled}
              setPositiveSmsAlertEnabled={(val) => updateSettingsField('positiveAlertSmsEnabled', val)}
              positiveAlertEmail={settingsState.positiveAlertEmail || ''}
              setPositiveAlertEmail={setPositiveAlertEmail}
              positiveAlertPhone={settingsState.positiveAlertPhone || ''}
              setPositiveAlertPhone={setPositiveAlertPhone}
              notifyNegativeEnabled={notifyNegativeEnabled}
              setNotifyNegativeEnabled={setNotifyNegativeEnabled}
              notifyNegativeEmail={notifyNegativeEmail}
              setNotifyNegativeEmail={setNotifyNegativeEmail}
              notifyNegativeSms={notifyNegativeSms}
              setNotifyNegativeSms={setNotifyNegativeSms}
              negativeEmailAddress={negativeEmailAddress || initialBusiness?.negativeAlertEmail || ''}
              setNegativeEmailAddress={setNegativeEmailAddress}
              negativePhone={negativePhone || initialBusiness?.negativeAlertPhone || ''}
              setNegativePhone={setNegativePhone}
              notifyPositiveEnabled={settingsState.positiveAlertsEnabled}
              setNotifyPositiveEnabled={setPositiveAlertsEnabled}
              notifyPositiveEmail={settingsState.positiveAlertEmail || ''}
              setNotifyPositiveEmail={setPositiveAlertEmail}
              notifyPositiveEmailEnabled={Boolean(settingsState.positiveAlertEmailEnabled)}
              setNotifyPositiveEmailEnabled={(val) => updateSettingsField('positiveAlertEmailEnabled', val)}
              notifyPositiveSms={Boolean(settingsState.positiveAlertSmsEnabled ?? settingsState.positiveSmsAlertEnabled ?? settingsState.notifyPositiveSms)}
              setNotifyPositiveSms={setPositiveSmsAlertEnabled}
              positiveEmailAddress={settingsState.positiveAlertEmail || ''}
              setPositiveEmailAddress={setPositiveEmailAddress}

              onSendTestReviewInvite={handleSendTestReviewInvite}
              onSendTestInvite={handleSendTestReviewInvite}
              onSendTestWelcome={handleSendTestWelcome}
              sendingTestReviewInvite={sendingTestInvite}
              sendingTestInvite={sendingTestInvite}
              sendingTestWelcome={sendingTestWelcome}
              onSaveNotificationPreferences={handleSaveNotificationPreferences}
              isSavingNotifications={isSavingNotifications || isSaving}
              isNotificationsSaved={isNotificationsSaved || isSaved}
              onToggleChange={handleToggleNotification}
            />
          </div>
        )}

        {/* TAB 4: LEGAL & QUIET HOURS */}
        {activeTab === 'compliance' && (
          <div className="space-y-6 animate-in fade-in duration-150">
            <ComplianceSettingsCard business={initialBusiness} initialBusiness={initialBusiness} />
          </div>
        )}

        {/* TAB 5: ACCOUNT & BILLING */}
        {activeTab === 'billing' && (
          <div className="space-y-6 animate-in fade-in duration-150">
            <BillingSection business={initialBusiness} initialBusiness={initialBusiness} />

            {/* Administrator Profile & Security Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-2xs space-y-5">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <User className="w-5 h-5 text-blue-600" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Administrator Profile &amp; Security</h3>
                    <p className="text-xs text-slate-500">Manage account credentials and authentication</p>
                  </div>
                </div>
                <span className="text-[11px] font-semibold text-slate-600 bg-slate-100 px-2.5 py-0.5 rounded-full border border-slate-200">
                  Admin Account
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Admin Full Name
                  </label>
                  <input
                    type="text"
                    placeholder="Jane Doe"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-xs text-slate-900 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Account Login Email
                  </label>
                  <input
                    type="email"
                    value={adminEmail}
                    readOnly
                    disabled
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-500 cursor-not-allowed"
                  />
                </div>
              </div>

              {/* Password Security Box */}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-600 shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-900">Password &amp; Authentication</div>
                    <div className="text-[11px] text-slate-500">
                      Secure your account credentials or request an instant password reset link.
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handlePasswordReset}
                  disabled={isSendingPasswordReset}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold whitespace-nowrap shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSendingPasswordReset ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-600" />
                      <span>Sending Link...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="w-3.5 h-3.5 text-slate-500" />
                      <span>Send Password Reset Email</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Floating / Bottom Save Bar */}
      <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
        <div className="text-xs text-slate-500">
          Changes will apply across all review reply generators and invite channels immediately.
        </div>
        <button
          type="button"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleSaveSettings(e); }}
          disabled={isSaving}
          className="px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-md shadow-blue-600/20 flex items-center gap-2 transition-all transform active:scale-95 cursor-pointer disabled:opacity-50"
        >
          {isSaving ? (
            <>
              <RefreshCw className="w-4 h-4 animate-spin text-white" />
              <span>Saving Changes...</span>
            </>
          ) : (
            <>
              <Save className="w-4 h-4 text-white" />
              <span>Save All Settings</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}

export const SettingsClientView = SettingsClient;
