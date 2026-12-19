import React, { useMemo, useState } from 'react';
import { CheckCircle2, AlertCircle, Clock, ShieldCheck, ArrowRight, ArrowLeft } from 'lucide-react';
import type { User } from 'firebase/auth';
import { api } from '../lib/api';
import { createOrSyncIntelligenceSpreadsheet } from '../lib/googleWorkspace';
import { ConfirmDialog } from './ConfirmDialog';
import { GoogleSignInButton } from './GoogleSignInButton';
import type {
  AppSettings,
  ArticleRecord,
  CategoryRuleConfig,
  ExecutionLog,
  HealthCheckReport,
  PrimaryCategory,
  RegionCode,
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

const STEP_LABELS = [
  'Welcome',
  'Google Services',
  'Source Groups',
  'Preferences',
  'Time Zone',
  'Email Setup',
  'Health Check',
  'Activate',
];

const SOURCE_GROUPS: Array<{ code: SourceGroupCode; name: string; desc: string }> = [
  { code: 'A', name: 'AI Companies & Labs', desc: 'OpenAI, DeepMind, Google Research, Anthropic, Meta AI, NVIDIA, AWS ML, Microsoft, LinkedIn' },
  { code: 'B', name: 'Academic Research & Discoveries', desc: 'arXiv (cs.AI/CL/CV/LG/MM), MIT CSAIL, Stanford HAI, Microsoft Research, Medium/TDS' },
  { code: 'C', name: 'Global AI & Business News', desc: 'Reuters Tech, MIT Tech Review, TechCrunch AI, VentureBeat, The Verge, Substack' },
  { code: 'D', name: 'Media & Entertainment AI', desc: 'Variety, Hollywood Reporter, Deadline, NVIDIA Media, IBC, Gracenote/OTT, LinkedIn' },
  { code: 'E', name: 'AI Products, Confluence & Dev Tools', desc: 'Product Hunt, GitHub Blog, MCP servers, RAG frameworks, Atlassian Confluence & Rovo' },
  { code: 'F', name: 'Major Studios & Entertainment Giants', desc: 'Paramount, Skydance, Warner Bros. Discovery, Disney, Netflix TechBlog, NBCUniversal, Sony' },
];

const REGION_OPTIONS: Array<{ code: RegionCode; label: string }> = [
  { code: 'WORLDWIDE', label: 'Worldwide (English)' },
  { code: 'US', label: 'United States' },
  { code: 'UK', label: 'United Kingdom' },
  { code: 'IN', label: 'India' },
  { code: 'CA', label: 'Canada' },
  { code: 'AU', label: 'Australia' },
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

export const SetupWizard: React.FC<SetupWizardProps> = ({
  settings,
  sources,
  categories,
  archive,
  logs,
  weeklyInsights,
  googleUser,
  accessToken,
  authError,
  onGoogleSignIn,
  onRefreshState,
  onCompleteToDashboard,
  onNotify,
}) => {
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);

  // Step 4 state
  const [regions, setRegions] = useState<RegionCode[]>(settings.regions);
  const [enabledCats, setEnabledCats] = useState<PrimaryCategory[]>(settings.enabledCategories);
  const [lookbackHours, setLookbackHours] = useState<number>(settings.lookbackHours);
  const [maxArticles, setMaxArticles] = useState<number>(settings.maxArticlesInDigest);

  // Step 5 state
  const [tzSearch, setTzSearch] = useState('');
  const [timezone, setTimezone] = useState(settings.timezone || 'Asia/Kolkata');
  const [deliveryHour, setDeliveryHour] = useState(settings.deliveryHour ?? 8);

  // Step 6 state
  const [email, setEmail] = useState(
    settings.recipientEmail || settings.userEmail || googleUser?.email || ''
  );
  const [confirmEmail, setConfirmEmail] = useState(
    settings.recipientEmail || settings.userEmail || googleUser?.email || ''
  );
  const [emailError, setEmailError] = useState<string | null>(null);

  // Step 7 state
  const [healthReport, setHealthReport] = useState<HealthCheckReport | null>(null);
  const [collectingSample, setCollectingSample] = useState(false);

  // Step 8 state
  const [activatedSuccess, setActivatedSuccess] = useState(false);

  // Confirmation modal state
  const [confirmModal, setConfirmModal] = useState<{
    open: boolean;
    title: string;
    description: string;
    details: string[];
    action: () => Promise<void>;
  } | null>(null);

  const filteredTimezones = useMemo(() => {
    const q = tzSearch.trim().toLowerCase();
    const list = COMMON_TIMEZONES.includes(timezone)
      ? COMMON_TIMEZONES
      : [timezone, ...COMMON_TIMEZONES];
    if (!q) return list;
    return list.filter((t) => t.toLowerCase().includes(q));
  }, [tzSearch, timezone]);

  const activeSources = useMemo(() => sources.filter((s) => s.active), [sources]);

  const handleCreateOrSyncSheet = () => {
    if (!accessToken) {
      onNotify('Sign in with Google first to create your Google Sheet.', 'error');
      return;
    }
    setConfirmModal({
      open: true,
      title: settings.spreadsheetId ? 'Sync AI Intelligence Database Sheet?' : 'Create AI Intelligence Database Sheet?',
      description: settings.spreadsheetId
        ? 'This will synchronize all 6 intelligence tabs into your linked Google Sheets spreadsheet.'
        : 'This will create a new Google Sheet named "AI Intelligence Database" in your Google Drive with 6 structured tabs.',
      details: [
        'Tabs: NEWS_ARCHIVE, SOURCE_REGISTRY, APP_SETTINGS, EXECUTION_LOGS, CATEGORY_CONFIG, WEEKLY_INSIGHTS',
        `Sources to write: ${sources.length} · Archived articles: ${archive.length}`,
      ],
      action: async () => {
        setBusy(true);
        try {
          const result = await createOrSyncIntelligenceSpreadsheet({
            accessToken,
            existingSpreadsheetId: settings.spreadsheetId,
            settings,
            sources,
            categories,
            archive,
            logs,
            weeklyInsights,
          });
          await api.updateSettings({
            spreadsheetId: result.spreadsheetId,
            spreadsheetUrl: result.spreadsheetUrl,
          });
          await onRefreshState();
          onNotify(`Google Sheet synced (${result.rowsWritten} rows across 6 tabs).`, 'success');
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Google Sheets sync failed.', 'error');
        } finally {
          setBusy(false);
          setConfirmModal(null);
        }
      },
    });
  };

  const handleToggleGroup = async (groupCode: SourceGroupCode, enable: boolean) => {
    setBusy(true);
    try {
      const targets = sources.filter((s) => s.sourceGroup === groupCode);
      await Promise.all(targets.map((s) => api.updateSource(s.sourceId, { active: enable })));
      await onRefreshState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to toggle source group.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSavePreferences = async () => {
    if (regions.length === 0) {
      onNotify('Select at least one region.', 'error');
      return;
    }
    if (enabledCats.length === 0) {
      onNotify('Select at least one news category.', 'error');
      return;
    }
    setBusy(true);
    try {
      await api.updateSettings({
        regions,
        enabledCategories: enabledCats,
        lookbackHours,
        maxArticlesInDigest: maxArticles,
      });
      await onRefreshState();
      setStep(5);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save preferences.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTimezone = async () => {
    setBusy(true);
    try {
      await api.updateSettings({ timezone, deliveryHour, deliveryMinute: 0 });
      await onRefreshState();
      setStep(6);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Invalid timezone selected.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const validateEmailInputs = (): string | null => {
    const clean = email.trim();
    const cleanConfirm = confirmEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
      return 'Enter a valid recipient email address.';
    }
    if (clean.toLowerCase() !== cleanConfirm.toLowerCase()) {
      return 'Recipient email and confirmation email do not match.';
    }
    return null;
  };

  const handleSaveEmailAndNext = async () => {
    const errMsg = validateEmailInputs();
    if (errMsg) {
      setEmailError(errMsg);
      return;
    }
    setEmailError(null);
    setBusy(true);
    try {
      await api.updateSettings({ recipientEmail: email.trim() });
      await onRefreshState();
      setStep(7);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save email.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRunHealthCheck = async () => {
    setBusy(true);
    try {
      if (archive.length === 0) {
        setCollectingSample(true);
        await api.runCollection('Setup Health Check').catch(() => undefined);
        setCollectingSample(false);
      }
      const report = await api.runHealthCheck();
      setHealthReport(report);
      await onRefreshState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Health check failed.', 'error');
    } finally {
      setBusy(false);
      setCollectingSample(false);
    }
  };

  const handleActivateAutomation = async () => {
    setBusy(true);
    try {
      await api.updateSettings({
        setupCompleted: true,
        automationActive: true,
        recipientEmail: email.trim() || settings.recipientEmail,
        timezone,
        deliveryHour,
        deliveryMinute: 0,
        lookbackHours,
        maxArticlesInDigest: maxArticles,
        regions,
        enabledCategories: enabledCats,
      });
      await onRefreshState();
      setActivatedSuccess(true);
      onNotify('Daily automation activated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Activation failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl">
      {/* Progress Bar */}
      <div className="mb-6 rounded-xl border border-[#E5EAF2] bg-white p-5">
        <div className="flex items-center justify-between text-xs font-medium text-[#64748B]">
          <span>Initial Setup Progress</span>
          <span className="font-mono-tabular">Step {step} of 8</span>
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-8">
          {STEP_LABELS.map((label, idx) => {
            const num = idx + 1;
            const isCurrent = num === step;
            const isDone = num < step || activatedSuccess;
            return (
              <button
                key={label}
                type="button"
                onClick={() => setStep(num)}
                className={`rounded-lg border px-2 py-2 text-left transition-colors ${
                  isCurrent
                    ? 'border-[#6558F5] bg-indigo-50/70 text-[#182235]'
                    : isDone
                      ? 'border-[#21A67A]/40 bg-emerald-50/50 text-[#182235]'
                      : 'border-[#E5EAF2] bg-white text-[#64748B] hover:bg-slate-50'
                }`}
              >
                <div className="font-mono-tabular text-[11px] font-semibold">0{num}</div>
                <div className="truncate text-[11px] font-medium">{label}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step Panels */}
      <div className="rounded-xl border border-[#E5EAF2] bg-white p-6 sm:p-8">
        {step === 1 && (
          <div>
            <p className="text-xs font-semibold tracking-wide text-[#6558F5] uppercase">
              Step 1 · Onboarding
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#182235] text-balance">
              Welcome to AI Intelligence Daily
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#475569]">
              This platform automatically discovers worldwide AI news and academic research,
              organizes important developments across six intelligence verticals, spotlights Media &amp;
              Entertainment AI plus Major Studios (Paramount, Warner Bros., Skydance, Disney), and delivers a structured daily briefing to your inbox.
            </p>

            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4">
                <div className="text-sm font-semibold text-[#182235]">Zero-Recurring-Cost Architecture</div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">
                  Built without paid AI APIs, subscription RSS aggregators, or paid hosting. Uses
                  public RSS/Atom feeds, arXiv open endpoints, Google News RSS, Google Sheets, and Gmail.
                </p>
              </div>
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4">
                <div className="text-sm font-semibold text-[#182235]">Media &amp; Entertainment Priority</div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#64748B]">
                  Dedicated scoring across D1–D8 media subcategories (generative video, OTT personalization,
                  dubbing, localization, content discovery, and broadcast tech) for weekly engineering discussions.
                </p>
              </div>
            </div>

            <div className="mt-8 flex justify-end">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#5446E6]"
              >
                Get Started
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            <p className="text-xs font-semibold tracking-wide text-[#6558F5] uppercase">
              Step 2 · Google Services (Optional)
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#182235]">
              Connect Google Sheets &amp; Gmail
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">
              Daily AI &amp; Media updates collect automatically inside the app without Google sign-in.
              Connect Google optionally only if you want to sync a six-tab{' '}
              <span className="font-medium text-[#182235]">AI Intelligence Database</span> spreadsheet
              or send briefings via Gmail.
            </p>

            <div className="mt-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#E5EAF2] p-4">
                <div>
                  <div className="text-sm font-semibold text-[#182235]">Google Workspace Account</div>
                  <div className="mt-0.5 text-xs text-[#64748B]">
                    {googleUser && accessToken
                      ? `Connected as ${googleUser.email}`
                      : 'Optional — in-app daily collection and Briefing Cards work without Google'}
                  </div>
                </div>
                <GoogleSignInButton
                  onClick={onGoogleSignIn}
                  label={googleUser && accessToken ? 'Reconnect Google' : 'Connect Google'}
                />
              </div>

              {authError && (
                <div className="rounded-lg border border-[#F2AD46]/60 bg-amber-50/70 p-4 text-xs text-[#182235]">
                  <div className="font-semibold text-[#92400E]">
                    Google Sign-In Blocked (Testing Mode)
                  </div>
                  <p className="mt-1 leading-relaxed text-[#475569]">
                    Google Cloud project <span className="font-mono-tabular font-semibold">gen-lang-client-0277759972</span> is in Testing mode until your email is added under Google Auth Platform → Audience → Test users. Click <strong>Continue to Sources</strong> below to proceed without Google.
                  </p>
                </div>
              )}

              {googleUser && accessToken && (
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#E5EAF2] p-4">
                  <div>
                    <div className="text-sm font-semibold text-[#182235]">
                      Google Sheets Database (6 Tabs)
                    </div>
                    <div className="mt-0.5 text-xs text-[#64748B]">
                      {settings.spreadsheetId
                        ? `Linked Sheet ID: ${settings.spreadsheetId}`
                        : 'Creates NEWS_ARCHIVE, SOURCE_REGISTRY, APP_SETTINGS, EXECUTION_LOGS, CATEGORY_CONFIG, WEEKLY_INSIGHTS'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {settings.spreadsheetUrl && (
                      <a
                        href={settings.spreadsheetUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-lg border border-[#E5EAF2] px-3 py-2 text-xs font-medium text-[#182235] hover:bg-slate-50"
                      >
                        Open Sheet
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={handleCreateOrSyncSheet}
                      disabled={busy}
                      className="rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
                    >
                      {settings.spreadsheetId ? 'Sync Tabs Now' : 'Create Database Sheet'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="mt-8 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-sm font-medium text-[#182235] hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5446E6]"
              >
                Continue to Sources
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div>
            <div>
              <p className="text-xs font-semibold tracking-wide text-[#6558F5] uppercase">
                Step 3 · Source Discovery
              </p>
              <h2 className="mt-2 font-display text-2xl font-bold text-[#182235]">
                Select News Source Groups
              </h2>
              <p className="mt-1 text-sm text-[#475569]">
                Toggle source groups on or off below. Individual feeds can be managed anytime in Source Library.
              </p>
            </div>

            <div className="mt-5 space-y-3">
              {SOURCE_GROUPS.map((grp) => {
                const grpSources = sources.filter((s) => s.sourceGroup === grp.code);
                const enabledCount = grpSources.filter((s) => s.active).length;
                const allEnabled = enabledCount === grpSources.length;
                return (
                  <div
                    key={grp.code}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5EAF2] p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[#182235]">
                        Group {grp.code} · {grp.name}
                      </div>
                      <div className="mt-0.5 text-xs text-[#64748B]">
                        {grp.desc} · <span className="font-mono-tabular">{enabledCount}/{grpSources.length} active</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleToggleGroup(grp.code, !allEnabled)}
                      className={`rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                        enabledCount > 0
                          ? 'bg-indigo-50 text-[#6558F5] hover:bg-indigo-100'
                          : 'bg-slate-100 text-[#64748B] hover:bg-slate-200'
                      }`}
                    >
                      {allEnabled ? 'Enabled (Disable)' : 'Disabled (Enable All)'}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="mt-8 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-sm font-medium text-[#182235] hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep(4)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5446E6]"
              >
                Continue to Preferences
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {step === 4 && (
          <div>
            <p className="text-xs font-semibold tracking-wide text-[#6558F5] uppercase">
              Step 4 · Coverage &amp; Limits
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#182235]">
              News Regions &amp; Digest Preferences
            </h2>
            <p className="mt-1 text-sm text-[#475569]">
              Worldwide coverage spans broad English-language feeds plus selected regional Google News editions.
            </p>

            <div className="mt-6 space-y-5">
              <div>
                <label className="block text-sm font-semibold text-[#182235]">
                  Regional Discovery Editions
                </label>
                <div className="mt-2 flex flex-wrap gap-2">
                  {REGION_OPTIONS.map((reg) => {
                    const selected = regions.includes(reg.code);
                    return (
                      <button
                        key={reg.code}
                        type="button"
                        onClick={() =>
                          setRegions((prev) =>
                            selected ? prev.filter((r) => r !== reg.code) : [...prev, reg.code]
                          )
                        }
                        className={`rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors ${
                          selected
                            ? 'border-[#6558F5] bg-[#6558F5] text-white'
                            : 'border-[#E5EAF2] bg-white text-[#334155] hover:bg-slate-50'
                        }`}
                      >
                        {reg.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-[#182235]">
                  Enabled Intelligence Categories
                </label>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {categories.map((cat) => {
                    const checked = enabledCats.includes(cat.category);
                    return (
                      <label
                        key={cat.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg border border-[#E5EAF2] p-3 text-xs hover:bg-slate-50"
                      >
                        <span className="font-medium text-[#182235]">{cat.category}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setEnabledCats((prev) =>
                              checked ? prev.filter((c) => c !== cat.category) : [...prev, cat.category]
                            )
                          }
                          className="h-4 w-4 accent-[#6558F5]"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="wiz-lookback" className="block text-sm font-semibold text-[#182235]">
                    Lookback Window (hours)
                  </label>
                  <input
                    id="wiz-lookback"
                    type="number"
                    min={6}
                    max={168}
                    value={lookbackHours}
                    onChange={(e) => setLookbackHours(Number(e.target.value) || 24)}
                    className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="wiz-limit" className="block text-sm font-semibold text-[#182235]">
                    Max Articles in Daily Email
                  </label>
                  <input
                    id="wiz-limit"
                    type="number"
                    min={5}
                    max={100}
                    value={maxArticles}
                    onChange={(e) => setMaxArticles(Number(e.target.value) || 30)}
                    className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            <div className="mt-8 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(3)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-sm font-medium text-[#182235] hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSavePreferences}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5446E6]"
              >
                Save &amp; Continue
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {step === 5 && (
          <div>
            <p className="text-xs font-semibold tracking-wide text-[#6558F5] uppercase">
              Step 5 · Schedule &amp; Time Zone
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#182235]">
              Configure Time Zone &amp; Delivery Hour
            </h2>
            <p className="mt-1 text-sm text-[#475569]">
              Default timezone is <span className="font-mono-tabular font-medium">Asia/Kolkata</span> at{' '}
              <span className="font-mono-tabular font-medium">08:00 AM</span>. Time-driven triggers
              execute approximately within a ±15 minute window.
            </p>

            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="tz-search" className="block text-sm font-semibold text-[#182235]">
                  Search Time Zone
                </label>
                <input
                  id="tz-search"
                  type="text"
                  placeholder="Filter timezones (e.g. Kolkata, London)"
                  value={tzSearch}
                  onChange={(e) => setTzSearch(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                />
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="font-mono-tabular mt-2 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                >
                  {filteredTimezones.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="delivery-hour" className="block text-sm font-semibold text-[#182235]">
                  Daily Delivery Hour (24h)
                </label>
                <select
                  id="delivery-hour"
                  value={deliveryHour}
                  onChange={(e) => setDeliveryHour(Number(e.target.value))}
                  className="font-mono-tabular mt-1.5 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>
                      {String(h).padStart(2, '0')}:00 ({h < 12 ? `${h === 0 ? 12 : h}:00 AM` : `${h === 12 ? 12 : h - 12}:00 PM`})
                    </option>
                  ))}
                </select>
                <div className="mt-3 flex items-center gap-2 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3 text-xs text-[#475569]">
                  <Clock className="h-4 w-4 shrink-0 text-[#6558F5]" />
                  <span>
                    Selected: <strong className="font-mono-tabular text-[#182235]">{timezone}</strong> ·{' '}
                    <strong className="font-mono-tabular text-[#182235]">
                      {String(deliveryHour).padStart(2, '0')}:00
                    </strong>
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-8 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(4)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-sm font-medium text-[#182235] hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveTimezone}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5446E6]"
              >
                Save Schedule &amp; Continue
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {step === 6 && (
          <div>
            <p className="text-xs font-semibold tracking-wide text-[#6558F5] uppercase">
              Step 6 · Email Delivery
            </p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#182235]">
              Configure Recipient Email
            </h2>
            <p className="mt-1 text-sm text-[#475569]">
              Emails are delivered using your authorized Gmail session with zero stored passwords or SMTP secrets.
            </p>

            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="wiz-email" className="block text-sm font-semibold text-[#182235]">
                  Recipient Email Address
                </label>
                <input
                  id="wiz-email"
                  type="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="wiz-email-confirm" className="block text-sm font-semibold text-[#182235]">
                  Confirm Recipient Email Address
                </label>
                <input
                  id="wiz-email-confirm"
                  type="email"
                  placeholder="Confirm email address"
                  value={confirmEmail}
                  onChange={(e) => setConfirmEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#E5EAF2] px-3 py-2 text-sm text-[#182235] focus:border-[#6558F5] focus:outline-none"
                />
              </div>
            </div>

            {emailError && (
              <div className="mt-4 flex items-start gap-2.5 rounded-lg border border-[#DC5555]/40 bg-red-50 p-3.5 text-xs text-[#991B1B]">
                <AlertCircle className="h-4 w-4 shrink-0 text-[#DC5555]" />
                <span>{emailError}</span>
              </div>
            )}

            <div className="mt-8 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(5)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-sm font-medium text-[#182235] hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleSaveEmailAndNext}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5446E6]"
              >
                Save Email &amp; Continue
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {step === 7 && (
          <div>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold tracking-wide text-[#6558F5] uppercase">
                  Step 7 · System Verification
                </p>
                <h2 className="mt-2 font-display text-2xl font-bold text-[#182235]">
                  Test &amp; Validate Pipeline
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Executes live checks across database readiness, RSS/Atom parsing, classification, deduplication, and email configuration.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleRunHealthCheck}
                className="rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-60"
              >
                {collectingSample
                  ? 'Collecting Live Sample…'
                  : busy
                    ? 'Running Checks…'
                    : 'Run System Health Check'}
              </button>
            </div>

            {healthReport ? (
              <div className="mt-6 space-y-3">
                {healthReport.checks.map((chk) => (
                  <div
                    key={chk.id}
                    className="flex items-start justify-between gap-4 rounded-lg border border-[#E5EAF2] p-4"
                  >
                    <div>
                      <div className="text-sm font-semibold text-[#182235]">{chk.label}</div>
                      <div className="mt-1 text-xs text-[#64748B]">{chk.detail}</div>
                    </div>
                    <span
                      className={`text-xs font-semibold whitespace-nowrap ${
                        chk.status === 'passed'
                          ? 'text-[#21A67A]'
                          : chk.status === 'warning'
                            ? 'text-[#D97706]'
                            : 'text-[#DC5555]'
                      }`}
                    >
                      {chk.status === 'passed' ? 'Passed' : chk.status === 'warning' ? 'Warning' : 'Failed'}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-6 rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center text-sm text-[#64748B]">
                Click <strong>Run System Health Check</strong> to verify live RSS endpoints, XML parsing, and storage readiness.
              </div>
            )}

            <div className="mt-8 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(6)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-sm font-medium text-[#182235] hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" />
                Back
              </button>
              <button
                type="button"
                onClick={() => setStep(8)}
                className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5446E6]"
              >
                Review &amp; Activate
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {step === 8 && (
          <div>
            {!activatedSuccess ? (
              <>
                <p className="text-xs font-semibold tracking-wide text-[#6558F5] uppercase">
                  Step 8 · Final Confirmation
                </p>
                <h2 className="mt-2 font-display text-2xl font-bold text-[#182235]">
                  Review Configuration &amp; Activate
                </h2>
                <p className="mt-1 text-sm text-[#475569]">
                  Automation remains paused until you explicitly activate the daily schedule below.
                </p>

                <dl className="mt-6 grid gap-3 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-5 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-[#64748B]">Recipient Email</dt>
                    <dd className="mt-0.5 font-medium text-[#182235]">
                      {email.trim() || settings.recipientEmail || 'Not configured'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#64748B]">Time Zone &amp; Delivery Time</dt>
                    <dd className="font-mono-tabular mt-0.5 font-medium text-[#182235]">
                      {timezone} · {String(deliveryHour).padStart(2, '0')}:00
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#64748B]">Active Sources</dt>
                    <dd className="font-mono-tabular mt-0.5 font-medium text-[#182235]">
                      {activeSources.length} / {sources.length} sources
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#64748B]">Enabled Categories</dt>
                    <dd className="mt-0.5 font-medium text-[#182235]">{enabledCats.length} categories</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#64748B]">Lookback Window</dt>
                    <dd className="font-mono-tabular mt-0.5 font-medium text-[#182235]">{lookbackHours} hours</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-[#64748B]">Max Articles per Email</dt>
                    <dd className="font-mono-tabular mt-0.5 font-medium text-[#182235]">{maxArticles} articles</dd>
                  </div>
                </dl>

                <div className="mt-8 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setStep(7)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] px-4 py-2 text-sm font-medium text-[#182235] hover:bg-slate-50"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleActivateAutomation}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#21A67A] px-6 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#1A8A65] disabled:opacity-60"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    ACTIVATE DAILY AUTOMATION
                  </button>
                </div>
              </>
            ) : (
              <div className="py-4 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-[#21A67A]">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h2 className="mt-4 font-display text-2xl font-bold text-[#182235]">
                  Setup Complete — Automation Active
                </h2>
                <p className="mt-2 text-sm text-[#475569]">
                  Your initial setup is complete and will now step aside. Let&apos;s take a quick interactive tour of your workspace controls before you dive in.
                </p>

                <div className="mx-auto mt-6 max-w-md rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4 text-left text-xs space-y-2">
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Next Scheduled Run</span>
                    <span className="font-mono-tabular font-medium text-[#182235]">
                      {settings.nextScheduledRun || `${timezone} · ${String(deliveryHour).padStart(2, '0')}:00`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Recipient</span>
                    <span className="font-medium text-[#182235]">
                      {settings.recipientEmail || email || 'Configured'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#64748B]">Configured Timezone</span>
                    <span className="font-mono-tabular font-medium text-[#182235]">{timezone}</span>
                  </div>
                </div>

                <div className="mt-7">
                  <button
                    type="button"
                    onClick={onCompleteToDashboard}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#6558F5] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#5446E6]"
                  >
                    Start Quick Walkthrough
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {confirmModal && (
        <ConfirmDialog
          open={confirmModal.open}
          title={confirmModal.title}
          description={confirmModal.description}
          affectedDetails={confirmModal.details}
          loading={busy}
          onConfirm={confirmModal.action}
          onCancel={() => setConfirmModal(null)}
        />
      )}
    </div>
  );
};
