import type { ArticleRecord, IndustryRelevanceInfo } from './types.ts';

const RELEVANCE_RULES: Array<{
  area: IndustryRelevanceInfo['area'];
  keywords: string[];
  level: IndustryRelevanceInfo['level'];
  note: string;
}> = [
  {
    area: 'localization',
    keywords: ['dubbing', 'lip-sync', 'lip sync', 'localization', 'subtitle', 'subtitling', 'voice cloning', 'audio translation', 'multilingual'],
    level: 'High',
    note: 'Potential impact on global studio localization, automated dubbing, and multi-language streaming workflows.',
  },
  {
    area: 'production',
    keywords: ['video generation', 'text-to-video', 'image-to-video', 'generative video', 'vfx', 'visual effects', 'filmmaking', 'post-production', 'virtual production', 'animation', 'sora', 'veo', 'runway'],
    level: 'High',
    note: 'Potential relevance to film/TV pre-visualization, VFX acceleration, and studio content production pipelines.',
  },
  {
    area: 'streaming',
    keywords: ['streaming', 'ott', 'connected tv', 'ctv', 'svod', 'avod', 'fast channel', 'netflix', 'disney+', 'prime video', 'paramount+', 'peacock', 'max '],
    level: 'High',
    note: 'Potential relevance to direct-to-consumer streaming economics, retention, and viewing experience.',
  },
  {
    area: 'discovery',
    keywords: ['recommendation', 'personalization', 'content discovery', 'metadata', 'gracenote', 'scene detection', 'content tagging', 'catalog search'],
    level: 'High',
    note: 'Potential relevance to catalog metadata enrichment, search relevance, and personalized next-watch discovery.',
  },
  {
    area: 'advertising',
    keywords: ['ad tech', 'ad-supported', 'dynamic ad', 'commercial creative', 'shoppable', 'advertising', 'media analytics', 'ratings', 'viewership'],
    level: 'Medium',
    note: 'Potential relevance to ad-supported streaming monetization, targeting, and campaign measurement.',
  },
  {
    area: 'infrastructure',
    keywords: ['broadcast', 'transcoding', 'media supply chain', 'media asset management', 'gpu', 'inference', 'data center', 'blackwell', 'tpu', 'cuda', 'cluster'],
    level: 'Medium',
    note: 'Potential relevance to media encoding, AI serving cost efficiency, and scalable platform infrastructure.',
  },
  {
    area: 'studios',
    keywords: ['paramount', 'skydance', 'warner bros', 'wbd', 'disney', 'nbcuniversal', 'sony pictures', 'lionsgate', 'sag-aftra', 'copyright', 'likeness'],
    level: 'High',
    note: 'Studio ecosystem and rights landscape development relevant to major entertainment operators (only reflects claims confirmed by the source).',
  },
  {
    area: 'research',
    keywords: ['arxiv', 'paper', 'preprint', 'benchmark', 'ablation', 'dataset', 'neural architecture', 'foundation model', 'llm', 'reasoning model'],
    level: 'Medium',
    note: 'Foundational research progress that may shape future media, search, and enterprise AI capabilities.',
  },
];

export function computeIndustryRelevance(
  article: Pick<ArticleRecord, 'headline' | 'description' | 'primaryCategory' | 'secondaryTags' | 'mediaRelevanceScore'>
): IndustryRelevanceInfo {
  const haystack = `${article.headline} ${article.description} ${(article.secondaryTags || []).join(' ')}`.toLowerCase();

  let best: (typeof RELEVANCE_RULES)[number] | null = null;
  let bestMatches = 0;

  for (const rule of RELEVANCE_RULES) {
    let matches = 0;
    for (const kw of rule.keywords) {
      if (haystack.includes(kw)) matches += 1;
    }
    if (matches > bestMatches) {
      bestMatches = matches;
      best = rule;
    }
  }

  if (best && bestMatches > 0) {
    const escalated: IndustryRelevanceInfo['level'] =
      article.mediaRelevanceScore >= 70 && best.level === 'Medium' ? 'High' : best.level;
    return {
      level: escalated,
      area: best.area,
      label: `${escalated} — ${best.area}`,
      note: best.note,
    };
  }

  if (article.primaryCategory === 'Media & Entertainment AI' || article.primaryCategory === 'Major Studios & Entertainment Giants') {
    return {
      level: 'High',
      area: 'studios',
      label: 'High — studios',
      note: 'Broad media and entertainment development relevant to studio and streaming teams (not an official Paramount announcement unless stated by the source).',
    };
  }

  if (article.primaryCategory === 'AI Research & Academia') {
    return {
      level: 'Medium',
      area: 'research',
      label: 'Medium — research',
      note: 'Research development to monitor for downstream applicability in media and enterprise workflows.',
    };
  }

  return {
    level: article.mediaRelevanceScore >= 40 ? 'Medium' : 'Low',
    area: 'technology',
    label: `${article.mediaRelevanceScore >= 40 ? 'Medium' : 'Low'} — technology`,
    note: 'General AI ecosystem update with indirect relevance to studio and streaming operations.',
  };
}
