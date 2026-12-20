import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Layers,
  Minus,
  Sparkles,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { api } from '../lib/api';
import { ExecutiveDiscussionPackCard } from './ExecutiveDiscussionPackCard';
import { TrendDetailModal, type SelectedTrendView } from './TrendDetailModal';
import { TrendSparkline } from './TrendSparkline';
import { Badge, Button, Card, EmptyState, ProgressIndicator, SectionHeader } from './ui';
import {
  computeIndustryRelevance,
  computeIntelligenceScore,
  computeWeeklyTrendMovement,
  detectRuleBasedTrends,
  getParamountFocusDimensions,
  getTrendDecisionGuidance,
  PARAMOUNT_RELEVANCE_DISCLAIMER,
} from '../shared/industryRelevance';
import { groupWatchlistMatches } from '../shared/watchlist';
import type {
  AiUsageSummary,
  AppSettings,
  ArticleAiAnalysis,
  ArticleRecord,
  EmergingTrendItem,
  EmergingTrendReport,
  ExecutionLog,
  ExecutiveDiscussionPack,
  IndustryRelevanceArea,
  RuleBasedTrendCluster,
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

function safeHttpsImageUrl(url?: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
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
  const [selectedTrend, setSelectedTrend] = useState<SelectedTrendView | null>(null);
  const [localAnalyses, setLocalAnalyses] = useState<Record<string, ArticleAiAnalysis>>({});
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const activeBriefing = latestLocalBriefing || weeklyBriefings[0] || null;
  const activeTrendReport = latestLocalTrendReport || trendReports[0] || null;
  const activePack = latestLocalPack || discussionPacks[0] || null;
  const effectiveUsage = localAiUsage || aiUsage;

  const archiveWithLocalAnalyses = useMemo(() => {
    const keys = Object.keys(localAnalyses);
    if (keys.length === 0) return archive;
    return archive.map((a) =>
      localAnalyses[a.articleId] ? { ...a, aiAnalysis: localAnalyses[a.articleId] } : a
    );
  }, [archive, localAnalyses]);

  const ruleBasedClusters = useMemo(() => {
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 3600 * 1000;
    const recent = archive.filter((a) => {
      const pub = Date.parse(a.publicationDate);
      return Number.isFinite(pub) && pub >= sevenDaysAgoMs;
    });
    const pool = recent.length >= 6 ? recent : archive.slice(0, 60);
    return detectRuleBasedTrends(pool, { minArticles: 2, maxClusters: 4, maxPerCluster: 5 });
  }, [archive]);

  const weeklyMovement = useMemo(
    () => computeWeeklyTrendMovement(archive, { windowDays: 7, maxRows: 6 }),
    [archive]
  );

  const watchlistMatchGroups = useMemo(() => {
    const watched = settings.watchedTopics || [];
    if (watched.length === 0) return [];
    const sevenDaysAgoMs = Date.now() - 7 * 24 * 3600 * 1000;
    const recent = archive.filter((a) => {
      const pub = Date.parse(a.publicationDate);
      return Number.isFinite(pub) && pub >= sevenDaysAgoMs;
    });
    const pool = recent.length > 0 ? recent : archive.slice(0, 60);
    return groupWatchlistMatches(pool, watched, { maxPerTopic: 2 });
  }, [archive, settings.watchedTopics]);

  const inferTrendArea = (businessArea: string): IndustryRelevanceArea => {
    const lower = (businessArea || '').toLowerCase();
    if (lower.includes('local') || lower.includes('dub') || lower.includes('subtitle')) return 'localization';
    if (lower.includes('prod') || lower.includes('vfx') || lower.includes('video')) return 'production';
    if (lower.includes('ad') || lower.includes('ctv') || lower.includes('monet')) return 'advertising';
    if (lower.includes('stream') || lower.includes('ott')) return 'streaming';
    if (lower.includes('discov') || lower.includes('metadata') || lower.includes('search')) return 'discovery';
    if (lower.includes('infra') || lower.includes('cloud') || lower.includes('gpu') || lower.includes('infer')) return 'infrastructure';
    if (lower.includes('studio') || lower.includes('right') || lower.includes('guild') || lower.includes('licens')) return 'studios';
    if (lower.includes('research') || lower.includes('model')) return 'research';
    return 'technology';
  };

  const movementByClusterId = useMemo(
    () => new Map(weeklyMovement.rows.map((r) => [r.clusterId, r])),
    [weeklyMovement]
  );

  const toSelectedAiTrend = (trend: EmergingTrendItem): SelectedTrendView => {
    const inferredArea = inferTrendArea(trend.businessArea);
    const guidance = getTrendDecisionGuidance(inferredArea);
    const matchingMovement = weeklyMovement.rows.find((r) => r.area === inferredArea);
    return {
      id: trend.trendId,
      title: trend.title,
      classification: trend.classification,
      confidence: trend.confidence,
      confidenceScore: trend.confidenceScore,
      confidenceReason: trend.confidenceReason,
      publisherCount: trend.publisherCount,
      publishers: trend.publishers,
      timeHorizon: trend.timeHorizon,
      movement: matchingMovement?.movement,
      percentChange: matchingMovement?.percentChange,
      delta: matchingMovement?.delta,
      dailySeries: matchingMovement?.dailySeries,
      whatChanged: trend.summary,
      potentialImplication: trend.whyItMatters,
      suggestedInvestigation: trend.suggestedInvestigation || guidance.suggestedInvestigation,
      supportingArticles: trend.supportingArticles,
      isAiGenerated: true,
    };
  };

  const toSelectedSignalTrend = (cluster: RuleBasedTrendCluster): SelectedTrendView => {
    const guidance = getTrendDecisionGuidance(cluster.area);
    const mv = movementByClusterId.get(cluster.clusterId);
    return {
      id: cluster.clusterId,
      title: cluster.title,
      classification: cluster.classification,
      confidence: cluster.confidence,
      confidenceScore: cluster.confidenceScore,
      confidenceReason: cluster.confidenceReason,
      publisherCount: cluster.publisherCount,
      publishers: cluster.publishers,
      movement: mv?.movement,
      percentChange: mv?.percentChange,
      delta: mv?.delta,
      dailySeries: mv?.dailySeries,
      whatChanged: cluster.whatChanged || guidance.whatChanged,
      potentialImplication: cluster.potentialImplication || guidance.potentialImplication,
      suggestedInvestigation: cluster.suggestedInvestigation || guidance.suggestedInvestigation,
      supportingArticles: cluster.articles,
      isAiGenerated: false,
    };
  };

  const rankedDevelopments = useMemo(() => {
    return [...archive]
      .map((article) => ({ article, intel: computeIntelligenceScore(article) }))
      .sort((a, b) => b.intel.total - a.intel.total || b.article.priorityScore - a.article.priorityScore);
  }, [archive]);

  const featuredDev = rankedDevelopments[0] || null;
  const secondaryDevs = rankedDevelopments.slice(1, 3);
  const tertiaryDevs = rankedDevelopments.slice(3, 6);
  const additionalDevelopments = rankedDevelopments.slice(6, 12);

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

    const avgIntelScore =
      archive.length > 0
        ? Math.round(
            archive.reduce((sum, a) => sum + computeIntelligenceScore(a, now).total, 0) / archive.length
          )
        : 0;

    const highImpactCount = archive.filter((a) => computeIntelligenceScore(a, now).total >= 70).length;

    return {
      collectedToday: todayArticles.length,
      highImpactCount,
      avgIntelScore,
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

  const nowDate = new Date();
  const formattedToday = nowDate.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  const activeMultiTrendCount =
    trendsViewMode === 'ai' && activeTrendReport
      ? activeTrendReport.trends.filter(
          (t) => t.classification !== 'single-source-development' && t.publisherCount >= 2 && t.articleCount >= 2
        ).length
      : ruleBasedClusters.length;

  const railTrends: SelectedTrendView[] = useMemo(() => {
    if (activeTrendReport && activeTrendReport.trends.length > 0) {
      const multi = activeTrendReport.trends
        .filter(
          (t) =>
            t.classification !== 'single-source-development' &&
            t.publisherCount >= 2 &&
            t.articleCount >= 2
        )
        .slice(0, 4)
        .map(toSelectedAiTrend);
      if (multi.length > 0) return multi;
    }
    return ruleBasedClusters.slice(0, 4).map(toSelectedSignalTrend);
  }, [activeTrendReport, ruleBasedClusters, weeklyMovement]);

  const mediaTotal = Math.max(
    1,
    stats.mediaBuckets.high + stats.mediaBuckets.medium + stats.mediaBuckets.low
  );
  const highPct = Math.round((stats.mediaBuckets.high / mediaTotal) * 100);
  const medPct = Math.round((stats.mediaBuckets.medium / mediaTotal) * 100);
  const lowPct = Math.max(0, 100 - highPct - medPct);

  const heroImageUrl =
    featuredDev && !heroImgFailed ? safeHttpsImageUrl(featuredDev.article.imageUrl) : null;

  return (
    <div className="space-y-9">
      {/* 1. Editorial Command Center Masthead */}
      <header className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1.5">
            <div className="ds-meta font-medium">
              {formattedToday}
              <span aria-hidden="true"> · </span>
              <span>Media &amp; Entertainment Intelligence Command Center</span>
            </div>
            <h1 className="ds-page-title">Top Intelligence</h1>
            <p className="ds-body text-[14px]">
              {isCollecting
                ? 'Collecting latest coverage across your active publishers…'
                : latestLog
                  ? `Updated ${new Date(latestLog.executionEnd).toLocaleString()} · ${stats.healthySourcesCount}/${stats.activeSourcesCount} sources healthy`
                  : 'Waiting for your first live collection run.'}
            </p>
          </div>
          {archive.length === 0 && (
            <Button
              variant="primary"
              size="md"
              loading={isCollecting}
              onClick={onRunCollection}
            >
              {isCollecting ? 'Collecting Feeds…' : 'Run Collection Now'}
            </Button>
          )}
        </div>

        {/* Double-ruled editorial masthead divider */}
        <div className="border-t-2 border-b border-[var(--text-primary)]/90 py-1.5 flex flex-wrap items-center justify-between gap-3 text-[12px] font-medium text-[var(--text-secondary)]">
          <span>Prioritized by M&amp;E Intelligence Score · Source-verified reporting</span>
          <span className="font-mono-tabular">
            Index Avg: <strong className="text-[var(--text-primary)]">{stats.avgIntelScore}/100</strong>
            {' · '}
            <strong className="text-[var(--accent-primary)]">{stats.highImpactCount}</strong> high-impact
          </span>
        </div>
      </header>

      {/* 2. Primary Editorial Grid (Q1 What happened? · Q2 What matters most? · Q3 Gaining momentum?) */}
      {!featuredDev ? (
        <EmptyState
          icon={<Layers className="h-5 w-5" />}
          title="No intelligence stories collected yet"
          description="Run a live collection across your verified RSS, Atom, and arXiv sources to populate your Media & Entertainment Intelligence Command Center."
          action={
            <Button variant="primary" size="md" loading={isCollecting} onClick={onRunCollection}>
              {isCollecting ? 'Collecting Feeds…' : 'Run Collection Now'}
            </Button>
          }
        />
      ) : (
        <section className="grid gap-6 lg:grid-cols-12 lg:items-start">
          {/* LEFT 8 COLS: Lead Story + Secondary Pair + Tertiary Trio */}
          <div className="space-y-6 lg:col-span-8">
            {/* Lead #1 Hero Card — high-contrast editorial anchor */}
            {(() => {
              const { article, intel } = featuredDev;
              const rel = computeIndustryRelevance(article);
              const focusDimensions = getParamountFocusDimensions(article);
              const whySummary = article.aiAnalysis?.whyItMatters?.whyItMatters || rel.note;
              const isAiSummary = Boolean(article.aiAnalysis?.whyItMatters?.whyItMatters);
              const scoreTooltip = `M&E Intelligence Score: ${intel.total}/100 · Relevance ${intel.breakdown.businessRelevance} · Impact ${intel.breakdown.industryImpact} · Credibility ${intel.breakdown.sourceCredibility} · Recency ${intel.breakdown.recency} · Opportunity ${intel.breakdown.strategicOpportunity} (${intel.weightsNote})`;

              return (
                <article className="relative overflow-hidden rounded-2xl bg-[#0B1220] text-white shadow-lg">
                  {heroImageUrl ? (
                    <>
                      <img
                        src={heroImageUrl}
                        alt={article.publisher}
                        onError={() => setHeroImgFailed(true)}
                        className="absolute inset-0 h-full w-full object-cover opacity-35"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#0B1220] via-[#0B1220]/85 to-[#0B1220]/45" />
                    </>
                  ) : (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-[#6558F5]/20 blur-3xl"
                    />
                  )}

                  <div className="relative p-6 sm:p-8 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-slate-300">
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className="font-mono-tabular font-semibold text-[#A5B4FC]">
                          01 · Lead development
                        </span>
                        <span aria-hidden="true" className="text-slate-500">·</span>
                        <span className="font-medium text-white">{article.publisher}</span>
                        <span aria-hidden="true" className="text-slate-500">·</span>
                        <span className="font-mono-tabular">
                          {new Date(article.publicationDate).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </span>
                      </div>
                      <span className="font-mono-tabular text-[13px] font-semibold text-[#21B8D5]">
                        Intel {intel.total}/100
                      </span>
                    </div>

                    <h2 className="font-display text-2xl font-bold leading-snug tracking-tight text-white sm:text-[28px] [text-wrap:balance]">
                      <a
                        href={article.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="hover:text-[#C7D2FE] transition-colors"
                      >
                        {article.headline}
                      </a>
                    </h2>

                    {article.description && (
                      <p className="max-w-3xl text-[14.5px] leading-relaxed text-slate-300 line-clamp-3">
                        {article.description}
                      </p>
                    )}

                    <div className="border-t border-white/10 pt-4 space-y-1.5">
                      <div className="text-[12px] font-semibold uppercase tracking-wider text-[#A5B4FC]">
                        {isAiSummary ? 'Why it matters · AI assessment' : 'Why it matters'}
                      </div>
                      <p className="text-[14px] leading-relaxed text-slate-200">{whySummary}</p>
                    </div>

                    {/* Score & Coverage Balance Bar + CTA */}
                    <div className="flex flex-wrap items-end justify-between gap-4 border-t border-white/10 pt-4">
                      <div className="flex-1 min-w-[220px] max-w-sm space-y-1.5" title={scoreTooltip}>
                        <div className="flex items-center justify-between text-[12px] text-slate-300">
                          <span>{rel.label}</span>
                          <span className="font-mono-tabular">
                            {focusDimensions.slice(0, 2).join(' · ')}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-white/15">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#6558F5] to-[#21B8D5]"
                            style={{ width: `${Math.min(100, Math.max(0, intel.total))}%` }}
                          />
                        </div>
                        <div className="text-[11.5px] text-slate-400">
                          {rel.confidenceLabel} · AI-assessed focus (non-official)
                        </div>
                      </div>

                      <a
                        href={article.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-white px-4 text-[13px] font-semibold text-[#0B1220] transition-colors hover:bg-[#ECE8FF] whitespace-nowrap"
                      >
                        Read source report
                        <ArrowUpRight className="h-4 w-4" />
                      </a>
                    </div>
                  </div>
                </article>
              );
            })()}

            {/* Secondary #2 & #3 Cards (2-col editorial pair) */}
            {secondaryDevs.length > 0 && (
              <div className="grid gap-5 md:grid-cols-2">
                {secondaryDevs.map(({ article, intel }, offset) => {
                  const rel = computeIndustryRelevance(article);
                  const whySummary = article.aiAnalysis?.whyItMatters?.whyItMatters || rel.note;
                  const barTone =
                    intel.total >= 75 ? 'accent' : intel.total >= 55 ? 'success' : 'neutral';

                  return (
                    <Card
                      key={article.articleId}
                      as="article"
                      padding="md"
                      interactive
                      className="flex flex-col justify-between gap-4"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 ds-meta">
                          <span className="truncate">
                            <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                              0{offset + 2}
                            </span>
                            {' · '}
                            {article.publisher}
                          </span>
                          <span className="font-mono-tabular font-semibold text-[var(--accent-primary)] shrink-0">
                            {intel.total}/100
                          </span>
                        </div>

                        <h3 className="ds-article-title text-[17.5px]">
                          <a
                            href={article.articleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="hover:text-[var(--accent-primary)] transition-colors"
                          >
                            {article.headline}
                          </a>
                        </h3>

                        <p className="ds-body text-[13.5px] line-clamp-2">{whySummary}</p>
                      </div>

                      <div className="space-y-3 pt-1">
                        <ProgressIndicator value={intel.total} max={100} tone={barTone} />
                        <div className="flex items-center justify-between gap-2">
                          <Badge
                            tone={
                              rel.level === 'High'
                                ? 'danger'
                                : rel.level === 'Medium'
                                  ? 'accent'
                                  : 'neutral'
                            }
                          >
                            {rel.label}
                          </Badge>
                          <a
                            href={article.articleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--accent-primary)]"
                          >
                            Source
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}

            {/* Tertiary Row #4–#6 (clean 3-column row inspired by editorial command centers) */}
            {tertiaryDevs.length > 0 && (
              <div className="grid gap-4 sm:grid-cols-3">
                {tertiaryDevs.map(({ article, intel }, offset) => {
                  const rel = computeIndustryRelevance(article);
                  return (
                    <Card
                      key={article.articleId}
                      as="article"
                      padding="sm"
                      interactive
                      className="flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 ds-meta">
                          <span className="truncate font-medium text-[var(--text-secondary)]">
                            0{offset + 4} · {article.publisher}
                          </span>
                          <span className="font-mono-tabular font-semibold text-[var(--text-primary)] shrink-0">
                            {intel.total}
                          </span>
                        </div>
                        <h3 className="font-display text-[15px] font-semibold leading-snug text-[var(--text-primary)] line-clamp-3">
                          <a
                            href={article.articleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="hover:text-[var(--accent-primary)] transition-colors"
                          >
                            {article.headline}
                          </a>
                        </h3>
                      </div>
                      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2.5 ds-meta">
                        <span className="truncate">{rel.level} relevance</span>
                        <span className="font-mono-tabular shrink-0">
                          {new Date(article.publicationDate).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          {/* RIGHT 4 COLS: Intelligence Index Rail (2×2 KPIs + Daily Media Index + Momentum Watch) */}
          <aside className="space-y-5 lg:col-span-4">
            {/* Compact 2×2 KPI Grid */}
            <div className="grid grid-cols-2 gap-3.5">
              <Card padding="sm" interactive>
                <div className="ds-meta font-medium">Stories (24h)</div>
                <div className="font-mono-tabular mt-1 text-2xl font-bold text-[var(--text-primary)]">
                  {stats.collectedToday}
                </div>
                <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                  {stats.totalArchived} archived
                </div>
              </Card>

              <Card padding="sm" interactive>
                <div className="ds-meta font-medium">High-impact</div>
                <div className="font-mono-tabular mt-1 text-2xl font-bold text-[var(--accent-primary)]">
                  {stats.highImpactCount}
                </div>
                <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">Score 70+</div>
              </Card>

              <Card padding="sm" interactive>
                <div className="ds-meta font-medium">Multi-source</div>
                <div className="font-mono-tabular mt-1 text-2xl font-bold text-[var(--text-primary)]">
                  {String(activeMultiTrendCount).padStart(2, '0')}
                </div>
                <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">Active trends</div>
              </Card>

              <Card padding="sm" interactive>
                <div className="ds-meta font-medium">Sources</div>
                <div className="font-mono-tabular mt-1 text-2xl font-bold text-[var(--text-primary)]">
                  {stats.activeSourcesCount}
                </div>
                <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                  {stats.healthySourcesCount} healthy
                </div>
              </Card>
            </div>

            {/* Daily Media Relevance Index (visual balance meter inspired by VT.COM Daily Index) */}
            <Card padding="md" className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                  Daily Media Index
                </h2>
                <span className="font-mono-tabular text-[12.5px] font-semibold text-[var(--accent-primary)]">
                  {highPct}% high M&amp;E
                </span>
              </div>
              <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-subtle)]">
                <div
                  className="bg-[#E11D48]"
                  style={{ width: `${highPct}%` }}
                  title={`High Media Relevance: ${stats.mediaBuckets.high} (${highPct}%)`}
                />
                <div
                  className="bg-[#6558F5]"
                  style={{ width: `${medPct}%` }}
                  title={`Moderate Media Relevance: ${stats.mediaBuckets.medium} (${medPct}%)`}
                />
                <div
                  className="bg-slate-300"
                  style={{ width: `${lowPct}%` }}
                  title={`General AI: ${stats.mediaBuckets.low} (${lowPct}%)`}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#E11D48]" />
                  High {stats.mediaBuckets.high}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#6558F5]" />
                  Mod {stats.mediaBuckets.medium}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-slate-300" />
                  General {stats.mediaBuckets.low}
                </span>
              </div>
            </Card>

            {/* Gaining Momentum Ranked List (headway-inspired right rail) */}
            <Card padding="md" className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                  Gaining Momentum
                </h2>
                <span className="ds-meta">Click to inspect</span>
              </div>

              {railTrends.length === 0 ? (
                <p className="text-[13px] text-[var(--text-secondary)]">
                  Collect more multi-publisher stories to surface momentum themes.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {railTrends.map((trend) => {
                    const movementTone =
                      trend.movement === 'Rising'
                        ? 'success'
                        : trend.movement === 'Declining'
                          ? 'danger'
                          : trend.movement === 'New'
                            ? 'accent'
                            : 'neutral';
                    return (
                      <li key={trend.id} className="py-3 first:pt-1 last:pb-0">
                        <button
                          type="button"
                          onClick={() => setSelectedTrend(trend)}
                          className="group flex w-full items-start justify-between gap-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-ring)] rounded-lg"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="text-[13.5px] font-semibold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-primary)] transition-colors">
                              {trend.title}
                            </div>
                            <div className="ds-meta flex flex-wrap items-center gap-x-2">
                              <span>{trend.publisherCount} publishers</span>
                              {trend.movement && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <Badge tone={movementTone}>{trend.movement}</Badge>
                                </>
                              )}
                            </div>
                          </div>
                          <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--accent-primary)]" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </aside>
        </section>
      )}

      {/* 3. Emerging Trends & Weekly Movement (Q3 & Q4) */}
      <Card as="section" padding="lg" className="space-y-5">
        <SectionHeader
          icon={<Layers className="h-5 w-5 text-[var(--accent-primary)]" />}
          title="Emerging Trends & Momentum"
          description="Multi-publisher themes gaining coverage (requires 2+ independent sources). Select any card to investigate supporting stories."
          action={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-[var(--bg-surface-subtle)] p-1 text-[12.5px]">
                <button
                  type="button"
                  onClick={() => setTrendsViewMode('signals')}
                  className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                    trendsViewMode === 'signals'
                      ? 'bg-white text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Signals ({ruleBasedClusters.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTrendsViewMode('ai')}
                  className={`rounded-lg px-3 py-1.5 font-semibold transition-colors ${
                    trendsViewMode === 'ai'
                      ? 'bg-white text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  AI Synthesis
                </button>
              </div>
              {canGenerateBriefing && (
                <Button
                  variant="subtle"
                  size="sm"
                  loading={detectingTrends}
                  disabled={archive.length < 3 || Boolean(effectiveUsage?.budgetExceeded)}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  onClick={() => setConfirmTrends(true)}
                >
                  {detectingTrends
                    ? 'Detecting…'
                    : activeTrendReport
                      ? 'Refresh Trends'
                      : 'Detect Trends'}
                </Button>
              )}
            </div>
          }
        />

        {confirmTrends && !detectingTrends && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#6558F5]/25 bg-[var(--bg-surface-accent)] px-4 py-3 text-[13px] text-[var(--text-primary)]">
            <div>
              <strong>Run AI trend detection across recent coverage?</strong>
              <span className="ml-1.5 text-[var(--text-secondary)]">
                Clusters up to 24 articles and uses 1 daily workspace AI request.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => setConfirmTrends(false)}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={handleDetectTrends}>
                Confirm &amp; Detect
              </Button>
            </div>
          </div>
        )}

        {trendsError && (
          <div className="rounded-xl border border-[#D14343]/25 bg-[var(--status-danger-soft)] px-4 py-3 text-[13px] text-[#991B1B]">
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
                <div className="space-y-4 border-t border-[var(--border-subtle)] pt-5">
                  {multiSourceTrends.length === 0 ? (
                    <p className="ds-body">
                      No themes met the multi-publisher threshold (2+ publishers and 2+ articles). Single-source items are noted below.
                    </p>
                  ) : (
                    <div className="grid gap-4 lg:grid-cols-2">
                      {multiSourceTrends.map((trend) => {
                        const view = toSelectedAiTrend(trend);
                        const confScore =
                          typeof view.confidenceScore === 'number'
                            ? Math.max(0, Math.min(100, Math.round(view.confidenceScore)))
                            : view.confidence === 'High'
                              ? 82
                              : view.confidence === 'Medium'
                                ? 62
                                : 38;
                        const mvTone =
                          view.movement === 'Rising'
                            ? 'success'
                            : view.movement === 'Declining'
                              ? 'danger'
                              : view.movement === 'New'
                                ? 'accent'
                                : 'neutral';
                        const progTone = confScore >= 75 ? 'success' : confScore >= 55 ? 'accent' : 'neutral';

                        return (
                          <button
                            key={trend.trendId}
                            type="button"
                            onClick={() => setSelectedTrend(view)}
                            className="ds-surface ds-surface-interactive group flex flex-col justify-between rounded-2xl p-5 text-left space-y-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-ring)]"
                          >
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="ds-article-title group-hover:text-[var(--accent-primary)] transition-colors">
                                  {trend.title}
                                </span>
                                {view.movement && (
                                  <Badge tone={mvTone}>
                                    {view.movement === 'Rising' && <TrendingUp className="h-3.5 w-3.5" />}
                                    {view.movement === 'Declining' && <TrendingDown className="h-3.5 w-3.5" />}
                                    {view.movement === 'Stable' && <Minus className="h-3.5 w-3.5" />}
                                    {view.movement}
                                    {typeof view.percentChange === 'number'
                                      ? ` ${view.percentChange > 0 ? '+' : ''}${view.percentChange}%`
                                      : ''}
                                  </Badge>
                                )}
                              </div>
                              <div className="ds-meta">
                                {trend.publishers.join(', ')} · {trend.timeHorizon}
                              </div>
                            </div>

                            {view.dailySeries && view.dailySeries.length > 0 && (
                              <TrendSparkline points={view.dailySeries} movement={view.movement} height={58} />
                            )}

                            <div className="grid grid-cols-2 gap-4 border-t border-[var(--border-subtle)] pt-3.5">
                              <div>
                                <div className="ds-meta">Independent publishers</div>
                                <div className="font-mono-tabular mt-0.5 text-xl font-bold text-[var(--text-primary)]">
                                  {trend.publisherCount}
                                </div>
                              </div>
                              <ProgressIndicator
                                value={confScore}
                                max={100}
                                label="Confidence"
                                showValue
                                tone={progTone}
                              />
                            </div>

                            <div className="flex items-center justify-between pt-0.5 text-[12.5px] font-semibold text-[var(--accent-primary)]">
                              <span>Open drawer · {trend.supportingArticles.length} stories</span>
                              <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {singleSourceItems.length > 0 && (
                    <div className="border-t border-[var(--border-subtle)] pt-3 ds-meta">
                      <strong className="text-[var(--text-secondary)]">
                        Single-source developments (awaiting corroboration):{' '}
                      </strong>
                      {singleSourceItems.map((s) => `${s.title} (${s.publishers.join(', ')})`).join(' · ')}
                    </div>
                  )}
                </div>
              );
            })()
          ) : (
            <p className="border-t border-[var(--border-subtle)] pt-4 ds-body">
              No AI trend synthesis saved yet. Check <strong>Signals</strong> for instant grouping or click <strong>Detect Trends</strong>.
            </p>
          )
        ) : ruleBasedClusters.length === 0 ? (
          <p className="border-t border-[var(--border-subtle)] pt-4 ds-body">
            Collect more recent articles to reveal multi-publisher topic clusters.
          </p>
        ) : (
          <div className="grid gap-4 border-t border-[var(--border-subtle)] pt-5 lg:grid-cols-2">
            {ruleBasedClusters.map((cluster) => {
              const view = toSelectedSignalTrend(cluster);
              const confScore =
                typeof view.confidenceScore === 'number'
                  ? Math.max(0, Math.min(100, Math.round(view.confidenceScore)))
                  : view.confidence === 'High'
                    ? 82
                    : view.confidence === 'Medium'
                      ? 62
                      : 38;
              const mvTone =
                view.movement === 'Rising'
                  ? 'success'
                  : view.movement === 'Declining'
                    ? 'danger'
                    : view.movement === 'New'
                      ? 'accent'
                      : 'neutral';
              const progTone = confScore >= 75 ? 'success' : confScore >= 55 ? 'accent' : 'neutral';

              return (
                <button
                  key={cluster.clusterId}
                  type="button"
                  onClick={() => setSelectedTrend(view)}
                  className="ds-surface ds-surface-interactive group flex flex-col justify-between rounded-2xl p-5 text-left space-y-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary-ring)]"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="ds-article-title group-hover:text-[var(--accent-primary)] transition-colors">
                        {cluster.title}
                      </span>
                      {view.movement && (
                        <Badge tone={mvTone}>
                          {view.movement === 'Rising' && <TrendingUp className="h-3.5 w-3.5" />}
                          {view.movement === 'Declining' && <TrendingDown className="h-3.5 w-3.5" />}
                          {view.movement === 'Stable' && <Minus className="h-3.5 w-3.5" />}
                          {view.movement}
                          {typeof view.percentChange === 'number'
                            ? ` ${view.percentChange > 0 ? '+' : ''}${view.percentChange}%`
                            : ''}
                        </Badge>
                      )}
                    </div>
                    <div className="ds-meta">
                      {cluster.articleCount} stories · {cluster.publishers.join(', ')}
                    </div>
                  </div>

                  {view.dailySeries && view.dailySeries.length > 0 && (
                    <TrendSparkline points={view.dailySeries} movement={view.movement} height={58} />
                  )}

                  <div className="grid grid-cols-2 gap-4 border-t border-[var(--border-subtle)] pt-3.5">
                    <div>
                      <div className="ds-meta">Independent publishers</div>
                      <div className="font-mono-tabular mt-0.5 text-xl font-bold text-[var(--text-primary)]">
                        {cluster.publisherCount}
                      </div>
                    </div>
                    <ProgressIndicator
                      value={confScore}
                      max={100}
                      label="Confidence"
                      showValue
                      tone={progTone}
                    />
                  </div>

                  <p className="text-[13px] leading-relaxed text-[var(--text-secondary)] line-clamp-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Suggested investigation:{' '}
                    </span>
                    {view.suggestedInvestigation}
                  </p>

                  <div className="flex items-center justify-between pt-0.5 text-[12.5px] font-semibold text-[var(--accent-primary)]">
                    <span>Open drawer · {cluster.articles.length} supporting stories</span>
                    <ChevronRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Weekly Trend Movement Table */}
        {weeklyMovement.rows.length > 0 && (
          <div className="border-t border-[var(--border-subtle)] pt-5 space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                  Weekly Trend Movement
                </h3>
                <p className="ds-meta mt-0.5">
                  Equal 7-day windows using deduplicated articles and distinct publisher counts.
                  {!weeklyMovement.hasPreviousBaseline
                    ? ' Previous 7-day window has no archived articles yet.'
                    : ''}
                </p>
              </div>
              <span className="font-mono-tabular ds-meta">
                Prev: {weeklyMovement.previousWindowArticles} · Curr:{' '}
                {weeklyMovement.currentWindowArticles} dedup. articles
              </span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[var(--border-hairline)]">
              <table className="w-full min-w-[540px] text-left text-[13px]">
                <thead className="bg-[var(--bg-surface-subtle)] text-[12px] font-semibold text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-4 py-2.5">Trend</th>
                    <th className="px-4 py-2.5">Previous week</th>
                    <th className="px-4 py-2.5">Current week</th>
                    <th className="px-4 py-2.5">Movement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {weeklyMovement.rows.map((row) => {
                    const mvTone =
                      row.movement === 'Rising'
                        ? 'success'
                        : row.movement === 'Declining'
                          ? 'danger'
                          : row.movement === 'New'
                            ? 'accent'
                            : row.movement === 'Single-source'
                              ? 'warning'
                              : 'neutral';

                    return (
                      <tr key={row.clusterId} className="bg-white">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-[var(--text-primary)]">{row.title}</div>
                          <div className="ds-meta">{row.diversityNote}</div>
                        </td>
                        <td className="px-4 py-3 font-mono-tabular text-[var(--text-secondary)]">
                          {row.previousCount} {row.previousCount === 1 ? 'article' : 'articles'}
                          <div className="text-[11.5px] text-[var(--text-muted)]">
                            {row.previousPublisherCount} {row.previousPublisherCount === 1 ? 'pub' : 'pubs'}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono-tabular font-semibold text-[var(--text-primary)]">
                          {row.currentCount} {row.currentCount === 1 ? 'article' : 'articles'}
                          <div className="text-[11.5px] font-normal text-[var(--text-muted)]">
                            {row.currentPublisherCount} {row.currentPublisherCount === 1 ? 'pub' : 'pubs'}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={mvTone}>
                            {row.movement === 'Rising' && <TrendingUp className="h-3.5 w-3.5" />}
                            {row.movement === 'Declining' && <TrendingDown className="h-3.5 w-3.5" />}
                            {row.movement === 'Stable' && <Minus className="h-3.5 w-3.5" />}
                            {row.movement}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>

      {/* 4. Technology Watchlist Strip */}
      {(settings.watchedTopics || []).length > 0 && (
        <section className="space-y-3.5">
          <SectionHeader
            icon={<Bell className="h-4.5 w-4.5 text-[var(--accent-primary)]" />}
            title="Technology Watchlist"
            action={
              <span className="font-mono-tabular ds-meta">
                {watchlistMatchGroups.reduce((sum, g) => sum + g.articles.length, 0)} recent matches ·{' '}
                {(settings.watchedTopics || []).length} followed areas
              </span>
            }
          />

          {watchlistMatchGroups.length === 0 ? (
            <p className="ds-body">
              No recent stories match your followed topics yet. Manage followed areas in <strong>Saved</strong>.
            </p>
          ) : (
            <div className="flex gap-4 overflow-x-auto pb-2">
              {watchlistMatchGroups.map((group) => (
                <Card
                  key={group.topic.id}
                  padding="sm"
                  interactive
                  className="flex min-w-[270px] max-w-[310px] shrink-0 flex-col justify-between gap-2.5"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-semibold text-[var(--accent-primary)]">
                      {group.topic.label}
                    </span>
                    <span className="font-mono-tabular ds-meta">
                      {group.articles.length} {group.articles.length === 1 ? 'match' : 'matches'}
                    </span>
                  </div>
                  {group.articles.slice(0, 1).map((article) => (
                    <a
                      key={article.articleId}
                      href={article.articleUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="block space-y-1 text-[13.5px] font-medium leading-snug text-[var(--text-primary)] hover:text-[var(--accent-primary)] transition-colors"
                    >
                      <span className="line-clamp-2">{article.headline}</span>
                      <span className="block ds-meta font-normal">{article.publisher}</span>
                    </a>
                  ))}
                </Card>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 5. Executive Discussion Pack (Q5 What should the team discuss next?) */}
      <section className="rounded-2xl bg-[#0B1220] p-1.5 shadow-lg space-y-2">
        <div className="px-5 pt-4 pb-1 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-display text-[19px] font-semibold text-white">
              Executive Discussion Pack
            </h2>
            <p className="mt-0.5 text-[13px] text-slate-400">
              Presentation-ready agenda for your recurring 30-minute AI &amp; media review session.
            </p>
          </div>
          <span className="font-mono-tabular text-[12px] font-medium text-[#21B8D5]">
            30-minute session
          </span>
        </div>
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
          <Card padding="md" className="space-y-2">
            <h3 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
              Discussion Topics from Weekly Briefing
            </h3>
            <ul className="list-disc space-y-1.5 pl-5 text-[13.5px] text-[var(--text-secondary)]">
              {fallbackQuestions.map((q, idx) => (
                <li key={idx}>{q}</li>
              ))}
            </ul>
          </Card>
        )}
      </section>

      {/* Collapsible Secondary Reports, Metrics & Operations */}
      <Card padding="none" className="overflow-hidden">
        <button
          type="button"
          onClick={() => setShowDetails((prev) => !prev)}
          aria-expanded={showDetails}
          className="flex w-full items-center justify-between px-6 py-4 text-left text-[13.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-subtle)]"
        >
          <span>
            Detailed Briefing, Metrics &amp; Operations ({stats.totalArchived} archived ·{' '}
            {stats.healthySourcesCount}/{stats.activeSourcesCount} sources valid)
          </span>
          {showDetails ? (
            <ChevronUp className="h-4 w-4 text-[var(--text-muted)]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[var(--text-muted)]" />
          )}
        </button>

        {showDetails && (
          <div className="space-y-6 border-t border-[var(--border-subtle)] p-6 text-[13px]">
            {effectiveUsage && (
              <div className="rounded-xl bg-[var(--bg-surface-subtle)] px-4 py-3 font-mono-tabular text-[12.5px] text-[var(--text-secondary)]">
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
            <div className="space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                    Weekly Executive Briefing
                  </h3>
                  <p className="ds-meta mt-0.5">
                    Compiles up to 5 source-linked developments, trends, implications, and discussion prompts.
                  </p>
                </div>
                {canGenerateBriefing && (
                  <Button
                    variant="subtle"
                    size="sm"
                    loading={generatingBriefing}
                    disabled={archive.length === 0 || Boolean(effectiveUsage?.budgetExceeded)}
                    icon={<Sparkles className="h-3.5 w-3.5" />}
                    onClick={() => setConfirmBriefing(true)}
                  >
                    {generatingBriefing
                      ? 'Generating…'
                      : activeBriefing
                        ? 'Regenerate Briefing'
                        : 'Generate Weekly Briefing'}
                  </Button>
                )}
              </div>

              {confirmBriefing && !generatingBriefing && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#6558F5]/25 bg-[var(--bg-surface-accent)] px-4 py-3 text-[var(--text-primary)]">
                  <span>Generate a new Weekly Executive Briefing? Uses 1 daily workspace AI request.</span>
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" size="sm" onClick={() => setConfirmBriefing(false)}>
                      Cancel
                    </Button>
                    <Button variant="primary" size="sm" onClick={handleGenerateBriefing}>
                      Confirm
                    </Button>
                  </div>
                </div>
              )}

              {briefingError && (
                <div className="rounded-xl border border-[#D14343]/25 bg-[var(--status-danger-soft)] px-4 py-2.5 text-[#991B1B]">
                  {briefingError}
                </div>
              )}

              {activeBriefing ? (
                <div className="space-y-3">
                  <div className="ds-meta">
                    Period: <strong className="text-[var(--text-primary)]">{activeBriefing.periodLabel}</strong> ·{' '}
                    {activeBriefing.articleCountAnalyzed} articles reviewed · AI-generated interpretation
                  </div>
                  <ol className="space-y-2">
                    {activeBriefing.fiveImportantDevelopments.map((item, idx) => (
                      <li
                        key={item.sourceArticleId || `${idx}-${item.headline}`}
                        className="rounded-xl bg-[var(--bg-surface-subtle)] px-4 py-3 space-y-1"
                      >
                        <a
                          href={item.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-baseline gap-1 font-semibold text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
                        >
                          <span>
                            {idx + 1}. {item.headline} ({item.publisher})
                          </span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 self-center" />
                        </a>
                        <div className="text-[var(--text-secondary)]">{item.summary}</div>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : (
                <p className="ds-meta">No weekly executive briefing generated yet.</p>
              )}
            </div>

            {additionalDevelopments.length > 0 && (
              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                <h3 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                  More Ranked Developments
                </h3>
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {additionalDevelopments.map(({ article, intel }) => (
                    <li key={article.articleId} className="flex items-baseline justify-between gap-3 py-2.5">
                      <a
                        href={article.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="truncate text-[var(--text-primary)] hover:text-[var(--accent-primary)]"
                      >
                        {article.headline}{' '}
                        <span className="text-[var(--text-muted)]">— {article.publisher}</span>
                      </a>
                      <span className="shrink-0 font-mono-tabular font-semibold text-[var(--text-secondary)]">
                        {intel.total}/100
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid gap-6 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-3">
              <div>
                <div className="ds-meta">Last Collection Run</div>
                <div className="font-mono-tabular mt-1 font-semibold text-[var(--text-primary)]">
                  {latestLog
                    ? `${latestLog.executionStatus} · ${latestLog.articlesAccepted} accepted`
                    : 'Not run yet'}
                </div>
                {latestLog && (
                  <div className="font-mono-tabular ds-meta mt-0.5">
                    {new Date(latestLog.executionEnd).toLocaleString()}
                  </div>
                )}
              </div>

              <div>
                <div className="ds-meta">Next Scheduled Update</div>
                <div className="font-mono-tabular mt-1 font-semibold text-[var(--text-primary)]">
                  {settings.automationActive
                    ? settings.nextScheduledRun ||
                      `${settings.timezone} · ${String(settings.deliveryHour).padStart(2, '0')}:00`
                    : 'Automation Paused'}
                </div>
                <div className="ds-meta mt-0.5">
                  Recipient: {settings.recipientEmail || 'Unset'}
                </div>
              </div>

              <div>
                <div className="ds-meta">Source Health</div>
                <div className="font-mono-tabular mt-1 font-semibold text-[var(--text-primary)]">
                  <span className="text-[var(--status-success)]">{stats.healthySourcesCount} Valid</span>
                  {' · '}
                  <span className={stats.failedSourcesCount > 0 ? 'text-[var(--status-danger)]' : ''}>
                    {stats.failedSourcesCount} Failed
                  </span>
                </div>
              </div>
            </div>

            <div className="grid gap-6 border-t border-[var(--border-subtle)] pt-4 lg:grid-cols-2">
              <div className="space-y-2.5">
                <div className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                  Category &amp; Region Breakdown
                </div>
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
                    className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-1.5"
                  >
                    <span className="text-[var(--text-secondary)]">{c.name}</span>
                    <span className="font-mono-tabular font-semibold text-[var(--text-primary)]">
                      {c.count}
                    </span>
                  </div>
                ))}
              </div>
              <div className="space-y-2.5">
                <div className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                  Regions &amp; Notes
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-2 text-[var(--text-secondary)]">
                  {stats.regions.map(([reg, count]) => (
                    <span key={reg}>
                      {reg}: <strong className="font-mono-tabular text-[var(--text-primary)]">{count}</strong>
                    </span>
                  ))}
                </div>
                <p className="ds-meta pt-2">{PARAMOUNT_RELEVANCE_DISCLAIMER}</p>
              </div>
            </div>
          </div>
        )}
      </Card>

      <TrendDetailModal
        trend={selectedTrend}
        archive={archiveWithLocalAnalyses}
        canAnalyze={canGenerateBriefing}
        budgetExceeded={Boolean(effectiveUsage?.budgetExceeded)}
        onClose={() => setSelectedTrend(null)}
        onArticleAnalyzed={(articleId, analysis, nextUsage) => {
          setLocalAnalyses((prev) => ({ ...prev, [articleId]: analysis }));
          if (nextUsage) setLocalAiUsage(nextUsage);
          void onRefresh?.();
        }}
        onNotify={onNotify}
      />
    </div>
  );
};
