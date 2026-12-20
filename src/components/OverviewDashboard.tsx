import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, ExternalLink, Layers, Loader2, Sparkles } from 'lucide-react';
import { api } from '../lib/api';
import { ExecutiveDiscussionPackCard } from './ExecutiveDiscussionPackCard';
import {
  computeIndustryRelevance,
  computeIntelligenceScore,
  detectRuleBasedTrends,
  getParamountFocusDimensions,
  PARAMOUNT_RELEVANCE_DISCLAIMER,
} from '../shared/industryRelevance';
import type {
  AiUsageSummary,
  AppSettings,
  ArticleRecord,
  EmergingTrendReport,
  ExecutionLog,
  ExecutiveDiscussionPack,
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
  discussionPacks?: ExecutiveDiscussionPack[];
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
  discussionPacks = [],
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

  const [generatingPack, setGeneratingPack] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [latestLocalPack, setLatestLocalPack] = useState<ExecutiveDiscussionPack | null>(null);

  const [localAiUsage, setLocalAiUsage] = useState<AiUsageSummary | undefined>(undefined);
  const [showDetails, setShowDetails] = useState(false);

  const activeBriefing = latestLocalBriefing || weeklyBriefings[0] || null;
  const activeTrendReport = latestLocalTrendReport || trendReports[0] || null;
  const activePack = latestLocalPack || discussionPacks[0] || null;
  const effectiveUsage = localAiUsage || aiUsage;

  const ruleBasedClusters = useMemo(() => {
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 3600 * 1000;
    const recent = archive.filter((a) => {
      const pub = Date.parse(a.publicationDate);
      return Number.isFinite(pub) && pub >= sevenDaysAgoMs;
    });
    const pool = recent.length >= 6 ? recent : archive.slice(0, 60);
    return detectRuleBasedTrends(pool, { minArticles: 2, maxClusters: 4, maxPerCluster: 3 });
  }, [archive]);

  const topThreeDevelopments = useMemo(() => {
    return [...archive]
      .map((article) => ({ article, intel: computeIntelligenceScore(article) }))
      .sort((a, b) => b.intel.total - a.intel.total || b.article.priorityScore - a.article.priorityScore)
      .slice(0, 3);
  }, [archive]);

  const additionalDevelopments = useMemo(() => {
    return [...archive]
      .map((article) => ({ article, intel: computeIntelligenceScore(article) }))
      .sort((a, b) => b.intel.total - a.intel.total || b.article.priorityScore - a.article.priorityScore)
      .slice(3, 8);
  }, [archive]);

  const handleGenerateBriefing = async () => {
    setConfirmBriefing(false);
    setGeneratingBriefing(true);
    setBriefingError(null);
    try {
      const res = await api.generateWeeklyBriefing();
      setLatestLocalBriefing(res.briefing);
      if (res.aiUsage) setLocalAiUsage(res.aiUsage);
      await onRefresh?.();
      onNotify?.('Weekly Executive Briefing generated.', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate weekly briefing.';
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
      if (res.aiUsage) setLocalAiUsage(res.aiUsage);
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

  const handleGeneratePack = async () => {
    setGeneratingPack(true);
    setPackError(null);
    try {
      const res = await api.generateDiscussionPack();
      setLatestLocalPack(res.pack);
      if (res.aiUsage) setLocalAiUsage(res.aiUsage);
      await onRefresh?.();
      onNotify?.('Weekly AI & Media Intelligence discussion pack generated.', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate discussion pack.';
      setPackError(message);
      onNotify?.(message, 'error');
    } finally {
      setGeneratingPack(false);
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
  const fallbackQuestions = activeBriefing?.discussionQuestions || [];

  return (
    <div className="space-y-6">
      {/* Focused Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#182235] sm:text-[28px]">
            Today&apos;s Intelligence
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Top 3 developments, why they matter, emerging themes, and topics for your next team session.
          </p>
        </div>
        {archive.length === 0 && (
          <button
            type="button"
            onClick={onRunCollection}
            disabled={isCollecting}
            className="rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
          >
            {isCollecting ? 'Collecting Feeds…' : 'Run Collection Now'}
          </button>
        )}
      </div>

      {/* 1 & 2. Top 3 Developments + Why They Matter (+ Paramount potential focus areas) */}
      <section className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-[#182235]">
              Top 3 Developments &amp; Why They Matter
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Ranked by M&amp;E Intelligence Score. Implications are AI-assessed — not official Paramount initiatives.
            </p>
          </div>
          <span className="text-[11px] font-mono-tabular text-[#64748B]">
            {topThreeDevelopments.length > 0 ? `${archive.length} total stories` : 'Waiting for collection'}
          </span>
        </div>

        {topThreeDevelopments.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-[#F8FAFC] p-8 text-center">
            <p className="text-sm font-medium text-[#182235]">No intelligence articles collected yet</p>
            <p className="mt-1 text-xs text-[#64748B]">
              Run a live collection across your verified RSS, Atom, and arXiv sources to surface today&apos;s top developments.
            </p>
            <button
              type="button"
              onClick={onRunCollection}
              disabled={isCollecting}
              className="mt-4 rounded-lg bg-[#6558F5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
            >
              {isCollecting ? 'Collecting Feeds…' : 'Run Collection Now'}
            </button>
          </div>
        ) : (
          <ol className="space-y-4">
            {topThreeDevelopments.map(({ article, intel }, idx) => {
              const rel = computeIndustryRelevance(article);
              const focusDimensions = getParamountFocusDimensions(article);
              const whySummary =
                article.aiAnalysis?.whyItMatters?.whyItMatters || rel.note;
              const isAiSummary = Boolean(article.aiAnalysis?.whyItMatters?.whyItMatters);
              const scoreTooltip = `M&E Intelligence Score: ${intel.total}/100 · Relevance ${intel.breakdown.businessRelevance} · Impact ${intel.breakdown.industryImpact} · Credibility ${intel.breakdown.sourceCredibility} · Recency ${intel.breakdown.recency} · Opportunity ${intel.breakdown.strategicOpportunity} (${intel.weightsNote})`;

              return (
                <li
                  key={article.articleId}
                  className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748B]">
                        <span className="font-mono-tabular font-semibold text-[#182235]">
                          0{idx + 1}
                        </span>
                        <span className="font-medium text-[#334155]">{article.publisher}</span>
                        <span aria-hidden="true">·</span>
                        <span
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
                        <span>{rel.confidenceLabel}</span>
                      </div>
                      <a
                        href={article.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-1 inline-flex items-baseline gap-1.5 text-sm font-semibold leading-snug text-[#182235] hover:text-[#6558F5]"
                      >
                        <span>{article.headline}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 self-center text-[#94A3B8]" />
                      </a>
                    </div>
                    <span
                      title={scoreTooltip}
                      className={`shrink-0 font-mono-tabular text-xs font-semibold ${
                        intel.tier === 'High'
                          ? 'text-[#6558F5]'
                          : intel.tier === 'Medium'
                            ? 'text-[#334155]'
                            : 'text-[#64748B]'
                      }`}
                    >
                      {intel.total}/100
                    </span>
                  </div>

                  <div className="border-t border-[#E5EAF2] pt-2.5 text-xs leading-relaxed text-[#475569] space-y-1.5">
                    <div>
                      <span className="font-semibold text-[#182235]">
                        {isAiSummary ? 'Why it matters (AI assessment): ' : 'Why it matters: '}
                      </span>
                      {whySummary}
                    </div>
                    <div
                      title={PARAMOUNT_RELEVANCE_DISCLAIMER}
                      className="text-[11px] text-[#64748B]"
                    >
                      <span className="font-medium text-[#334155]">
                        Potential Paramount focus areas:{' '}
                      </span>
                      {focusDimensions.join(' · ')}
                      <span className="ml-1.5 italic">(AI-assessed, non-official)</span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {/* 3. Emerging Trends */}
      <section className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-[#182235] inline-flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#6558F5]" />
              Emerging Trends
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              Multi-publisher themes gaining coverage (requires 2+ independent sources).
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
                Signals ({ruleBasedClusters.length})
              </button>
              <button
                type="button"
                onClick={() => setTrendsViewMode('ai')}
                className={`rounded-md px-2.5 py-1 font-medium ${
                  trendsViewMode === 'ai' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B]'
                }`}
              >
                AI Synthesis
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
                    ? 'Refresh Trends'
                    : 'Detect Trends'}
              </button>
            )}
          </div>
        </div>

        {confirmTrends && !detectingTrends && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6558F5]/30 bg-[#F5F4FF] px-3.5 py-2.5 text-xs text-[#182235]">
            <div>
              <strong>Run AI trend detection across recent coverage?</strong>
              <span className="ml-1.5 text-[#475569]">
                Clusters up to 24 articles and uses 1 daily workspace AI request.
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
            (() => {
              const multiSourceTrends = activeTrendReport.trends.filter(
                (t) =>
                  t.classification !== 'single-source-development' &&
                  t.publisherCount >= 2 &&
                  t.articleCount >= 2
              );
              const singleSourceItems = [
                ...(activeTrendReport.singleSourceDevelopments || []),
                ...activeTrendReport.trends.filter(
                  (t) =>
                    t.classification === 'single-source-development' ||
                    t.publisherCount < 2 ||
                    t.articleCount < 2
                ),
              ];
              return (
                <div className="space-y-4 border-t border-[#E5EAF2] pt-4 text-xs">
                  {multiSourceTrends.length === 0 ? (
                    <p className="text-[#64748B]">
                      No themes met the multi-publisher threshold (2+ publishers and 2+ articles). Single-source items are noted below.
                    </p>
                  ) : (
                    <div className="grid gap-3 lg:grid-cols-2">
                      {multiSourceTrends.map((trend) => (
                        <div
                          key={trend.trendId}
                          className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3.5 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <span className="font-semibold text-[#182235]">{trend.title}</span>
                            <span className="font-mono-tabular text-[11px] font-semibold text-[#6558F5]">
                              {trend.confidence ? `${trend.confidence} confidence · ` : ''}
                              {trend.publisherCount} publishers
                            </span>
                          </div>
                          <div className="text-[11px] text-[#64748B]">
                            {trend.publishers.join(', ')} · {trend.timeHorizon}
                          </div>
                          <p className="leading-relaxed text-[#475569]">{trend.summary}</p>
                        </div>
                      ))}
                    </div>
                  )}

                  {singleSourceItems.length > 0 && (
                    <div className="border-t border-[#E5EAF2] pt-3">
                      <div className="text-[11px] font-semibold text-[#64748B]">
                        Single-source developments (Low confidence, awaiting corroboration):{' '}
                        {singleSourceItems.map((s) => `${s.title} (${s.publishers.join(', ')})`).join(' · ')}
                      </div>
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <p className="border-t border-[#E5EAF2] pt-4 text-xs text-[#64748B]">
              No AI trend synthesis saved yet. Check <strong>Signals</strong> for instant grouping or click <strong>Detect Trends</strong>.
            </p>
          )
        ) : ruleBasedClusters.length === 0 ? (
          <p className="border-t border-[#E5EAF2] pt-4 text-xs text-[#64748B]">
            Collect more recent articles to reveal multi-publisher topic clusters.
          </p>
        ) : (
          <div className="grid gap-3 border-t border-[#E5EAF2] pt-4 text-xs lg:grid-cols-2">
            {ruleBasedClusters.map((cluster) => (
              <div
                key={cluster.clusterId}
                className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3.5 space-y-1.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-semibold text-[#182235]">{cluster.title}</span>
                  <span className="font-mono-tabular text-[11px] font-semibold text-[#6558F5]">
                    {cluster.confidence ? `${cluster.confidence} · ` : ''}
                    {cluster.publisherCount} publishers · {cluster.articleCount} stories
                  </span>
                </div>
                <div className="text-[11px] text-[#64748B]">
                  {cluster.publishers.join(', ')}
                </div>
                <ul className="space-y-1 pt-1">
                  {cluster.articles.slice(0, 2).map((sa) => (
                    <li key={sa.sourceArticleId} className="truncate">
                      <a
                        href={sa.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex max-w-full items-center gap-1 text-[#182235] hover:text-[#6558F5]"
                      >
                        <span className="truncate">{sa.headline}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4. Discussion Topics & 30-Minute Executive Discussion Pack */}
      <section className="space-y-4">
        <ExecutiveDiscussionPackCard
          pack={activePack}
          canGenerate={canGenerateBriefing}
          hasEnoughArticles={archive.length >= 3}
          isGenerating={generatingPack}
          error={packError}
          aiUsage={effectiveUsage}
          onGenerate={handleGeneratePack}
          compact
        />

        {!activePack && fallbackQuestions.length > 0 && (
          <div className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-2">
            <h3 className="font-display text-sm font-semibold text-[#182235]">
              Discussion Topics from Weekly Briefing
            </h3>
            <ul className="list-disc space-y-1.5 pl-5 text-xs text-[#334155]">
              {fallbackQuestions.map((q, idx) => (
                <li key={idx}>{q}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Collapsible Secondary Reports, KPIs & Operations */}
      <div className="rounded-xl border border-[#E5EAF2] bg-white">
        <button
          type="button"
          onClick={() => setShowDetails((prev) => !prev)}
          aria-expanded={showDetails}
          className="flex w-full items-center justify-between rounded-xl px-5 py-3.5 text-left text-xs font-semibold text-[#334155] hover:bg-slate-50"
        >
          <span>
            Detailed Briefing, Metrics &amp; Operations ({stats.totalArchived} archived ·{' '}
            {stats.healthySourcesCount}/{stats.activeSourcesCount} sources valid)
          </span>
          {showDetails ? (
            <ChevronUp className="h-4 w-4 text-[#64748B]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#64748B]" />
          )}
        </button>

        {showDetails && (
          <div className="space-y-6 border-t border-[#E5EAF2] p-5 text-xs">
            {/* KPI Strip */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#64748B]">New (Last 24h)</div>
                <div className="font-mono-tabular mt-1 text-xl font-bold text-[#182235]">
                  {stats.collectedToday}
                </div>
              </div>
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#64748B]">Media &amp; Studios</div>
                <div className="font-mono-tabular mt-1 text-xl font-bold text-[#E11D48]">
                  {stats.mediaEntertainment + stats.majorStudios}
                </div>
              </div>
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#64748B]">Saved Insights</div>
                <div className="font-mono-tabular mt-1 text-xl font-bold text-[#182235]">
                  {weeklyInsights.length}
                </div>
              </div>
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-3.5 py-3">
                <div className="text-[11px] font-medium text-[#64748B]">Healthy Sources</div>
                <div className="font-mono-tabular mt-1 text-xl font-bold text-[#182235]">
                  {stats.healthySourcesCount}/{stats.activeSourcesCount}
                </div>
              </div>
            </div>

            {/* AI Usage Summary */}
            {effectiveUsage && (
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-3.5 py-2.5 font-mono-tabular text-[11px] text-[#475569]">
                AI usage today: {effectiveUsage.requestsToday}/{effectiveUsage.maxDailyRequests} workspace runs
                {(effectiveUsage.failedRequests || 0) > 0
                  ? ` (${effectiveUsage.failedRequests} failed)`
                  : ''}
                {' · '}Your quota: {effectiveUsage.userRequestsToday}/{effectiveUsage.maxDailyUserRequests}
                {' · '}Est. ${effectiveUsage.estimatedCostUsd.toFixed(4)} / ${effectiveUsage.dailyBudgetUsd.toFixed(2)}
                {(effectiveUsage.unknownCostRequests || 0) > 0
                  ? ` (${effectiveUsage.unknownCostRequests} cost unknown)`
                  : effectiveUsage.tokensEstimated
                    ? ' (est. tokens)'
                    : ''}
              </div>
            )}

            {/* Weekly Executive Briefing */}
            <div className="space-y-3 border-t border-[#E5EAF2] pt-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-[#182235]">Weekly Executive Briefing</h3>
                  <p className="mt-0.5 text-[#64748B]">
                    Compiles up to 5 source-linked developments, trends, implications, announcements, and discussion prompts.
                  </p>
                </div>
                {canGenerateBriefing && (
                  <button
                    type="button"
                    onClick={() => setConfirmBriefing(true)}
                    disabled={generatingBriefing || archive.length === 0 || Boolean(effectiveUsage?.budgetExceeded)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#6558F5]/30 bg-[#F5F4FF] px-3 py-1.5 font-semibold text-[#6558F5] hover:bg-indigo-100 disabled:opacity-50"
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
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6558F5]/30 bg-[#F5F4FF] px-3.5 py-2.5 text-[#182235]">
                  <span>Generate a new Weekly Executive Briefing? Uses 1 daily workspace AI request.</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmBriefing(false)}
                      className="rounded-md border border-[#E5EAF2] bg-white px-2.5 py-1 font-medium text-[#334155]"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleGenerateBriefing}
                      className="rounded-md bg-[#6558F5] px-2.5 py-1 font-semibold text-white"
                    >
                      Confirm
                    </button>
                  </div>
                </div>
              )}

              {briefingError && (
                <div className="rounded-lg border border-[#DC5555]/30 bg-red-50 px-3.5 py-2 text-[#991B1B]">
                  {briefingError}
                </div>
              )}

              {activeBriefing ? (
                <div className="space-y-3">
                  <div className="text-[#64748B]">
                    Period: <strong className="text-[#182235]">{activeBriefing.periodLabel}</strong> ·{' '}
                    {activeBriefing.articleCountAnalyzed} articles reviewed · AI-generated interpretation
                  </div>
                  <ol className="space-y-2">
                    {activeBriefing.fiveImportantDevelopments.map((item, idx) => (
                      <li
                        key={item.sourceArticleId || `${idx}-${item.headline}`}
                        className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-3 py-2 space-y-1"
                      >
                        <a
                          href={item.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-baseline gap-1 font-semibold text-[#182235] hover:text-[#6558F5]"
                        >
                          <span>
                            {idx + 1}. {item.headline} ({item.publisher})
                          </span>
                          <ExternalLink className="h-3 w-3 shrink-0 self-center" />
                        </a>
                        <div className="text-[#475569]">{item.summary}</div>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <p className="text-[#64748B]">No weekly executive briefing generated yet.</p>
              )}
            </div>

            {/* More Ranked Developments */}
            {additionalDevelopments.length > 0 && (
              <div className="space-y-2 border-t border-[#E5EAF2] pt-4">
                <h3 className="font-semibold text-[#182235]">More Ranked Developments</h3>
                <ul className="divide-y divide-[#F1F5F9]">
                  {additionalDevelopments.map(({ article, intel }) => (
                    <li key={article.articleId} className="flex items-baseline justify-between gap-3 py-2">
                      <a
                        href={article.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate text-[#182235] hover:text-[#6558F5]"
                      >
                        {article.headline}{' '}
                        <span className="text-[#64748B]">— {article.publisher}</span>
                      </a>
                      <span className="shrink-0 font-mono-tabular font-semibold text-[#64748B]">
                        {intel.total}/100
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Schedule & Source Operations */}
            <div className="grid gap-4 border-t border-[#E5EAF2] pt-4 sm:grid-cols-3">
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

            {/* Category & Media Relevance Breakdown */}
            <div className="grid gap-6 border-t border-[#E5EAF2] pt-4 lg:grid-cols-2">
              <div>
                <div className="font-semibold text-[#182235]">Media Relevance Distribution</div>
                {archive.length === 0 ? (
                  <p className="mt-2 text-[#64748B]">Run a collection to inspect distribution.</p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {[
                      { label: 'High Media Relevance (70–100)', count: stats.mediaBuckets.high, color: '#E11D48' },
                      { label: 'Moderate Media Relevance (40–69)', count: stats.mediaBuckets.medium, color: '#6558F5' },
                      { label: 'General AI (0–39)', count: stats.mediaBuckets.low, color: '#94A3B8' },
                    ].map((row) => {
                      const pct = archive.length > 0 ? Math.round((row.count / archive.length) * 100) : 0;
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
