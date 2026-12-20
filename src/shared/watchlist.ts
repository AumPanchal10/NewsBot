import { computeIntelligenceScore } from './industryRelevance.ts';
import type {
  ArticleRecord,
  TechnologyWatchlistTopic,
  TechnologyWatchlistTopicId,
  WatchlistMatchGroup,
} from './types.ts';

export const TECHNOLOGY_WATCHLIST_TOPICS: readonly TechnologyWatchlistTopic[] = [
  {
    id: 'generative-video',
    label: 'Generative video',
    description: 'Text-to-video, image-to-video, editing models, and storyboard synthesis for film and TV.',
    keywords: [
      'video generation',
      'generative video',
      'text-to-video',
      'image-to-video',
      'sora',
      'veo',
      'runway',
      'frame synthesis',
    ],
  },
  {
    id: 'ai-dubbing-localization',
    label: 'AI dubbing and localization',
    description: 'Automated dubbing, lip-sync, subtitling, voice translation, and multilingual QC workflows.',
    keywords: [
      'dubbing',
      'lip-sync',
      'lip sync',
      'localization',
      'subtitle',
      'subtitling',
      'audio translation',
      'voice translation',
      'voice cloning',
      'multilingual',
    ],
  },
  {
    id: 'virtual-production',
    label: 'Virtual production',
    description: 'LED volume stages, real-time VFX compositing, pre-visualization, and AI-assisted post-production.',
    keywords: [
      'virtual production',
      'pre-visualization',
      'pre-vis',
      'led wall',
      'vfx',
      'visual effects',
      'post-production',
      'rotoscoping',
      'in-between animation',
    ],
  },
  {
    id: 'ai-content-discovery',
    label: 'AI-powered content discovery',
    description: 'Catalog metadata enrichment, scene detection, personalized recommendations, and archive search.',
    keywords: [
      'content discovery',
      'recommendation',
      'personalization',
      'metadata',
      'scene detection',
      'content tagging',
      'catalog search',
      'archive search',
      'gracenote',
    ],
  },
  {
    id: 'ctv-advertising',
    label: 'CTV advertising technology',
    description: 'Dynamic ad insertion, contextual targeting, shoppable formats, and streaming ad measurement.',
    keywords: [
      'ctv',
      'connected tv',
      'ad tech',
      'adtech',
      'ad-supported',
      'dynamic ad',
      'programmatic',
      'shoppable',
      'avod',
      'ad insertion',
      'ad personalization',
    ],
  },
  {
    id: 'ai-agents-production',
    label: 'AI agents for production workflows',
    description: 'Autonomous workflow orchestration, dailies automation, media supply chain QC, and editing agents.',
    keywords: [
      'agent',
      'agentic',
      'media supply chain',
      'workflow automation',
      'rough-cut',
      'dailies',
      'automated qc',
      'mcp',
      'orchestration',
    ],
  },
  {
    id: 'cloud-rendering-infra',
    label: 'Cloud and rendering infrastructure',
    description: 'AI inference clusters, GPU economics, neural video encoding, transcoding, and broadcast cloud compute.',
    keywords: [
      'rendering',
      'transcoding',
      'encoding',
      'blackwell',
      'tpu',
      'gpu cluster',
      'inference',
      'neural compression',
      'cuda',
      'data center',
    ],
  },
] as const;

const VALID_TOPIC_IDS = new Set<string>(TECHNOLOGY_WATCHLIST_TOPICS.map((t) => t.id));
const TOPIC_BY_ID = new Map<TechnologyWatchlistTopicId, TechnologyWatchlistTopic>(
  TECHNOLOGY_WATCHLIST_TOPICS.map((t) => [t.id, t])
);

export function sanitizeWatchedTopicIds(input: unknown): TechnologyWatchlistTopicId[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<TechnologyWatchlistTopicId>();
  const out: TechnologyWatchlistTopicId[] = [];
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (VALID_TOPIC_IDS.has(trimmed)) {
      const id = trimmed as TechnologyWatchlistTopicId;
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

export function resolveWatchedTopics(
  watchedTopicIds?: string[]
): TechnologyWatchlistTopic[] {
  return sanitizeWatchedTopicIds(watchedTopicIds)
    .map((id) => TOPIC_BY_ID.get(id))
    .filter((t): t is TechnologyWatchlistTopic => Boolean(t));
}

export function matchArticleToWatchlist(
  article: Pick<ArticleRecord, 'headline' | 'description' | 'secondaryTags' | 'mediaSubcategories'>,
  watchedTopicIds?: string[]
): TechnologyWatchlistTopic[] {
  const topics = watchedTopicIds
    ? resolveWatchedTopics(watchedTopicIds)
    : [...TECHNOLOGY_WATCHLIST_TOPICS];
  if (topics.length === 0) return [];

  const haystack = [
    article.headline || '',
    article.description || '',
    ...(article.secondaryTags || []),
    ...(article.mediaSubcategories || []),
  ]
    .join(' ')
    .toLowerCase();

  return topics.filter((topic) =>
    topic.keywords.some((kw) => haystack.includes(kw))
  );
}

export function groupWatchlistMatches(
  articles: ArticleRecord[],
  watchedTopicIds?: string[],
  options: { maxPerTopic?: number; nowMs?: number } = {}
): WatchlistMatchGroup[] {
  const maxPerTopic = options.maxPerTopic ?? 4;
  const nowMs = options.nowMs ?? Date.now();
  const topics = resolveWatchedTopics(watchedTopicIds);
  if (topics.length === 0) return [];

  const groups: WatchlistMatchGroup[] = [];
  for (const topic of topics) {
    const matched = articles
      .filter((article) => {
        const haystack = [
          article.headline || '',
          article.description || '',
          ...(article.secondaryTags || []),
          ...(article.mediaSubcategories || []),
        ]
          .join(' ')
          .toLowerCase();
        return topic.keywords.some((kw) => haystack.includes(kw));
      })
      .sort(
        (a, b) =>
          computeIntelligenceScore(b, nowMs).total -
            computeIntelligenceScore(a, nowMs).total ||
          (Date.parse(b.publicationDate) || 0) - (Date.parse(a.publicationDate) || 0)
      );

    if (matched.length > 0) {
      groups.push({
        topic,
        articles: matched.slice(0, maxPerTopic),
      });
    }
  }

  return groups;
}
