import { MEDIA_SUBCATEGORIES, SECONDARY_TAGS } from './config.ts';
import type {
  ArticleRecord,
  CategoryRuleConfig,
  DiscussionTopic,
  PrimaryCategory,
  PriorityLevel,
  SourceRecord,
} from '../shared/types.ts';
import type { RawFeedItem } from './feedEngine.ts';

const SHORT_AI_ACRONYM_REGEX = /\b(ai|llm|llms|rag|mcp|vfx|genai|agi|ml)\b/i;

const STUDIO_ENTERTAINMENT_KEYWORDS = [
  'paramount', 'skydance', 'warner bros', 'wbd', 'hbo', 'disney', 'netflix',
  'nbcuniversal', 'peacock', 'sony pictures', 'lionsgate', 'amazon mgm',
];

const GENERAL_AI_KEYWORDS = [
  'artificial intelligence', 'machine learning', 'deep learning', 'large language model',
  'generative', 'neural', 'openai', 'anthropic', 'claude', 'gemini', 'deepmind',
  'llama', 'nvidia', 'hugging face', 'transformer', 'diffusion', 'agentic',
  'computer vision', 'speech synthesis', 'dubbing', 'voice cloning', 'deepfake',
  'digital likeness', 'virtual production', 'sora', 'veo', 'runway', 'elevenlabs',
  'robotics', 'multimodal', 'personalization', 'algorithm', 'recommendation',
  'automation', 'chatbot', 'copilot', 'foundation model', 'open-weight', 'arxiv',
  'confluence', 'atlassian', 'rovo',
];

const MEDIA_ENTERTAINMENT_STRONG_KEYWORDS = [
  'film', 'cinema', 'movie', 'television', 'tv series', 'streaming', 'ott',
  'netflix', 'disney', 'hollywood', 'variety', 'deadline', 'ibc', 'broadcast',
  'dubbing', 'localization', 'subtitle', 'subtitling', 'gracenote', 'vfx',
  'animation', 'video generation', 'text-to-video', 'generative video', 'sora',
  'veo', 'runway', 'virtual production', 'virtual actor', 'digital likeness',
  'sag-aftra', 'sports broadcasting', 'content discovery', 'metadata extraction',
  'scene detection', 'video understanding', 'ad insertion', 'media supply chain',
  'paramount', 'warner bros', 'skydance',
];

const HIGH_NOVELTY_KEYWORDS = [
  'release', 'launch', 'announce', 'open-weight', 'open source', 'benchmark',
  'state-of-the-art', 'sota', 'architecture', 'agentic', 'multimodal', 'reasoning',
  'text-to-video', 'sdk', 'framework', 'acquisition', 'partnership', 'regulation',
  'merger', 'buyout', 'licensing',
];

export function isAiRelevantForBroadFeed(item: RawFeedItem, source: SourceRecord): boolean {
  // Always accept Tier 1 AI labs, arXiv, dedicated AI verticals, and dedicated Major Studios sources (Group F)
  if (
    source.sourceGroup === 'A' ||
    source.sourceGroup === 'B' ||
    source.sourceGroup === 'F' ||
    source.sourceId === 'SRC-C01' ||
    source.sourceId === 'SRC-C02' ||
    source.sourceId === 'SRC-C03' ||
    source.sourceId === 'SRC-E04' ||
    source.sourceId === 'SRC-E05'
  ) {
    return true;
  }

  // Broad trade feeds (Variety, THR, Deadline, MIT Tech Review, Product Hunt) must genuinely mention AI/ML/Media-AI concepts
  const haystack = ` ${item.title.toLowerCase()} ${item.description.toLowerCase()} `;
  if (SHORT_AI_ACRONYM_REGEX.test(haystack)) {
    return true;
  }
  return GENERAL_AI_KEYWORDS.some((kw) => haystack.includes(kw));
}

export function classifyAndScoreArticle(
  item: RawFeedItem,
  source: SourceRecord,
  rules: CategoryRuleConfig[],
  articleId: string,
  collectedAtIso: string
): ArticleRecord {
  const haystack = `${item.title} ${item.description}`.toLowerCase();

  // 1. Secondary tags
  const secondaryTags: string[] = [];
  for (const tagRule of SECONDARY_TAGS) {
    if (tagRule.keywords.some((kw) => haystack.includes(kw))) {
      secondaryTags.push(tagRule.tag);
    }
  }
  if (item.arxivCategories && item.arxivCategories.length > 0) {
    for (const cat of item.arxivCategories.slice(0, 3)) {
      if (!secondaryTags.includes(cat)) secondaryTags.push(cat);
    }
  }

  // 2. Media & Entertainment D1-D8 matching
  const mediaSubcategories: string[] = [];
  let mediaHits = 0;
  for (const sub of MEDIA_SUBCATEGORIES) {
    const matches = sub.keywords.filter((kw) => haystack.includes(kw));
    if (matches.length > 0) {
      mediaSubcategories.push(`${sub.code}. ${sub.name}`);
      mediaHits += matches.length;
    }
  }
  const strongMediaHits = MEDIA_ENTERTAINMENT_STRONG_KEYWORDS.filter((kw) =>
    haystack.includes(kw)
  ).length;

  const studioHits = STUDIO_ENTERTAINMENT_KEYWORDS.filter((kw) => haystack.includes(kw)).length;

  let mediaRelevanceScore = Math.min(
    100,
    ((source.sourceGroup === 'D' || source.sourceGroup === 'F') && source.sourceId !== 'SRC-D04' ? 35 : 0) +
      mediaSubcategories.length * 16 +
      strongMediaHits * 9 +
      studioHits * 8 +
      (haystack.includes('video') || haystack.includes('audio') ? 8 : 0)
  );
  if ((source.sourceGroup === 'D' || source.sourceGroup === 'F') && source.sourceId !== 'SRC-D04' && mediaRelevanceScore < 45) {
    mediaRelevanceScore = 45;
  }

  // 3. Primary Category classification (transparent rule scoring)
  const categoryScores = new Map<PrimaryCategory, number>();
  for (const rule of rules) {
    const baseCategory =
      source.sourceId === 'SRC-D04' && mediaHits === 0 && strongMediaHits === 0
        ? 'AI Companies & Labs'
        : source.category;
    let score = rule.category === baseCategory ? 22 : 0;
    for (const kw of rule.keywords) {
      if (haystack.includes(kw.toLowerCase())) {
        score += 8;
      }
    }
    if (rule.category === 'Media & Entertainment AI' && mediaRelevanceScore >= 52 && studioHits === 0) {
      score += 18;
    }
    if (rule.category === 'Major Studios & Entertainment Giants' && studioHits > 0) {
      score += 20 + studioHits * 6;
    }
    categoryScores.set(rule.category, score * rule.priorityWeight);
  }

  let primaryCategory: PrimaryCategory = source.category;
  let bestCatScore = -1;
  for (const [cat, val] of categoryScores.entries()) {
    if (val > bestCatScore) {
      bestCatScore = val;
      primaryCategory = cat;
    }
  }

  // Keep arXiv & academic feeds in AI Research & Academia and dedicated Studio feeds in Group F
  if (source.sourceGroup === 'B') {
    primaryCategory = 'AI Research & Academia';
  } else if (source.sourceGroup === 'F') {
    primaryCategory = 'Major Studios & Entertainment Giants';
  }

  // 4. Relevance & Priority Scoring (transparent factors)
  const scoreReasons: string[] = [];
  let priorityScore = 0;

  // Source credibility (Tier 1 = 32, Tier 2 = 22, Tier 3 = 14)
  if (source.sourceTier === 1) {
    priorityScore += 32;
    scoreReasons.push('Tier 1 primary/official source (+32)');
  } else if (source.sourceTier === 2) {
    priorityScore += 22;
    scoreReasons.push('Tier 2 industry journalism (+22)');
  } else {
    priorityScore += 14;
    scoreReasons.push('Tier 3 ecosystem/directory (+14)');
  }

  // Recency
  const ageHours = Math.max(0, (Date.now() - Date.parse(item.publicationDate)) / 3600000);
  if (ageHours <= 12) {
    priorityScore += 24;
    scoreReasons.push('Published within 12h (+24)');
  } else if (ageHours <= 24) {
    priorityScore += 18;
    scoreReasons.push('Published within 24h (+18)');
  } else if (ageHours <= 48) {
    priorityScore += 10;
    scoreReasons.push('Published within 48h (+10)');
  } else {
    priorityScore += 4;
    scoreReasons.push('Older archive item (+4)');
  }

  // Technical novelty / industry significance
  const noveltyMatches = HIGH_NOVELTY_KEYWORDS.filter((kw) => haystack.includes(kw)).length;
  if (noveltyMatches > 0) {
    const pts = Math.min(20, noveltyMatches * 5);
    priorityScore += pts;
    scoreReasons.push(`Technical/industry signal keywords (${noveltyMatches}, +${pts})`);
  }

  // Media & Entertainment relevance boost
  if (mediaRelevanceScore >= 50) {
    const mediaPts = Math.min(24, Math.round(mediaRelevanceScore / 4));
    priorityScore += mediaPts;
    scoreReasons.push(`Media & Entertainment domain relevance (${mediaRelevanceScore}/100, +${mediaPts})`);
  } else if (mediaHits > 0) {
    priorityScore += 8;
    scoreReasons.push('Adjacent media tech signal (+8)');
  }

  // Enterprise / research applicability
  if (
    secondaryTags.includes('Enterprise AI') ||
    secondaryTags.includes('Agentic AI') ||
    secondaryTags.includes('RAG') ||
    secondaryTags.includes('MCP')
  ) {
    priorityScore += 8;
    scoreReasons.push('High engineering/enterprise applicability (+8)');
  }

  const priority: PriorityLevel =
    priorityScore >= 70 ? 'HIGH PRIORITY' : priorityScore >= 48 ? 'MEDIUM PRIORITY' : 'LOW PRIORITY';

  return {
    articleId,
    dateCollected: collectedAtIso,
    publicationDate: item.publicationDate,
    publicationDateEstimated: item.publicationDateEstimated,
    primaryCategory,
    secondaryTags: secondaryTags.slice(0, 6),
    mediaSubcategories,
    headline: item.title,
    publisher: item.publisher,
    sourceId: source.sourceId,
    sourceGroup: source.sourceGroup,
    sourceTier: source.sourceTier,
    region: source.region,
    description: item.description,
    articleUrl: item.link,
    priority,
    priorityScore,
    scoreReasons,
    mediaRelevanceScore,
    duplicateGroupId: `DG-${articleId}`,
    relatedCoverage: [],
  };
}

export function generateDiscussionTopics(articles: ArticleRecord[], limit = 4): DiscussionTopic[] {
  const candidates = [...articles]
    .sort((a, b) => b.mediaRelevanceScore * 0.6 + b.priorityScore * 0.4 - (a.mediaRelevanceScore * 0.6 + a.priorityScore * 0.4))
    .slice(0, limit);

  return candidates.map((article) => {
    const questions: string[] = [];
    if (article.primaryCategory === 'Major Studios & Entertainment Giants') {
      questions.push(
        `How does this studio shift across Paramount, Warner Bros., Skydance, Disney, or streaming peers impact media tech roadmaps and platform engineering priorities?`
      );
      questions.push(
        `What opportunities exist for AI-assisted content operations, OTT distribution, or metadata supply chains around this announcement?`
      );
    } else if (article.mediaRelevanceScore >= 45 || article.primaryCategory === 'Media & Entertainment AI') {
      questions.push(
        `How could this development support Media & Entertainment workflows such as content discovery, localization, or OTT personalization?`
      );
      questions.push(
        `What latency, licensing, or quality guardrails would an engineering team need before piloting this in production media pipelines?`
      );
    } else if (article.primaryCategory === 'AI Research & Academia') {
      questions.push(
        `What concrete problem does this research method address, and how does it compare with current production baselines?`
      );
      questions.push(
        `Note that this is an academic preprint/research disclosure — what validation would a small proof-of-concept need before enterprise adoption?`
      );
    } else if (article.primaryCategory === 'AI Products & Developer Tools') {
      questions.push(
        `Where could this developer tool or framework simplify our current engineering architecture or internal AI tooling?`
      );
      questions.push(
        `What security, license, or integration constraints should be evaluated in a 1-week technical spike?`
      );
    } else {
      questions.push(
        `How could this technology or industry shift be applied within enterprise engineering systems?`
      );
      questions.push(
        `What are the practical trade-offs, operational costs, and vendor lock-in risks to watch?`
      );
    }

    return {
      headline: article.headline,
      publisher: article.publisher,
      articleUrl: article.articleUrl,
      category: article.primaryCategory,
      questions,
    };
  });
}
