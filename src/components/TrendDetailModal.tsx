import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Loader2, Sparkles, X } from 'lucide-react';
import { api } from '../lib/api';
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

  useEffect(() => {
    if (!trend) return;
    setErrorById({});
    const firstWithAnalysis = trend.supportingArticles.find((sa) => {
      const rec = archive.find((a) => a.articleId === sa.sourceArticleId);
      return Boolean(rec?.aiAnalysis || localAnalyses[sa.sourceArticleId]);
    });
    setExpandedId(firstWithAnalysis?.sourceArticleId || null);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [trend, archive, onClose]);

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B1220]/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="trend-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E5EAF2] bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E5EAF2] bg-[#F8FAFC] px-6 py-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold">
              <span className={isMultiSource ? 'text-[#6558F5]' : 'text-[#B45309]'}>
                {isMultiSource ? 'Multi-publisher trend' : 'Single-source development'}
              </span>
              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
              {typeof trend.confidenceScore === 'number' ? (
                <span className="font-mono-tabular text-[#182235]">
                  {trend.confidenceScore}/100 confidence
                </span>
              ) : trend.confidence ? (
                <span className="text-[#182235]">{trend.confidence} confidence</span>
              ) : null}
              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
              <span className="text-[#64748B]">
                {trend.publisherCount} {trend.publisherCount === 1 ? 'publisher' : 'publishers'}
              </span>
              {trend.timeHorizon && (
                <>
                  <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                  <span className="text-[#64748B]">{trend.timeHorizon}</span>
                </>
              )}
              {trend.isAiGenerated && (
                <>
                  <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                  <span className="font-normal text-[#64748B]">AI synthesis</span>
                </>
              )}
            </div>
            <h2
              id="trend-detail-title"
              className="font-display text-xl font-bold leading-snug text-[#182235]"
            >
              {trend.title}
            </h2>
            <p className="text-xs text-[#64748B]">
              Supporting publishers: <span className="font-medium text-[#334155]">{trend.publishers.join(', ')}</span>
              {trend.confidenceReason ? ` · ${trend.confidenceReason}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close trend detail"
            className="rounded-lg border border-[#E5EAF2] bg-white p-1.5 text-[#64748B] hover:bg-slate-50 hover:text-[#182235]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Decision Guidance */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-[#E5EAF2] bg-[#F8FAFC] p-3.5 space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                What changed?
              </div>
              <p className="text-xs leading-relaxed text-[#334155]">{trend.whatChanged}</p>
            </div>
            <div className="rounded-xl border border-[#E5EAF2] bg-[#F8FAFC] p-3.5 space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                Potential implication
              </div>
              <p className="text-xs leading-relaxed text-[#334155]">{trend.potentialImplication}</p>
            </div>
            <div className="rounded-xl border border-[#6558F5]/25 bg-[#F5F4FF] p-3.5 space-y-1">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6558F5]">
                Suggested investigation
              </div>
              <p className="text-xs leading-relaxed text-[#182235]">{trend.suggestedInvestigation}</p>
            </div>
          </div>

          <p className="text-[11px] text-[#64748B]">
            Confidence scores are illustrative indicators based on publisher diversity, recency, and coverage volume. Implications are analytical assessments, not confirmed industry outcomes or official Paramount initiatives.
          </p>

          {/* Supporting Articles & Individual Analyses */}
          <section className="space-y-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-sm font-semibold text-[#182235]">
                Supporting Developments ({resolvedArticles.length})
              </h3>
              <span className="text-[11px] text-[#64748B]">
                Open any story or inspect its individual AI analysis below
              </span>
            </div>

            <div className="space-y-3">
              {resolvedArticles.map(({ supporting, record, analysis }) => {
                const intel = record ? computeIntelligenceScore(record) : null;
                const rel = record ? computeIndustryRelevance(record) : null;
                const isExpanded = expandedId === supporting.sourceArticleId;
                const isLoading = analyzingId === supporting.sourceArticleId;
                const errText = errorById[supporting.sourceArticleId];

                return (
                  <article
                    key={supporting.sourceArticleId}
                    className="rounded-xl border border-[#E5EAF2] bg-white p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748B]">
                          <span className="font-semibold text-[#334155]">{supporting.publisher}</span>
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
                              <span
                                className={
                                  rel.level === 'High'
                                    ? 'font-semibold text-[#E11D48]'
                                    : rel.level === 'Medium'
                                      ? 'font-semibold text-[#6558F5]'
                                      : 'text-[#64748B]'
                                }
                              >
                                {rel.label}
                              </span>
                            </>
                          )}
                        </div>
                        <a
                          href={supporting.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-baseline gap-1.5 text-sm font-semibold leading-snug text-[#182235] hover:text-[#6558F5]"
                        >
                          <span>{supporting.headline}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 self-center text-[#94A3B8]" />
                        </a>
                        {record?.description && (
                          <p className="text-xs leading-relaxed text-[#475569] line-clamp-2">
                            {record.description}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-2">
                        {intel && (
                          <span className="font-mono-tabular text-xs font-semibold text-[#6558F5]">
                            {intel.total}/100
                          </span>
                        )}
                        {analysis ? (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedId(isExpanded ? null : supporting.sourceArticleId)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#6558F5]/40 bg-[#F5F4FF] px-2.5 py-1 text-[11px] font-semibold text-[#6558F5] hover:bg-indigo-100"
                          >
                            <Sparkles className="h-3 w-3" />
                            {isExpanded ? 'Hide Analysis' : 'View Analysis'}
                          </button>
                        ) : record && canAnalyze ? (
                          <button
                            type="button"
                            disabled={isLoading || budgetExceeded}
                            onClick={() => handleAnalyze(supporting.sourceArticleId)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF2] bg-white px-2.5 py-1 text-[11px] font-medium text-[#334155] hover:bg-slate-50 disabled:opacity-50"
                          >
                            {isLoading ? (
                              <Loader2 className="h-3 w-3 animate-spin text-[#6558F5]" />
                            ) : (
                              <Sparkles className="h-3 w-3 text-[#6558F5]" />
                            )}
                            {isLoading ? 'Analyzing…' : 'Analyze Article'}
                          </button>
                        ) : (
                          <span className="text-[11px] text-[#94A3B8]">
                            {record ? 'Not analyzed yet' : 'Archived outside current view'}
                          </span>
                        )}
                      </div>
                    </div>

                    {errText && (
                      <div className="rounded-lg border border-[#DC5555]/30 bg-red-50 px-3 py-2 text-xs text-[#991B1B]">
                        {errText}
                      </div>
                    )}

                    {analysis && isExpanded && (
                      <div className="space-y-3 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B]">
                          <span className="font-semibold text-[#182235]">
                            Individual Article Analysis
                          </span>
                          <span>AI-generated interpretation (not verified reporting)</span>
                        </div>

                        <div className="space-y-1">
                          <div className="font-semibold text-[#182235]">Why it matters</div>
                          <p className="leading-relaxed text-[#475569]">
                            {analysis.whyItMatters.whyItMatters}
                          </p>
                        </div>

                        {analysis.relevanceAssessment && (
                          <div className="rounded-md border border-[#E5EAF2] bg-white px-3 py-2 text-[11px] text-[#475569]">
                            <span className="font-semibold text-[#182235]">
                              AI-generated evidence summary:{' '}
                            </span>
                            {analysis.relevanceAssessment.supportingEvidence ||
                              analysis.relevanceAssessment.evidenceQuote ||
                              'See linked source report.'}
                          </div>
                        )}

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <div className="font-semibold text-[#21A67A]">Opportunities</div>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#475569]">
                              {analysis.industryImpact.opportunities.slice(0, 3).map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          </div>
                          <div>
                            <div className="font-semibold text-[#DC5555]">Risks</div>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#475569]">
                              {analysis.industryImpact.risks.slice(0, 3).map((item, i) => (
                                <li key={i}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        </div>

                        {analysis.paramountRelevance && (
                          <div className="rounded-md border border-[#E5EAF2] bg-white p-3 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#182235]">
                                Potential Paramount implications
                              </span>
                              <span className="text-[11px] text-[#64748B]">
                                {analysis.paramountRelevance.disclaimer || PARAMOUNT_RELEVANCE_DISCLAIMER}
                              </span>
                            </div>
                            <div className="grid gap-1.5 sm:grid-cols-2 text-[11px] text-[#475569]">
                              {PARAMOUNT_DIMENSIONS.map((dim) => (
                                <div key={dim.key}>
                                  <span className="font-medium text-[#334155]">{dim.label}: </span>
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

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-[#E5EAF2] bg-[#F8FAFC] px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E5EAF2] bg-white px-4 py-1.5 text-xs font-semibold text-[#182235] hover:bg-slate-50"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
