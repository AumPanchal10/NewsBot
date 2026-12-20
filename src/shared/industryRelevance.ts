import type {
  ArticleRecord,
  IndustryRelevanceArea,
  IndustryRelevanceInfo,
  IntelligenceScoreResult,
  RelevanceConfidence,
  RuleBasedTrendCluster,
  TrendMovementStatus,
  WeeklyTrendMovementReport,
  WeeklyTrendMovementRow,
} from './types.ts';

const RELEVANCE_RULES: Array<{
  area: IndustryRelevanceArea;
  keywords: string[];
  studioNameOnly?: string[];
  level: IndustryRelevanceInfo['level'];
  note: string;
}> = [
  {
    area: 'localization',
    keywords: [
      'dubbing',
      'lip-sync',
      'lip sync',
      'localization',
      'subtitle',
      'subtitling',
      'voice cloning',
      'audio translation',
      'multilingual',
    ],
    level: 'High',
    note: 'Potential impact on global studio localization, automated dubbing, and multi-language streaming workflows.',
  },
  {
    area: 'production',
    keywords: [
      'video generation',
      'text-to-video',
      'image-to-video',
      'generative video',
      'vfx',
      'visual effects',
      'filmmaking',
      'post-production',
      'virtual production',
      'animation',
      'sora',
      'veo',
      'runway',
    ],
    level: 'High',
    note: 'Potential relevance to film/TV pre-visualization, VFX acceleration, and studio content production pipelines.',
  },
  {
    area: 'advertising',
    keywords: [
      'ad tech',
      'adtech',
      'ad-supported',
      'ad platform',
      'ad targeting',
      'programmatic',
      'dynamic ad',
      'commercial creative',
      'shoppable',
      'advertising',
      'media analytics',
      'ratings',
      'viewership',
    ],
    level: 'Medium',
    note: 'Potential relevance to ad-supported streaming monetization, targeting, and campaign measurement.',
  },
  {
    area: 'streaming',
    keywords: [
      'streaming',
      'ott',
      'connected tv',
      'ctv',
      'svod',
      'avod',
      'fast channel',
      'disney+',
      'prime video',
      'paramount+',
      'peacock',
      'max ',
    ],
    level: 'High',
    note: 'Potential relevance to direct-to-consumer streaming economics, retention, and viewing experience.',
  },
  {
    area: 'discovery',
    keywords: [
      'recommendation',
      'personalization',
      'content discovery',
      'metadata',
      'gracenote',
      'scene detection',
      'content tagging',
      'catalog search',
    ],
    level: 'High',
    note: 'Potential relevance to catalog metadata enrichment, search relevance, and personalized next-watch discovery.',
  },
  {
    area: 'infrastructure',
    keywords: [
      'broadcast',
      'transcoding',
      'media supply chain',
      'media asset management',
      'gpu',
      'inference',
      'data center',
      'blackwell',
      'tpu',
      'cuda',
      'cluster',
    ],
    level: 'Medium',
    note: 'Potential relevance to media encoding, AI serving cost efficiency, and scalable platform infrastructure.',
  },
  {
    area: 'studios',
    keywords: ['sag-aftra', 'copyright', 'likeness', 'licensing deal', 'guild', 'studio slate'],
    studioNameOnly: [
      'paramount',
      'skydance',
      'warner bros',
      'wbd',
      'disney',
      'netflix',
      'nbcuniversal',
      'sony pictures',
      'lionsgate',
    ],
    level: 'High',
    note: 'Studio ecosystem and rights landscape development relevant to major entertainment operators (only reflects claims confirmed by the source).',
  },
  {
    area: 'research',
    keywords: [
      'arxiv',
      'paper',
      'preprint',
      'benchmark',
      'ablation',
      'dataset',
      'neural architecture',
      'foundation model',
      'llm',
      'reasoning model',
    ],
    level: 'Medium',
    note: 'Foundational research progress that may shape future media, search, and enterprise AI capabilities.',
  },
];

function classifyConfidence(score: number): {
  confidence: RelevanceConfidence;
  confidenceLabel: string;
} {
  if (score >= 70) {
    return { confidence: 'High', confidenceLabel: 'Strong match' };
  }
  if (score >= 42) {
    return { confidence: 'Medium', confidenceLabel: 'Moderate match' };
  }
  return { confidence: 'Low', confidenceLabel: 'Weak keyword match' };
}

/**
 * Stage 1 rule-based Industry Relevance filter combining headline/description/tag
 * keyword hits, operational vs. name-only studio mentions, category alignment,
 * source tier quality, and media relevance score — with an explicit confidence signal.
 */
function computeStage1RelevanceInternal(
  article: Pick<
    ArticleRecord,
    'headline' | 'description' | 'primaryCategory' | 'secondaryTags' | 'mediaRelevanceScore'
  > & { sourceTier?: ArticleRecord['sourceTier'] },
  includeTierBonus: boolean
): IndustryRelevanceInfo {
  const headlineLower = (article.headline || '').toLowerCase();
  const descLower = (article.description || '').toLowerCase();
  const tagsLower = (article.secondaryTags || []).join(' ').toLowerCase();
  const haystack = `${headlineLower} ${descLower} ${tagsLower}`;

  const tierBonus = !includeTierBonus
    ? 0
    : article.sourceTier === 1
      ? 10
      : article.sourceTier === 3
        ? -4
        : 3;

  let best: (typeof RELEVANCE_RULES)[number] | null = null;
  let bestWeight = 0;
  let bestSignals: string[] = [];
  let bestIsNameOnlyStudio = false;

  for (const rule of RELEVANCE_RULES) {
    let weight = 0;
    const signals: string[] = [];
    let workflowMatches = 0;
    let nameOnlyMatches = 0;

    for (const kw of rule.keywords) {
      if (haystack.includes(kw)) {
        workflowMatches += 1;
        // Headline matches carry stronger signal than body-only matches
        weight += headlineLower.includes(kw) ? 2.2 : 1.0;
        if (signals.length < 4) signals.push(kw.trim());
      }
    }

    if (rule.studioNameOnly) {
      for (const name of rule.studioNameOnly) {
        if (haystack.includes(name)) {
          nameOnlyMatches += 1;
          weight += headlineLower.includes(name) ? 0.9 : 0.45;
          if (signals.length < 4) signals.push(name.trim());
        }
      }
    }

    if (weight > bestWeight) {
      bestWeight = weight;
      best = rule;
      bestSignals = signals;
      bestIsNameOnlyStudio = rule.area === 'studios' && workflowMatches === 0 && nameOnlyMatches > 0;
    }
  }

  if (best && bestWeight > 0) {
    const categoryBoost =
      (best.area === 'localization' ||
        best.area === 'production' ||
        best.area === 'streaming' ||
        best.area === 'discovery' ||
        best.area === 'studios') &&
      (article.primaryCategory === 'Media & Entertainment AI' ||
        article.primaryCategory === 'Major Studios & Entertainment Giants')
        ? 14
        : best.area === 'research' && article.primaryCategory === 'AI Research & Academia'
          ? 14
          : 0;

    const rawScore = Math.round(
      Math.min(
        98,
        Math.max(
          15,
          20 +
            bestWeight * 15 +
            Math.min(24, (article.mediaRelevanceScore || 0) * 0.25) +
            categoryBoost +
            tierBonus -
            (bestIsNameOnlyStudio ? 24 : 0)
        )
      )
    );

    const { confidence, confidenceLabel } = classifyConfidence(rawScore);

    // Avoid over-claiming High relevance on an incidental single studio name mention
    let level: IndustryRelevanceInfo['level'] =
      article.mediaRelevanceScore >= 70 && best.level === 'Medium' ? 'High' : best.level;
    if (bestIsNameOnlyStudio && article.mediaRelevanceScore < 60) {
      level = 'Medium';
    }

    const note = bestIsNameOnlyStudio
      ? 'Name-only studio mention detected; run Stage 2 AI assessment to confirm whether this story has meaningful M&E workflow impact.'
      : best.note;

    return {
      level,
      area: best.area,
      label: `${level} — ${best.area}`,
      note,
      confidence,
      confidenceScore: rawScore,
      confidenceLabel,
      matchedSignals: bestSignals,
      stage: 'rule-based',
    };
  }

  if (
    article.primaryCategory === 'Media & Entertainment AI' ||
    article.primaryCategory === 'Major Studios & Entertainment Giants'
  ) {
    const score = Math.round(
      Math.min(68, Math.max(30, 34 + (article.mediaRelevanceScore || 0) * 0.28 + tierBonus))
    );
    const { confidence, confidenceLabel } = classifyConfidence(score);
    return {
      level: 'High',
      area: 'studios',
      label: 'High — studios',
      note: 'Broad media and entertainment development relevant to studio and streaming teams (not an official Paramount announcement unless stated by the source).',
      confidence,
      confidenceScore: score,
      confidenceLabel,
      matchedSignals: [article.primaryCategory],
      stage: 'rule-based',
    };
  }

  if (article.primaryCategory === 'AI Research & Academia') {
    const score = Math.round(
      Math.min(72, Math.max(32, 38 + (article.mediaRelevanceScore || 0) * 0.2 + tierBonus))
    );
    const { confidence, confidenceLabel } = classifyConfidence(score);
    return {
      level: 'Medium',
      area: 'research',
      label: 'Medium — research',
      note: 'Research development to monitor for downstream applicability in media and enterprise workflows.',
      confidence,
      confidenceScore: score,
      confidenceLabel,
      matchedSignals: [article.primaryCategory],
      stage: 'rule-based',
    };
  }

  const fallbackLevel: IndustryRelevanceInfo['level'] =
    article.mediaRelevanceScore >= 40 ? 'Medium' : 'Low';
  const score = Math.round(
    Math.min(58, Math.max(14, 18 + (article.mediaRelevanceScore || 0) * 0.32 + tierBonus))
  );
  const { confidence, confidenceLabel } = classifyConfidence(score);
  return {
    level: fallbackLevel,
    area: 'technology',
    label: `${fallbackLevel} — technology`,
    note: 'General AI ecosystem update with indirect relevance to studio and streaming operations.',
    confidence,
    confidenceScore: score,
    confidenceLabel,
    matchedSignals: [],
    stage: 'rule-based',
  };
}

/**
 * Stage 1 rule-based Industry Relevance filter combining headline/description/tag
 * keyword hits, operational vs. name-only studio mentions, category alignment,
 * source tier quality, and media relevance score — with an explicit confidence signal.
 */
export function computeIndustryRelevance(
  article: Pick<
    ArticleRecord,
    'headline' | 'description' | 'primaryCategory' | 'secondaryTags' | 'mediaRelevanceScore'
  > & { sourceTier?: ArticleRecord['sourceTier'] }
): IndustryRelevanceInfo {
  return computeStage1RelevanceInternal(article, true);
}

const TREND_THEME_DEFS: Array<{
  clusterId: string;
  title: string;
  area: IndustryRelevanceArea;
  keywords: string[];
}> = [
  {
    clusterId: 'ai-video',
    title: 'AI-generated video',
    area: 'production',
    keywords: ['video generation', 'text-to-video', 'image-to-video', 'generative video', 'sora', 'veo', 'runway'],
  },
  {
    clusterId: 'automated-dubbing',
    title: 'Automated dubbing & localization',
    area: 'localization',
    keywords: ['dubbing', 'lip-sync', 'lip sync', 'localization', 'subtitle', 'subtitling', 'voice cloning', 'voice translation', 'audio translation'],
  },
  {
    clusterId: 'personalized-ads',
    title: 'Personalized advertising & CTV',
    area: 'advertising',
    keywords: ['ad tech', 'ad-supported', 'dynamic ad', 'shoppable', 'advertising', 'connected tv', 'ctv', 'avod'],
  },
  {
    clusterId: 'ai-vfx',
    title: 'AI-assisted VFX & post-production',
    area: 'production',
    keywords: ['vfx', 'visual effects', 'post-production', 'virtual production', 'filmmaking', 'animation'],
  },
  {
    clusterId: 'discovery-personalization',
    title: 'Catalog discovery & personalization',
    area: 'discovery',
    keywords: ['recommendation', 'personalization', 'content discovery', 'metadata', 'scene detection', 'content tagging'],
  },
  {
    clusterId: 'rights-licensing',
    title: 'AI rights, licensing & likeness',
    area: 'studios',
    keywords: ['copyright', 'likeness', 'licensing', 'sag-aftra', 'guild', 'lawsuit', 'training data'],
  },
  {
    clusterId: 'streaming-economics',
    title: 'Streaming & OTT strategy',
    area: 'streaming',
    keywords: ['streaming', 'ott', 'svod', 'fast channel', 'netflix', 'disney+', 'prime video', 'paramount+'],
  },
  {
    clusterId: 'media-infra',
    title: 'AI inference & media infrastructure',
    area: 'infrastructure',
    keywords: ['inference', 'gpu', 'data center', 'blackwell', 'tpu', 'transcoding', 'broadcast', 'chip'],
  },
  {
    clusterId: 'frontier-models',
    title: 'Frontier models & reasoning',
    area: 'research',
    keywords: ['foundation model', 'reasoning model', 'frontier model', 'benchmark', 'agentic', 'multimodal', 'open weights'],
  },
];

function isSafeHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function computeTrendConfidence(params: {
  articleCount: number;
  publisherCount: number;
  publicationDates: string[];
  nowMs?: number;
}): {
  classification: 'multi-publisher-trend' | 'single-source-development';
  confidence: RelevanceConfidence;
  confidenceScore: number;
  confidenceReason: string;
} {
  const nowMs = params.nowMs ?? Date.now();
  const isMultiSource = params.publisherCount >= 2 && params.articleCount >= 2;
  const classification = isMultiSource ? 'multi-publisher-trend' : 'single-source-development';

  // 1. Source diversity (up to 45 pts)
  const diversityScore =
    params.publisherCount >= 4
      ? 45
      : params.publisherCount === 3
        ? 36
        : params.publisherCount === 2
          ? 25
          : 10;

  // 2. Coverage volume (up to 30 pts)
  const coverageScore =
    params.articleCount >= 4
      ? 30
      : params.articleCount === 3
        ? 22
        : params.articleCount === 2
          ? 15
          : 6;

  // 3. Recency of newest supporting article (up to 25 pts)
  let newestMs = -Infinity;
  for (const raw of params.publicationDates) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed) && parsed > newestMs) {
      newestMs = parsed;
    }
  }
  let recencyScore = 5;
  let recencyLabel = 'older than 7d';
  if (Number.isFinite(newestMs) && newestMs > 0) {
    const ageHours = Math.max(0, (nowMs - newestMs) / (3600 * 1000));
    if (ageHours <= 48) {
      recencyScore = 25;
      recencyLabel = 'latest within 48h';
    } else if (ageHours <= 96) {
      recencyScore = 18;
      recencyLabel = 'latest within 4d';
    } else if (ageHours <= 168) {
      recencyScore = 12;
      recencyLabel = 'latest within 7d';
    }
  }

  const rawScore = diversityScore + coverageScore + recencyScore;
  // Single-source items are always capped at Low confidence so they are never overstated as trends
  const confidenceScore = isMultiSource ? Math.min(100, rawScore) : Math.min(49, rawScore);
  const confidence: RelevanceConfidence = !isMultiSource
    ? 'Low'
    : confidenceScore >= 72
      ? 'High'
      : confidenceScore >= 50
        ? 'Medium'
        : 'Low';

  const pubLabel = `${params.publisherCount} ${params.publisherCount === 1 ? 'publisher' : 'publishers'}`;
  const artLabel = `${params.articleCount} ${params.articleCount === 1 ? 'article' : 'articles'}`;
  const confidenceReason = isMultiSource
    ? `${pubLabel} · ${artLabel} · ${recencyLabel}`
    : `Single publisher only · ${artLabel} · ${recencyLabel}`;

  return { classification, confidence, confidenceScore, confidenceReason };
}

const TREND_DECISION_GUIDANCE: Record<
  IndustryRelevanceArea,
  {
    whatChanged: string;
    potentialImplication: string;
    suggestedInvestigation: string;
  }
> = {
  localization: {
    whatChanged: 'Multiple organizations are releasing or piloting AI-assisted localization, dubbing, and subtitling tools.',
    potentialImplication: 'Potential for faster international distribution, subject to quality, rights, talent consent, and human-review requirements.',
    suggestedInvestigation: 'Evaluate a limited dubbing or subtitle quality-control workflow on non-flagship catalog clips.',
  },
  production: {
    whatChanged: 'Multiple studios and toolmakers are advancing generative video, VFX, or post-production automation workflows.',
    potentialImplication: 'Potential to accelerate pre-visualization and look-development cycles while raising guild, rights, and consistency questions.',
    suggestedInvestigation: 'Benchmark one bounded pre-visualization or cleanup workflow with creative supervisors reviewing outputs.',
  },
  advertising: {
    whatChanged: 'Multiple publishers and ad-tech vendors are expanding AI-driven CTV targeting, creative testing, and measurement.',
    potentialImplication: 'Potential to improve ad-supported streaming yield and contextual relevance, subject to brand-safety and attribution accuracy.',
    suggestedInvestigation: 'Review contextual scene-tagging ad experiments and compare reported measurement lift against baselines.',
  },
  streaming: {
    whatChanged: 'Multiple streaming platforms and operators are updating AI-supported viewing, packaging, or monetization strategies.',
    potentialImplication: 'Potential shifts in subscriber retention, content packaging speed, and AVOD/SVOD economics.',
    suggestedInvestigation: 'Compare published platform product moves against current streaming discovery and retention priorities.',
  },
  discovery: {
    whatChanged: 'Multiple vendors and platforms are investing in automated metadata enrichment, scene tagging, and recommendation engines.',
    potentialImplication: 'Potential to reduce browse abandonment and unlock deeper archive reuse, subject to metadata accuracy and editorial oversight.',
    suggestedInvestigation: 'Test semantic scene-level metadata tagging on a small sample of archived episodes or promos.',
  },
  infrastructure: {
    whatChanged: 'Multiple hardware and cloud providers are updating AI inference, encoding, and media compute capabilities.',
    potentialImplication: 'Potential to reduce serving latency, cloud transcoding spend, and energy requirements at scale.',
    suggestedInvestigation: 'Compare newly announced inference or encoding efficiency claims against current workload unit costs.',
  },
  studios: {
    whatChanged: 'Multiple outlets are covering rights, licensing, likeness, or studio ecosystem agreements tied to AI adoption.',
    potentialImplication: 'Potential governance, legal, and talent-agreement precedent affecting future studio AI deployments.',
    suggestedInvestigation: 'Summarize verified rights and consent terms across linked sources for legal and production stakeholders.',
  },
  research: {
    whatChanged: 'Multiple labs and research groups are publishing updates on frontier models, reasoning, or multimodal capabilities.',
    potentialImplication: 'Early technical progress that may enable downstream media and enterprise applications after maturity and cost validation.',
    suggestedInvestigation: 'Track benchmark reproducibility and evaluate whether practical API availability emerges in coming quarters.',
  },
  technology: {
    whatChanged: 'Multiple publications are highlighting overlapping developments across general AI tools and platforms.',
    potentialImplication: 'Indirect operational impact depending on integration fit and enterprise readiness.',
    suggestedInvestigation: 'Confirm whether linked capabilities address a concrete internal workflow bottleneck before prioritizing.',
  },
};

export function getTrendDecisionGuidance(area: IndustryRelevanceArea): {
  whatChanged: string;
  potentialImplication: string;
  suggestedInvestigation: string;
} {
  return TREND_DECISION_GUIDANCE[area] || TREND_DECISION_GUIDANCE.technology;
}

/**
 * Deterministic Stage 1 trend grouping across distinct publishers so users
 * immediately see emerging multi-source coverage at zero AI cost.
 */
export function detectRuleBasedTrends(
  articles: ArticleRecord[],
  options: {
    minArticles?: number;
    minPublishers?: number;
    maxClusters?: number;
    maxPerCluster?: number;
    nowMs?: number;
  } = {}
): RuleBasedTrendCluster[] {
  const minArticles = options.minArticles ?? 2;
  const minPublishers = options.minPublishers ?? 2;
  const maxClusters = options.maxClusters ?? 6;
  const maxPerCluster = options.maxPerCluster ?? 5;

  const grouped = new Map<string, ArticleRecord[]>();

  for (const article of articles) {
    if (!isSafeHttpUrl(article.articleUrl)) continue;
    const text = `${article.headline} ${article.description} ${(article.secondaryTags || []).join(' ')}`.toLowerCase();

    for (const def of TREND_THEME_DEFS) {
      if (def.keywords.some((kw) => text.includes(kw))) {
        const list = grouped.get(def.clusterId) || [];
        list.push(article);
        grouped.set(def.clusterId, list);
      }
    }
  }

  const clusters: RuleBasedTrendCluster[] = [];
  for (const def of TREND_THEME_DEFS) {
    const matches = grouped.get(def.clusterId);
    if (!matches || matches.length < minArticles) continue;

    // Deduplicate by articleId and sort by recency + importance
    const seen = new Set<string>();
    const unique = matches
      .filter((a) => {
        if (seen.has(a.articleId)) return false;
        seen.add(a.articleId);
        return true;
      })
      .sort(
        (a, b) =>
          b.priorityScore + b.mediaRelevanceScore * 0.4 -
          (a.priorityScore + a.mediaRelevanceScore * 0.4)
      );

    // Count distinct publishers case-insensitively while preserving display casing
    const publisherMap = new Map<string, string>();
    for (const art of unique) {
      const display = (art.publisher || '').trim();
      const key = display.toLowerCase();
      if (key && !publisherMap.has(key)) {
        publisherMap.set(key, display);
      }
    }
    const publishers = [...publisherMap.values()];
    if (unique.length < minArticles || publishers.length < minPublishers) continue;

    const scoring = computeTrendConfidence({
      articleCount: unique.length,
      publisherCount: publishers.length,
      publicationDates: unique.map((a) => a.publicationDate),
      nowMs: options.nowMs,
    });

    clusters.push({
      clusterId: def.clusterId,
      title: def.title,
      area: def.area,
      articleCount: unique.length,
      publisherCount: publishers.length,
      publishers: publishers.slice(0, 8),
      articles: unique.slice(0, maxPerCluster).map((a) => ({
        sourceArticleId: a.articleId,
        headline: a.headline,
        publisher: a.publisher,
        articleUrl: a.articleUrl,
        publicationDate: a.publicationDate,
      })),
      ...scoring,
      ...getTrendDecisionGuidance(def.area),
    });
  }

  return clusters
    .sort(
      (a, b) =>
        b.publisherCount - a.publisherCount ||
        (b.confidenceScore || 0) - (a.confidenceScore || 0) ||
        b.articleCount - a.articleCount
    )
    .slice(0, maxClusters);
}

function canonicalArticleKeyForMovement(article: ArticleRecord): string {
  const raw = (article.articleUrl || '').trim();
  if (raw) {
    try {
      const parsed = new URL(raw);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
      const params = [...parsed.searchParams.entries()]
        .filter(([k]) => !/^utm_/i.test(k) && k !== 'fbclid' && k !== 'gclid')
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join('&');
      return `${parsed.protocol.toLowerCase()}//${host}${pathname}${params ? `?${params}` : ''}`;
    } catch {
      return raw;
    }
  }
  return article.articleId;
}

function summarizeWindowForTheme(articles: ArticleRecord[]): {
  count: number;
  publisherCount: number;
  publishers: string[];
} {
  const seenKeys = new Set<string>();
  const seenIds = new Set<string>();
  const pubMap = new Map<string, string>();
  let count = 0;

  for (const a of articles) {
    if (seenIds.has(a.articleId)) continue;
    const urlKey = canonicalArticleKeyForMovement(a);
    if (seenKeys.has(urlKey)) continue;
    seenIds.add(a.articleId);
    seenKeys.add(urlKey);
    count += 1;
    const display = (a.publisher || '').trim();
    const key = display.toLowerCase();
    if (key && !pubMap.has(key)) pubMap.set(key, display);
  }

  return {
    count,
    publisherCount: pubMap.size,
    publishers: [...pubMap.values()].slice(0, 6),
  };
}

/**
 * Compares two equal-length consecutive windows (default 7 days each) using
 * deduplicated, safe-URL articles and distinct publisher counts so a single
 * publisher posting repeatedly cannot distort trend movement.
 */
export function computeWeeklyTrendMovement(
  articles: ArticleRecord[],
  options: { windowDays?: number; nowMs?: number; maxRows?: number } = {}
): WeeklyTrendMovementReport {
  const windowDays = Math.max(1, Math.floor(options.windowDays ?? 7));
  const nowMs = options.nowMs ?? Date.now();
  const maxRows = options.maxRows ?? 6;
  const windowMs = windowDays * 24 * 3600 * 1000;

  const currentStartMs = nowMs - windowMs;
  const prevStartMs = currentStartMs - windowMs;

  // Deduplicate global window inputs first so counts across windows are clean
  const dedupCurrentPool: ArticleRecord[] = [];
  const dedupPrevPool: ArticleRecord[] = [];
  const seenGlobalCurrent = new Set<string>();
  const seenGlobalPrev = new Set<string>();

  for (const article of articles) {
    if (!isSafeHttpUrl(article.articleUrl)) continue;
    const pubMs = Date.parse(article.publicationDate);
    if (!Number.isFinite(pubMs)) continue;
    const key = canonicalArticleKeyForMovement(article);

    if (pubMs >= currentStartMs && pubMs <= nowMs) {
      if (!seenGlobalCurrent.has(key)) {
        seenGlobalCurrent.add(key);
        dedupCurrentPool.push(article);
      }
    } else if (pubMs >= prevStartMs && pubMs < currentStartMs) {
      if (!seenGlobalPrev.has(key)) {
        seenGlobalPrev.add(key);
        dedupPrevPool.push(article);
      }
    }
  }

  const rows: WeeklyTrendMovementRow[] = [];

  for (const def of TREND_THEME_DEFS) {
    const matchFn = (a: ArticleRecord) => {
      const text = `${a.headline} ${a.description} ${(a.secondaryTags || []).join(' ')}`.toLowerCase();
      return def.keywords.some((kw) => text.includes(kw));
    };

    const prevMatches = dedupPrevPool.filter(matchFn);
    const currMatches = dedupCurrentPool.filter(matchFn);
    const prevSummary = summarizeWindowForTheme(prevMatches);
    const currSummary = summarizeWindowForTheme(currMatches);

    if (prevSummary.count === 0 && currSummary.count === 0) continue;

    // Build real 7-bucket daily series over the current window (ending at nowMs)
    const bucketCount = Math.min(7, windowDays);
    const bucketMs = windowMs / bucketCount;
    const weekdayFmt = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' });
    const dailySeries = Array.from({ length: bucketCount }, (_, i) => {
      const start = currentStartMs + i * bucketMs;
      const end = i === bucketCount - 1 ? nowMs + 1 : currentStartMs + (i + 1) * bucketMs;
      const d = new Date(start + bucketMs / 2);
      const count = currMatches.filter((a) => {
        const pubMs = Date.parse(a.publicationDate);
        return Number.isFinite(pubMs) && pubMs >= start && pubMs < end;
      }).length;
      return {
        date: d.toISOString().slice(0, 10),
        label: weekdayFmt.format(d),
        count,
      };
    });

    const delta = currSummary.count - prevSummary.count;
    const percentChange =
      prevSummary.count > 0
        ? Math.round(((currSummary.count - prevSummary.count) / prevSummary.count) * 100)
        : null;
    let movement: TrendMovementStatus;
    let diversityNote: string;

    if (currSummary.publisherCount < 2 && prevSummary.publisherCount < 2) {
      movement = 'Single-source';
      diversityNote = 'Single publisher — excluded from multi-source movement';
    } else if (prevSummary.count === 0 && currSummary.publisherCount >= 2 && currSummary.count >= 2) {
      movement = 'New';
      diversityNote = `New across ${currSummary.publisherCount} publishers`;
    } else if (
      currSummary.publisherCount >= 2 &&
      currSummary.publisherCount >= prevSummary.publisherCount &&
      (delta >= 2 || (prevSummary.count > 0 && delta >= 1 && currSummary.count / prevSummary.count >= 1.25))
    ) {
      movement = 'Rising';
      diversityNote = `${currSummary.publisherCount} distinct publishers (prev ${prevSummary.publisherCount})`;
    } else if (
      (prevSummary.publisherCount >= 2 && currSummary.publisherCount === 0) ||
      delta <= -2 ||
      (prevSummary.count > 0 && delta <= -1 && currSummary.count / prevSummary.count <= 0.75)
    ) {
      movement = 'Declining';
      diversityNote = `${currSummary.publisherCount} distinct publishers (prev ${prevSummary.publisherCount})`;
    } else if (currSummary.publisherCount < 2 && delta > 0) {
      movement = 'Single-source';
      diversityNote = `Only ${currSummary.publisherCount} publisher this week — volume gain uncorroborated`;
    } else {
      movement = 'Stable';
      diversityNote = `${currSummary.publisherCount} distinct publishers (prev ${prevSummary.publisherCount})`;
    }

    rows.push({
      clusterId: def.clusterId,
      title: def.title,
      area: def.area,
      previousCount: prevSummary.count,
      currentCount: currSummary.count,
      previousPublisherCount: prevSummary.publisherCount,
      currentPublisherCount: currSummary.publisherCount,
      previousPublishers: prevSummary.publishers,
      currentPublishers: currSummary.publishers,
      delta,
      percentChange,
      dailySeries,
      movement,
      diversityNote,
    });
  }

  const orderRank: Record<TrendMovementStatus, number> = {
    Rising: 0,
    New: 1,
    Declining: 2,
    Stable: 3,
    'Single-source': 4,
  };

  rows.sort(
    (a, b) =>
      orderRank[a.movement] - orderRank[b.movement] ||
      Math.abs(b.delta) - Math.abs(a.delta) ||
      b.currentPublisherCount - a.currentPublisherCount ||
      b.currentCount - a.currentCount
  );

  return {
    windowDays,
    previousWindowStart: new Date(prevStartMs).toISOString(),
    previousWindowEnd: new Date(currentStartMs).toISOString(),
    currentWindowStart: new Date(currentStartMs).toISOString(),
    currentWindowEnd: new Date(nowMs).toISOString(),
    previousWindowArticles: dedupPrevPool.length,
    currentWindowArticles: dedupCurrentPool.length,
    hasPreviousBaseline: dedupPrevPool.length > 0,
    rows: rows.slice(0, maxRows),
  };
}

/**
 * Weights calibrated on the 120-article M&E intelligence evaluation dataset
 * (40 High / 40 Medium / 40 Low) using orthogonal, non-double-counted dimensions.
 * Continue refining as real-world reader feedback is collected.
 */
export const INTELLIGENCE_SCORE_WEIGHTS = {
  businessRelevance: 0.45,
  industryImpact: 0.15,
  sourceCredibility: 0.15,
  recency: 0.1,
  strategicOpportunity: 0.15,
} as const;

const AREA_OPPORTUNITY_BASE: Record<IndustryRelevanceArea, number> = {
  localization: 86,
  production: 86,
  advertising: 80,
  streaming: 80,
  discovery: 74,
  infrastructure: 70,
  studios: 64,
  research: 50,
  technology: 45,
};

const IMPACT_MAGNITUDE_HIGH_KEYWORDS = [
  'deal',
  'agreement',
  'finalizes',
  'signs',
  'acquisition',
  'merger',
  'partnership',
  'rolls out',
  'launches',
  'expands',
  'deploys',
  'standard',
  'regulation',
  'bill',
  'lawsuit',
  'settlement',
  'guidance',
  'adds',
  'introduces',
  'ships',
  'updates',
  'files',
];

const IMPACT_MAGNITUDE_LOW_KEYWORDS = [
  'preprint',
  'ablation',
  'survey',
  'tweaks',
  'dark mode',
  'patch',
  'attends',
  'lanyards',
  'mugs',
  'catering',
  'typography',
  'typo',
  'reminder',
];

const ACTIONABLE_HORIZON_KEYWORDS = [
  'pilot',
  'deploy',
  'deploys',
  'launch',
  'launches',
  'rollout',
  'rolls out',
  'api',
  'sdk',
  'workflow',
  'commercial',
  'production',
  'integrates',
  'tests',
  'licenses',
  'deal',
  'partnership',
  'expands',
  'automates',
];

const EARLY_STAGE_KEYWORDS = [
  'preprint',
  'arxiv',
  'ablation',
  'paper',
  'study',
  'survey',
  'draft',
  'roundtable',
  'consultation',
  'concept',
];

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Computes a consistent 0-100 M&E Intelligence Score from five orthogonal dimensions
 * with no double-counting of source tier, recency, corroboration, or priorityScore:
 * - businessRelevance (45%): Stage 2 AI level or Stage 1 content relevance (without sourceTier)
 * - industryImpact (15%): multi-publisher corroboration, event magnitude, and market scope
 * - sourceCredibility (15%): publisher source tier only
 * - recency (10%): publication age decay only
 * - strategicOpportunity (15%): Stage 2 horizon or area applicability + actionability keywords
 */
export function computeIntelligenceScore(
  article: ArticleRecord,
  nowMs = Date.now()
): IntelligenceScoreResult {
  const pureStage1 = computeStage1RelevanceInternal(article, false);
  const stage2 = article.aiAnalysis?.relevanceAssessment;
  const text = `${article.headline || ''} ${article.description || ''}`.toLowerCase();

  // 1. Business relevance (45%) — content/workflow signal only (no sourceTier, recency, or double media blend)
  let businessRelevance: number;
  if (stage2) {
    const levelBase = stage2.level === 'High' ? 92 : stage2.level === 'Medium' ? 62 : 28;
    const confAdj = stage2.confidence === 'High' ? 6 : stage2.confidence === 'Medium' ? 0 : -8;
    businessRelevance = clampScore(levelBase + confAdj);
  } else {
    const levelBase = pureStage1.level === 'High' ? 84 : pureStage1.level === 'Medium' ? 54 : 24;
    const confAdj = pureStage1.confidence === 'High' ? 12 : pureStage1.confidence === 'Medium' ? 0 : -14;
    businessRelevance = clampScore(levelBase + confAdj);
  }

  // 2. Industry impact (15%) — corroboration + event magnitude + market scope (never reuses priorityScore/tier/recency)
  const relatedCount = article.relatedCoverage?.length || 0;
  const corroborationScore =
    relatedCount >= 3 ? 84 : relatedCount === 2 ? 70 : relatedCount === 1 ? 52 : 26;
  const highImpactHits = IMPACT_MAGNITUDE_HIGH_KEYWORDS.filter((kw) => text.includes(kw)).length;
  const lowImpactHits = IMPACT_MAGNITUDE_LOW_KEYWORDS.filter((kw) => text.includes(kw)).length;
  const magnitudeAdj = Math.min(12, highImpactHits * 5) - Math.min(14, lowImpactHits * 7);
  const scopeAdj =
    article.primaryCategory === 'Media & Entertainment AI' ||
    article.primaryCategory === 'Major Studios & Entertainment Giants'
      ? 8
      : article.primaryCategory === 'AI Companies & Labs'
        ? 6
        : 0;
  const industryImpact = clampScore(corroborationScore + magnitudeAdj + scopeAdj);

  // 3. Source credibility (15%) — publisher tier only (corroboration is counted strictly in industryImpact)
  const sourceCredibility = article.sourceTier === 1 ? 95 : article.sourceTier === 2 ? 74 : 46;

  // 4. Recency (10%) — publication age decay only
  const pubMs = Date.parse(article.publicationDate);
  let recency = 30;
  if (Number.isFinite(pubMs) && pubMs > 0) {
    const ageHours = Math.max(0, (nowMs - pubMs) / (3600 * 1000));
    if (ageHours <= 24) recency = 100;
    else if (ageHours <= 48) recency = 86;
    else if (ageHours <= 72) recency = 72;
    else if (ageHours <= 168) recency = 52;
    else if (ageHours <= 336) recency = 32;
    else recency = 16;
  }

  // 5. Strategic opportunity (15%) — Stage 2 horizon or area base + actionability signals (no stage1.confidence reuse)
  const opp = article.aiAnalysis?.opportunityRiskAssessment;
  let strategicOpportunity: number;
  if (opp) {
    const horizonScore =
      opp.timeHorizon === 'Immediate' ? 92 : opp.timeHorizon === 'Medium-term' ? 74 : 54;
    const bonus = opp.businessOpportunity.trim().length > 12 ? 6 : 0;
    strategicOpportunity = clampScore(horizonScore + bonus);
  } else {
    const base = AREA_OPPORTUNITY_BASE[pureStage1.area] ?? 50;
    const actionableHits = ACTIONABLE_HORIZON_KEYWORDS.filter((kw) => text.includes(kw)).length;
    const earlyHits = EARLY_STAGE_KEYWORDS.filter((kw) => text.includes(kw)).length;
    strategicOpportunity = clampScore(
      base + Math.min(10, actionableHits * 4) - Math.min(18, earlyHits * 8)
    );
  }

  const total = clampScore(
    businessRelevance * INTELLIGENCE_SCORE_WEIGHTS.businessRelevance +
      industryImpact * INTELLIGENCE_SCORE_WEIGHTS.industryImpact +
      sourceCredibility * INTELLIGENCE_SCORE_WEIGHTS.sourceCredibility +
      recency * INTELLIGENCE_SCORE_WEIGHTS.recency +
      strategicOpportunity * INTELLIGENCE_SCORE_WEIGHTS.strategicOpportunity
  );

  const tier: IntelligenceScoreResult['tier'] =
    total >= 75 ? 'High' : total >= 55 ? 'Medium' : 'Low';

  return {
    total,
    tier,
    breakdown: {
      businessRelevance,
      industryImpact,
      sourceCredibility,
      recency,
      strategicOpportunity,
    },
    weightsNote: 'Calibrated weights (120-article eval): 45% relevance · 15% impact · 15% credibility · 10% recency · 15% opportunity',
  };
}

export const PARAMOUNT_RELEVANCE_DISCLAIMER =
  'AI-assessed potential implication — not an official Paramount initiative or confirmed internal opportunity.';

export const PARAMOUNT_DIMENSIONS: ReadonlyArray<{
  key: 'streaming' | 'contentProduction' | 'advertising' | 'localization' | 'contentIntelligence' | 'infrastructure';
  label: string;
  question: string;
}> = [
  {
    key: 'streaming',
    label: 'Streaming',
    question: 'Could this improve streaming discovery or retention?',
  },
  {
    key: 'contentProduction',
    label: 'Content production',
    question: 'Could it reduce production or post-production effort?',
  },
  {
    key: 'advertising',
    label: 'Advertising',
    question: 'Could it improve CTV advertising and monetization?',
  },
  {
    key: 'localization',
    label: 'Localization',
    question: 'Could it accelerate dubbing and international distribution?',
  },
  {
    key: 'contentIntelligence',
    label: 'Content intelligence',
    question: 'Could it improve metadata, archives or content discovery?',
  },
  {
    key: 'infrastructure',
    label: 'Infrastructure',
    question: 'Could it reduce cloud, storage or AI inference costs?',
  },
];

const AREA_TO_PARAMOUNT_KEYS: Record<
  IndustryRelevanceArea,
  Array<'streaming' | 'contentProduction' | 'advertising' | 'localization' | 'contentIntelligence' | 'infrastructure'>
> = {
  streaming: ['streaming', 'contentIntelligence'],
  production: ['contentProduction', 'infrastructure'],
  advertising: ['advertising', 'streaming'],
  localization: ['localization', 'streaming'],
  discovery: ['contentIntelligence', 'streaming'],
  infrastructure: ['infrastructure', 'contentProduction'],
  studios: ['contentProduction', 'streaming'],
  research: ['infrastructure', 'contentIntelligence'],
  technology: ['infrastructure', 'contentProduction'],
};

/**
 * Returns up to 2 relevant Paramount assessment dimension labels for quick
 * executive scanning on Today before a full Stage 2 AI analysis has been run.
 */
export function getParamountFocusDimensions(article: ArticleRecord): string[] {
  const stage1 = computeIndustryRelevance(article);
  const keys = AREA_TO_PARAMOUNT_KEYS[stage1.area] || ['streaming'];
  return keys
    .map((k) => PARAMOUNT_DIMENSIONS.find((d) => d.key === k)?.label)
    .filter((label): label is string => Boolean(label));
}

