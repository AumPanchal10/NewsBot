import crypto from 'node:crypto';
import { generateDiscussionTopics } from './classifierAndScorer.ts';
import { escapeHtml } from './security.ts';
import { groupWatchlistMatches, resolveWatchedTopics } from '../shared/watchlist.ts';
import type {
  AppSettings,
  ArticleRecord,
  DigestPayload,
  DigestSection,
  PrimaryCategory,
} from '../shared/types.ts';

const SECTION_METADATA: Array<{
  category: PrimaryCategory;
  title: string;
  subtitle: string;
  accentColor: string;
  isMediaSpotlight?: boolean;
}> = [
  {
    category: 'Media & Entertainment AI',
    title: 'SECTION 5 — MEDIA & ENTERTAINMENT AI',
    subtitle: 'Special Domain Priority · Film, TV, OTT, Localization, Content Discovery & Broadcast Tech',
    accentColor: '#E11D48',
    isMediaSpotlight: true,
  },
  {
    category: 'Major Studios & Entertainment Giants',
    title: 'SECTION 6 — MAJOR STUDIOS & ENTERTAINMENT GIANTS',
    subtitle: 'Paramount, Skydance, Warner Bros. Discovery, Disney, Netflix, NBCUniversal & Sony Pictures',
    accentColor: '#9333EA',
    isMediaSpotlight: true,
  },
  {
    category: 'AI Companies & Labs',
    title: 'SECTION 2 — AI COMPANIES & LABS',
    subtitle: 'Official releases, foundation models, and primary lab engineering updates',
    accentColor: '#6558F5',
  },
  {
    category: 'AI Research & Academia',
    title: 'SECTION 3 — RESEARCH & DISCOVERIES',
    subtitle: 'Academic preprints (non-peer-reviewed unless noted) and university lab disclosures',
    accentColor: '#21B8D5',
  },
  {
    category: 'Global AI & Technology News',
    title: 'SECTION 4 — GLOBAL AI & BUSINESS NEWS',
    subtitle: 'Industry competition, infrastructure, enterprise adoption, and AI policy',
    accentColor: '#21A67A',
  },
  {
    category: 'AI Products & Developer Tools',
    title: 'SECTION 7 — AI TOOLS, CONFLUENCE & DEVELOPER INNOVATIONS',
    subtitle: 'New AI applications, agent frameworks, MCP ecosystems, Atlassian/Confluence AI, and open-source tools',
    accentColor: '#D97706',
  },
];

function formatArticleDate(iso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: timezone || 'Asia/Kolkata',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

function renderEmailArticleRow(article: ArticleRecord, timezone: string, accent: string): string {
  const safeUrl = escapeHtml(article.articleUrl);
  const safeHeadline = escapeHtml(article.headline);
  const safePublisher = escapeHtml(article.publisher);
  const safeDesc = escapeHtml(article.description);
  const dateStr = escapeHtml(formatArticleDate(article.publicationDate, timezone));
  const mediaLabel =
    article.mediaRelevanceScore >= 35
      ? ` · Media Relevance ${article.mediaRelevanceScore}/100`
      : '';
  const relatedLinks =
    article.relatedCoverage.length > 0
      ? `<div style="margin-top:6px;font-size:12px;color:#64748B;">Additional coverage: ${article.relatedCoverage
          .map(
            (c) =>
              `<a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer" style="color:#475569;text-decoration:underline;">${escapeHtml(c.publisher)}</a>`
          )
          .join(' · ')}</div>`
      : '';

  return `
    <tr>
      <td style="padding:14px 0;border-bottom:1px solid #E5EAF2;">
        <div style="font-size:11px;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;color:${accent};margin-bottom:4px;">
          ${escapeHtml(article.priority)}${mediaLabel}
        </div>
        <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:block;font-size:16px;font-weight:600;line-height:1.38;color:#182235;text-decoration:none;margin-bottom:6px;">
          ${safeHeadline}
        </a>
        <div style="font-size:12px;color:#64748B;margin-bottom:6px;">
          ${safePublisher} · ${dateStr} · Tier ${article.sourceTier}
        </div>
        <div style="font-size:14px;line-height:1.55;color:#334155;">
          ${safeDesc}
        </div>
        ${relatedLinks}
        <div style="margin-top:8px;">
          <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="font-size:13px;font-weight:600;color:#6558F5;text-decoration:none;">Read original article →</a>
        </div>
      </td>
    </tr>
  `;
}

export function buildDailyDigest(
  archive: ArticleRecord[],
  settings: AppSettings,
  dashboardUrl: string
): DigestPayload {
  const cutoffMs = Date.now() - settings.lookbackHours * 3600 * 1000;
  const enabledSet = new Set(settings.enabledCategories);

  const candidates = archive
    .filter((a) => enabledSet.has(a.primaryCategory))
    .filter((a) => {
      const pubMs = Date.parse(a.publicationDate) || Date.parse(a.dateCollected);
      return pubMs >= cutoffMs;
    })
    .sort((a, b) => {
      const scoreA = a.priorityScore + (a.primaryCategory === 'Media & Entertainment AI' ? 12 : 0);
      const scoreB = b.priorityScore + (b.primaryCategory === 'Media & Entertainment AI' ? 12 : 0);
      if (Math.abs(scoreB - scoreA) >= 6) return scoreB - scoreA;
      return (Date.parse(b.publicationDate) || 0) - (Date.parse(a.publicationDate) || 0);
    });

  // Balance windowArticles across categories so Media & AI news are well represented alongside arXiv
  const perCategoryBuckets = new Map<PrimaryCategory, ArticleRecord[]>();
  for (const item of candidates) {
    const arr = perCategoryBuckets.get(item.primaryCategory) || [];
    arr.push(item);
    perCategoryBuckets.set(item.primaryCategory, arr);
  }

  const balancedWindow: ArticleRecord[] = [];
  const usedIds = new Set<string>();
  const orderedPickOrder: PrimaryCategory[] = [
    'Major Studios & Entertainment Giants',
    'Media & Entertainment AI',
    'AI Companies & Labs',
    'Global AI & Technology News',
    'AI Products & Developer Tools',
    'AI Research & Academia',
  ];

  let round = 0;
  while (balancedWindow.length < settings.maxArticlesInDigest && round < 12) {
    let addedInRound = false;
    for (const cat of orderedPickOrder) {
      const bucket = perCategoryBuckets.get(cat);
      if (bucket && bucket[round] && !usedIds.has(bucket[round].articleId)) {
        balancedWindow.push(bucket[round]);
        usedIds.add(bucket[round].articleId);
        addedInRound = true;
        if (balancedWindow.length >= settings.maxArticlesInDigest) break;
      }
    }
    if (!addedInRound) break;
    round += 1;
  }

  const windowArticles = balancedWindow;

  // Pick Top 4 across distinct categories for Section 1
  const topDevelopments: ArticleRecord[] = [];
  for (const cat of orderedPickOrder) {
    const pick = windowArticles.find(
      (a) => a.primaryCategory === cat && !topDevelopments.some((t) => t.articleId === a.articleId)
    );
    if (pick && topDevelopments.length < 4) topDevelopments.push(pick);
  }
  for (const extra of windowArticles) {
    if (topDevelopments.length >= 4) break;
    if (!topDevelopments.some((t) => t.articleId === extra.articleId)) {
      topDevelopments.push(extra);
    }
  }
  const topIds = new Set(topDevelopments.map((a) => a.articleId));
  const remaining = windowArticles.filter((a) => !topIds.has(a.articleId));

  // Build category sections (Media & Entertainment + Major Studios rendered prominently)
  const sections: DigestSection[] = [];
  const orderedOrder: PrimaryCategory[] = [
    'AI Companies & Labs',
    'AI Research & Academia',
    'Global AI & Technology News',
    'Media & Entertainment AI',
    'Major Studios & Entertainment Giants',
    'AI Products & Developer Tools',
  ];

  for (const category of orderedOrder) {
    if (!enabledSet.has(category)) continue;
    const meta = SECTION_METADATA.find((s) => s.category === category);
    if (!meta) continue;
    const items = (category === 'Media & Entertainment AI'
      ? windowArticles.filter(
          (a) => a.primaryCategory === 'Media & Entertainment AI' || a.mediaRelevanceScore >= 55
        )
      : remaining.filter((a) => a.primaryCategory === category)
    ).slice(0, 8);

    if (items.length > 0) {
      sections.push({
        title: meta.title,
        subtitle: meta.subtitle,
        accentColor: meta.accentColor,
        isMediaSpotlight: meta.isMediaSpotlight,
        articles: items,
      });
    }
  }

  const discussionTopics = generateDiscussionTopics(windowArticles, 4);
  const uniquePublishers = new Set(windowArticles.map((a) => a.publisher));

  const watchedTopics = resolveWatchedTopics(settings.watchedTopics);
  const watchlistMatches =
    watchedTopics.length > 0
      ? groupWatchlistMatches(windowArticles, settings.watchedTopics, { maxPerTopic: 4 })
      : [];
  const watchlistTotalMatches = new Set(
    watchlistMatches.flatMap((g) => g.articles.map((a) => a.articleId))
  ).size;
  const watchlistSection =
    watchedTopics.length > 0
      ? {
          watchedTopics,
          matches: watchlistMatches,
          totalMatches: watchlistTotalMatches,
        }
      : undefined;

  const now = new Date();
  let dateLabel = now.toISOString().slice(0, 10);
  try {
    dateLabel = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
      timeZone: settings.timezone || 'Asia/Kolkata',
    }).format(now);
  } catch {
    // fallback
  }

  const coveragePeriod = `Last ${settings.lookbackHours} hours (${settings.timezone || 'Asia/Kolkata'})`;
  const subject = `AI Intelligence Daily — ${dateLabel} (${windowArticles.length} developments)`;

  const fingerprint = crypto
    .createHash('sha256')
    .update(windowArticles.map((a) => a.articleId).join(','))
    .digest('hex')
    .slice(0, 16);

  const topHtml =
    topDevelopments.length > 0
      ? topDevelopments.map((a) => renderEmailArticleRow(a, settings.timezone, '#6558F5')).join('')
      : `<tr><td style="padding:16px 0;color:#64748B;font-size:14px;">No new articles matched your configured lookback window and categories.</td></tr>`;

  const watchlistHtml =
    watchlistSection && watchlistSection.matches.length > 0
      ? `
        <div style="background-color:#F5F4FF;border:1px solid #C7D2FE;border-radius:10px;padding:18px 20px;margin-top:24px;">
          <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#6558F5;margin-bottom:4px;">
            TECHNOLOGY WATCHLIST UPDATES (${watchlistSection.totalMatches} ${watchlistSection.totalMatches === 1 ? 'MATCH' : 'MATCHES'})
          </div>
          <div style="font-size:13px;color:#475569;margin-bottom:12px;">
            New developments matching your followed topics: ${escapeHtml(watchlistSection.watchedTopics.map((t) => t.label).join(', '))}
          </div>
          ${watchlistSection.matches
            .map(
              (group) => `
            <div style="margin-top:12px;">
              <div style="font-size:12px;font-weight:700;color:#182235;margin-bottom:6px;">
                ${escapeHtml(group.topic.label)} (${group.articles.length})
              </div>
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                ${group.articles.map((a) => renderEmailArticleRow(a, settings.timezone, '#6558F5')).join('')}
              </table>
            </div>
          `
            )
            .join('')}
        </div>
      `
      : '';

  const sectionsHtml = sections
    .map((sec) => {
      const containerStyle = sec.isMediaSpotlight
        ? 'background-color:#FFF8FA;border:1px solid #FECDD3;border-radius:10px;padding:18px 20px;margin-top:24px;'
        : 'margin-top:24px;';
      return `
        <div style="${containerStyle}">
          <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:${sec.accentColor};margin-bottom:4px;">
            ${escapeHtml(sec.title)}
          </div>
          <div style="font-size:13px;color:#64748B;margin-bottom:10px;">
            ${escapeHtml(sec.subtitle)}
          </div>
          <table width="100%" cellpadding="0" cellspacing="0" border="0">
            ${sec.articles.map((a) => renderEmailArticleRow(a, settings.timezone, sec.accentColor)).join('')}
          </table>
        </div>
      `;
    })
    .join('');

  const topicsHtml =
    discussionTopics.length > 0
      ? discussionTopics
          .map(
            (topic) => `
          <div style="padding:12px 14px;background-color:#F8FAFC;border:1px solid #E5EAF2;border-radius:8px;margin-bottom:10px;">
            <div style="font-size:14px;font-weight:600;color:#182235;margin-bottom:6px;">
              <a href="${escapeHtml(topic.articleUrl)}" target="_blank" rel="noopener noreferrer" style="color:#182235;text-decoration:none;">${escapeHtml(topic.headline)}</a>
            </div>
            <div style="font-size:12px;color:#64748B;margin-bottom:6px;">${escapeHtml(topic.publisher)} · ${escapeHtml(topic.category)}</div>
            <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.5;color:#334155;">
              ${topic.questions.map((q) => `<li style="margin-bottom:4px;">${escapeHtml(q)}</li>`).join('')}
            </ul>
          </div>
        `
          )
          .join('')
      : '';

  const htmlBody = `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <base target="_blank" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#F5F7FB;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#182235;">
  <table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F5F7FB;padding:24px 12px;">
    <tr>
      <td align="center">
        <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:680px;background-color:#FFFFFF;border:1px solid #E5EAF2;border-radius:12px;overflow:hidden;">
          <!-- HEADER -->
          <tr>
            <td style="background-color:#0B1220;padding:28px 28px 24px 28px;color:#FFFFFF;">
              <div style="font-size:11px;font-weight:600;letter-spacing:0.1em;color:#21B8D5;text-transform:uppercase;margin-bottom:8px;">
                Daily Intelligence Briefing
              </div>
              <div style="font-size:24px;font-weight:700;letter-spacing:-0.01em;color:#FFFFFF;margin-bottom:6px;">
                AI INTELLIGENCE DAILY
              </div>
              <div style="font-size:13px;color:#CBD5E1;margin-bottom:16px;">
                Global AI Research, Innovation &amp; Media Technology Briefing
              </div>
              <div style="font-size:12px;color:#94A3B8;border-top:1px solid #1E293B;padding-top:12px;">
                ${escapeHtml(dateLabel)} · ${escapeHtml(coveragePeriod)} · ${windowArticles.length} articles · ${uniquePublishers.size} sources
              </div>
            </td>
          </tr>

          <!-- BODY -->
          <tr>
            <td style="padding:24px 28px;">
              <!-- SECTION 1 -->
              <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#6558F5;margin-bottom:4px;">
                SECTION 1 — TOP AI DEVELOPMENTS
              </div>
              <div style="font-size:13px;color:#64748B;margin-bottom:8px;">
                Highest-priority developments ranked by source tier, recency, and domain relevance
              </div>
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                ${topHtml}
              </table>

              ${watchlistHtml}

              ${sectionsHtml}

              ${
                discussionTopics.length > 0
                  ? `
                <div style="margin-top:28px;">
                  <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#0B1220;margin-bottom:4px;">
                    SECTION 7 — RECOMMENDED DISCUSSION TOPICS
                  </div>
                  <div style="font-size:13px;color:#64748B;margin-bottom:12px;">
                    Rule-based brainstorming prompts generated from article categories for weekly engineering sessions
                  </div>
                  ${topicsHtml}
                </div>
              `
                  : ''
              }
            </td>
          </tr>

          <!-- SECTION 8: FOOTER -->
          <tr>
            <td style="background-color:#F8FAFC;border-top:1px solid #E5EAF2;padding:20px 28px;font-size:12px;line-height:1.55;color:#64748B;">
              <div style="font-weight:600;color:#182235;margin-bottom:4px;">AI Intelligence Daily</div>
              <div>Coverage period: ${escapeHtml(coveragePeriod)}. Descriptions and abstracts are sourced directly from publicly accessible RSS, Atom, and arXiv endpoints. Read original articles for complete context.</div>
              <div style="margin-top:10px;">
                <a href="${escapeHtml(dashboardUrl)}" target="_blank" rel="noopener noreferrer" style="color:#6558F5;font-weight:600;text-decoration:none;">Open Intelligence Dashboard →</a>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const textLines: string[] = [
    'AI INTELLIGENCE DAILY',
    'Global AI Research, Innovation & Media Technology Briefing',
    `${dateLabel} | ${coveragePeriod} | ${windowArticles.length} articles | ${uniquePublishers.size} sources`,
    '',
    '=== SECTION 1: TOP AI DEVELOPMENTS ===',
    ...topDevelopments.map(
      (a, idx) =>
        `${idx + 1}. [${a.priority}] ${a.headline}\n   Source: ${a.publisher} (${formatArticleDate(a.publicationDate, settings.timezone)})\n   URL: ${a.articleUrl}\n   ${a.description}\n`
    ),
    ...(watchlistSection && watchlistSection.matches.length > 0
      ? [
          `=== TECHNOLOGY WATCHLIST UPDATES (${watchlistSection.totalMatches} matches) ===`,
          ...watchlistSection.matches.flatMap((g) => [
            `[${g.topic.label}]`,
            ...g.articles.map((a) => `- ${a.headline} (${a.publisher})\n  ${a.articleUrl}`),
            '',
          ]),
        ]
      : []),
    ...sections.flatMap((sec) => [
      `=== ${sec.title} ===`,
      ...sec.articles.map(
        (a) => `- ${a.headline} (${a.publisher})\n  ${a.articleUrl}\n  ${a.description}`
      ),
      '',
    ]),
    ...(discussionTopics.length > 0
      ? [
          '=== SECTION 7: RECOMMENDED DISCUSSION TOPICS (Rule-Based Prompts) ===',
          ...discussionTopics.flatMap((t) => [
            `* ${t.headline} (${t.publisher})`,
            ...t.questions.map((q) => `  - ${q}`),
          ]),
          '',
        ]
      : []),
    `Dashboard: ${dashboardUrl}`,
    'Note: Descriptions are sourced from publicly available feeds. Please read the original articles.',
  ];

  return {
    generatedAt: now.toISOString(),
    dateLabel,
    coveragePeriod,
    totalNewArticles: windowArticles.length,
    sourcesCoveredCount: uniquePublishers.size,
    topDevelopments,
    watchlistSection,
    sections,
    discussionTopics,
    subject,
    htmlBody,
    textBody: textLines.join('\n'),
    fingerprint,
  };
}
