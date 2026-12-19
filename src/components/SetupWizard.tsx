import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Mail,
  Play,
  Sparkles,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { api } from '../lib/api';
import type {
  AppSettings,
  ArticleRecord,
  CategoryRuleConfig,
  ExecutionLog,
  PrimaryCategory,
  SourceGroupCode,
  SourceRecord,
  WeeklyInsightRecord,
} from '../shared/types';

interface SetupWizardProps {
  settings: AppSettings;
  sources: SourceRecord[];
  categories: CategoryRuleConfig[];
  archive: ArticleRecord[];
  logs: ExecutionLog[];
  weeklyInsights: WeeklyInsightRecord[];
  googleUser: User | null;
  accessToken: string | null;
  authError?: string | null;
  onGoogleSignIn: () => Promise<void>;
  onRefreshState: () => Promise<void>;
  onCompleteToDashboard: () => void;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

interface InterestOption {
  id: string;
  label: string;
  description: string;
  categories: PrimaryCategory[];
  sourceGroups: SourceGroupCode[];
}

const INTEREST_OPTIONS: InterestOption[] = [
  {
    id: 'ai-models',
    label: 'AI models and research',
    description: 'OpenAI, DeepMind, Anthropic, Meta AI, NVIDIA, arXiv, MIT CSAIL, and Stanford HAI.',
    categories: ['AI Companies & Labs', 'AI Research & Academia'],
    sourceGroups: ['A', 'B'],
  },
  {
    id: 'media-entertainment',
    label: 'Media & Entertainment',
    description: 'AI in filmmaking, VFX, localization, dubbing, content production, and studio rights.',
    categories: ['Media & Entertainment AI'],
    sourceGroups: ['D'],
  },
  {
    id: 'streaming-ott',
    label: 'Streaming and OTT',
    description: 'Major studios, streaming economics, personalization, metadata, and ad-supported models.',
    categories: ['Major Studios & Entertainment Giants'],
    sourceGroups: ['F'],
  },
  {
    id: 'ai-products',
    label: 'AI products and tools',
    description: 'Developer platforms, agents, RAG workflows, GitHub Blog, and productivity releases.',
    categories: ['AI Products & Developer Tools'],
    sourceGroups: ['E'],
  },
  {
    id: 'business-tech',
    label: 'Business and technology',
    description: 'Global AI coverage from Reuters, MIT Tech Review, TechCrunch, VentureBeat, and The Verge.',
    categories: ['Global AI & Technology News'],
    sourceGroups: ['C'],
  },
];

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'America/New_York',
  'America/Los_Angeles',
  'America/Chicago',
  'America/Toronto',
  'Europe/London',
  'Europe/Berlin',
  'Europe/Paris',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
  'UTC',
];

function detectBrowserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export const SetupWizard: React.FC<SetupWizardProps> = ({
  settings,
  sources,
  archive,
  googleUser,
  onRefreshState,
  onCompleteToDashboard,
  onNotify,
}) => {
  const detectedTz = useMemo(() => detectBrowserTimezone(), []);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [busy, setBusy] = useState(false);

  // Step 1: Interests
  const [selectedInterestIds, setSelectedInterestIds] = useState<string[]>(() => {
    const enabled = new Set(settings.enabledCategories || []);
    const matched = INTEREST_OPTIONS.filter((opt) =>
      opt.categories.some((cat) => enabled.has(cat))
    ).map((opt) => opt.id);
    return matched.length > 0 ? matched : INTEREST_OPTIONS.map((opt) => opt.id);
  });

  // Step 2: Delivery
  const [email, setEmail] = useState(
    settings.recipientEmail || settings.userEmail || googleUser?.email || ''
  );
  const [deliveryHour, setDeliveryHour] = useState<number>(settings.deliveryHour ?? 8);
  const [timezone, setTimezone] = useState<string>(settings.timezone || detectedTz);
  const [emailError, setEmailError] = useState<string | null>(null);

  // Step 3: Test collection & activation
  const [testingCollection, setTestingCollection] = useState(false);
  const [testResult, setTestResult] = useState<{
    accepted: number;
    sourcesOk: number;
    sourcesTotal: number;
  } | null>(null);
  const [activated, setActivated] = useState(false);

  const timezoneOptions = useMemo(() => {
    const list = [timezone, detectedTz, ...COMMON_TIMEZONES];
    return [...new Set(list.filter(Boolean))];
  }, [timezone, detectedTz]);

  const selectedInterests = useMemo(
    () => INTEREST_OPTIONS.filter((opt) => selectedInterestIds.includes(opt.id)),
    [selectedInterestIds]
  );

  const selectedCategories = useMemo(() => {
    const set = new Set<PrimaryCategory>();
    for (const opt of selectedInterests) {
      for (const cat of opt.categories) set.add(cat);
    }
    return [...set];
  }, [selectedInterests]);

  const selectedGroups = useMemo(() => {
    const set = new Set<SourceGroupCode>();
    for (const opt of selectedInterests) {
      for (const g of opt.sourceGroups) set.add(g);
    }
    return set;
  }, [selectedInterests]);

  const toggleInterest = (id: string) => {
    setSelectedInterestIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSaveInterests = async () => {
    if (selectedInterestIds.length === 0) {
      onNotify('Select at least one interest to personalize your daily briefing.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.updateSettings({ enabledCategories: selectedCategories });
      // Align source groups to selected interests quietly so setup stays effortless
      const updates = sources
        .filter((s) => !s.sourceId.startsWith('SRC-CUSTOM-'))
        .map((s) => {
          const shouldBeActive = selectedGroups.has(s.sourceGroup);
          if (s.active === shouldBeActive) return null;
          return api.updateSource(s.sourceId, { active: shouldBeActive });
        })
        .filter(Boolean);
      if (updates.length > 0) {
        await Promise.all(updates);
      }
      await onRefreshState();
      setStep(2);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save interests.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveDelivery = async () => {
    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setEmailError('Enter a valid email address for your daily briefing.');
      return;
    }
    setEmailError(null);
    setBusy(true);
    try {
      await api.updateSettings({
        recipientEmail: cleanEmail,
        deliveryHour,
        deliveryMinute: 0,
        timezone,
      });
      await onRefreshState();
      setStep(3);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save delivery preferences.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleTestCollection = async () => {
    setTestingCollection(true);
    try {
      const res = await api.runCollection('Setup Health Check');
      await onRefreshState();
      setTestResult({
        accepted: res.acceptedArticles.length,
        sourcesOk: res.log.successfulSources,
        sourcesTotal: res.log.sourcesAttempted,
      });
      onNotify(
        `Test collection finished: ${res.acceptedArticles.length} new articles collected from ${res.log.successfulSources} active feeds.`,
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Test collection failed.', 'error');
    } finally {
      setTestingCollection(false);
    }
  };

  const handleActivate = async () => {
    setBusy(true);
    try {
      await api.updateSettings({
        enabledCategories: selectedCategories,
        recipientEmail: email.trim(),
        deliveryHour,
        deliveryMinute: 0,
        timezone,
        automationActive: true,
        setupCompleted: true,
      });
      await onRefreshState();
      setActivated(true);
      onNotify('Daily briefing activated. Your workspace is unlocked.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to activate daily briefing.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (activated) {
    return (
      <div className="mx-auto max-w-2xl py-8">
        <div className="rounded-xl border border-[#E5EAF2] bg-white p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-[#21A67A]">
            <CheckCircle2 className="h-6 w-6" />
          </div>
          <h1 className="font-display mt-4 text-2xl font-bold text-[#182235]">
            Your daily briefing is active
          </h1>
          <p className="mt-2 text-sm text-[#64748B]">
            We will gather news across {selectedInterests.length} interest areas and prepare your briefing for{' '}
            <strong className="text-[#182235]">{email.trim()}</strong> every day at{' '}
            <strong className="font-mono-tabular text-[#182235]">
              {String(deliveryHour).padStart(2, '0')}:00
            </strong>{' '}
            ({timezone}).
          </p>
          <p className="mt-3 text-xs text-[#64748B]">
            Optional integrations like Google Sheets and email providers can be connected anytime under Settings.
          </p>
          <button
            type="button"
            onClick={onCompleteToDashboard}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#5446E6]"
          >
            Open Intelligence Portal
            <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6 py-4">
      {/* Compact Header + Progress */}
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
          <span>Quick Setup</span>
          <span className="font-mono-tabular font-semibold text-[#6558F5]">{step} of 3</span>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className={`h-1.5 rounded-full transition-colors ${
                idx <= step ? 'bg-[#6558F5]' : 'bg-[#E5EAF2]'
              }`}
            />
          ))}
        </div>
      </div>

      {/* Main Card */}
      <div className="rounded-xl border border-[#E5EAF2] bg-white p-6 sm:p-8">
        {step === 1 && (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#182235]">
                What interests you?
              </h1>
              <p className="mt-1.5 text-sm text-[#64748B]">
                Choose the topics you want in your daily AI briefing. We automatically map curated sources behind the scenes—you can fine-tune feeds anytime later.
              </p>
            </div>

            <div className="space-y-2.5">
              {INTEREST_OPTIONS.map((opt) => {
                const selected = selectedInterestIds.includes(opt.id);
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => toggleInterest(opt.id)}
                    className={`flex w-full items-start gap-3.5 rounded-lg border p-4 text-left transition-colors ${
                      selected
                        ? 'border-[#6558F5] bg-[#F5F4FF]'
                        : 'border-[#E5EAF2] bg-white hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border ${
                        selected
                          ? 'border-[#6558F5] bg-[#6558F5] text-white'
                          : 'border-[#CBD5E1] bg-white'
                      }`}
                    >
                      {selected && <Check className="h-3.5 w-3.5" />}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#182235]">{opt.label}</div>
                      <div className="mt-0.5 text-xs leading-relaxed text-[#64748B]">
                        {opt.description}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between border-t border-[#E5EAF2] pt-5">
              <span className="text-xs text-[#64748B]">
                {selectedInterestIds.length} selected
              </span>
              <button
                type="button"
                onClick={handleSaveInterests}
                disabled={busy || selectedInterestIds.length === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Continue'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#182235]">
                Where should we send it?
              </h1>
              <p className="mt-1.5 text-sm text-[#64748B]">
                Set your briefing inbox and preferred morning delivery time. Your timezone is detected automatically.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="wizard-email"
                  className="block text-xs font-semibold text-[#182235]"
                >
                  Email address
                </label>
                <div className="relative mt-1.5">
                  <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <input
                    id="wizard-email"
                    type="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (emailError) setEmailError(null);
                    }}
                    placeholder="you@company.com"
                    className="w-full rounded-lg border border-[#E5EAF2] bg-white py-2 pl-9 pr-3 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
                {emailError && (
                  <p className="mt-1 text-xs text-[#DC5555]">{emailError}</p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="wizard-hour"
                    className="block text-xs font-semibold text-[#182235]"
                  >
                    Daily delivery time
                  </label>
                  <div className="relative mt-1.5">
                    <Clock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                    <select
                      id="wizard-hour"
                      value={deliveryHour}
                      onChange={(e) => setDeliveryHour(Number(e.target.value))}
                      className="font-mono-tabular w-full rounded-lg border border-[#E5EAF2] bg-white py-2 pl-9 pr-3 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                    >
                      {Array.from({ length: 24 }, (_, hour) => (
                        <option key={hour} value={hour}>
                          {String(hour).padStart(2, '0')}:00
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="wizard-tz"
                    className="block text-xs font-semibold text-[#182235]"
                  >
                    Timezone
                  </label>
                  <select
                    id="wizard-tz"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                  >
                    {timezoneOptions.map((tz) => (
                      <option key={tz} value={tz}>
                        {tz}
                        {tz === detectedTz ? ' (Detected)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#E5EAF2] pt-5">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
              <button
                type="button"
                onClick={handleSaveDelivery}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
              >
                {busy ? 'Saving…' : 'Continue'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-[#182235]">
                You&apos;re ready
              </h1>
              <p className="mt-1.5 text-sm text-[#64748B]">
                Review your preferences below. You can optionally run a quick test collection now before activating your daily briefing.
              </p>
            </div>

            <div className="divide-y divide-[#E5EAF2] rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] text-xs">
              <div className="flex items-start justify-between gap-4 px-4 py-3">
                <span className="font-medium text-[#64748B]">Topics</span>
                <span className="text-right font-semibold text-[#182235]">
                  {selectedInterests.map((i) => i.label).join(', ')}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="font-medium text-[#64748B]">Recipient</span>
                <span className="font-semibold text-[#182235]">{email.trim()}</span>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="font-medium text-[#64748B]">Daily Schedule</span>
                <span className="font-mono-tabular font-semibold text-[#182235]">
                  {String(deliveryHour).padStart(2, '0')}:00 · {timezone}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="font-medium text-[#64748B]">Archive Ready</span>
                <span className="font-mono-tabular font-semibold text-[#182235]">
                  {archive.length} articles · {sources.filter((s) => s.active).length} active feeds
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5EAF2] bg-white p-4">
              <div>
                <div className="text-xs font-semibold text-[#182235]">
                  Optional: Test news collection
                </div>
                <div className="mt-0.5 text-xs text-[#64748B]">
                  {testResult
                    ? `Checked ${testResult.sourcesOk}/${testResult.sourcesTotal} feeds · ${testResult.accepted} new articles added.`
                    : 'Pull the latest articles right now to confirm feeds are flowing.'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleTestCollection}
                disabled={testingCollection || busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] bg-white px-3.5 py-2 text-xs font-semibold text-[#182235] hover:bg-slate-50 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {testingCollection ? 'Collecting…' : 'Test Collection'}
              </button>
            </div>

            <p className="text-xs text-[#64748B]">
              Advanced options—custom feeds, category rules, Google Sheets sync, and email providers—are completely optional and available anytime in Settings.
            </p>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5EAF2] pt-5">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-slate-50"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
              <button
                type="button"
                onClick={handleActivate}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {busy ? 'Activating…' : 'Activate Daily Briefing'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
