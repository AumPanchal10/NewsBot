import type {
  ArticleRecord,
  IndustryRelevanceArea,
  IndustryRelevanceInfo,
  RelevanceConfidence,
  RuleBasedTrendCluster,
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
export function computeIndustryRelevance(
  article: Pick<
    ArticleRecord,
    'headline' | 'description' | 'primaryCategory' | 'secondaryTags' | 'mediaRelevanceScore'
  > & { sourceTier?: ArticleRecord['sourceTier'] }
): IndustryRelevanceInfo {
  const headlineLower = (article.headline || '').toLowerCase();
  const descLower = (article.description || '').toLowerCase();
  const tagsLower = (article.secondaryTags || []).join(' ').toLowerCase();
  const haystack = `${headlineLower} ${descLower} ${tagsLower}`;

  const tierBonus = article.sourceTier === 1 ? 10 : article.sourceTier === 3 ? -4 : 3;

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
    keywords: ['dubbing', 'lip-sync', 'lip sync', 'localization', 'subtitle', 'subtitling', 'voice cloning', 'audio translation'],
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

/**
 * Deterministic Stage 1 trend grouping across distinct publishers so users
 * immediately see emerging multi-source coverage at zero AI cost.
 */
export function detectRuleBasedTrends(
  articles: ArticleRecord[],
  options: { minArticles?: number; maxClusters?: number; maxPerCluster?: number } = {}
): RuleBasedTrendCluster[] {
  const minArticles = options.minArticles ?? 2;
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

    const publishers = [...new Set(unique.map((a) => a.publisher).filter(Boolean))];
    if (unique.length < minArticles) continue;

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
    });
  }

  return clusters
    .sort((a, b) => b.publisherCount - a.publisherCount || b.articleCount - a.articleCount)
    .slice(0, maxClusters);
}
