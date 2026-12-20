import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Printer,
  Sparkles,
} from 'lucide-react';
import { exportDiscussionPackPdf } from '../lib/exportDiscussionPackPdf';
import type { AiUsageSummary, ExecutiveDiscussionPack } from '../shared/types';
import { PARAMOUNT_RELEVANCE_DISCLAIMER } from '../shared/industryRelevance';

interface ExecutiveDiscussionPackCardProps {
  pack: ExecutiveDiscussionPack | null;
  canGenerate: boolean;
  hasEnoughArticles: boolean;
  isGenerating: boolean;
  error: string | null;
  aiUsage?: AiUsageSummary;
  onGenerate: () => Promise<void>;
  compact?: boolean;
}

function formatPackAsMarkdown(pack: ExecutiveDiscussionPack): string {
  const lines: string[] = [
    `# ${pack.title}`,
    `${pack.sessionDurationLabel} · ${pack.periodLabel}`,
    `Generated: ${new Date(pack.generatedAt).toLocaleDateString()}`,
    `AI-generated interpretation — verify against linked publisher sources.`,
    `Note: ${PARAMOUNT_RELEVANCE_DISCLAIMER}`,
    '',
    `## 1. Top Developments (${pack.topDevelopments.length} verified)`,
  ];

  pack.topDevelopments.forEach((dev, idx) => {
    lines.push(`${idx + 1}. **${dev.headline}** (${dev.publisher})`);
    lines.push(`   - Source: ${dev.articleUrl}`);
    lines.push(`   - Why it matters: ${dev.whyItMatters}`);
  });

  lines.push(
    '',
    '## 2. Technology Deep Dive',
    `**${pack.technologyDeepDive.headline}** (${pack.technologyDeepDive.publisher})`,
    `- Source: ${pack.technologyDeepDive.articleUrl}`,
    `- How it works: ${pack.technologyDeepDive.howItWorks}`,
    `- Current limitations & maturity: ${pack.technologyDeepDive.limitationsAndMaturity}`,
    '',
    '## 3. M&E Applications',
    `- Production: ${pack.mediaApplications.production}`,
    `- Streaming: ${pack.mediaApplications.streaming}`,
    `- Advertising: ${pack.mediaApplications.advertising}`,
    `- Localization: ${pack.mediaApplications.localization}`,
    '- Potential opportunities:',
    ...pack.mediaApplications.opportunities.map((o) => `  - ${o}`),
    '- Risks to watch:',
    ...pack.mediaApplications.risks.map((r) => `  - ${r}`),
    '',
    '## 4. Discussion Questions',
    `- Workflow implementation: ${pack.discussionQuestions.workflowImplementation}`,
    `- Technical & commercial barriers: ${pack.discussionQuestions.barriers}`,
    `- Experiment idea: ${pack.discussionQuestions.experimentIdea}`,
    '',
    '## 5. Suggested Next Steps',
    `1. Research task: ${pack.suggestedNextSteps.researchTask}`,
    `2. Prototype opportunity: ${pack.suggestedNextSteps.prototypeOpportunity}`,
    `3. Follow-up topic: ${pack.suggestedNextSteps.followUpTopic}`
  );

  return lines.join('\n');
}

export const ExecutiveDiscussionPackCard: React.FC<ExecutiveDiscussionPackCardProps> = ({
  pack,
  canGenerate,
  hasEnoughArticles,
  isGenerating,
  error,
  aiUsage,
  onGenerate,
  compact = false,
}) => {
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exported, setExported] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(!compact);

  const verifiedSourceCount = useMemo(() => {
    if (!pack) return 0;
    const ids = new Set<string>([
      ...pack.topDevelopments.map((d) => d.sourceArticleId),
      pack.technologyDeepDive.sourceArticleId,
    ]);
    return ids.size;
  }, [pack]);

  const handleCopy = async () => {
    if (!pack) return;
    try {
      await navigator.clipboard.writeText(formatPackAsMarkdown(pack));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleExportPdf = () => {
    if (!pack) return;
    setExportError(null);
    try {
      exportDiscussionPackPdf(pack);
      setExported(true);
      setTimeout(() => setExported(false), 2500);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Unable to export PDF.');
    }
  };

  const handlePrint = () => {
    if (!pack) return;
    if (compact && !expanded) {
      setExpanded(true);
      setTimeout(() => window.print(), 100);
      return;
    }
    window.print();
  };

  const showBody = Boolean(pack && (!compact || expanded));

  return (
    <article className="rounded-xl border border-[#E5EAF2] bg-white overflow-clip print:border-0 print:rounded-none">
      {/* Persistent Action Bar */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 border-b border-[#E5EAF2] bg-white/95 px-5 py-3.5 backdrop-blur-sm print:static print:bg-white print:px-0">
        <div className="min-w-0">
          <h2 className="font-display text-base font-semibold text-[#182235] inline-flex items-center gap-2">
            <FileText className="h-4 w-4 shrink-0 text-[#6558F5]" />
            <span>{pack ? pack.title : 'Weekly AI & Media Intelligence'}</span>
          </h2>
          <p className="mt-0.5 text-[11px] text-[#64748B]">
            30-minute executive briefing
            {pack ? (
              <>
                {' · '}
                <span>{pack.periodLabel}</span>
                {' · '}
                <span className="font-mono-tabular">
                  Generated {new Date(pack.generatedAt).toLocaleDateString()}
                </span>
                {' · '}
                <span className="font-mono-tabular">
                  {verifiedSourceCount} verified {verifiedSourceCount === 1 ? 'source' : 'sources'}
                </span>
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {pack && (
            <>
              <button
                type="button"
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#6558F5]/35 bg-[#F5F4FF] px-3 py-1.5 text-xs font-semibold text-[#6558F5] hover:bg-indigo-100"
              >
                {exported ? (
                  <Check className="h-3.5 w-3.5 text-[#21A67A]" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {exported ? 'PDF Exported' : 'Export PDF'}
              </button>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-slate-50"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-[#21A67A]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied ? 'Copied' : 'Copy briefing'}
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5EAF2] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-slate-50"
              >
                <Printer className="h-3.5 w-3.5" />
                Print
              </button>
            </>
          )}
          {pack && compact && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-slate-50"
            >
              {expanded ? 'Collapse Briefing' : 'Open Full Briefing'}
            </button>
          )}
          {canGenerate && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={isGenerating || !hasEnoughArticles || Boolean(aiUsage?.budgetExceeded)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#6558F5] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#5446E6] disabled:opacity-50"
            >
              {isGenerating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              {isGenerating
                ? 'Preparing…'
                : pack
                  ? 'Regenerate Pack'
                  : 'Generate Discussion Pack'}
            </button>
          )}
        </div>
      </div>

      <div className="p-5 space-y-6 print:px-0">
        {confirming && !isGenerating && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6558F5]/30 bg-[#F5F4FF] px-3.5 py-2.5 text-xs text-[#182235] print:hidden">
            <div>
              <strong>Generate a 30-minute Executive Discussion Pack?</strong>
              <span className="ml-1.5 text-[#475569]">
                Synthesizes up to 15 top stories into a structured session briefing and uses 1 daily workspace AI request.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="rounded-md border border-[#E5EAF2] bg-white px-2.5 py-1 font-medium text-[#334155] hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  setConfirming(false);
                  setExpanded(true);
                  await onGenerate();
                }}
                className="rounded-md bg-[#6558F5] px-2.5 py-1 font-semibold text-white hover:bg-[#5446E6]"
              >
                Confirm &amp; Generate
              </button>
            </div>
          </div>
        )}

        {(error || exportError) && (
          <div className="rounded-lg border border-[#DC5555]/30 bg-red-50 px-3.5 py-2.5 text-xs text-[#991B1B] print:hidden">
            {error || exportError}
          </div>
        )}

        {!pack ? (
          <p className="text-xs leading-relaxed text-[#64748B]">
            {hasEnoughArticles
              ? 'Prepare a ready-to-present 30-minute briefing covering an executive summary, 3 numbered developments, 1 technology deep dive, M&E opportunities and risks, discussion questions, and numbered next steps.'
              : 'Collect at least 3 articles with valid source links to generate your weekly 30-minute discussion pack.'}
          </p>
        ) : (
          <div className="space-y-6">
            {/* 1. Executive Summary at Top */}
            <section className="rounded-xl border border-[#E5EAF2] bg-[#F8FAFC] p-4 sm:p-5 space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#64748B]">
                  Executive Summary
                </h3>
                <span className="font-mono-tabular text-[11px] text-[#64748B]">
                  {pack.articleCountAnalyzed} stories reviewed · {verifiedSourceCount} verified{' '}
                  {verifiedSourceCount === 1 ? 'source' : 'sources'} ·{' '}
                  {new Date(pack.generatedAt).toLocaleDateString()}
                </span>
              </div>
              <p className="text-sm leading-relaxed text-[#182235]">
                This briefing distills{' '}
                <strong className="font-semibold">{pack.topDevelopments.length} key developments</strong>{' '}
                and a deep dive on{' '}
                <strong className="font-semibold">{pack.technologyDeepDive.publisher}</strong>’s
                coverage of{' '}
                <span className="font-medium">{pack.technologyDeepDive.headline}</span> for your{' '}
                {pack.sessionDurationLabel.toLowerCase()} ({pack.periodLabel}).
              </p>
              <p className="text-[11px] text-[#64748B]">
                AI-generated briefing interpretation — verify facts against linked publisher sources.{' '}
                {PARAMOUNT_RELEVANCE_DISCLAIMER}
              </p>
            </section>

            {showBody && (
              <>
                {/* 2. Three Numbered Development Cards */}
                <section className="space-y-3">
                  <h3 className="font-display text-sm font-semibold text-[#182235]">
                    Top Developments
                  </h3>
                  <div className="grid gap-3 md:grid-cols-3">
                    {pack.topDevelopments.map((dev, idx) => (
                      <div
                        key={dev.sourceArticleId}
                        className="flex flex-col justify-between rounded-xl border border-[#E5EAF2] bg-white p-4 space-y-3"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono-tabular text-sm font-bold text-[#6558F5]">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <span className="text-[11px] font-medium text-[#64748B]">
                              {dev.publisher}
                            </span>
                          </div>
                          <a
                            href={dev.articleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-baseline gap-1 text-sm font-semibold leading-snug text-[#182235] hover:text-[#6558F5]"
                          >
                            <span>{dev.headline}</span>
                            <ExternalLink className="h-3 w-3 shrink-0 self-center text-[#94A3B8]" />
                          </a>
                          <p className="text-xs leading-relaxed text-[#475569]">
                            {dev.whyItMatters}
                          </p>
                        </div>
                        <a
                          href={dev.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-semibold text-[#6558F5] hover:underline print:hidden"
                        >
                          Read source →
                        </a>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 3. Technology Deep Dive in Highlighted Section */}
                <section className="rounded-xl border border-[#6558F5]/25 bg-[#F5F4FF] p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#6558F5]">
                        Technology Deep Dive
                      </div>
                      <a
                        href={pack.technologyDeepDive.articleUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-baseline gap-1.5 font-display text-base font-semibold text-[#182235] hover:text-[#6558F5]"
                      >
                        <span>{pack.technologyDeepDive.headline}</span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 self-center text-[#6558F5]" />
                      </a>
                    </div>
                    <span className="text-xs font-medium text-[#475569]">
                      {pack.technologyDeepDive.publisher}
                    </span>
                  </div>

                  <div className="grid gap-4 border-t border-[#6558F5]/15 pt-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-[#182235]">How it works</div>
                      <p className="text-xs leading-relaxed text-[#334155]">
                        {pack.technologyDeepDive.howItWorks}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <div className="text-xs font-semibold text-[#182235]">
                        Current limitations &amp; maturity
                      </div>
                      <p className="text-xs leading-relaxed text-[#334155]">
                        {pack.technologyDeepDive.limitationsAndMaturity}
                      </p>
                    </div>
                  </div>
                </section>

                {/* 4. Opportunities & Risks (Two Columns) + M&E Domain Matrix */}
                <section className="space-y-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-display text-sm font-semibold text-[#182235]">
                      Opportunities &amp; Risks
                    </h3>
                    <span className="text-[11px] text-[#64748B]">
                      {PARAMOUNT_RELEVANCE_DISCLAIMER}
                    </span>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-xl border border-[#21A67A]/25 bg-[#F0FDF9] p-4 space-y-2">
                      <div className="text-xs font-semibold text-[#047857]">
                        Potential Opportunities
                      </div>
                      <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#334155]">
                        {pack.mediaApplications.opportunities.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="rounded-xl border border-[#DC5555]/25 bg-[#FEF2F2] p-4 space-y-2">
                      <div className="text-xs font-semibold text-[#B91C1C]">Risks to Watch</div>
                      <ul className="list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#334155]">
                        {pack.mediaApplications.risks.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  <div className="overflow-hidden rounded-xl border border-[#E5EAF2] bg-white">
                    <table className="w-full text-left text-xs">
                      <tbody className="divide-y divide-[#F1F5F9]">
                        <tr>
                          <th className="w-36 bg-[#F8FAFC] px-4 py-2.5 font-semibold text-[#334155]">
                            Production
                          </th>
                          <td className="px-4 py-2.5 leading-relaxed text-[#475569]">
                            {pack.mediaApplications.production}
                          </td>
                        </tr>
                        <tr>
                          <th className="bg-[#F8FAFC] px-4 py-2.5 font-semibold text-[#334155]">
                            Streaming
                          </th>
                          <td className="px-4 py-2.5 leading-relaxed text-[#475569]">
                            {pack.mediaApplications.streaming}
                          </td>
                        </tr>
                        <tr>
                          <th className="bg-[#F8FAFC] px-4 py-2.5 font-semibold text-[#334155]">
                            Advertising
                          </th>
                          <td className="px-4 py-2.5 leading-relaxed text-[#475569]">
                            {pack.mediaApplications.advertising}
                          </td>
                        </tr>
                        <tr>
                          <th className="bg-[#F8FAFC] px-4 py-2.5 font-semibold text-[#334155]">
                            Localization
                          </th>
                          <td className="px-4 py-2.5 leading-relaxed text-[#475569]">
                            {pack.mediaApplications.localization}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </section>
              </>
            )}

            {/* 5. Discussion Questions as Individual Cards */}
            <section className="space-y-3">
              <h3 className="font-display text-sm font-semibold text-[#182235]">
                Discussion Questions
              </h3>
              <div className="grid gap-3 md:grid-cols-3">
                <div className="rounded-xl border border-[#E5EAF2] bg-white p-4 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6558F5]">
                    Workflow Implementation
                  </div>
                  <p className="text-xs leading-relaxed text-[#334155]">
                    {pack.discussionQuestions.workflowImplementation}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E5EAF2] bg-white p-4 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6558F5]">
                    Technical &amp; Commercial Barriers
                  </div>
                  <p className="text-xs leading-relaxed text-[#334155]">
                    {pack.discussionQuestions.barriers}
                  </p>
                </div>
                <div className="rounded-xl border border-[#E5EAF2] bg-white p-4 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#6558F5]">
                    What to Experiment With
                  </div>
                  <p className="text-xs leading-relaxed text-[#334155]">
                    {pack.discussionQuestions.experimentIdea}
                  </p>
                </div>
              </div>
            </section>

            {/* 6. Next Steps as Numbered Action List */}
            {showBody && (
              <section className="space-y-3 border-t border-[#E5EAF2] pt-5">
                <h3 className="font-display text-sm font-semibold text-[#182235]">Next Steps</h3>
                <ol className="divide-y divide-[#E5EAF2] rounded-xl border border-[#E5EAF2] bg-white">
                  {[
                    {
                      label: 'Research Task',
                      text: pack.suggestedNextSteps.researchTask,
                    },
                    {
                      label: 'Prototype Opportunity',
                      text: pack.suggestedNextSteps.prototypeOpportunity,
                    },
                    {
                      label: 'Follow-Up Topic',
                      text: pack.suggestedNextSteps.followUpTopic,
                    },
                  ].map((step, idx) => (
                    <li key={step.label} className="flex items-start gap-4 px-4 py-3.5">
                      <span className="font-mono-tabular mt-0.5 text-sm font-bold text-[#6558F5]">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-xs font-semibold text-[#182235]">{step.label}</div>
                        <p className="text-xs leading-relaxed text-[#475569]">{step.text}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </div>
        )}
      </div>
    </article>
  );
};
