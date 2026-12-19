import crypto from 'node:crypto';
import type { ArticleRecord } from '../shared/types.ts';

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ocid',
  'guccounter',
  'guce_referrer',
  'guce_referrer_sig',
]);

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'with', 'into', 'from', 'that', 'this',
  'to', 'of', 'in', 'on', 'by', 'as', 'at', 'is', 'are', 'new', 'how', 'why',
]);

export function canonicalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
    parsed.pathname = normalizedPath;
    return parsed.toString().toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

export function normalizeHeadlineTokens(headline: string): Set<string> {
  const cleaned = headline
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
  return new Set(cleaned);
}

export function computeTokenJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function createArticleId(canonicalUrl: string, headline: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(`${canonicalUrl}|${headline.toLowerCase().trim()}`)
    .digest('hex')
    .slice(0, 12)
    .toUpperCase();
  return `ART-${digest}`;
}

export function deduplicateArticles(
  incoming: ArticleRecord[],
  existingArchive: ArticleRecord[]
): {
  accepted: ArticleRecord[];
  duplicatesRemoved: number;
  updatedExisting: ArticleRecord[];
} {
  // Bound deduplication window to recent 600 archive items for performance
  const recentArchive = existingArchive.slice(0, 600);
  const urlMap = new Map<string, ArticleRecord>();
  const tokenArchive: Array<{ record: ArticleRecord; tokens: Set<string>; pubMs: number }> = [];

  for (const item of recentArchive) {
    urlMap.set(canonicalizeUrl(item.articleUrl), item);
    tokenArchive.push({
      record: item,
      tokens: normalizeHeadlineTokens(item.headline),
      pubMs: Date.parse(item.publicationDate) || Date.now(),
    });
  }

  const accepted: ArticleRecord[] = [];
  const updatedExistingMap = new Map<string, ArticleRecord>();
  let duplicatesRemoved = 0;

  // Sort incoming so higher credibility (lower Tier number) & higher score is processed first
  const orderedIncoming = [...incoming].sort((a, b) => {
    if (a.sourceTier !== b.sourceTier) return a.sourceTier - b.sourceTier;
    return b.priorityScore - a.priorityScore;
  });

  for (const candidate of orderedIncoming) {
    const canonUrl = canonicalizeUrl(candidate.articleUrl);
    const exactMatch = urlMap.get(canonUrl);
    if (exactMatch) {
      duplicatesRemoved += 1;
      continue;
    }

    const candTokens = normalizeHeadlineTokens(candidate.headline);
    const candMs = Date.parse(candidate.publicationDate) || Date.now();
    let matchedCluster: ArticleRecord | null = null;

    // Check against already accepted in this run first
    for (const acc of accepted) {
      const accMs = Date.parse(acc.publicationDate) || Date.now();
      if (Math.abs(candMs - accMs) > 72 * 3600 * 1000) continue;
      const sim = computeTokenJaccard(candTokens, normalizeHeadlineTokens(acc.headline));
      if (sim >= 0.72) {
        matchedCluster = acc;
        break;
      }
    }

    // Then check against recent archive
    if (!matchedCluster) {
      for (const entry of tokenArchive) {
        if (Math.abs(candMs - entry.pubMs) > 72 * 3600 * 1000) continue;
        const sim = computeTokenJaccard(candTokens, entry.tokens);
        if (sim >= 0.72) {
          matchedCluster = entry.record;
          updatedExistingMap.set(entry.record.articleId, entry.record);
          break;
        }
      }
    }

    if (matchedCluster) {
      duplicatesRemoved += 1;
      const alreadyHasPub = matchedCluster.relatedCoverage.some(
        (c) => canonicalizeUrl(c.url) === canonUrl || c.publisher === candidate.publisher
      );
      if (!alreadyHasPub && matchedCluster.relatedCoverage.length < 4) {
        matchedCluster.relatedCoverage.push({
          publisher: candidate.publisher,
          url: candidate.articleUrl,
          sourceTier: candidate.sourceTier,
        });
      }
      continue;
    }

    urlMap.set(canonUrl, candidate);
    accepted.push(candidate);
  }

  return {
    accepted,
    duplicatesRemoved,
    updatedExisting: [...updatedExistingMap.values()],
  };
}
