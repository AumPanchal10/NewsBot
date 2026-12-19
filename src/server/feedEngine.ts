import { XMLParser } from 'fast-xml-parser';
import { assertSafeOutboundHost, sanitizeArticleLink, sanitizePlainText } from './security.ts';
import type { EndpointFormat, SourceRecord } from '../shared/types.ts';

const MAX_RESPONSE_BYTES = 2.5 * 1024 * 1024; // 2.5 MB cap per feed
const REQUEST_TIMEOUT_MS = 10000;

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  trimValues: true,
  parseTagValue: false,
});

export interface RawFeedItem {
  title: string;
  link: string;
  description: string;
  pubDateRaw: string;
  publicationDate: string;
  publicationDateEstimated: boolean;
  publisher: string;
  arxivCategories?: string[];
}

export interface FeedFetchResult {
  sourceId: string;
  sourceName: string;
  success: boolean;
  httpStatus: number | null;
  detectedFormat: EndpointFormat | 'Unknown';
  items: RawFeedItem[];
  error?: string;
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function extractTextValue(node: unknown): string {
  if (node === null || node === undefined) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (typeof obj['#text'] === 'string' || typeof obj['#text'] === 'number') {
      return String(obj['#text']);
    }
    if (typeof obj['_'] === 'string') return obj['_'];
  }
  return '';
}

function extractAtomLink(linkField: unknown): string {
  const candidates = asArray(linkField);
  for (const item of candidates) {
    if (typeof item === 'string') {
      const cleaned = sanitizeArticleLink(item);
      if (cleaned) return cleaned;
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const rel = String(obj['@_rel'] || 'alternate').toLowerCase();
      const href = String(obj['@_href'] || '');
      if (rel === 'alternate' && href) {
        const cleaned = sanitizeArticleLink(href);
        if (cleaned) return cleaned;
      }
    }
  }
  for (const item of candidates) {
    if (item && typeof item === 'object') {
      const href = String((item as Record<string, unknown>)['@_href'] || '');
      const cleaned = sanitizeArticleLink(href);
      if (cleaned) return cleaned;
    }
  }
  return '';
}

function normalizeDate(rawDate: string): { iso: string; estimated: boolean } {
  const trimmed = (rawDate || '').trim();
  if (!trimmed) {
    return { iso: new Date().toISOString(), estimated: true };
  }
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) {
    return { iso: new Date().toISOString(), estimated: true };
  }
  return { iso: new Date(parsed).toISOString(), estimated: false };
}

function extractGoogleNewsPublisher(title: string, fallbackSource: string, sourceNode: unknown): {
  cleanTitle: string;
  publisher: string;
} {
  const sourceText = sanitizePlainText(extractTextValue(sourceNode), 80);
  if (sourceText) {
    const suffix = ` - ${sourceText}`;
    const cleanTitle = title.endsWith(suffix) ? title.slice(0, -suffix.length).trim() : title;
    return { cleanTitle, publisher: sourceText };
  }
  const idx = title.lastIndexOf(' - ');
  if (idx > 16 && idx < title.length - 3) {
    const candidatePub = title.slice(idx + 3).trim();
    if (candidatePub.length <= 50) {
      return {
        cleanTitle: title.slice(0, idx).trim(),
        publisher: candidatePub,
      };
    }
  }
  return { cleanTitle: title, publisher: fallbackSource };
}

async function fetchTextWithTimeoutAndLimit(url: string): Promise<{ status: number; body: string }> {
  const safeUrl = await assertSafeOutboundHost(url);

  let attempt = 0;
  let lastError: unknown;

  while (attempt < 2) {
    attempt += 1;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'AI-Intelligence-Daily/1.0 (+RSS-Reader)',
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5',
        },
      });

      // Verify final redirected URL is also safe
      if (res.url) {
        await assertSafeOutboundHost(res.url);
      }

      if (!res.ok) {
        if (res.status >= 500 && attempt < 2) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          continue;
        }
        return { status: res.status, body: '' };
      }

      const reader = res.body?.getReader();
      if (!reader) {
        const text = await res.text();
        return { status: res.status, body: text.slice(0, MAX_RESPONSE_BYTES) };
      }

      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          total += value.byteLength;
          if (total > MAX_RESPONSE_BYTES) {
            reader.cancel().catch(() => undefined);
            throw new Error('Feed response exceeded 2.5 MB limit.');
          }
          chunks.push(value);
        }
      }
      const decoder = new TextDecoder('utf-8');
      const body = decoder.decode(Buffer.concat(chunks));
      return { status: res.status, body };
    } catch (err) {
      lastError = err;
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Network error fetching feed.');
}

export function parseFeedXml(
  xmlText: string,
  source: Pick<SourceRecord, 'sourceName' | 'endpointFormat'>
): { detectedFormat: EndpointFormat; items: RawFeedItem[] } {
  if (!xmlText || !xmlText.trim()) {
    throw new Error('Empty feed response.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = xmlParser.parse(xmlText) as Record<string, unknown>;
  } catch (err) {
    throw new Error(`Invalid XML structure: ${err instanceof Error ? err.message : 'parse failure'}`);
  }

  // RSS 2.0 / RDF
  const rss = parsed.rss as Record<string, unknown> | undefined;
  const rdf = parsed['rdf:RDF'] as Record<string, unknown> | undefined;
  if (rss?.channel || rdf?.channel) {
    const channel = (rss?.channel || rdf?.channel) as Record<string, unknown>;
    const rawItems = asArray(channel.item || rdf?.item);
    const items: RawFeedItem[] = [];

    for (const rawItem of rawItems) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const entry = rawItem as Record<string, unknown>;
      const rawTitle = sanitizePlainText(extractTextValue(entry.title), 280);
      const rawLink = sanitizeArticleLink(extractTextValue(entry.link) || extractTextValue(entry.guid));
      if (!rawTitle || !rawLink) continue;

      const rawDesc =
        extractTextValue(entry.description) ||
        extractTextValue(entry['content:encoded']) ||
        extractTextValue(entry.summary);
      const description = sanitizePlainText(rawDesc, 700);
      const pubRaw =
        extractTextValue(entry.pubDate) ||
        extractTextValue(entry['dc:date']) ||
        extractTextValue(entry.published);
      const dateInfo = normalizeDate(pubRaw);

      let cleanTitle = rawTitle;
      let publisher = source.sourceName;
      if (source.endpointFormat === 'Google News RSS' || rawLink.includes('news.google.com')) {
        const gInfo = extractGoogleNewsPublisher(rawTitle, source.sourceName, entry.source);
        cleanTitle = gInfo.cleanTitle;
        publisher = gInfo.publisher;
      }

      items.push({
        title: cleanTitle,
        link: rawLink,
        description: description || `${cleanTitle} — reported by ${publisher}.`,
        pubDateRaw: pubRaw,
        publicationDate: dateInfo.iso,
        publicationDateEstimated: dateInfo.estimated,
        publisher,
      });
    }

    const detectedFormat: EndpointFormat =
      source.endpointFormat === 'Google News RSS' ? 'Google News RSS' : 'RSS';
    return { detectedFormat, items };
  }

  // Atom 1.0 / arXiv API
  if (parsed.feed && typeof parsed.feed === 'object') {
    const feed = parsed.feed as Record<string, unknown>;
    const rawEntries = asArray(feed.entry);
    const isArxiv =
      source.endpointFormat === 'arXiv API' ||
      String(feed.id || '').includes('arxiv.org') ||
      String(extractTextValue(feed.title)).toLowerCase().includes('arxiv');

    const items: RawFeedItem[] = [];
    for (const rawEntry of rawEntries) {
      if (!rawEntry || typeof rawEntry !== 'object') continue;
      const entry = rawEntry as Record<string, unknown>;
      const title = sanitizePlainText(extractTextValue(entry.title), 280);
      const link = extractAtomLink(entry.link) || sanitizeArticleLink(extractTextValue(entry.id));
      if (!title || !link) continue;

      const rawDesc = extractTextValue(entry.summary) || extractTextValue(entry.content);
      const description = sanitizePlainText(rawDesc, 700);
      const pubRaw = extractTextValue(entry.published) || extractTextValue(entry.updated);
      const dateInfo = normalizeDate(pubRaw);

      const authors = asArray(entry.author)
        .map((a) => sanitizePlainText(extractTextValue((a as Record<string, unknown>)?.name || a), 60))
        .filter(Boolean);
      const arxivCategories = asArray(entry.category)
        .map((c) => String((c as Record<string, unknown>)?.['@_term'] || ''))
        .filter(Boolean);

      const publisher = isArxiv
        ? authors.length > 0
          ? `arXiv (${authors.slice(0, 2).join(', ')}${authors.length > 2 ? ' et al.' : ''})`
          : 'arXiv Preprint'
        : source.sourceName;

      items.push({
        title,
        link,
        description: description || title,
        pubDateRaw: pubRaw,
        publicationDate: dateInfo.iso,
        publicationDateEstimated: dateInfo.estimated,
        publisher,
        arxivCategories,
      });
    }

    return {
      detectedFormat: isArxiv ? 'arXiv API' : 'Atom',
      items,
    };
  }

  throw new Error('Unrecognized feed payload (expected RSS 2.0 or Atom 1.0 XML).');
}

export async function fetchAndParseSource(source: SourceRecord): Promise<FeedFetchResult> {
  try {
    const { status, body } = await fetchTextWithTimeoutAndLimit(source.endpointUrl);
    if (status < 200 || status >= 300) {
      return {
        sourceId: source.sourceId,
        sourceName: source.sourceName,
        success: false,
        httpStatus: status,
        detectedFormat: 'Unknown',
        items: [],
        error: `HTTP ${status} returned by feed endpoint.`,
      };
    }

    const { detectedFormat, items } = parseFeedXml(body, source);
    return {
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      success: true,
      httpStatus: status,
      detectedFormat,
      items,
    };
  } catch (err) {
    return {
      sourceId: source.sourceId,
      sourceName: source.sourceName,
      success: false,
      httpStatus: null,
      detectedFormat: 'Unknown',
      items: [],
      error: err instanceof Error ? err.message : 'Unexpected fetch error.',
    };
  }
}

export async function validateFeedEndpoint(
  endpointUrl: string,
  sourceName = 'Custom Feed',
  expectedFormat: EndpointFormat = 'RSS'
): Promise<{
  valid: boolean;
  httpStatus: number | null;
  detectedFormat: EndpointFormat | 'Unknown';
  sampleCount: number;
  sampleTitle?: string;
  error?: string;
}> {
  const result = await fetchAndParseSource({
    sourceId: 'VALIDATE',
    sourceName,
    sourceGroup: 'E',
    category: 'AI Products & Developer Tools',
    websiteUrl: endpointUrl,
    endpointUrl,
    endpointFormat: expectedFormat,
    region: 'WORLDWIDE',
    language: 'en',
    sourceTier: 3,
    active: true,
    lastChecked: null,
    lastSuccessfulFetch: null,
    lastHttpStatus: null,
    articlesDiscovered: 0,
    validationStatus: 'Unchecked',
    errorDetails: '',
  });

  return {
    valid: result.success && result.items.length > 0,
    httpStatus: result.httpStatus,
    detectedFormat: result.detectedFormat,
    sampleCount: result.items.length,
    sampleTitle: result.items[0]?.title,
    error: result.success && result.items.length === 0 ? 'Feed parsed cleanly but returned 0 articles.' : result.error,
  };
}
