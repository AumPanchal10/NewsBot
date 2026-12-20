import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Minus, Sparkles, TrendingDown, TrendingUp, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { api } from '../lib/api';
import { TrendSparkline, type SparklinePoint } from './TrendSparkline';
import { Badge, Button, ProgressIndicator } from './ui';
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
  RelevanceConfidence,
  TrendClassification,
  TrendMovementStatus,
  TrendSupportingArticle,
} from '../shared/types';

export interface SelectedTrendView {
  id: string;
  title: string;
  classification?: TrendClassification;
  confidence?: RelevanceConfidence;
  confidenceScore?: number;
  confidenceReason?: string;
  publisherCount: number;
  publishers: string[];
  timeHorizon?: string;
  movement?: TrendMovementStatus;
  percentChange?: number | null;
  delta?: number;
  dailySeries?: SparklinePoint[];
  whatChanged: string;
  potentialImplication: string;
  suggestedInvestigation: string;
  supportingArticles: TrendSupportingArticle[];
  isAiGenerated: boolean;
}

interface TrendDetailModalProps {
  trend: SelectedTrendView | null;
  archive: ArticleRecord[];
  canAnalyze?: boolean;
  budgetExceeded?: boolean;
  onClose: () => void;
  onArticleAnalyzed?: (articleId: string, analysis: ArticleAiAnalysis, aiUsage?: AiUsageSummary) => void;
  onNotify?: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

export const TrendDetailModal: React.FC<TrendDetailModalProps> = ({
  trend,
  archive,
  canAnalyze = false,
  budgetExceeded = false,
  onClose,
  onArticleAnalyzed,
  onNotify,
}) => {
  const [localAnalyses, setLocalAnalyses] = useState<Record<string, ArticleAiAnalysis>>({});
  const [analyzingId, setAnalyzingId] = useState<string | null>(null);
  const [errorById, setErrorById] = useState<Record<string, string>>({});
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const drawerRef = useDialogFocus<HTMLElement>({
    open: Boolean(trend),
    onClose,
  });

  useEffect(() => {
    if (!trend) return;
    setErrorById({});
    const firstWithAnalysis = trend.supportingArticles.find((sa) => {
      const rec = archive.find((a) => a.articleId === sa.sourceArticleId);
      return Boolean(rec?.aiAnalysis || localAnalyses[sa.sourceArticleId]);
    });
    setExpandedId(firstWithAnalysis?.sourceArticleId || null);
  }, [trend, archive]);

  const resolvedArticles = useMemo(() => {
    if (!trend) return [];
    const byId = new Map(archive.map((a) => [a.articleId, a]));
    return trend.supportingArticles.map((sa) => {
      const record = byId.get(sa.sourceArticleId) || null;
      const analysis = localAnalyses[sa.sourceArticleId] || record?.aiAnalysis || null;
      return { supporting: sa, record, analysis };
    });
  }, [trend, archive, localAnalyses]);

  if (!trend) return null;

  const isMultiSource =
    trend.classification !== 'single-source-development' && trend.publisherCount >= 2;
  const confScore =
    typeof trend.confidenceScore === 'number'
      ? Math.max(0, Math.min(100, Math.round(trend.confidenceScore)))
      : trend.confidence === 'High'
        ? 82
        : trend.confidence === 'Medium'
          ? 62
          : 38;

  const movementTone =
    trend.movement === 'Rising'
      ? 'success'
      : trend.movement === 'Declining'
        ? 'danger'
        : trend.movement === 'New'
          ? 'accent'
          : trend.movement === 'Single-source'
            ? 'warning'
            : 'neutral';

  const progressTone = confScore >= 75 ? 'success' : confScore >= 55 ? 'accent' : 'neutral';

  const handleAnalyze = async (articleId: string) => {
    setAnalyzingId(articleId);
    setErrorById((prev) => {
      const next = { ...prev };
      delete next[articleId];
      return next;
    });
    try {
      const res = await api.analyzeArticle(articleId, false);
      setLocalAnalyses((prev) => ({ ...prev, [articleId]: res.aiAnalysis }));
      setExpandedId(articleId);
      onArticleAnalyzed?.(articleId, res.aiAnalysis, res.aiUsage);
      onNotify?.(
        res.cached ? 'Loaded cached AI analysis for article.' : 'Article analysis generated.',
        'success'
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to analyze article.';
      setErrorById((prev) => ({ ...prev, [articleId]: message }));
      onNotify?.(message, 'error');
    } finally {
      setAnalyzingId(null);
    }
  };

  return (
    <div
      className="ds-animate-fade-in fixed inset-0 z-50 flex justify-end bg-[#0B1220]/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="trend-detail-title"
      data-dialog-layer="drawer"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        ref={drawerRef}
        tabIndex={-1}
        className="ds-animate-slide-in-right flex h-full w-full max-w-2xl flex-col border-l border-[var(--border-hairline)] bg-white shadow-2xl focus:outline-none"
      >
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] px-6 py-5 sm:px-7">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <Badge tone={isMultiSource ? 'accent' : 'warning'} dot>
                {isMultiSource ? 'Multi-publisher trend' : 'Single-source development'}
              </Badge>
              {trend.movement && (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <Badge tone={movementTone}>
                    {trend.movement === 'Rising' && <TrendingUp className="h-3.5 w-3.5" />}
                    {trend.movement === 'Declining' && <TrendingDown className="h-3.5 w-3.5" />}
                    {trend.movement === 'Stable' && <Minus className="h-3.5 w-3.5" />}
                    {trend.movement}
                    {typeof trend.percentChange === 'number'
                      ? ` (${trend.percentChange > 0 ? '+' : ''}${trend.percentChange}%)`
                      : ''}
                  </Badge>
                </>
              )}
              {trend.timeHorizon && (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="ds-meta">{trend.timeHorizon}</span>
                </>
              )}
              {trend.isAiGenerated && (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="ds-meta">AI synthesis</span>
                </>
              )}
            </div>
            <h2 id="trend-detail-title" className="ds-section-title text-[20px]">
              {trend.title}
            </h2>
            <p className="ds-meta">{trend.publishers.join(', ')}</p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={onClose}
            aria-label="Close trend detail drawer"
            className="h-9 w-9 p-0 shrink-0"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        {/* Scrollable Drawer Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6 sm:px-7 space-y-6">
          {/* Metrics & Real Sparkline */}
          <div className="space-y-5 border-b border-[var(--border-hairline)] pb-6">
            <div className="grid grid-cols-2 gap-6 sm:grid-cols-3">
              <div>
                <div className="ds-meta">Independent publishers</div>
                <div className="font-mono-tabular mt-1 text-2xl font-bold text-[var(--text-primary)]">
                  {trend.publisherCount}
                </div>
              </div>
              <div>
                <div className="ds-meta">Supporting stories</div>
                <div className="font-mono-tabular mt-1 text-2xl font-bold text-[var(--text-primary)]">
                  {resolvedArticles.length}
                </div>
              </div>
              <div className="col-span-2 sm:col-span-1 space-y-1.5">
                <ProgressIndicator
                  value={confScore}
                  max={100}
                  label="Confidence"
                  showValue
                  tone={progressTone}
                />
                {trend.confidenceReason && (
                  <p className="text-[12px] leading-snug text-[var(--text-muted)]">
                    {trend.confidenceReason}
                  </p>
                )}
              </div>
            </div>

            {trend.dailySeries && trend.dailySeries.length > 0 && (
              <div className="pt-1">
                <div className="mb-1.5 flex items-baseline justify-between ds-meta">
                  <span>7-day deduplicated coverage</span>
                  {typeof trend.delta === 'number' && (
                    <span className="font-mono-tabular">
                      {trend.delta > 0 ? `+${trend.delta}` : trend.delta} vs. prior week
                    </span>
                  )}
                </div>
                <TrendSparkline points={trend.dailySeries} movement={trend.movement} height={72} />
              </div>
            )}
          </div>

          {/* Decision Guidance */}
          <div className="space-y-4 border-b border-[var(--border-hairline)] pb-6">
            <div>
              <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">What changed?</h3>
              <p className="ds-body mt-1">{trend.whatChanged}</p>
            </div>
            <div>
              <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">
                Potential industry implication
              </h3>
              <p className="ds-body mt-1">{trend.potentialImplication}</p>
            </div>
            <div className="rounded-xl bg-[var(--bg-surface-accent)] px-4 py-3.5">
              <h3 className="text-[13px] font-semibold text-[var(--accent-primary)]">
                Suggested investigation
              </h3>
              <p className="mt-1 text-[14px] leading-relaxed text-[var(--text-primary)]">
                {trend.suggestedInvestigation}
              </p>
            </div>
            <p className="ds-meta">
              Confidence scores reflect publisher diversity, recency, and coverage volume. Implications are analytical assessments, not official Paramount initiatives.
            </p>
          </div>

          {/* Supporting Developments */}
          <section className="space-y-3">
            <h3 className="ds-section-title text-[18px]">
              Supporting Developments ({resolvedArticles.length})
            </h3>

            <div className="divide-y divide-[var(--border-hairline)]">
              {resolvedArticles.map(({ supporting, record, analysis }) => {
                const intel = record ? computeIntelligenceScore(record) : null;
                const rel = record ? computeIndustryRelevance(record) : null;
                const isExpanded = expandedId === supporting.sourceArticleId;
                const isLoading = analyzingId === supporting.sourceArticleId;
                const errText = errorById[supporting.sourceArticleId];

                return (
                  <article key={supporting.sourceArticleId} className="py-5 first:pt-2 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 ds-meta">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {supporting.publisher}
                          </span>
                          {supporting.publicationDate && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono-tabular">
                                {new Date(supporting.publicationDate).toLocaleDateString()}
                              </span>
                            </>
                          )}
                          {rel && (
                            <>
                              <span aria-hidden="true">·</span>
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
                            </>
                          )}
                        </div>
                        <a
                          href={supporting.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="ds-article-title inline-flex items-baseline gap-1.5 hover:text-[var(--accent-primary)]"
                        >
                          <span>{supporting.headline}</span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 self-center text-slate-400" />
                        </a>
                        {record?.description && (
                          <p className="ds-body text-[14px] line-clamp-2">{record.description}</p>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-2">
                        {intel && (
                          <span className="font-mono-tabular text-[13px] font-semibold text-[var(--accent-primary)]">
                            {intel.total}/100
                          </span>
                        )}
                        {analysis ? (
                          <Button
                            variant="subtle"
                            size="sm"
                            icon={<Sparkles className="h-3.5 w-3.5" />}
                            onClick={() =>
                              setExpandedId(isExpanded ? null : supporting.sourceArticleId)
                            }
                          >
                            {isExpanded ? 'Hide Analysis' : 'View Analysis'}
                          </Button>
                        ) : record && canAnalyze ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={isLoading}
                            disabled={budgetExceeded}
                            icon={<Sparkles className="h-3.5 w-3.5 text-[var(--accent-primary)]" />}
                            onClick={() => handleAnalyze(supporting.sourceArticleId)}
                          >
                            {isLoading ? 'Analyzing…' : 'Analyze Article'}
                          </Button>
                        ) : (
                          <span className="ds-meta">
                            {record ? 'Not analyzed yet' : 'Outside current view'}
                          </span>
                        )}
                      </div>
                    </div>

                    {errText && (
                      <div className="rounded-lg border border-[#D14343]/25 bg-[var(--status-danger-soft)] px-3.5 py-2.5 text-[13px] text-[var(--status-danger)]">
                        {errText}
                      </div>
                    )}

                    {analysis && isExpanded && (
                      <div className="space-y-3 rounded-xl bg-[var(--bg-surface-subtle)] p-4 text-[13.5px]">
                        <div className="flex flex-wrap items-center justify-between gap-2 ds-meta">
                          <span className="font-semibold text-[var(--text-primary)]">
                            Individual Article Analysis
                          </span>
                          <span>AI-generated interpretation</span>
                        </div>
                        <p className="leading-relaxed text-[var(--text-secondary)]">
                          <span className="font-semibold text-[var(--text-primary)]">
                            Why it matters:{' '}
                          </span>
                          {analysis.whyItMatters.whyItMatters}
                        </p>
                        {analysis.relevanceAssessment && (
                          <p className="text-[13px] text-[var(--text-secondary)]">
                            <span className="font-semibold text-[var(--text-primary)]">
                              AI-generated evidence summary:{' '}
                            </span>
                            {analysis.relevanceAssessment.supportingEvidence ||
                              analysis.relevanceAssessment.evidenceQuote ||
                              'See linked source report.'}
                          </p>
                        )}
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <div className="text-[13px] font-semibold text-[var(--status-success)]">
                              Opportunities
                            </div>
                            <ul className="mt-1 list-disc space-y-1 pl-4 text-[13px] text-[var(--text-secondary)]">
                              {analysis.industryImpact.opportunities.slice(0, 3).map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <div className="text-[13px] font-semibold text-[var(--status-danger)]">
                              Risks
                            </div>
                            <ul className="mt-1 list-disc space-y-1 pl-4 text-[13px] text-[var(--text-secondary)]">
                              {analysis.industryImpact.risks.slice(0, 3).map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        </div>
                        {analysis.paramountRelevance && (
                          <div className="border-t border-[var(--border-hairline)] pt-3 space-y-1.5">
                            <div className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                              Potential Paramount implications{' '}
                              <span className="font-normal text-[var(--text-muted)]">
                                — {analysis.paramountRelevance.disclaimer || PARAMOUNT_RELEVANCE_DISCLAIMER}
                              </span>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 text-[12.5px] text-[var(--text-secondary)]">
                              {PARAMOUNT_DIMENSIONS.map((dim) => (
                                <div key={dim.key}>
                                  <span className="font-medium text-[var(--text-primary)]">
                                    {dim.label}:{' '}
                                  </span>
                                  {analysis.paramountRelevance?.[dim.key]}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          </section>
        </div>

        {/* Drawer Footer */}
        <div className="flex items-center justify-end border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] px-6 py-3.5 sm:px-7">
          <Button variant="secondary" size="md" onClick={onClose}>
            Close
          </Button>
        </div>
      </aside>
    </div>
  );
};
