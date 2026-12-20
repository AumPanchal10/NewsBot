import React, { useMemo, useState } from 'react';
import { Bookmark, Loader2, RefreshCw, Search, Sparkles, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { ExecutiveDiscussionPackCard } from './ExecutiveDiscussionPackCard';
import { TechnologyWatchlistCard } from './TechnologyWatchlistCard';
import {
  computeIndustryRelevance,
  computeIntelligenceScore,
  PARAMOUNT_DIMENSIONS,
  PARAMOUNT_RELEVANCE_DISCLAIMER,
} from '../shared/industryRelevance';
import type {
  AiUsageSummary,
  ArticleAiAnalysis,
  ArticleRecord,
  ExecutiveDiscussionPack,
  PrimaryCategory,
  PriorityLevel,
  RegionCode,
  TechnologyWatchlistTopicId,
  WeeklyInsightRecord,
} from '../shared/types';

interface NewsArchiveProps {
  archive: ArticleRecord[];
  weeklyInsights: WeeklyInsightRecord[];
  watchedTopics?: TechnologyWatchlistTopicId[];
  canRunAi?: boolean;
  geminiConfigured?: boolean;
  aiUsage?: AiUsageSummary;
  mode?: 'full' | 'archive' | 'insights';
  discussionQuestions?: string[];
  discussionPacks?: ExecutiveDiscussionPack[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

const CATEGORIES: PrimaryCategory[] = [
  'AI Companies & Labs',
  'AI Research & Academia',
  'Global AI & Technology News',
  'Media & Entertainment AI',
  'Major Studios & Entertainment Giants',
  'AI Products & Developer Tools',
];

export const NewsArchive: React.FC<NewsArchiveProps> = ({
  archive,
  weeklyInsights,
  watchedTopics = [],
  canRunAi = true,
  geminiConfigured = true,
  aiUsage,
  mode = 'full',
  discussionQuestions = [],
  discussionPacks = [],
  onRefresh,
  onNotify,
}) => {
  const [keywords, setKeywords] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | PrimaryCategory>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | PriorityLevel>('ALL');
  const [regionFilter, setRegionFilter] = useState<'ALL' | RegionCode>('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [dateFilter, setDateFilter] = useState('');
  const [minMediaScore, setMinMediaScore] = useState(0);
  const [sortOrder, setSortOrder] = useState<'intelligence' | 'newest'>('intelligence');
  const [page, setPage] = useState(1);
  const pageSize = 20;

  const [tab, setTab] = useState<'archive' | 'insights'>(
    mode === 'insights' ? 'insights' : 'archive'
  );
  const [recatId, setRecatId] = useState<string | null>(null);
  const [expandedAiId, setExpandedAiId] = useState<string | null>(null);
  const [confirmAiId, setConfirmAiId] = useState<string | null>(null);
  const [confirmForceRefresh, setConfirmForceRefresh] = useState(false);
  const [aiCache, setAiCache] = useState<Record<string, ArticleAiAnalysis>>({});
  const [aiStatusMap, setAiStatusMap] = useState<Record<string, 'cached' | 'new' | 'unavailable'>>({});
  const [aiLoadingId, setAiLoadingId] = useState<string | null>(null);
  const [aiErrors, setAiErrors] = useState<Record<string, string>>({});
  const [localAiUsage, setLocalAiUsage] = useState<AiUsageSummary | undefined>(undefined);
  const [generatingPack, setGeneratingPack] = useState(false);
  const [packError, setPackError] = useState<string | null>(null);
  const [latestLocalPack, setLatestLocalPack] = useState<ExecutiveDiscussionPack | null>(null);

  const activeTab: 'archive' | 'insights' =
    mode === 'archive' ? 'archive' : mode === 'insights' ? 'insights' : tab;
  const effectiveUsage = localAiUsage || aiUsage;
  const activePack = latestLocalPack || discussionPacks[0] || null;

  const handleGeneratePack = async () => {
    setGeneratingPack(true);
    setPackError(null);
    try {
      const res = await api.generateDiscussionPack();
      setLatestLocalPack(res.pack);
      if (res.aiUsage) setLocalAiUsage(res.aiUsage);
      await onRefresh();
      onNotify('Weekly AI & Media Intelligence discussion pack generated.', 'success');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate discussion pack.';
      setPackError(message);
      onNotify(message, 'error');
    } finally {
      setGeneratingPack(false);
    }
  };

  const uniquePublishers = useMemo(() => {
    return [...new Set(archive.map((a) => a.publisher))].sort();
  }, [archive]);

  const filtered = useMemo(() => {
    const q = keywords.trim().toLowerCase();
    const matches = archive.filter((a) => {
      if (categoryFilter !== 'ALL' && a.primaryCategory !== categoryFilter) return false;
      if (priorityFilter !== 'ALL' && a.priority !== priorityFilter) return false;
      if (regionFilter !== 'ALL' && a.region !== regionFilter) return false;
      if (sourceFilter !== 'ALL' && a.publisher !== sourceFilter) return false;
      if (dateFilter && !a.publicationDate.startsWith(dateFilter)) return false;
      if (a.mediaRelevanceScore < minMediaScore) return false;
      if (!q) return true;
      return (
        a.headline.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.publisher.toLowerCase().includes(q) ||
        a.secondaryTags.some((t) => t.toLowerCase().includes(q))
      );
    });
    if (sortOrder === 'intelligence') {
      return [...matches].sort(
        (a, b) => computeIntelligenceScore(b).total - computeIntelligenceScore(a).total
      );
    }
    return [...matches].sort(
      (a, b) => (Date.parse(b.publicationDate) || 0) - (Date.parse(a.publicationDate) || 0)
    );
  }, [
    archive,
    keywords,
    categoryFilter,
    priorityFilter,
    regionFilter,
    sourceFilter,
    dateFilter,
    minMediaScore,
    sortOrder,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pagedArticles = filtered.slice((page - 1) * pageSize, page * pageSize);

  const bookmarkedIds = useMemo(
    () => new Set(weeklyInsights.map((w) => w.articleId)),
    [weeklyInsights]
  );

  const handleBookmarkInsight = async (article: ArticleRecord) => {
    try {
      await api.saveWeeklyInsight(
        article.articleId,
        `Media Relevance ${article.mediaRelevanceScore}/100 · Selected for weekly LTIMindtree AI session`
      );
      await onRefresh();
      onNotify('Saved to Weekly Insights tab.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save insight.', 'error');
    }
  };

  const handleDeleteInsight = async (insightId: string) => {
    try {
      await api.deleteWeeklyInsight(insightId);
      await onRefresh();
      onNotify('Removed from Weekly Insights.', 'info');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove insight.', 'error');
    }
  };

  const handleRecategorize = async (articleId: string, nextCat: PrimaryCategory) => {
    try {
      await api.recategorizeArticle(articleId, { primaryCategory: nextCat });
      setRecatId(null);
      await onRefresh();
      onNotify(`Recategorized article to ${nextCat}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to recategorize.', 'error');
    }
  };

  const runArticleAnalysis = async (article: ArticleRecord, force = false) => {
    const id = article.articleId;
    setConfirmAiId(null);
    setConfirmForceRefresh(false);
    setExpandedAiId(id);
    setAiLoadingId(id);
    setAiErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try {
      const res = await api.analyzeArticle(id, force);
      setAiCache((prev) => ({ ...prev, [id]: res.aiAnalysis }));
      setAiStatusMap((prev) => ({ ...prev, [id]: res.cached ? 'cached' : 'new' }));
      if (res.aiUsage) {
        setLocalAiUsage(res.aiUsage);
      }
      if (!res.cached) {
        await onRefresh();
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to generate article analysis.';
      setAiErrors((prev) => ({ ...prev, [id]: message }));
      setAiStatusMap((prev) => ({ ...prev, [id]: 'unavailable' }));
      onNotify(message, 'error');
    } finally {
      setAiLoadingId(null);
    }
  };

  const handleToggleWhyItMatters = (article: ArticleRecord, force = false) => {
    const id = article.articleId;
    if (!force && expandedAiId === id) {
      setExpandedAiId(null);
      setConfirmAiId(null);
      setConfirmForceRefresh(false);
      return;
    }

    const existing = aiCache[id] || article.aiAnalysis;
    if (existing && !force) {
      setExpandedAiId(id);
      setConfirmAiId(null);
      return;
    }

    if (!canRunAi) {
      onNotify('Only editors or admins can generate new AI article analysis.', 'info');
      return;
    }

    setExpandedAiId(id);
    setConfirmAiId(id);
    setConfirmForceRefresh(force);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#182235]">
            {mode === 'insights'
              ? 'Saved Articles & Insights'
              : mode === 'archive'
                ? 'Explore Articles'
                : 'News Archive & Weekly Insights'}
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            {mode === 'insights'
              ? 'Review saved articles, weekly insights, and discussion topics for your team sessions.'
              : 'Search historical news, filter by relevance, and open cached or on-demand AI analysis.'}
          </p>
          {mode !== 'insights' && effectiveUsage && (
            <p className="mt-1 text-[11px] font-mono-tabular text-[#64748B]">
              AI usage today: {effectiveUsage.requestsToday}/{effectiveUsage.maxDailyRequests} workspace runs
              {(effectiveUsage.failedRequests || 0) > 0
                ? ` (${effectiveUsage.failedRequests} failed)`
                : ''}
              {' · '}
              Your quota: {effectiveUsage.userRequestsToday}/{effectiveUsage.maxDailyUserRequests}
              {' · '}
              Est. ${effectiveUsage.estimatedCostUsd.toFixed(4)} / ${effectiveUsage.dailyBudgetUsd.toFixed(2)}
              {(effectiveUsage.unknownCostRequests || 0) > 0
                ? ` (${effectiveUsage.unknownCostRequests} cost unknown)`
                : ''}
            </p>
          )}
        </div>

        {mode === 'full' && (
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setTab('archive')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold ${
                activeTab === 'archive' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B]'
              }`}
            >
              Archive ({archive.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('insights')}
              className={`rounded-md px-3.5 py-1.5 text-xs font-semibold ${
                activeTab === 'insights' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B]'
              }`}
            >
              Weekly Insights ({weeklyInsights.length})
            </button>
          </div>
        )}
      </div>

      {activeTab === 'archive' ? (
        <>
          {/* Filter Controls */}
          <div className="rounded-xl border border-[#E5EAF2] bg-white p-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative lg:col-span-2">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  placeholder="Search headlines, descriptions, tags, or publishers…"
                  value={keywords}
                  onChange={(e) => {
                    setKeywords(e.target.value);
                    setPage(1);
                  }}
                  className="w-full rounded-lg border border-[#E5EAF2] pl-9 pr-3 py-2 text-sm focus:border-[#6558F5] focus:outline-none"
                />
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value as 'ALL' | PrimaryCategory);
                  setPage(1);
                }}
                className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs text-[#182235]"
              >
                <option value="ALL">All Categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={priorityFilter}
                onChange={(e) => {
                  setPriorityFilter(e.target.value as 'ALL' | PriorityLevel);
                  setPage(1);
                }}
                className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs text-[#182235]"
              >
                <option value="ALL">All Priorities</option>
                <option value="HIGH PRIORITY">HIGH PRIORITY</option>
                <option value="MEDIUM PRIORITY">MEDIUM PRIORITY</option>
                <option value="LOW PRIORITY">LOW PRIORITY</option>
              </select>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <select
                value={sourceFilter}
                onChange={(e) => {
                  setSourceFilter(e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs text-[#182235]"
              >
                <option value="ALL">All Publishers</option>
                {uniquePublishers.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>

              <select
                value={regionFilter}
                onChange={(e) => {
                  setRegionFilter(e.target.value as 'ALL' | RegionCode);
                  setPage(1);
                }}
                className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs text-[#182235]"
              >
                <option value="ALL">All Regions</option>
                <option value="WORLDWIDE">Worldwide</option>
                <option value="US">United States</option>
                <option value="UK">United Kingdom</option>
                <option value="IN">India</option>
                <option value="CA">Canada</option>
                <option value="AU">Australia</option>
              </select>

              <input
                type="date"
                value={dateFilter}
                onChange={(e) => {
                  setDateFilter(e.target.value);
                  setPage(1);
                }}
                className="font-mono-tabular rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs text-[#182235]"
              />

              <select
                value={minMediaScore}
                onChange={(e) => {
                  setMinMediaScore(Number(e.target.value));
                  setPage(1);
                }}
                className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-2 text-xs text-[#182235]"
              >
                <option value={0}>Media Relevance: Any (0+)</option>
                <option value={40}>Media Relevance: Moderate (40+)</option>
                <option value={70}>Media Relevance: High (70+)</option>
              </select>
              <select
                value={sortOrder}
                onChange={(e) => {
                  setSortOrder(e.target.value as 'intelligence' | 'newest');
                  setPage(1);
                }}
                aria-label="Sort articles"
                className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-2.5 py-2 text-xs text-[#182235]"
              >
                <option value="intelligence">Sort: Intelligence Score</option>
                <option value="newest">Sort: Newest First</option>
              </select>
            </div>
          </div>

          {/* Results */}
          {pagedArticles.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#CBD5E1] bg-white p-10 text-center text-sm text-[#64748B]">
              No archived articles match the current filters.
            </div>
          ) : (
            <div className="divide-y divide-[#E5EAF2] rounded-xl border border-[#E5EAF2] bg-white">
              {pagedArticles.map((article) => {
                const isSaved = bookmarkedIds.has(article.articleId);
                const relevance = computeIndustryRelevance(article);
                const intel = computeIntelligenceScore(article);
                const intelTooltip = `M&E Intelligence Score: ${intel.total}/100 · Relevance ${intel.breakdown.businessRelevance} · Impact ${intel.breakdown.industryImpact} · Credibility ${intel.breakdown.sourceCredibility} · Recency ${intel.breakdown.recency} · Opportunity ${intel.breakdown.strategicOpportunity} (${intel.weightsNote})`;
                const analysis = aiCache[article.articleId] || article.aiAnalysis;
                const isAiOpen = expandedAiId === article.articleId;
                const isAiLoading = aiLoadingId === article.articleId;
                const aiError = aiErrors[article.articleId];

                return (
                  <div key={article.articleId} className="p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <a
                          href={article.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-base font-semibold leading-snug text-[#182235] hover:text-[#6558F5]"
                        >
                          {article.headline}
                        </a>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
                          <span className="font-medium text-[#334155]">{article.publisher}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            title={intelTooltip}
                            className={`font-mono-tabular font-semibold ${
                              intel.tier === 'High'
                                ? 'text-[#6558F5]'
                                : intel.tier === 'Medium'
                                  ? 'text-[#334155]'
                                  : 'text-[#64748B]'
                            }`}
                          >
                            Intel {intel.total}/100
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{article.primaryCategory}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#6558F5]">{article.priority}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            title={`${relevance.note}${relevance.matchedSignals.length > 0 ? ` (Signals: ${relevance.matchedSignals.join(', ')})` : ''}`}
                            className={`font-semibold ${
                              relevance.level === 'High'
                                ? 'text-[#E11D48]'
                                : relevance.level === 'Medium'
                                  ? 'text-[#6558F5]'
                                  : 'text-[#64748B]'
                            }`}
                          >
                            {relevance.label}
                          </span>
                          <span
                            title={`Stage 1 rule-based confidence: ${relevance.confidenceScore}/100`}
                            className={
                              relevance.confidence === 'High'
                                ? 'text-[#21A67A]'
                                : relevance.confidence === 'Medium'
                                  ? 'text-[#64748B]'
                                  : 'text-[#B45309]'
                            }
                          >
                            ({relevance.confidenceLabel})
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {new Date(article.publicationDate).toLocaleDateString()}
                            {article.publicationDateEstimated ? ' (Est.)' : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        {(() => {
                          const statusState: 'cached' | 'new' | 'unavailable' | 'ready' = analysis
                            ? aiStatusMap[article.articleId] === 'new'
                              ? 'new'
                              : 'cached'
                            : !geminiConfigured ||
                                Boolean(effectiveUsage?.budgetExceeded) ||
                                aiStatusMap[article.articleId] === 'unavailable'
                              ? 'unavailable'
                              : 'ready';

                          if (!analysis && !canRunAi) {
                            return null;
                          }

                          if (statusState === 'unavailable') {
                            return (
                              <button
                                type="button"
                                disabled={!aiError}
                                onClick={() => aiError && setExpandedAiId(isAiOpen ? null : article.articleId)}
                                title={
                                  !geminiConfigured
                                    ? 'AI analysis unavailable: API key is not configured.'
                                    : effectiveUsage?.budgetExceeded
                                      ? 'AI analysis unavailable: daily usage limit reached.'
                                      : aiError || 'AI analysis is currently unavailable.'
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF2] bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-[#94A3B8] whitespace-nowrap cursor-not-allowed"
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                                AI Unavailable
                              </button>
                            );
                          }

                          const buttonLabel = isAiOpen
                            ? statusState === 'new'
                              ? 'Hide · New'
                              : statusState === 'cached'
                                ? 'Hide · Cached'
                                : 'Hide Insight'
                            : statusState === 'new'
                              ? 'View · New'
                              : statusState === 'cached'
                                ? 'View · Cached'
                                : 'Analyze with AI';

                          const buttonTitle =
                            statusState === 'new'
                              ? 'Freshly generated during this session (no extra API call to reopen).'
                              : statusState === 'cached'
                                ? 'Loaded from saved cache (no API call required).'
                                : 'Opens confirmation before running AI analysis (1 daily run).';

                          return (
                            <button
                              type="button"
                              onClick={() => handleToggleWhyItMatters(article)}
                              title={buttonTitle}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                                statusState === 'new'
                                  ? 'border-[#21A67A]/50 bg-[#ECFDF5] text-[#047857]'
                                  : isAiOpen || statusState === 'cached'
                                    ? 'border-[#6558F5] bg-[#F5F4FF] text-[#6558F5]'
                                    : 'border-[#E5EAF2] bg-white text-[#334155] hover:bg-slate-50'
                              }`}
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              {buttonLabel}
                            </button>
                          );
                        })()}
                        <button
                          type="button"
                          onClick={() => handleBookmarkInsight(article)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                            isSaved
                              ? 'border-[#6558F5] bg-indigo-50 text-[#6558F5]'
                              : 'border-[#E5EAF2] bg-white text-[#334155] hover:bg-slate-50'
                          }`}
                        >
                          <Bookmark className="h-3.5 w-3.5" />
                          {isSaved ? 'Saved' : 'Save Insight'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setRecatId(recatId === article.articleId ? null : article.articleId)
                          }
                          className="rounded-lg border border-[#E5EAF2] px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:bg-slate-50 whitespace-nowrap"
                        >
                          Recategorize
                        </button>
                      </div>
                    </div>

                    <p className="mt-2.5 text-sm leading-relaxed text-[#475569]">
                      {article.description}
                    </p>

                    {(article.secondaryTags.length > 0 || article.scoreReasons.length > 0) && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#64748B]">
                        {article.secondaryTags.length > 0 && (
                          <span>Tags: {article.secondaryTags.join(' / ')}</span>
                        )}
                        {article.scoreReasons.length > 0 && (
                          <span>Score basis: {article.scoreReasons.join('; ')}</span>
                        )}
                      </div>
                    )}

                    {article.relatedCoverage.length > 0 && (
                      <div className="mt-2 text-xs text-[#64748B]">
                        Related coverage:{' '}
                        {article.relatedCoverage.map((rc, i) => (
                          <React.Fragment key={rc.url}>
                            {i > 0 && ' · '}
                            <a
                              href={rc.url}
                              target="_blank"
                              rel="noreferrer"
                              className="underline hover:text-[#182235]"
                            >
                              {rc.publisher}
                            </a>
                          </React.Fragment>
                        ))}
                      </div>
                    )}

                    {isAiOpen && (
                      <div className="mt-4 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF2] pb-2.5">
                          <div className="text-xs font-semibold text-[#182235]">
                            Why It Matters &amp; Industry Impact
                            <span className="ml-2 font-normal text-[#64748B]">
                              Industry Relevance: {relevance.label}
                            </span>
                            <span className="ml-2 font-normal text-[#64748B]">
                              · AI-generated interpretation (not verified reporting)
                            </span>
                          </div>
                          {canRunAi && analysis && !isAiLoading && (
                            <button
                              type="button"
                              onClick={() => handleToggleWhyItMatters(article, true)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#64748B] hover:text-[#182235]"
                            >
                              <RefreshCw className="h-3 w-3" />
                              Refresh
                            </button>
                          )}
                        </div>

                        {confirmAiId === article.articleId && !isAiLoading && (
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#6558F5]/30 bg-[#F5F4FF] px-3 py-2.5 text-xs text-[#182235]">
                            <div>
                              <strong>
                                {confirmForceRefresh
                                  ? 'Re-run AI analysis for this article?'
                                  : 'Generate AI analysis for this article?'}
                              </strong>
                              <span className="ml-1.5 text-[#475569]">
                                Uses 1 daily workspace AI request.
                                {effectiveUsage
                                  ? ` (${effectiveUsage.requestsToday}/${effectiveUsage.maxDailyRequests} used today)`
                                  : ''}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmAiId(null);
                                  setConfirmForceRefresh(false);
                                  if (!analysis) setExpandedAiId(null);
                                }}
                                className="rounded-md border border-[#E5EAF2] bg-white px-2.5 py-1 font-medium text-[#334155] hover:bg-slate-50"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(effectiveUsage?.budgetExceeded)}
                                onClick={() => runArticleAnalysis(article, confirmForceRefresh)}
                                className="rounded-md bg-[#6558F5] px-2.5 py-1 font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
                              >
                                Run Analysis
                              </button>
                            </div>
                          </div>
                        )}

                        {isAiLoading && (
                          <div className="flex items-center gap-2 py-3 text-xs text-[#64748B]">
                            <Loader2 className="h-4 w-4 animate-spin text-[#6558F5]" />
                            Analyzing this story and its studio/streaming implications…
                          </div>
                        )}

                        {!isAiLoading && aiError && (
                          <div className="rounded-md border border-[#DC5555]/30 bg-red-50 px-3 py-2.5 text-xs text-[#991B1B]">
                            {aiError}
                          </div>
                        )}

                        {!isAiLoading && analysis && (
                          <div className="space-y-4 text-xs">
                            {analysis.relevanceAssessment && (
                              <div className="rounded-md border border-[#E5EAF2] bg-white p-3 space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="font-semibold text-[#182235]">
                                    Business Relevance Assessment
                                  </div>
                                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                    <span
                                      className={`font-semibold ${
                                        analysis.relevanceAssessment.level === 'High'
                                          ? 'text-[#E11D48]'
                                          : analysis.relevanceAssessment.level === 'Medium'
                                            ? 'text-[#6558F5]'
                                            : 'text-[#64748B]'
                                      }`}
                                    >
                                      {analysis.relevanceAssessment.level} relevance
                                    </span>
                                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                    <span className="text-[#475569]">
                                      {analysis.relevanceAssessment.businessFunction}
                                    </span>
                                    <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                                    <span className="text-[#64748B]">
                                      Confidence: {analysis.relevanceAssessment.confidence}
                                    </span>
                                  </div>
                                </div>
                                <p className="leading-relaxed text-[#475569]">
                                  {analysis.relevanceAssessment.explanation}
                                </p>
                                <div className="text-[11px] text-[#64748B]">
                                  <span className="font-semibold text-[#334155]">
                                    AI-generated evidence summary:{' '}
                                  </span>
                                  {analysis.relevanceAssessment.supportingEvidence ||
                                    analysis.relevanceAssessment.evidenceQuote ||
                                    'See linked source report.'}{' '}
                                  —{' '}
                                  {analysis.relevanceAssessment.sourceUrl ? (
                                    <a
                                      href={analysis.relevanceAssessment.sourceUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="underline hover:text-[#182235]"
                                    >
                                      {analysis.relevanceAssessment.sourcePublisher}
                                    </a>
                                  ) : (
                                    <span>{analysis.relevanceAssessment.sourcePublisher}</span>
                                  )}
                                </div>
                              </div>
                            )}

                            {analysis.opportunityRiskAssessment && (
                              <div className="rounded-md border border-[#E5EAF2] bg-white overflow-hidden">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF2] bg-[#F8FAFC] px-3 py-2">
                                  <span className="font-semibold text-[#182235]">
                                    AI Opportunity &amp; Risk Assessment
                                  </span>
                                  <span className="text-[11px] text-[#64748B]">
                                    AI assessment — not confirmed company outcomes
                                  </span>
                                </div>
                                <table className="w-full text-left text-xs">
                                  <tbody className="divide-y divide-[#F1F5F9]">
                                    <tr>
                                      <th className="w-40 px-3 py-2 font-medium text-[#334155]">Business opportunity</th>
                                      <td className="px-3 py-2 text-[#475569]">{analysis.opportunityRiskAssessment.businessOpportunity}</td>
                                    </tr>
                                    <tr>
                                      <th className="px-3 py-2 font-medium text-[#334155]">Operational impact</th>
                                      <td className="px-3 py-2 text-[#475569]">{analysis.opportunityRiskAssessment.operationalImpact}</td>
                                    </tr>
                                    <tr>
                                      <th className="px-3 py-2 font-medium text-[#334155]">Financial impact</th>
                                      <td className="px-3 py-2 text-[#475569]">{analysis.opportunityRiskAssessment.financialImpact}</td>
                                    </tr>
                                    <tr>
                                      <th className="px-3 py-2 font-medium text-[#334155]">Technical feasibility</th>
                                      <td className="px-3 py-2 text-[#475569]">{analysis.opportunityRiskAssessment.technicalFeasibility}</td>
                                    </tr>
                                    <tr>
                                      <th className="px-3 py-2 font-medium text-[#DC5555]">Risk</th>
                                      <td className="px-3 py-2 text-[#475569]">{analysis.opportunityRiskAssessment.risk}</td>
                                    </tr>
                                    <tr>
                                      <th className="px-3 py-2 font-medium text-[#334155]">Time horizon</th>
                                      <td className="px-3 py-2 font-semibold text-[#182235]">{analysis.opportunityRiskAssessment.timeHorizon}</td>
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                            )}

                            {analysis.paramountRelevance && (
                              <div className="rounded-md border border-[#E5EAF2] bg-white overflow-hidden">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF2] bg-[#F5F4FF] px-3 py-2">
                                  <span className="font-semibold text-[#182235]">
                                    Paramount Relevance Layer
                                  </span>
                                  <span className="text-[11px] font-medium text-[#475569]">
                                    {analysis.paramountRelevance.disclaimer || PARAMOUNT_RELEVANCE_DISCLAIMER}
                                  </span>
                                </div>
                                <table className="w-full text-left text-xs">
                                  <tbody className="divide-y divide-[#F1F5F9]">
                                    {PARAMOUNT_DIMENSIONS.map((dim) => (
                                      <tr key={dim.key}>
                                        <th className="w-40 px-3 py-2 font-medium text-[#334155]" title={dim.question}>
                                          {dim.label}
                                        </th>
                                        <td className="px-3 py-2 text-[#475569]">
                                          {analysis.paramountRelevance?.[dim.key]}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            <div className="grid gap-3 sm:grid-cols-2">
                              <div>
                                <div className="font-semibold text-[#182235]">What happened?</div>
                                <p className="mt-0.5 leading-relaxed text-[#475569]">
                                  {analysis.whyItMatters.whatHappened}
                                </p>
                              </div>
                              <div>
                                <div className="font-semibold text-[#182235]">Why does it matter?</div>
                                <p className="mt-0.5 leading-relaxed text-[#475569]">
                                  {analysis.whyItMatters.whyItMatters}
                                </p>
                              </div>
                              <div>
                                <div className="font-semibold text-[#182235]">Who is affected?</div>
                                <p className="mt-0.5 leading-relaxed text-[#475569]">
                                  {analysis.whyItMatters.whoIsAffected}
                                </p>
                              </div>
                              <div>
                                <div className="font-semibold text-[#182235]">What could happen next?</div>
                                <p className="mt-0.5 leading-relaxed text-[#475569]">
                                  {analysis.whyItMatters.whatCouldHappenNext}
                                </p>
                              </div>
                            </div>

                            <div className="border-t border-[#E5EAF2] pt-3 space-y-3">
                              <div className="text-[#334155]">
                                <span className="font-semibold text-[#182235]">Business areas: </span>
                                {analysis.industryImpact.affectedAreas.join(' · ')}
                              </div>

                              <div className="grid gap-3 sm:grid-cols-3">
                                <div>
                                  <div className="font-semibold text-[#21A67A]">Opportunities</div>
                                  <ul className="mt-1 list-disc space-y-1 pl-4 text-[#475569]">
                                    {analysis.industryImpact.opportunities.map((item, idx) => (
                                      <li key={idx}>{item}</li>
                                    ))}
                                  </ul>
                                </div>
                                <div>
                                  <div className="font-semibold text-[#DC5555]">Risks</div>
                                  <ul className="mt-1 list-disc space-y-1 pl-4 text-[#475569]">
                                    {analysis.industryImpact.risks.map((item, idx) => (
                                      <li key={idx}>{item}</li>
                                    ))}
                                  </ul>
                                </div>
                                <div>
                                  <div className="font-semibold text-[#182235]">Practical applications</div>
                                  <ul className="mt-1 list-disc space-y-1 pl-4 text-[#475569]">
                                    {analysis.industryImpact.practicalApplications.map((item, idx) => (
                                      <li key={idx}>{item}</li>
                                    ))}
                                  </ul>
                                </div>
                              </div>

                              <div className="rounded-md border border-[#E5EAF2] bg-white px-3 py-2 text-[#475569]">
                                <span className="font-semibold text-[#182235]">Studio &amp; streaming relevance: </span>
                                {analysis.industryImpact.studioStreamingNote}
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {recatId === article.articleId && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3 text-xs">
                        <span className="font-semibold text-[#182235]">Assign category:</span>
                        {CATEGORIES.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => handleRecategorize(article.articleId, cat)}
                            className={`rounded-md px-2.5 py-1 font-medium ${
                              article.primaryCategory === cat
                                ? 'bg-[#6558F5] text-white'
                                : 'border border-[#E5EAF2] bg-white text-[#334155] hover:bg-slate-100'
                            }`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-[#64748B]">
              <span className="font-mono-tabular">
                Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} of{' '}
                {filtered.length}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-1.5 font-medium text-[#182235] disabled:opacity-50"
                >
                  Previous
                </button>
                <span className="font-mono-tabular">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-1.5 font-medium text-[#182235] disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <div className="space-y-6">
          <ExecutiveDiscussionPackCard
            pack={activePack}
            canGenerate={canRunAi}
            hasEnoughArticles={archive.length >= 3}
            isGenerating={generatingPack}
            error={packError}
            aiUsage={effectiveUsage}
            onGenerate={handleGeneratePack}
            compact={false}
          />

          <TechnologyWatchlistCard
            archive={archive}
            watchedTopics={watchedTopics}
            canEdit={canRunAi}
            onRefresh={onRefresh}
            onNotify={onNotify}
          />

          <div className="rounded-xl border border-[#E5EAF2] bg-white">
            <div className="border-b border-[#E5EAF2] px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-[#182235]">
                Saved Articles ({weeklyInsights.length})
              </h2>
            </div>
            {weeklyInsights.length === 0 ? (
              <div className="p-10 text-center text-sm text-[#64748B]">
                No saved articles or weekly insights yet. Click <strong>Save Insight</strong> on any article in <strong>Explore</strong>.
              </div>
            ) : (
              <div className="divide-y divide-[#E5EAF2]">
                {weeklyInsights.map((w) => (
                  <div key={w.insightId} className="flex items-start justify-between gap-4 p-5">
                    <div>
                      <a
                        href={w.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-sm font-semibold text-[#182235] hover:text-[#6558F5]"
                      >
                        {w.headline}
                      </a>
                      <div className="mt-1 text-xs text-[#64748B]">
                        {w.publisher} · {w.primaryCategory} · Media {w.mediaRelevanceScore}/100 · Saved{' '}
                        <span className="font-mono-tabular">
                          {new Date(w.addedAt).toLocaleDateString()}
                        </span>
                      </div>
                      {w.sessionNote && (
                        <div className="mt-2 text-xs text-[#334155]">{w.sessionNote}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteInsight(w.insightId)}
                      aria-label="Remove weekly insight"
                      className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-[#DC5555]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {!activePack && discussionQuestions.length > 0 && (
            <div className="rounded-xl border border-[#E5EAF2] bg-white p-5">
              <h2 className="font-display text-base font-semibold text-[#182235]">
                Discussion Topics from Latest Briefing
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                AI-suggested prompts to guide weekly team reviews.
              </p>
              <ul className="mt-3 list-disc space-y-2 pl-5 text-sm text-[#334155]">
                {discussionQuestions.map((q, idx) => (
                  <li key={idx}>{q}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
