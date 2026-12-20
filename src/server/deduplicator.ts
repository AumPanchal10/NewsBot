import crypto from 'node:crypto';
import type { ArticleRecord, RelatedCoverage } from '../shared/types.ts';
import { sanitizeArticleLink } from './security.ts';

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
  'smid',
  'taid',
  'ncid',
  'sr_share',
  'ved',
  'usg',
  'igshid',
  's',
]);

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'with', 'into', 'from', 'that', 'this',
  'to', 'of', 'in', 'on', 'by', 'as', 'at', 'is', 'are', 'be', 'was', 'were',
  'will', 'has', 'have', 'had', 'new', 'how', 'why', 'what', 'when', 'who',
  'after', 'before', 'over', 'under', 'about', 'amid', 'more', 'its', 'their',
  'says', 'said', 'report', 'reports', 'according', 'exclusive', 'update',
]);

const KEEP_SHORT_TOKENS = new Set(['ai', 'ml', 'tv', 'uk', 'us', 'eu', '3d', '4k', 'ad', 'fx']);

const MAX_RELATED_COVERAGE = 6;
const CLUSTER_WINDOW_MS = 72 * 3600 * 1000;

export function canonicalizeUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
    }
    parsed.hostname = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    parsed.hash = '';
    for (const key of [...parsed.searchParams.keys()]) {
      const lowerKey = key.toLowerCase();
      if (lowerKey.startsWith('utm_') || TRACKING_PARAMS.has(lowerKey)) {
        parsed.searchParams.delete(key);
      }
    }
    const sortedEntries = [...parsed.searchParams.entries()].sort(
      ([aKey, aVal], [bKey, bVal]) => aKey.localeCompare(bKey) || aVal.localeCompare(bVal)
    );
    parsed.search = '';
    for (const [k, v] of sortedEntries) {
      parsed.searchParams.append(k, v);
    }
    const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
    parsed.pathname = normalizedPath;
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

function normalizeToken(token: string): string {
  if (token.length <= 4) return token;
  if (token.endsWith('ies') && token.length > 5) return `${token.slice(0, -3)}y`;
  if (token.endsWith('ing') && token.length > 6) return token.slice(0, -3);
  if (token.endsWith('ed') && token.length > 5) return token.slice(0, -2);
  if (token.endsWith('es') && token.length > 5) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss') && token.length > 4) return token.slice(0, -1);
  return token;
}

function tokenizeOrdered(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => (token.length > 2 || KEEP_SHORT_TOKENS.has(token)) && !STOP_WORDS.has(token))
    .map(normalizeToken);
}

export function normalizeHeadlineTokens(headline: string): Set<string> {
  return new Set(tokenizeOrdered(headline));
}

export function extractHeadlineBigrams(headline: string): Set<string> {
  const ordered = tokenizeOrdered(headline);
  const bigrams = new Set<string>();
  for (let i = 0; i < ordered.length - 1; i += 1) {
    bigrams.add(`${ordered[i]} ${ordered[i + 1]}`);
  }
  return bigrams;
}

export function countTokenIntersection(a: Set<string>, b: Set<string>): number {
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  return intersection;
}

export function computeTokenJaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const intersection = countTokenIntersection(a, b);
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function computeTokenContainment(a: Set<string>, b: Set<string>): number {
  const minSize = Math.min(a.size, b.size);
  if (minSize === 0) return 0;
  return countTokenIntersection(a, b) / minSize;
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

function appendRelatedCoverage(
  target: ArticleRecord,
  candidate: { publisher: string; articleUrl: string; sourceTier: ArticleRecord['sourceTier'] }
): boolean {
  const safeUrl = sanitizeArticleLink(candidate.articleUrl);
  if (!safeUrl) return false;
  const candCanonUrl = canonicalizeUrl(safeUrl);
  const candPub = candidate.publisher.trim().toLowerCase();

  if (canonicalizeUrl(target.articleUrl) === candCanonUrl) return false;
  if (target.publisher.trim().toLowerCase() === candPub) return false;

  const existing = target.relatedCoverage || [];
  const alreadyPresent = existing.some(
    (c) =>
      canonicalizeUrl(c.url) === candCanonUrl ||
      c.publisher.trim().toLowerCase() === candPub
  );
  if (alreadyPresent || existing.length >= MAX_RELATED_COVERAGE) return false;

  const nextEntry: RelatedCoverage = {
    publisher: candidate.publisher,
    url: safeUrl,
    sourceTier: candidate.sourceTier,
  };
  target.relatedCoverage = [...existing, nextEntry];
  return true;
}

interface IndexedArticle {
  record: ArticleRecord;
  isExisting: boolean;
  canonUrl: string;
  pubKey: string;
  headlineTokens: Set<string>;
  combinedTokens: Set<string>;
  bigrams: Set<string>;
  pubMs: number;
}

function buildIndexEntry(record: ArticleRecord, isExisting: boolean): IndexedArticle {
  const headlineTokens = normalizeHeadlineTokens(record.headline);
  const descTokens = normalizeHeadlineTokens((record.description || '').slice(0, 260));
  const combinedTokens = new Set([...headlineTokens, ...descTokens]);
  return {
    record,
    isExisting,
    canonUrl: canonicalizeUrl(record.articleUrl),
    pubKey: record.publisher.trim().toLowerCase(),
    headlineTokens,
    combinedTokens,
    bigrams: extractHeadlineBigrams(record.headline),
    pubMs: Date.parse(record.publicationDate) || Date.now(),
  };
}

function evaluateSimilarity(
  cand: IndexedArticle,
  other: IndexedArticle
): 'duplicate' | 'related' | 'none' {
  if (Math.abs(cand.pubMs - other.pubMs) > CLUSTER_WINDOW_MS) {
    return 'none';
  }

  const sharedHeadline = countTokenIntersection(cand.headlineTokens, other.headlineTokens);
  const headlineJaccard = computeTokenJaccard(cand.headlineTokens, other.headlineTokens);
  const headlineContainment = computeTokenContainment(cand.headlineTokens, other.headlineTokens);

  if (
    headlineJaccard >= 0.6 ||
    (headlineContainment >= 0.78 && sharedHeadline >= 4)
  ) {
    return 'duplicate';
  }

  // Only cluster distinct-publisher stories as related coverage to keep feeds diverse
  if (cand.pubKey === other.pubKey) {
    return 'none';
  }

  const combinedJaccard = computeTokenJaccard(cand.combinedTokens, other.combinedTokens);
  const sharedBigrams = countTokenIntersection(cand.bigrams, other.bigrams);

  if (
    (headlineJaccard >= 0.36 && sharedHeadline >= 3) ||
    combinedJaccard >= 0.42 ||
    (sharedBigrams >= 1 && sharedHeadline >= 3)
  ) {
    return 'related';
  }

  return 'none';
}

export function deduplicateArticles(
  incoming: ArticleRecord[],
  existingArchive: ArticleRecord[]
): {
  accepted: ArticleRecord[];
  duplicatesRemoved: number;
  updatedExisting: ArticleRecord[];
} {
  // Bound deduplication window to recent 600 archive items for performance.
  // Clone existing items lazily before mutation so callers' caches stay pure.
  const recentArchive = existingArchive.slice(0, 600);
  const existingCanonicalUrls = new Set<string>();
  const acceptedCanonicalUrls = new Set<string>();
  const indexedArchive: IndexedArticle[] = [];
  const updatedExistingMap = new Map<string, ArticleRecord>();

  const ensureMutableRecord = (entry: IndexedArticle): ArticleRecord => {
    if (!entry.isExisting) return entry.record;
    const existingClone = updatedExistingMap.get(entry.record.articleId);
    if (existingClone) {
      entry.record = existingClone;
      return existingClone;
    }
    const clone: ArticleRecord = {
      ...entry.record,
      relatedCoverage: [...(entry.record.relatedCoverage || [])],
    };
    entry.record = clone;
    updatedExistingMap.set(clone.articleId, clone);
    return clone;
  };

  for (const item of recentArchive) {
    const entry = buildIndexEntry(item, true);
    existingCanonicalUrls.add(entry.canonUrl);
    indexedArchive.push(entry);
  }

  const accepted: ArticleRecord[] = [];
  const acceptedIndexed: IndexedArticle[] = [];
  let duplicatesRemoved = 0;

  // Sort incoming so higher credibility (lower Tier number) & higher score is processed first
  const orderedIncoming = [...incoming].sort((a, b) => {
    if (a.sourceTier !== b.sourceTier) return a.sourceTier - b.sourceTier;
    return b.priorityScore - a.priorityScore;
  });

  for (const rawCandidate of orderedIncoming) {
    // 1. Canonicalize URL first before expensive similarity analysis
    const candCanonUrl = canonicalizeUrl(rawCandidate.articleUrl);

    // 2. Check against existing archive canonical URLs
    if (existingCanonicalUrls.has(candCanonUrl)) {
      duplicatesRemoved += 1;
      continue;
    }

    // 3. Check against canonical URLs already accepted in this collection run
    if (acceptedCanonicalUrls.has(candCanonUrl)) {
      duplicatesRemoved += 1;
      continue;
    }

    // 4. Only now run headline/content similarity analysis
    const candidate: ArticleRecord = {
      ...rawCandidate,
      relatedCoverage: [...(rawCandidate.relatedCoverage || [])],
    };
    const candEntry = buildIndexEntry(candidate, false);

    let duplicateTarget: IndexedArticle | null = null;
    const relatedTargets: IndexedArticle[] = [];

    // Check against already accepted items from this run first, then recent archive
    for (const poolEntry of [...acceptedIndexed, ...indexedArchive]) {
      const relation = evaluateSimilarity(candEntry, poolEntry);
      if (relation === 'duplicate') {
        duplicateTarget = poolEntry;
        break;
      }
      if (relation === 'related' && relatedTargets.length < MAX_RELATED_COVERAGE) {
        relatedTargets.push(poolEntry);
      }
    }

    if (duplicateTarget) {
      duplicatesRemoved += 1;
      const targetRecord = ensureMutableRecord(duplicateTarget);
      appendRelatedCoverage(targetRecord, candidate);
      continue;
    }

    // Distinct reporting angle: keep article, share duplicateGroupId, and cross-link coverage
    if (relatedTargets.length > 0) {
      const primaryGroupId = relatedTargets[0].record.duplicateGroupId || candidate.duplicateGroupId;
      candidate.duplicateGroupId = primaryGroupId;
      for (const relTarget of relatedTargets) {
        const targetRecord = ensureMutableRecord(relTarget);
        if (!targetRecord.duplicateGroupId) {
          targetRecord.duplicateGroupId = primaryGroupId;
        }
        appendRelatedCoverage(targetRecord, candidate);
        appendRelatedCoverage(candidate, targetRecord);
      }
    }

    acceptedCanonicalUrls.add(candCanonUrl);
    accepted.push(candidate);
    acceptedIndexed.push(candEntry);
  }

  return {
    accepted,
    duplicatesRemoved,
    updatedExisting: [...updatedExistingMap.values()],
  };
}
