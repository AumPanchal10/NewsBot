import React, { useState } from 'react';
import { Check, Copy, Download, ExternalLink, FileText, Loader2, Sparkles } from 'lucide-react';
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
    `- Research task: ${pack.suggestedNextSteps.researchTask}`,
    `- Prototype opportunity: ${pack.suggestedNextSteps.prototypeOpportunity}`,
    `- Follow-up topic: ${pack.suggestedNextSteps.followUpTopic}`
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

  const showBody = pack && (!compact || expanded);

  return (
    <div className="rounded-xl border border-[#E5EAF2] bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-semibold text-[#182235] inline-flex items-center gap-2">
            <FileText className="h-4 w-4 text-[#6558F5]" />
            {pack ? pack.title : 'Weekly AI & Media Intelligence'}
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Team discussion pack · 30-minute session
            {pack
              ? ` · ${pack.periodLabel} · ${pack.topDevelopments.length} verified ${pack.topDevelopments.length === 1 ? 'development' : 'developments'} · ${pack.articleCountAnalyzed} articles reviewed`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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
                {copied ? <Check className="h-3.5 w-3.5 text-[#21A67A]" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy Pack'}
              </button>
            </>
          )}
          {pack && compact && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="rounded-lg border border-[#E5EAF2] bg-white px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-slate-50"
            >
              {expanded ? 'Collapse Pack' : 'Open Full Pack'}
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

      {confirming && !isGenerating && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#6558F5]/30 bg-[#F5F4FF] px-3.5 py-2.5 text-xs text-[#182235]">
          <div>
            <strong>Generate a 30-minute Executive Discussion Pack?</strong>
            <span className="ml-1.5 text-[#475569]">
              Synthesizes up to 15 top stories into a structured session document and uses 1 daily workspace AI request.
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
        <div className="rounded-lg border border-[#DC5555]/30 bg-red-50 px-3.5 py-2.5 text-xs text-[#991B1B]">
          {error || exportError}
        </div>
      )}

      {!pack ? (
        <p className="text-xs text-[#64748B]">
          {hasEnoughArticles
            ? 'Prepare a ready-to-run 30-minute session agenda covering 3 top developments, 1 technology deep dive, M&E applications, discussion questions, and suggested next steps.'
            : 'Collect at least 3 articles with valid source links to generate your weekly 30-minute discussion pack.'}
        </p>
      ) : (
        <div className="space-y-4 border-t border-[#E5EAF2] pt-4 text-xs">
          {/* Always show Discussion Questions cleanly even in compact mode */}
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-semibold text-[#182235]">Discussion Questions</h3>
              <span className="font-mono-tabular text-[11px] text-[#64748B]">
                Generated {new Date(pack.generatedAt).toLocaleDateString()} · AI-generated agenda
              </span>
            </div>
            <div className="mt-2 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-semibold text-[#6558F5]">Workflow Implementation</div>
                <p className="mt-1 leading-relaxed text-[#334155]">
                  {pack.discussionQuestions.workflowImplementation}
                </p>
              </div>
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-semibold text-[#6558F5]">Technical &amp; Commercial Barriers</div>
                <p className="mt-1 leading-relaxed text-[#334155]">
                  {pack.discussionQuestions.barriers}
                </p>
              </div>
              <div className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3">
                <div className="text-[11px] font-semibold text-[#6558F5]">What to Experiment With</div>
                <p className="mt-1 leading-relaxed text-[#334155]">
                  {pack.discussionQuestions.experimentIdea}
                </p>
              </div>
            </div>
          </div>

          {showBody && (
            <div className="space-y-5 border-t border-[#E5EAF2] pt-4">
              {/* 1. Top Developments */}
              <div>
                <h3 className="font-semibold text-[#182235]">
                  1. Top Developments ({pack.topDevelopments.length} verified)
                </h3>
                <ol className="mt-2 space-y-2.5">
                  {pack.topDevelopments.map((dev, idx) => (
                    <li
                      key={dev.sourceArticleId}
                      className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] px-3.5 py-2.5 space-y-1"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <a
                          href={dev.articleUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-baseline gap-1 font-semibold text-[#182235] hover:text-[#6558F5]"
                        >
                          <span>
                            {idx + 1}. {dev.headline}
                          </span>
                          <ExternalLink className="h-3 w-3 shrink-0 self-center" />
                        </a>
                        <span className="text-[11px] font-medium text-[#64748B]">{dev.publisher}</span>
                      </div>
                      <p className="leading-relaxed text-[#475569]">
                        <span className="font-semibold text-[#182235]">Why it matters: </span>
                        {dev.whyItMatters}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>

              {/* 2. Technology Deep Dive */}
              <div>
                <h3 className="font-semibold text-[#182235]">2. Technology Deep Dive</h3>
                <div className="mt-2 rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <a
                      href={pack.technologyDeepDive.articleUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-baseline gap-1 font-semibold text-[#182235] hover:text-[#6558F5]"
                    >
                      <span>{pack.technologyDeepDive.headline}</span>
                      <ExternalLink className="h-3 w-3 shrink-0 self-center" />
                    </a>
                    <span className="text-[11px] font-medium text-[#64748B]">
                      {pack.technologyDeepDive.publisher}
                    </span>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <div className="text-[11px] font-semibold text-[#182235]">How it works</div>
                      <p className="mt-0.5 leading-relaxed text-[#475569]">
                        {pack.technologyDeepDive.howItWorks}
                      </p>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold text-[#182235]">Current limitations &amp; maturity</div>
                      <p className="mt-0.5 leading-relaxed text-[#475569]">
                        {pack.technologyDeepDive.limitationsAndMaturity}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* 3. M&E Applications */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold text-[#182235]">3. Media &amp; Entertainment Applications</h3>
                  <span className="text-[11px] text-[#64748B]">{PARAMOUNT_RELEVANCE_DISCLAIMER}</span>
                </div>
                <div className="overflow-hidden rounded-lg border border-[#E5EAF2] bg-white">
                  <table className="w-full text-left text-xs">
                    <tbody className="divide-y divide-[#F1F5F9]">
                      <tr>
                        <th className="w-36 px-3 py-2 font-medium text-[#334155]">Production</th>
                        <td className="px-3 py-2 text-[#475569]">{pack.mediaApplications.production}</td>
                      </tr>
                      <tr>
                        <th className="px-3 py-2 font-medium text-[#334155]">Streaming</th>
                        <td className="px-3 py-2 text-[#475569]">{pack.mediaApplications.streaming}</td>
                      </tr>
                      <tr>
                        <th className="px-3 py-2 font-medium text-[#334155]">Advertising</th>
                        <td className="px-3 py-2 text-[#475569]">{pack.mediaApplications.advertising}</td>
                      </tr>
                      <tr>
                        <th className="px-3 py-2 font-medium text-[#334155]">Localization</th>
                        <td className="px-3 py-2 text-[#475569]">{pack.mediaApplications.localization}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <div className="font-semibold text-[#21A67A]">Potential Opportunities</div>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-[#475569]">
                      {pack.mediaApplications.opportunities.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <div className="font-semibold text-[#DC5555]">Risks to Watch</div>
                    <ul className="mt-1 list-disc space-y-1 pl-4 text-[#475569]">
                      {pack.mediaApplications.risks.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* 5. Suggested Next Steps */}
              <div>
                <h3 className="font-semibold text-[#182235]">Suggested Next Steps</h3>
                <div className="mt-2 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-[#E5EAF2] bg-white p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                      Research Task
                    </div>
                    <p className="mt-1 leading-relaxed text-[#334155]">
                      {pack.suggestedNextSteps.researchTask}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E5EAF2] bg-white p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                      Prototype Opportunity
                    </div>
                    <p className="mt-1 leading-relaxed text-[#334155]">
                      {pack.suggestedNextSteps.prototypeOpportunity}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[#E5EAF2] bg-white p-3">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                      Follow-Up Topic
                    </div>
                    <p className="mt-1 leading-relaxed text-[#334155]">
                      {pack.suggestedNextSteps.followUpTopic}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
