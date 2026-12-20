import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  ExternalLink,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { ExecutiveDiscussionPackCard } from './ExecutiveDiscussionPackCard';
import { TechnologyWatchlistCard } from './TechnologyWatchlistCard';
import { Button, EmptyState } from './ui';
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

const REGION_LABELS: Record<RegionCode, string> = {
  WORLDWIDE: 'Worldwide',
  US: 'United States',
  UK: 'United Kingdom',
  IN: 'India',
  CA: 'Canada',
  AU: 'Australia',
};

const MONOGRAM_STYLES = [
  'bg-[#F1F5F9] text-[#334155]',
  'bg-[#EEF2FF] text-[#4338CA]',
  'bg-[#ECFDF5] text-[#047857]',
  'bg-[#FFFBEB] text-[#92400E]',
  'bg-[#F8FAFC] text-[#475569]',
];

function safeHttpsImageUrl(url?: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function getPublisherMonogram(publisher: string): { initials: string; style: string } {
  const words = publisher
    .trim()
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const initials =
    words.length >= 2
      ? `${words[0][0]}${words[1][0]}`.toUpperCase()
      : (words[0]?.slice(0, 2) || 'AI').toUpperCase();

  let hash = 0;
  for (let i = 0; i < publisher.length; i += 1) {
    hash = (hash * 31 + publisher.charCodeAt(i)) % MONOGRAM_STYLES.length;
  }
  return { initials, style: MONOGRAM_STYLES[Math.abs(hash)] };
}

function estimateBriefReadTime(article: ArticleRecord): string {
  const wordCount = `${article.headline} ${article.description}`
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const minutes = Math.max(1, Math.round(wordCount / 180));
  return `${minutes} min brief`;
}

const ArticleVisual: React.FC<{
  article: ArticleRecord;
  size: 'featured' | 'card';
}> = ({ article, size }) => {
  const [imgFailed, setImgFailed] = useState(false);
  const validUrl = !imgFailed ? safeHttpsImageUrl(article.imageUrl) : null;
  const { initials, style } = getPublisherMonogram(article.publisher);

  if (validUrl) {
    return (
      <img
        src={validUrl}
        alt={article.publisher}
        loading="lazy"
        onError={() => setImgFailed(true)}
        className={
          size === 'featured'
            ? 'h-40 w-full rounded-lg border border-[#E5EAF2] object-cover sm:h-full sm:min-h-[168px]'
            : 'h-10 w-10 shrink-0 rounded-lg border border-[#E5EAF2] object-cover'
        }
      />
    );
  }

  if (size === 'featured') {
    return (
      <div
        className={`flex h-24 w-24 shrink-0 items-center justify-center rounded-xl border border-[#E5EAF2] font-display text-2xl font-bold tracking-tight sm:h-28 sm:w-28 ${style}`}
        aria-hidden="true"
      >
        {initials}
      </div>
    );
  }

  return (
    <div
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5EAF2] font-display text-xs font-bold tracking-tight ${style}`}
      aria-hidden="true"
    >
      {initials}
    </div>
  );
};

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
  const FILTER_STORAGE_KEY = 'newsbot.exploreFilters.v1';
  const loadSavedFilters = () => {
    try {
      const raw = window.localStorage.getItem(FILTER_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as Partial<{
        keywords: string;
        categoryFilter: 'ALL' | PrimaryCategory;
        priorityFilter: 'ALL' | PriorityLevel;
        regionFilter: 'ALL' | RegionCode;
        sourceFilter: string;
        dateFilter: string;
        minMediaScore: number;
        sortOrder: 'intelligence' | 'newest';
      }>;
    } catch {
      return null;
    }
  };
  const initialFilters = useMemo(() => (mode === 'insights' ? null : loadSavedFilters()), [mode]);

  const [keywords, setKeywords] = useState(initialFilters?.keywords || '');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | PrimaryCategory>(
    initialFilters?.categoryFilter || 'ALL'
  );
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | PriorityLevel>(
    initialFilters?.priorityFilter || 'ALL'
  );
  const [regionFilter, setRegionFilter] = useState<'ALL' | RegionCode>(
    initialFilters?.regionFilter || 'ALL'
  );
  const [sourceFilter, setSourceFilter] = useState(initialFilters?.sourceFilter || 'ALL');
  const [dateFilter, setDateFilter] = useState(initialFilters?.dateFilter || '');
  const [minMediaScore, setMinMediaScore] = useState(initialFilters?.minMediaScore || 0);
  const [sortOrder, setSortOrder] = useState<'intelligence' | 'newest'>(
    initialFilters?.sortOrder === 'newest' ? 'newest' : 'intelligence'
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 19; // 1 featured + 18 in balanced 2-column grid

  useEffect(() => {
    if (mode === 'insights') return;
    try {
      window.localStorage.setItem(
        FILTER_STORAGE_KEY,
        JSON.stringify({
          keywords,
          categoryFilter,
          priorityFilter,
          regionFilter,
          sourceFilter,
          dateFilter,
          minMediaScore,
          sortOrder,
        })
      );
    } catch {
      // ignore storage quota errors
    }
  }, [
    mode,
    keywords,
    categoryFilter,
    priorityFilter,
    regionFilter,
    sourceFilter,
    dateFilter,
    minMediaScore,
    sortOrder,
  ]);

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

  const activeChips = useMemo(() => {
    const chips: Array<{ id: string; label: string; onClear: () => void }> = [];
    if (keywords.trim()) {
      chips.push({
        id: 'keywords',
        label: `Search: "${keywords.trim()}"`,
        onClear: () => {
          setKeywords('');
          setPage(1);
        },
      });
    }
    if (categoryFilter !== 'ALL') {
      chips.push({
        id: 'category',
        label: categoryFilter,
        onClear: () => {
          setCategoryFilter('ALL');
          setPage(1);
        },
      });
    }
    if (priorityFilter !== 'ALL') {
      chips.push({
        id: 'priority',
        label: priorityFilter,
        onClear: () => {
          setPriorityFilter('ALL');
          setPage(1);
        },
      });
    }
    if (sourceFilter !== 'ALL') {
      chips.push({
        id: 'publisher',
        label: `Publisher: ${sourceFilter}`,
        onClear: () => {
          setSourceFilter('ALL');
          setPage(1);
        },
      });
    }
    if (regionFilter !== 'ALL') {
      chips.push({
        id: 'region',
        label: `Region: ${REGION_LABELS[regionFilter]}`,
        onClear: () => {
          setRegionFilter('ALL');
          setPage(1);
        },
      });
    }
    if (dateFilter) {
      chips.push({
        id: 'date',
        label: `Date: ${dateFilter}`,
        onClear: () => {
          setDateFilter('');
          setPage(1);
        },
      });
    }
    if (minMediaScore > 0) {
      chips.push({
        id: 'mediaScore',
        label: `Media Score: ${minMediaScore}+`,
        onClear: () => {
          setMinMediaScore(0);
          setPage(1);
        },
      });
    }
    return chips;
  }, [keywords, categoryFilter, priorityFilter, sourceFilter, regionFilter, dateFilter, minMediaScore]);

  const advancedFilterCount = activeChips.filter((c) => c.id !== 'keywords').length;

  const handleClearAllFilters = () => {
    setKeywords('');
    setCategoryFilter('ALL');
    setPriorityFilter('ALL');
    setRegionFilter('ALL');
    setSourceFilter('ALL');
    setDateFilter('');
    setMinMediaScore(0);
    setPage(1);
  };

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

  const featuredArticle = page === 1 && pagedArticles.length > 0 ? pagedArticles[0] : null;
  const gridArticles = featuredArticle ? pagedArticles.slice(1) : pagedArticles;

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

  const renderArticleActions = (article: ArticleRecord) => {
    const isSaved = bookmarkedIds.has(article.articleId);
    const analysis = aiCache[article.articleId] || article.aiAnalysis;
    const isAiOpen = expandedAiId === article.articleId;
    const aiError = aiErrors[article.articleId];

    const statusState: 'cached' | 'new' | 'unavailable' | 'ready' = analysis
      ? aiStatusMap[article.articleId] === 'new'
        ? 'new'
        : 'cached'
      : !geminiConfigured ||
          Boolean(effectiveUsage?.budgetExceeded) ||
          aiStatusMap[article.articleId] === 'unavailable'
        ? 'unavailable'
        : 'ready';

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
      <div className="flex flex-wrap items-center gap-2">
        {(analysis || canRunAi) &&
          (statusState === 'unavailable' ? (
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
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E5EAF2] bg-slate-50 px-2.5 text-xs font-medium text-[#94A3B8] whitespace-nowrap cursor-not-allowed"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Unavailable
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleToggleWhyItMatters(article)}
              title={buttonTitle}
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap ${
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
          ))}
        <button
          type="button"
          onClick={() => handleBookmarkInsight(article)}
          className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap ${
            isSaved
              ? 'border-[#6558F5] bg-indigo-50 text-[#6558F5]'
              : 'border-[#E5EAF2] bg-white text-[#334155] hover:bg-slate-50'
          }`}
        >
          <Bookmark className="h-3.5 w-3.5" />
          {isSaved ? 'Saved' : 'Save'}
        </button>
        <button
          type="button"
          onClick={() =>
            setRecatId(recatId === article.articleId ? null : article.articleId)
          }
          className="h-8 rounded-lg border border-[#E5EAF2] px-2.5 text-xs font-medium text-[#334155] hover:bg-slate-50 whitespace-nowrap"
        >
          Recategorize
        </button>
      </div>
    );
  };

  const renderExpandablePanels = (article: ArticleRecord) => {
    const relevance = computeIndustryRelevance(article);
    const analysis = aiCache[article.articleId] || article.aiAnalysis;
    const isAiOpen = expandedAiId === article.articleId;
    const isAiLoading = aiLoadingId === article.articleId;
    const aiError = aiErrors[article.articleId];

    return (
      <>
        {isAiOpen && (
          <div className="mt-4 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5EAF2] pb-2.5">
              <div className="text-xs font-semibold text-[#182235]">
                Why It Matters &amp; Industry Impact
                <span className="ml-2 font-normal text-[#64748B]">
                  {relevance.label}
                </span>
                <span className="ml-2 font-normal text-[#64748B]">
                  · AI-generated interpretation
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
      </>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="ds-page-title">
            {mode === 'insights'
              ? 'Saved Articles & Insights'
              : mode === 'archive'
                ? 'Explore'
                : 'News Archive & Weekly Insights'}
          </h1>
          <p className="ds-body mt-1.5">
            {mode === 'insights'
              ? 'Review your executive discussion pack, watchlist topics, and saved stories.'
              : 'Discover top-scored developments across your curated media and AI sources.'}
          </p>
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
          {/* Prominent Search + Collapsible Filters */}
          <div className="space-y-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-[#64748B]" />
                <input
                  type="text"
                  placeholder="Search stories, publishers, technologies, or topics…"
                  value={keywords}
                  onChange={(e) => {
                    setKeywords(e.target.value);
                    setPage(1);
                  }}
                  className="h-11 w-full rounded-xl border border-[#E5EAF2] bg-white pl-10 pr-9 text-sm text-[#182235] placeholder:text-[#94A3B8] focus:border-[#6558F5] focus:outline-none focus:ring-2 focus:ring-[#6558F5]/15"
                />
                {keywords && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => {
                      setKeywords('');
                      setPage(1);
                    }}
                    className="absolute right-3 top-3 rounded-md p-0.5 text-[#94A3B8] hover:text-[#182235]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setFiltersOpen((prev) => !prev)}
                  className={`inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-xs font-semibold transition-colors whitespace-nowrap ${
                    filtersOpen || advancedFilterCount > 0
                      ? 'border-[#6558F5]/50 bg-[#F5F4FF] text-[#6558F5]'
                      : 'border-[#E5EAF2] bg-white text-[#334155] hover:bg-slate-50'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  Filters{advancedFilterCount > 0 ? ` (${advancedFilterCount})` : ''}
                </button>

                <select
                  value={sortOrder}
                  onChange={(e) => {
                    setSortOrder(e.target.value as 'intelligence' | 'newest');
                    setPage(1);
                  }}
                  aria-label="Sort articles"
                  className="h-11 rounded-xl border border-[#E5EAF2] bg-white px-3 text-xs font-semibold text-[#182235] focus:border-[#6558F5] focus:outline-none"
                >
                  <option value="intelligence">Highest Score</option>
                  <option value="newest">Newest First</option>
                </select>
              </div>
            </div>

            {/* Collapsible Advanced Filters Panel */}
            {filtersOpen && (
              <div className="rounded-xl border border-[#E5EAF2] bg-white p-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[#64748B]">Category</label>
                  <select
                    value={categoryFilter}
                    onChange={(e) => {
                      setCategoryFilter(e.target.value as 'ALL' | PrimaryCategory);
                      setPage(1);
                    }}
                    className="h-10 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 text-xs text-[#182235]"
                  >
                    <option value="ALL">All Categories</option>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[#64748B]">Priority</label>
                  <select
                    value={priorityFilter}
                    onChange={(e) => {
                      setPriorityFilter(e.target.value as 'ALL' | PriorityLevel);
                      setPage(1);
                    }}
                    className="h-10 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 text-xs text-[#182235]"
                  >
                    <option value="ALL">All Priorities</option>
                    <option value="HIGH PRIORITY">High Priority</option>
                    <option value="MEDIUM PRIORITY">Medium Priority</option>
                    <option value="LOW PRIORITY">Low Priority</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[#64748B]">Publisher</label>
                  <select
                    value={sourceFilter}
                    onChange={(e) => {
                      setSourceFilter(e.target.value);
                      setPage(1);
                    }}
                    className="h-10 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 text-xs text-[#182235]"
                  >
                    <option value="ALL">All Publishers</option>
                    {uniquePublishers.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[#64748B]">Region</label>
                  <select
                    value={regionFilter}
                    onChange={(e) => {
                      setRegionFilter(e.target.value as 'ALL' | RegionCode);
                      setPage(1);
                    }}
                    className="h-10 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 text-xs text-[#182235]"
                  >
                    <option value="ALL">All Regions</option>
                    {(Object.keys(REGION_LABELS) as RegionCode[]).map((code) => (
                      <option key={code} value={code}>
                        {REGION_LABELS[code]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[#64748B]">Publication Date</label>
                  <input
                    type="date"
                    value={dateFilter}
                    onChange={(e) => {
                      setDateFilter(e.target.value);
                      setPage(1);
                    }}
                    className="font-mono-tabular h-10 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 text-xs text-[#182235]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-[#64748B]">Media Relevance</label>
                  <select
                    value={minMediaScore}
                    onChange={(e) => {
                      setMinMediaScore(Number(e.target.value));
                      setPage(1);
                    }}
                    className="h-10 w-full rounded-lg border border-[#E5EAF2] bg-white px-3 text-xs text-[#182235]"
                  >
                    <option value={0}>Any Score (0+)</option>
                    <option value={40}>Moderate (40+)</option>
                    <option value={70}>High (70+)</option>
                  </select>
                </div>
              </div>
            )}

            {/* Active Filter Chips + Quiet Result Metadata */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                {activeChips.map((chip) => (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={chip.onClear}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#6558F5]/35 bg-[#F5F4FF] px-3 py-1 text-[11px] font-medium text-[#4338CA] hover:bg-indigo-100"
                  >
                    <span>{chip.label}</span>
                    <X className="h-3 w-3" />
                  </button>
                ))}
                {activeChips.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAllFilters}
                    className="text-[11px] font-semibold text-[#64748B] hover:text-[#182235] underline"
                  >
                    Clear all
                  </button>
                )}
              </div>

              <div className="font-mono-tabular text-[11px] text-[#64748B]">
                {filtered.length} {filtered.length === 1 ? 'article' : 'articles'}
                {effectiveUsage
                  ? ` · AI runs today: ${effectiveUsage.requestsToday}/${effectiveUsage.maxDailyRequests}`
                  : ''}
              </div>
            </div>
          </div>

          {/* Publication Results */}
          {pagedArticles.length === 0 ? (
            <EmptyState
              icon={<Search className="h-5 w-5" />}
              title="No matching articles found"
              description="Try broadening your search terms, adjusting the media score threshold, or clearing active filters."
              action={
                activeChips.length > 0 ? (
                  <Button variant="secondary" size="md" onClick={handleClearAllFilters}>
                    Clear all filters
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="space-y-5">
              {/* Featured Top Story (Page 1) */}
              {featuredArticle && (() => {
                const intel = computeIntelligenceScore(featuredArticle);
                const relevance = computeIndustryRelevance(featuredArticle);
                const intelTooltip = `M&E Intelligence Score: ${intel.total}/100 · Relevance ${intel.breakdown.businessRelevance} · Impact ${intel.breakdown.industryImpact} · Credibility ${intel.breakdown.sourceCredibility} · Recency ${intel.breakdown.recency} · Opportunity ${intel.breakdown.strategicOpportunity} (${intel.weightsNote})`;

                return (
                  <article className="ds-surface ds-surface-interactive rounded-2xl p-6 sm:p-7">
                    <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
                      <ArticleVisual
                        key={featuredArticle.articleId}
                        article={featuredArticle}
                        size="featured"
                      />

                      <div className="min-w-0 flex-1 space-y-3">
                        {/* Consistent Metadata Row */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
                          <span className="font-semibold text-[#6558F5]">Featured</span>
                          <span aria-hidden="true">·</span>
                          <span>{featuredArticle.primaryCategory}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#334155]">
                            {featuredArticle.publisher}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono-tabular">
                            {new Date(featuredArticle.publicationDate).toLocaleDateString()}
                            {featuredArticle.publicationDateEstimated ? ' (Est.)' : ''}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{estimateBriefReadTime(featuredArticle)}</span>
                        </div>

                        <a
                          href={featuredArticle.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="group inline-flex items-baseline gap-2 font-display text-xl font-bold leading-snug text-[#182235] hover:text-[#6558F5] sm:text-2xl"
                        >
                          <span>{featuredArticle.headline}</span>
                          <ExternalLink className="h-4 w-4 shrink-0 self-center text-[#94A3B8] group-hover:text-[#6558F5]" />
                        </a>

                        <p className="text-sm leading-relaxed text-[#475569]">
                          {featuredArticle.description}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5EAF2] pt-3.5">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            <span
                              title={intelTooltip}
                              className="font-mono-tabular font-semibold text-[#182235]"
                            >
                              Intel Score{' '}
                              <span
                                className={
                                  intel.tier === 'High' ? 'text-[#6558F5]' : 'text-[#334155]'
                                }
                              >
                                {intel.total}/100
                              </span>
                            </span>
                            <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                            <span
                              className={
                                relevance.level === 'High'
                                  ? 'font-semibold text-[#E11D48]'
                                  : relevance.level === 'Medium'
                                    ? 'font-semibold text-[#6558F5]'
                                    : 'text-[#64748B]'
                              }
                            >
                              {relevance.label}
                            </span>
                          </div>

                          {renderArticleActions(featuredArticle)}
                        </div>
                      </div>
                    </div>

                    {renderExpandablePanels(featuredArticle)}
                  </article>
                );
              })()}

              {/* Two-Column Publication Grid */}
              {gridArticles.length > 0 && (
                <div className="grid gap-4 md:grid-cols-2">
                  {gridArticles.map((article) => {
                    const intel = computeIntelligenceScore(article);
                    const relevance = computeIndustryRelevance(article);
                    const isExpanded =
                      expandedAiId === article.articleId || recatId === article.articleId;
                    const intelTooltip = `M&E Intelligence Score: ${intel.total}/100 · Relevance ${intel.breakdown.businessRelevance} · Impact ${intel.breakdown.industryImpact} · Credibility ${intel.breakdown.sourceCredibility} · Recency ${intel.breakdown.recency} · Opportunity ${intel.breakdown.strategicOpportunity} (${intel.weightsNote})`;

                    return (
                      <article
                        key={article.articleId}
                        className={`flex flex-col justify-between rounded-xl border border-[#E5EAF2] bg-white p-5 transition-colors hover:border-[#CBD5E1] ${
                          isExpanded ? 'md:col-span-2' : ''
                        }`}
                      >
                        <div className="space-y-3">
                          {/* Consistent Metadata Row */}
                          <div className="flex items-start gap-3">
                            <ArticleVisual article={article} size="card" />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#64748B]">
                                <span className="font-medium text-[#334155]">
                                  {article.publisher}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-tabular">
                                  {new Date(article.publicationDate).toLocaleDateString()}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{estimateBriefReadTime(article)}</span>
                              </div>
                              <div className="mt-0.5 truncate text-[11px] text-[#64748B]">
                                {article.primaryCategory}
                              </div>
                            </div>
                          </div>

                          <a
                            href={article.articleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="block font-display text-base font-semibold leading-snug text-[#182235] hover:text-[#6558F5]"
                          >
                            {article.headline}
                          </a>

                          <p className="line-clamp-3 text-xs leading-relaxed text-[#475569]">
                            {article.description}
                          </p>
                        </div>

                        <div className="mt-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5EAF2] pt-3">
                            <div className="flex flex-wrap items-center gap-x-2 text-[11px]">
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
                              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                              <span
                                className={
                                  relevance.level === 'High'
                                    ? 'font-semibold text-[#E11D48]'
                                    : relevance.level === 'Medium'
                                      ? 'text-[#6558F5]'
                                      : 'text-[#64748B]'
                                }
                              >
                                {relevance.level} relevance
                              </span>
                            </div>

                            {renderArticleActions(article)}
                          </div>

                          {article.relatedCoverage.length > 0 && (
                            <div className="text-[11px] text-[#64748B]">
                              Also covered by:{' '}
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

                          {renderExpandablePanels(article)}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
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
                  className="h-9 rounded-lg border border-[#E5EAF2] bg-white px-3.5 font-medium text-[#182235] disabled:opacity-50"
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
                  className="h-9 rounded-lg border border-[#E5EAF2] bg-white px-3.5 font-medium text-[#182235] disabled:opacity-50"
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
              <div className="p-6">
                <EmptyState
                  icon={<Bookmark className="h-5 w-5" />}
                  title="No saved articles yet"
                  description="Bookmark standout stories from Explore using Save to gather them here for your next team briefing."
                  className="border-0 bg-transparent py-8"
                />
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
