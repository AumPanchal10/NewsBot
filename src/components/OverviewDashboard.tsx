import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Layers, Loader2, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { computeIndustryRelevance, detectRuleBasedTrends } from '../shared/industryRelevance';
import type {
  AiUsageSummary,
  AppSettings,
  ArticleRecord,
  EmergingTrendReport,
  ExecutionLog,
  SourceRecord,
  WeeklyExecutiveBriefing,
  WeeklyInsightRecord,
} from '../shared/types';

interface OverviewDashboardProps {
  settings: AppSettings;
  sources: SourceRecord[];
  archive: ArticleRecord[];
  logs: ExecutionLog[];
  weeklyInsights: WeeklyInsightRecord[];
  weeklyBriefings?: WeeklyExecutiveBriefing[];
  trendReports?: EmergingTrendReport[];
  canGenerateBriefing?: boolean;
  aiUsage?: AiUsageSummary;
  isCollecting: boolean;
  onRunCollection: () => void;
  onRefresh?: () => Promise<void>;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  settings,
  sources,
  archive,
  logs,
  weeklyInsights,
  weeklyBriefings = [],
  trendReports = [],
  canGenerateBriefing = true,
  aiUsage,
  isCollecting,
  onRunCollection,
  onRefresh,
  onNotify,
}) => {
  const [generatingBriefing, setGeneratingBriefing] = useState(false);
  const [confirmBriefing, setConfirmBriefing] = useState(false);
  const [briefingError, setBriefingError] = useState<string | null>(null);
  const [latestLocalBriefing, setLatestLocalBriefing] = useState<WeeklyExecutiveBriefing | null>(null);

  const [detectingTrends, setDetectingTrends] = useState(false);
  const [confirmTrends, setConfirmTrends] = useState(false);
  const [trendsError, setTrendsError] = useState<string | null>(null);
  const [latestLocalTrendReport, setLatestLocalTrendReport] = useState<EmergingTrendReport | null>(null);
  const [trendsViewMode, setTrendsViewMode] = useState<'ai' | 'signals'>(
    trendReports.length > 0 ? 'ai' : 'signals'
  );

  const [localAiUsage, setLocalAiUsage] = useState<AiUsageSummary | undefined>(undefined);
  const [showDetails, setShowDetails] = useState(false);

  const activeBriefing = latestLocalBriefing || weeklyBriefings[0] || null;
  const activeTrendReport = latestLocalTrendReport || trendReports[0] || null;
  const effectiveUsage = localAiUsage || aiUsage;

  const ruleBasedClusters = useMemo(() => {
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 3600 * 1000;
    const recent = archive.filter((a) => {
      const pub = Date.parse(a.publicationDate);
      return Number.isFinite(pub) && pub >= sevenDaysAgoMs;
    });
    const pool = recent.length >= 6 ? recent : archive.slice(0, 60);
    return detectRuleBasedTrends(pool, { minArticles: 2, maxClusters: 6, maxPerCluster: 5 });
  }, [archive]);

  const handleGenerateBriefing = async () => {
    setConfirmBriefing(false);
    setGeneratingBriefing(true);
    setBriefingError(null);
    try {
      const res = await api.generateWeeklyBriefing();
      setLatestLocalBriefing(res.briefing);
      if (res.aiUsage) {
        setLocalAiUsage(res.aiUsage);
      }
      await onRefresh?.();
      onNotify?.('Weekly Executive Briefing generated.', 'success');
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to generate weekly briefing.';
      setBriefingError(message);
      onNotify?.(message, 'error');
    } finally {
      setGeneratingBriefing(false);
    }
  };

  const handleDetectTrends = async () => {
    setConfirmTrends(false);
    setDetectingTrends(true);
    setTrendsError(null);
    try {
      const res = await api.detectTrends();
      setLatestLocalTrendReport(res.report);
      setTrendsViewMode('ai');
      if (res.aiUsage) {
        setLocalAiUsage(res.aiUsage);
      }
      await onRefresh?.();
      onNotify?.('Emerging trends detected across supporting publishers.', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to detect emerging trends.';
      setTrendsError(message);
      onNotify?.(message, 'error');
    } finally {
      setDetectingTrends(false);
    }
  };
  const stats = useMemo(() => {
    const now = Date.now();
    const last24hCutoff = now - 24 * 3600 * 1000;
    const todayArticles = archive.filter(
      (a) => (Date.parse(a.dateCollected) || 0) >= last24hCutoff
    );
    const activeSources = sources.filter((s) => s.active);
    const healthySources = activeSources.filter((s) => s.validationStatus === 'Valid');
    const failedSources = activeSources.filter((s) => s.validationStatus === 'Failed');

    const countByCategory = (cat: ArticleRecord['primaryCategory']) =>
      archive.filter((a) => a.primaryCategory === cat).length;

    const regionsMap = new Map<string, number>();
    for (const a of archive) {
      regionsMap.set(a.region, (regionsMap.get(a.region) || 0) + 1);
    }

    const mediaBuckets = {
      high: archive.filter((a) => a.mediaRelevanceScore >= 70).length,
      medium: archive.filter((a) => a.mediaRelevanceScore >= 40 && a.mediaRelevanceScore < 70).length,
      low: archive.filter((a) => a.mediaRelevanceScore < 40).length,
    };

    return {
      collectedToday: todayArticles.length,
      totalArchived: archive.length,
      companiesLabs: countByCategory('AI Companies & Labs'),
      researchAcademia: countByCategory('AI Research & Academia'),
      globalNews: countByCategory('Global AI & Technology News'),
      mediaEntertainment: countByCategory('Media & Entertainment AI'),
      majorStudios: countByCategory('Major Studios & Entertainment Giants'),
      productsTools: countByCategory('AI Products & Developer Tools'),
      activeSourcesCount: activeSources.length,
      healthySourcesCount: healthySources.length,
      failedSourcesCount: failedSources.length,
      regions: [...regionsMap.entries()],
      mediaBuckets,
    };
  }, [archive, sources]);

  const latestLog = logs[0] || null;
  const recentHighPriority = useMemo(() => {
    return [...archive]
      .sort((a, b) => b.priorityScore - a.priorityScore)
      .slice(0, 8);
  }, [archive]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#182235] sm:text-[28px]">
            Today&apos;s Intelligence
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            What happened, why it matters, and what your Media &amp; Entertainment team should discuss.
          </p>
        </div>
        {effectiveUsage && (
          <div className="text-[11px] font-mono-tabular text-[#64748B]">
            AI today: {effectiveUsage.requestsToday}/{effectiveUsage.maxDailyRequests} · Est. $
            {effectiveUsage.estimatedCostUsd.toFixed(4)} / ${effectiveUsage.dailyBudgetUsd.toFixed(2)}
          </div>
        )}
      </div>

      {/* Compact Executive KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E5EAF2] bg-white px-4 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">New (Last 24h)</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold leading-none text-[#182235]">
            {stats.collectedToday}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5EAF2] bg-white px-4 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">Media &amp; Studios</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold leading-none text-[#E11D48]">
            {stats.mediaEntertainment + stats.majorStudios}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5EAF2] bg-white px-4 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">Saved Insights</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold leading-none text-[#182235]">
            {weeklyInsights.length}
          </div>
        </div>

        <div className="rounded-xl border border-[#E5EAF2] bg-white px-4 py-3.5">
          <div className="text-[11px] font-medium text-[#64748B]">Healthy Sources</div>
          <div className="font-mono-tabular mt-1 text-2xl font-bold leading-none text-[#182235]">
            {stats.healthySourcesCount}/{stats.activeSourcesCount}
          </div>
        </div>
      </div>

      {/* Weekly Executive Briefing */}
      <div className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#182235]">
              Weekly Executive Briefing
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Synthesizes up to 15 top stories from the last 7 days on demand—AI-generated interpretation linked directly to verified source articles.
            </p>
            {effectiveUsage && (
              <p className="mt-1 text-[11px] font-mono-tabular text-[#64748B]">
                AI usage today: {effectiveUsage.requestsToday}/{effectiveUsage.maxDailyRequests} workspace runs
                {' · '}
                Your quota: {effectiveUsage.userRequestsToday}/{effectiveUsage.maxDailyUserRequests}
                {' · '}
                Est. ${effectiveUsage.estimatedCostUsd.toFixed(4)} / ${effectiveUsage.dailyBudgetUsd.toFixed(2)}
                {effectiveUsage.tokensEstimated ? ' (est. tokens)' : ''}
              </p>
            )}
          </div>
          {canGenerateBriefing && (
            <button
              type="button"
              onClick={() => setConfirmBriefing(true)}
              disabled={generatingBriefing || archive.length === 0 || Boolean(effectiveUsage?.budgetExceeded)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#6558F5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
            >
              {generatingBriefing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {generatingBriefing
                ? 'Generating…'
                : activeBriefing
                  ? 'Regenerate Briefing'
                  : 'Generate Weekly Briefing'}
            </button>
          )}
        </div>

        {confirmBriefing && !generatingBriefing && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6558F5]/30 bg-[#F5F4FF] px-3.5 py-2.5 text-xs text-[#182235]">
            <div>
              <strong>Generate a new Weekly Executive Briefing?</strong>
              <span className="ml-1.5 text-[#475569]">
                Analyzes up to 15 archived stories and uses 1 daily workspace AI request.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmBriefing(false)}
                className="rounded-md border border-[#E5EAF2] bg-white px-2.5 py-1 font-medium text-[#334155] hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleGenerateBriefing}
                className="rounded-md bg-[#6558F5] px-2.5 py-1 font-semibold text-white hover:bg-[#5446E6]"
              >
                Confirm &amp; Generate
              </button>
            </div>
          </div>
        )}

        {briefingError && (
          <div className="rounded-lg border border-[#DC5555]/30 bg-red-50 px-3.5 py-2.5 text-xs text-[#991B1B]">
            {briefingError}
          </div>
        )}

        {!activeBriefing ? (
          <p className="text-xs text-[#64748B]">
            No weekly briefing generated yet. Click <strong>Generate Weekly Briefing</strong> to compile five key developments, emerging trends, industry implications, notable company announcements, and discussion questions.
          </p>
        ) : (
          <div className="space-y-4 border-t border-[#E5EAF2] pt-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[#64748B]">
              <span>
                Period: <strong className="text-[#182235]">{activeBriefing.periodLabel}</strong> ·{' '}
                {activeBriefing.articleCountAnalyzed} top stories reviewed · AI-generated interpretation (verify against linked sources)
              </span>
              <span className="font-mono-tabular">
                Generated {new Date(activeBriefing.generatedAt).toLocaleString()}
              </span>
            </div>

            <div>
              <div className="font-semibold text-[#182235]">Five Important Developments</div>
              <ol className="mt-2 space-y-2.5">
                {activeBriefing.fiveImportantDevelopments.map((item, idx) => (
                  <li
                    key={item.sourceArticleId || `${idx}-${item.headline}`}
                    className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-3.5 py-3 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <span className="text-[11px] font-medium uppercase tracking-wide text-[#64748B]">
                          Source report · {item.publisher}
                        </span>
                        <div>
                          <a
                            href={item.articleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-baseline gap-1 font-semibold text-[#182235] hover:text-[#6558F5]"
                          >
                            <span>
                              {idx + 1}. {item.headline}
                            </span>
                            <ExternalLink className="h-3 w-3 shrink-0 self-center" />
                          </a>
                        </div>
                      </div>
                      {item.relevanceLabel && (
                        <span className="font-semibold text-[#E11D48]">{item.relevanceLabel}</span>
                      )}
                    </div>
                    <div className="border-t border-[#E5EAF2] pt-1.5 leading-relaxed text-[#475569]">
                      <span className="font-semibold text-[#182235]">AI summary: </span>
                      {item.summary}
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <div className="font-semibold text-[#182235]">Emerging Trends</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#475569]">
                  {activeBriefing.emergingTrends.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-[#182235]">Industry Implications</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#475569]">
                  {activeBriefing.industryImplications.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-[#182235]">Company Announcements</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#475569]">
                  {activeBriefing.notableCompanyAnnouncements.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-semibold text-[#182235]">Discussion Questions</div>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#475569]">
                  {activeBriefing.discussionQuestions.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Emerging Trends & Multi-Publisher Signal Clustering */}
      <div className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#182235] inline-flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#6558F5]" />
              Emerging Trends
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Groups multi-publisher coverage into executive themes instead of isolated headlines.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs">
              <button
                type="button"
                onClick={() => setTrendsViewMode('signals')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  trendsViewMode === 'signals' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B]'
                }`}
              >
                Publisher Signals ({ruleBasedClusters.length})
              </button>
              <button
                type="button"
                onClick={() => setTrendsViewMode('ai')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  trendsViewMode === 'ai' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B]'
                }`}
              >
                AI Trend Synthesis
              </button>
            </div>
            {canGenerateBriefing && (
              <button
                type="button"
                onClick={() => setConfirmTrends(true)}
                disabled={detectingTrends || archive.length < 3 || Boolean(effectiveUsage?.budgetExceeded)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#6558F5]/30 bg-[#F5F4FF] px-3 py-1.5 text-xs font-semibold text-[#6558F5] hover:bg-indigo-100 disabled:opacity-50"
              >
                {detectingTrends ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" />
                )}
                {detectingTrends
                  ? 'Detecting…'
                  : activeTrendReport
                    ? 'Refresh AI Trends'
                    : 'Detect Trends with AI'}
              </button>
            )}
          </div>
        </div>

        {confirmTrends && !detectingTrends && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6558F5]/30 bg-[#F5F4FF] px-3.5 py-2.5 text-xs text-[#182235]">
            <div>
              <strong>Run AI trend detection across recent coverage?</strong>
              <span className="ml-1.5 text-[#475569]">
                Clusters up to 24 high-signal articles by theme and uses 1 daily workspace AI request.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmTrends(false)}
                className="rounded-md border border-[#E5EAF2] bg-white px-2.5 py-1 font-medium text-[#334155] hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDetectTrends}
                className="rounded-md bg-[#6558F5] px-2.5 py-1 font-semibold text-white hover:bg-[#5446E6]"
              >
                Confirm &amp; Detect
              </button>
            </div>
          </div>
        )}

        {trendsError && (
          <div className="rounded-lg border border-[#DC5555]/30 bg-red-50 px-3.5 py-2.5 text-xs text-[#991B1B]">
            {trendsError}
          </div>
        )}

        {trendsViewMode === 'ai' ? (
          activeTrendReport ? (
            <div className="space-y-4 border-t border-[#E5EAF2] pt-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[#64748B]">
                <span>
                  Period: <strong className="text-[#182235]">{activeTrendReport.periodLabel}</strong> ·{' '}
                  {activeTrendReport.articleCountAnalyzed} articles grouped · AI-generated synthesis (verify via source links)
                </span>
                <span className="font-mono-tabular">
                  Generated {new Date(activeTrendReport.generatedAt).toLocaleString()}
                </span>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                {activeTrendReport.trends.map((trend) => (
                  <div
                    key={trend.trendId}
                    className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-[#182235]">{trend.title}</div>
                        <div className="mt-0.5 text-[11px] text-[#64748B]">
                          {trend.businessArea} · {trend.publisherCount}{' '}
                          {trend.publisherCount === 1 ? 'publisher' : 'publishers'} ·{' '}
                          {trend.articleCount} {trend.articleCount === 1 ? 'article' : 'articles'}
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-[#6558F5]">
                        {trend.timeHorizon}
                      </span>
                    </div>
                    <p className="leading-relaxed text-[#475569]">{trend.summary}</p>
                    <div className="text-[11px] text-[#334155]">
                      <span className="font-semibold text-[#182235]">Why it matters: </span>
                      {trend.whyItMatters}
                    </div>
                    <div className="border-t border-[#E5EAF2] pt-2 space-y-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                        Supporting coverage
                      </div>
                      <ul className="space-y-1">
                        {trend.supportingArticles.map((sa) => (
                          <li key={sa.sourceArticleId} className="truncate">
                            <a
                              href={sa.articleUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex max-w-full items-center gap-1 text-[#182235] hover:text-[#6558F5]"
                            >
                              <span className="truncate">
                                <span className="font-medium text-[#64748B]">{sa.publisher}:</span>{' '}
                                {sa.headline}
                              </span>
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="border-t border-[#E5EAF2] pt-4 text-xs text-[#64748B]">
              No AI trend synthesis saved yet. Use <strong>Publisher Signals</strong> for instant zero-cost grouping, or click <strong>Detect Trends with AI</strong> to synthesize themes across supporting coverage.
            </p>
          )
        ) : ruleBasedClusters.length === 0 ? (
          <p className="border-t border-[#E5EAF2] pt-4 text-xs text-[#64748B]">
            Collect more recent articles to reveal multi-publisher topic clusters.
          </p>
        ) : (
          <div className="grid gap-4 border-t border-[#E5EAF2] pt-4 text-xs lg:grid-cols-2">
            {ruleBasedClusters.map((cluster) => (
              <div
                key={cluster.clusterId}
                className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4 space-y-2"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="text-sm font-semibold text-[#182235]">{cluster.title}</div>
                  <div className="font-mono-tabular text-[11px] font-semibold text-[#6558F5]">
                    {cluster.publisherCount} {cluster.publisherCount === 1 ? 'publisher' : 'publishers'} ·{' '}
                    {cluster.articleCount} {cluster.articleCount === 1 ? 'story' : 'stories'}
                  </div>
                </div>
                <div className="text-[11px] text-[#64748B]">
                  Sources: {cluster.publishers.join(', ')}
                </div>
                <ul className="border-t border-[#E5EAF2] pt-2 space-y-1">
                  {cluster.articles.slice(0, 4).map((sa) => (
                    <li key={sa.sourceArticleId} className="truncate">
                      <a
                        href={sa.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex max-w-full items-center gap-1 text-[#182235] hover:text-[#6558F5]"
                      >
                        <span className="truncate">
                          <span className="font-medium text-[#64748B]">{sa.publisher}:</span>{' '}
                          {sa.headline}
                        </span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top Developments (with Relevance & Confidence) */}
      <div className="rounded-xl border border-[#E5EAF2] bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-base font-semibold text-[#182235]">
            Top Developments
          </h2>
          <span className="text-xs text-[#64748B]">
            Ranked by priority with industry relevance &amp; match confidence
          </span>
        </div>

        {recentHighPriority.length === 0 ? (
          <div className="mt-4 rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center">
            <p className="text-sm font-medium text-[#182235]">No intelligence articles collected yet</p>
            <p className="mt-1 text-xs text-[#64748B]">
              Run a live collection across your verified RSS, Atom, and arXiv sources to populate your archive.
            </p>
            <button
              type="button"
              onClick={onRunCollection}
              disabled={isCollecting}
              className="mt-4 rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6]"
            >
              {isCollecting ? 'Collecting Feeds…' : 'Run Collection Now'}
            </button>
          </div>
        ) : (
          <div className="mt-4 divide-y divide-[#E5EAF2]">
            {recentHighPriority.map((article) => {
              const rel = computeIndustryRelevance(article);
              return (
                <div key={article.articleId} className="py-3.5 first:pt-0 last:pb-0">
                  <a
                    href={article.articleUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-baseline gap-1.5 text-sm font-semibold leading-snug text-[#182235] hover:text-[#6558F5]"
                  >
                    <span>{article.headline}</span>
                    <ExternalLink className="h-3 w-3 shrink-0 self-center text-[#94A3B8]" />
                  </a>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
                    <span className="font-medium text-[#334155]">{article.publisher}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      title={rel.note}
                      className={`font-semibold ${
                        rel.level === 'High'
                          ? 'text-[#E11D48]'
                          : rel.level === 'Medium'
                            ? 'text-[#6558F5]'
                            : 'text-[#64748B]'
                      }`}
                    >
                      {rel.label}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#475569]">{rel.confidenceLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      {new Date(article.publicationDate).toLocaleDateString()}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Collapsible Archive, Schedule & Distribution Details */}
      <div className="rounded-xl border border-[#E5EAF2] bg-white">
        <button
          type="button"
          onClick={() => setShowDetails((prev) => !prev)}
          aria-expanded={showDetails}
          className="flex w-full items-center justify-between px-5 py-3.5 text-left text-xs font-semibold text-[#334155] hover:bg-slate-50 rounded-xl"
        >
          <span>
            Archive, Schedule &amp; Source Details ({stats.totalArchived} archived ·{' '}
            {settings.automationActive ? 'Daily trigger active' : 'Trigger paused'})
          </span>
          {showDetails ? (
            <ChevronUp className="h-4 w-4 text-[#64748B]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#64748B]" />
          )}
        </button>

        {showDetails && (
          <div className="space-y-5 border-t border-[#E5EAF2] p-5 text-xs">
            <div className="grid gap-4 sm:grid-cols-3">
              <div>
                <div className="text-[#64748B]">Last Collection Run</div>
                <div className="font-mono-tabular mt-1 font-semibold text-[#182235]">
                  {latestLog
                    ? `${latestLog.executionStatus} · ${latestLog.articlesAccepted} accepted`
                    : 'Not run yet'}
                </div>
                {latestLog && (
                  <div className="font-mono-tabular mt-0.5 text-[#64748B]">
                    {new Date(latestLog.executionEnd).toLocaleString()}
                  </div>
                )}
              </div>

              <div>
                <div className="text-[#64748B]">Next Scheduled Update</div>
                <div className="font-mono-tabular mt-1 font-semibold text-[#182235]">
                  {settings.automationActive
                    ? settings.nextScheduledRun ||
                      `${settings.timezone} · ${String(settings.deliveryHour).padStart(2, '0')}:00`
                    : 'Automation Paused'}
                </div>
                <div className="mt-0.5 text-[#64748B]">
                  Recipient: {settings.recipientEmail || 'Unset'}
                </div>
              </div>

              <div>
                <div className="text-[#64748B]">Source Health</div>
                <div className="font-mono-tabular mt-1 font-semibold text-[#182235]">
                  <span className="text-[#21A67A]">{stats.healthySourcesCount} Valid</span>
                  {' · '}
                  <span className={stats.failedSourcesCount > 0 ? 'text-[#DC5555]' : ''}>
                    {stats.failedSourcesCount} Failed
                  </span>
                </div>
              </div>
            </div>

            <div className="grid gap-6 border-t border-[#E5EAF2] pt-4 lg:grid-cols-2">
              <div>
                <div className="font-semibold text-[#182235]">Media Relevance Distribution</div>
                {archive.length === 0 ? (
                  <p className="mt-2 text-[#64748B]">Run a collection to inspect distribution.</p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {[
                      {
                        label: 'High Media Relevance (70–100)',
                        count: stats.mediaBuckets.high,
                        color: '#E11D48',
                      },
                      {
                        label: 'Moderate Media Relevance (40–69)',
                        count: stats.mediaBuckets.medium,
                        color: '#6558F5',
                      },
                      {
                        label: 'General AI (0–39)',
                        count: stats.mediaBuckets.low,
                        color: '#94A3B8',
                      },
                    ].map((row) => {
                      const pct =
                        archive.length > 0 ? Math.round((row.count / archive.length) * 100) : 0;
                      return (
                        <div key={row.label}>
                          <div className="flex justify-between text-[#334155]">
                            <span>{row.label}</span>
                            <span className="font-mono-tabular font-semibold">
                              {row.count} ({pct}%)
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${pct}%`, backgroundColor: row.color }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <div className="font-semibold text-[#182235]">Category &amp; Region Breakdown</div>
                <div className="mt-3 space-y-1.5">
                  {[
                    { name: 'AI Companies & Labs', count: stats.companiesLabs },
                    { name: 'AI Research & Academia', count: stats.researchAcademia },
                    { name: 'Global AI & Technology News', count: stats.globalNews },
                    { name: 'Media & Entertainment AI', count: stats.mediaEntertainment },
                    { name: 'Major Studios & Entertainment Giants', count: stats.majorStudios },
                    { name: 'AI Products & Developer Tools', count: stats.productsTools },
                  ].map((c) => (
                    <div
                      key={c.name}
                      className="flex items-center justify-between border-b border-[#F1F5F9] pb-1.5"
                    >
                      <span className="text-[#334155]">{c.name}</span>
                      <span className="font-mono-tabular font-semibold text-[#182235]">
                        {c.count}
                      </span>
                    </div>
                  ))}
                </div>
                {stats.regions.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[#475569]">
                    {stats.regions.map(([reg, count]) => (
                      <span key={reg}>
                        {reg}: <strong className="font-mono-tabular">{count}</strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
