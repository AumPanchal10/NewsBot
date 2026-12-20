import React, { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Mail, RefreshCw } from 'lucide-react';
import { api } from '../lib/api';
import { sendHtmlEmailViaGmail } from '../lib/googleWorkspace';
import { ConfirmDialog } from './ConfirmDialog';
import type {
  AppSettings,
  ArticleRecord,
  DigestPayload,
  ServerEmailCapabilities,
} from '../shared/types';

interface DigestPreviewProps {
  settings: AppSettings;
  emailCapabilities: ServerEmailCapabilities;
  accessToken: string | null;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

function formatShortDate(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timezone || 'Asia/Kolkata',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

const ArticlePreviewRow: React.FC<{ article: ArticleRecord; timezone: string }> = ({
  article,
  timezone,
}) => {
  const priorityTone =
    article.priority === 'HIGH PRIORITY'
      ? 'text-[#E11D48]'
      : article.priority === 'MEDIUM PRIORITY'
        ? 'text-[#D97706]'
        : 'text-[#64748B]';

  return (
    <article className="border-b border-[#E5EAF2] py-4 last:border-b-0">
      <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold uppercase tracking-wide">
        <span className={priorityTone}>{article.priority}</span>
        <span className="text-[#CBD5E1]">·</span>
        <span className="text-[#475569]">{article.primaryCategory}</span>
        {article.mediaRelevanceScore >= 35 && (
          <>
            <span className="text-[#CBD5E1]">·</span>
            <span className="font-mono-tabular text-[#6558F5]">
              Media Relevance {article.mediaRelevanceScore}/100
            </span>
          </>
        )}
      </div>

      <h3 className="text-base font-semibold leading-snug text-[#182235]">
        <a
          href={article.articleUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-baseline gap-1.5 hover:text-[#6558F5]"
        >
          <span>{article.headline}</span>
          <ExternalLink className="h-3.5 w-3.5 shrink-0 translate-y-0.5 text-[#94A3B8]" />
        </a>
      </h3>

      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
        <span className="font-medium text-[#334155]">{article.publisher}</span>
        <span>·</span>
        <span className="font-mono-tabular">{formatShortDate(article.publicationDate, timezone)}</span>
        <span>·</span>
        <span className="font-mono-tabular">Tier {article.sourceTier}</span>
      </div>

      <p className="mt-2 text-sm leading-relaxed text-[#334155]">{article.description}</p>

      {article.relatedCoverage.length > 0 && (
        <div className="mt-2 text-xs text-[#64748B]">
          Additional coverage:{' '}
          {article.relatedCoverage.map((cov, idx) => (
            <React.Fragment key={cov.url}>
              {idx > 0 && ' · '}
              <a
                href={cov.url}
                target="_blank"
                rel="noopener noreferrer"
                className="underline hover:text-[#182235]"
              >
                {cov.publisher}
              </a>
            </React.Fragment>
          ))}
        </div>
      )}
    </article>
  );
};

export const DigestPreview: React.FC<DigestPreviewProps> = ({
  settings,
  emailCapabilities,
  accessToken,
  onRefresh,
  onNotify,
}) => {
  const [digest, setDigest] = useState<DigestPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [collecting, setCollecting] = useState(false);
  const [viewMode, setViewMode] = useState<'cards' | 'html' | 'text'>('cards');
  const [sending, setSending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const autoCollectedOnce = useRef(false);

  const canUseServerEmail =
    emailCapabilities.anyConfigured && settings.emailDeliveryProvider !== 'gmail';

  const loadPreview = async (allowAutoCollect = false) => {
    setLoading(true);
    try {
      const payload = await api.previewDigest();
      if (allowAutoCollect && payload.totalNewArticles === 0 && !autoCollectedOnce.current) {
        autoCollectedOnce.current = true;
        setCollecting(true);
        try {
          const result = await api.runCollection('Manual');
          await onRefresh();
          const refreshed = await api.previewDigest();
          setDigest(refreshed);
          if (result.log.articlesAccepted > 0) {
            onNotify(
              `Fetched ${result.log.articlesAccepted} latest AI & Media articles across ${result.log.successfulSources} feeds.`,
              'success'
            );
          }
          return;
        } finally {
          setCollecting(false);
        }
      }
      setDigest(payload);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to generate digest preview.', 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadPreview(true);
  }, []);

  const openSendConfirm = () => {
    if (!settings.recipientEmail) {
      onNotify('Configure a Recipient Email in Settings before sending.', 'error');
      return;
    }
    if (!canUseServerEmail && !accessToken) {
      onNotify('Connect Google in Settings (or configure a server email provider) to send emails, or use Export HTML.', 'info');
      return;
    }
    if (
      digest &&
      settings.lastDigestFingerprint &&
      settings.lastDigestFingerprint === digest.fingerprint
    ) {
      onNotify('Duplicate send prevented: this exact briefing digest was already sent.', 'info');
      return;
    }
    setConfirmOpen(true);
  };

  const handleConfirmSend = async () => {
    if (!digest || !settings.recipientEmail) return;
    setSending(true);
    try {
      if (canUseServerEmail) {
        const res = await api.sendDigestViaServer({ toEmail: settings.recipientEmail });
        await onRefresh();
        onNotify(`Briefing sent to ${settings.recipientEmail} via ${res.provider}.`, 'success');
      } else if (accessToken) {
        await sendHtmlEmailViaGmail({
          accessToken,
          toEmail: settings.recipientEmail,
          subject: digest.subject,
          htmlBody: digest.htmlBody,
          textBody: digest.textBody,
        });
        await api.recordDigestSent({
          fingerprint: digest.fingerprint,
          status: 'Sent',
          updateLatestLog: true,
        });
        await onRefresh();
        onNotify(`Briefing sent to ${settings.recipientEmail} via Gmail.`, 'success');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to send email.', 'error');
    } finally {
      setSending(false);
      setConfirmOpen(false);
    }
  };

  const handleDownloadHtml = () => {
    if (!digest) return;
    const blob = new Blob([digest.htmlBody], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ai-intelligence-daily-${new Date().toISOString().slice(0, 10)}.html`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#182235]">Daily Digest Preview</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            {digest
              ? `${digest.dateLabel} · ${digest.coveragePeriod} · ${digest.totalNewArticles} articles across ${digest.sourcesCoveredCount} sources`
              : 'Compiling editorial intelligence briefing…'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => loadPreview(false)}
            disabled={loading || collecting}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E5EAF2] bg-white px-3.5 py-2 text-xs font-medium text-[#182235] hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleDownloadHtml}
            disabled={!digest}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E5EAF2] bg-white px-3.5 py-2 text-xs font-medium text-[#182235] hover:bg-slate-50 disabled:opacity-60"
          >
            <Download className="h-3.5 w-3.5" />
            Export HTML
          </button>
          <button
            type="button"
            onClick={openSendConfirm}
            disabled={!digest || sending || digest.totalNewArticles === 0}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#21A67A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1A8A65] disabled:opacity-60"
          >
            <Mail className="h-3.5 w-3.5" />
            Send Daily Digest
          </button>
        </div>
      </div>

      {/* Format Switcher & Subject Line */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EAF2] bg-white px-5 py-3.5">
        <div className="text-xs text-[#475569]">
          <span className="font-semibold text-[#182235]">Subject: </span>
          {digest?.subject || '—'}
        </div>
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium ${
              viewMode === 'cards' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B]'
            }`}
          >
            Briefing Cards
          </button>
          <button
            type="button"
            onClick={() => setViewMode('html')}
            className={`whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium ${
              viewMode === 'html' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B]'
            }`}
          >
            Email HTML
          </button>
          <button
            type="button"
            onClick={() => setViewMode('text')}
            className={`whitespace-nowrap rounded-md px-3 py-1 text-xs font-medium ${
              viewMode === 'text' ? 'bg-white text-[#182235] shadow-sm' : 'text-[#64748B]'
            }`}
          >
            Plaintext Fallback
          </button>
        </div>
      </div>

      {/* Preview Container */}
      <div className="overflow-hidden rounded-xl border border-[#E5EAF2] bg-white">
        {loading || collecting ? (
          <div className="space-y-4 p-8">
            <div className="text-xs font-medium text-[#64748B]">
              {collecting
                ? 'Fetching latest headlines across Media & Entertainment AI and global AI feeds…'
                : 'Compiling editorial intelligence briefing…'}
            </div>
            <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
            <div className="h-40 animate-pulse rounded-lg bg-slate-100" />
          </div>
        ) : digest ? (
          viewMode === 'cards' ? (
            <div className="mx-auto max-w-4xl space-y-8 p-6 sm:p-8">
              {/* Editorial Banner */}
              <div className="rounded-xl bg-[#0B1220] p-6 text-white">
                <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#21B8D5]">
                  Daily Intelligence Briefing
                </div>
                <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight">
                  AI INTELLIGENCE DAILY
                </h2>
                <p className="mt-1 text-xs text-slate-300">
                  Global AI Research, Innovation &amp; Media Technology Briefing
                </p>
                <div className="mt-4 border-t border-slate-800 pt-3 font-mono-tabular text-xs text-slate-400">
                  {digest.dateLabel} · {digest.coveragePeriod} · {digest.totalNewArticles} articles ·{' '}
                  {digest.sourcesCoveredCount} sources
                </div>
              </div>

              {/* Section 1: Top AI Developments */}
              <section>
                <div className="text-xs font-bold uppercase tracking-wider text-[#6558F5]">
                  SECTION 1 — TOP AI DEVELOPMENTS
                </div>
                <p className="mt-1 text-xs text-[#64748B]">
                  Highest-priority developments ranked across Media &amp; Entertainment AI, Labs, Research, Global Business, and Developer Tools
                </p>
                <div className="mt-3">
                  {digest.topDevelopments.length > 0 ? (
                    digest.topDevelopments.map((article) => (
                      <ArticlePreviewRow
                        key={article.articleId}
                        article={article}
                        timezone={settings.timezone}
                      />
                    ))
                  ) : (
                    <div className="rounded-lg border border-dashed border-[#E5EAF2] p-6 text-center text-sm text-[#64748B]">
                      No recent articles matched your lookback window. Click{' '}
                      <span className="font-semibold text-[#182235]">Collect Now</span> in the top bar to pull live RSS and arXiv updates.
                    </div>
                  )}
                </div>
              </section>

              {/* Technology Watchlist Updates */}
              {digest.watchlistSection && digest.watchlistSection.matches.length > 0 && (
                <section className="rounded-xl border border-[#6558F5]/25 bg-[#F5F4FF] p-5 sm:p-6 space-y-4">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wider text-[#6558F5]">
                      TECHNOLOGY WATCHLIST UPDATES
                    </div>
                    <p className="mt-1 text-xs text-[#475569]">
                      {digest.watchlistSection.totalMatches}{' '}
                      {digest.watchlistSection.totalMatches === 1 ? 'development' : 'developments'}{' '}
                      matched your followed technology areas in this briefing window.
                    </p>
                  </div>
                  <div className="space-y-4">
                    {digest.watchlistSection.matches.map((group) => (
                      <div key={group.topic.id} className="rounded-lg border border-[#E5EAF2] bg-white px-4 py-1">
                        <div className="border-b border-[#E5EAF2] py-2.5 text-xs font-semibold text-[#6558F5]">
                          {group.topic.label}
                        </div>
                        <div>
                          {group.articles.map((article) => (
                            <ArticlePreviewRow
                              key={`wl-${group.topic.id}-${article.articleId}`}
                              article={article}
                              timezone={settings.timezone}
                            />
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Category Sections (including Section 5 Media & Entertainment AI Spotlight) */}
              {digest.sections.map((section) => (
                <section
                  key={section.title}
                  className={
                    section.isMediaSpotlight
                      ? 'rounded-xl border border-[#FECDD3] bg-[#FFF8FA] p-5 sm:p-6'
                      : 'pt-2'
                  }
                >
                  <div
                    className="text-xs font-bold uppercase tracking-wider"
                    style={{ color: section.accentColor }}
                  >
                    {section.title}
                  </div>
                  <p className="mt-1 text-xs text-[#64748B]">{section.subtitle}</p>
                  <div className="mt-2">
                    {section.articles.map((article) => (
                      <ArticlePreviewRow
                        key={`${section.title}-${article.articleId}`}
                        article={article}
                        timezone={settings.timezone}
                      />
                    ))}
                  </div>
                </section>
              ))}

              {/* Section 7: Rule-based Discussion Topics */}
              {digest.discussionTopics.length > 0 && (
                <section className="space-y-3 pt-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#0B1220]">
                    SECTION 7 — RECOMMENDED DISCUSSION TOPICS
                  </div>
                  <p className="text-xs text-[#64748B]">
                    Rule-based brainstorming prompts generated from article categories for weekly engineering sessions
                  </p>
                  <div className="grid gap-3 md:grid-cols-2">
                    {digest.discussionTopics.map((topic) => (
                      <div
                        key={topic.articleUrl}
                        className="rounded-lg border border-[#E5EAF2] bg-[#F8FAFC] p-4"
                      >
                        <a
                          href={topic.articleUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-sm font-semibold text-[#182235] hover:text-[#6558F5]"
                        >
                          {topic.headline}
                        </a>
                        <div className="mt-1 text-xs text-[#64748B]">
                          {topic.publisher} · {topic.category}
                        </div>
                        <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-[#334155]">
                          {topic.questions.map((q) => (
                            <li key={q}>{q}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </div>
          ) : viewMode === 'html' ? (
            <iframe
              title="Daily Intelligence Email Preview"
              srcDoc={digest.htmlBody}
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              className="h-[760px] w-full border-0 bg-[#F5F7FB]"
            />
          ) : (
            <pre className="max-h-[760px] overflow-auto whitespace-pre-wrap p-6 font-mono-tabular text-xs leading-relaxed text-[#334155]">
              {digest.textBody}
            </pre>
          )
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        title="Send Daily Intelligence Digest?"
        description={`This will transmit the formatted intelligence briefing to ${settings.recipientEmail} using your Gmail account.`}
        affectedDetails={
          digest
            ? [
                `Recipient: ${settings.recipientEmail}`,
                `Subject: ${digest.subject}`,
                `Articles included: ${digest.totalNewArticles}`,
              ]
            : []
        }
        confirmLabel="Send Daily Digest"
        loading={sending}
        onConfirm={handleConfirmSend}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
};
