import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  canonicalizeUrl,
  deduplicateArticles,
} from '../src/server/deduplicator.ts';
import type { ArticleRecord } from '../src/shared/types.ts';

function makeArticle(overrides: Partial<ArticleRecord> = {}): ArticleRecord {
  return {
    articleId: 'ART-DED-1',
    dateCollected: '2026-12-19T12:00:00.000Z',
    publicationDate: '2026-12-19T10:00:00.000Z',
    publicationDateEstimated: false,
    primaryCategory: 'Media & Entertainment AI',
    secondaryTags: ['dubbing'],
    mediaSubcategories: ['Localization'],
    headline: 'Netflix pilots AI dubbing tools across ten international languages',
    publisher: 'Variety',
    sourceId: 'SRC-1',
    sourceGroup: 'D',
    sourceTier: 1,
    region: 'US',
    description: 'Netflix is testing automated dubbing and lip-sync pipelines for regional streaming catalogs.',
    articleUrl: 'https://variety.com/2026/netflix-ai-dubbing',
    priority: 'HIGH PRIORITY',
    priorityScore: 90,
    scoreReasons: ['Media relevance'],
    mediaRelevanceScore: 92,
    duplicateGroupId: 'DG-1',
    relatedCoverage: [],
    ...overrides,
  };
}

describe('URL canonicalization & duplicate/related-story clustering', () => {
  it('canonicalizes scheme, www prefix, trailing slashes, hashes, tracking params, and param order', () => {
    const a = canonicalizeUrl('http://www.Variety.com/2026/story/?b=2&utm_source=rss&a=1&smid=tw#top');
    const b = canonicalizeUrl('https://variety.com/2026/story?a=1&fbclid=xyz&b=2&s=12');
    assert.equal(a, b);
    assert.equal(a, 'https://variety.com/2026/story?a=1&b=2');
  });

  it('merges near-duplicate headlines, prioritizes Tier 1 source, deduplicates publishers case-insensitively, and drops unsafe URLs', () => {
    const tier2 = makeArticle({
      articleId: 'ART-T2',
      headline: 'Netflix pilots AI dubbing tools across ten languages',
      publisher: 'Tech Blog',
      sourceTier: 2,
      priorityScore: 95,
      articleUrl: 'https://techblog.example.com/netflix-dubbing',
    });
    const tier1 = makeArticle({
      articleId: 'ART-T1',
      headline: 'Netflix pilots AI dubbing tools across ten international languages',
      publisher: 'Variety',
      sourceTier: 1,
      priorityScore: 80,
      articleUrl: 'https://variety.example.com/netflix-dubbing',
    });
    const dupCase = makeArticle({
      articleId: 'ART-CASE',
      headline: 'Netflix pilots AI dubbing tools across ten international languages',
      publisher: 'tech blog',
      sourceTier: 3,
      articleUrl: 'https://mirror.example.com/netflix-dubbing',
    });
    const unsafeDup = makeArticle({
      articleId: 'ART-UNSAFE',
      headline: 'Netflix pilots AI dubbing tools across ten international languages',
      publisher: 'Sketchy Site',
      sourceTier: 3,
      articleUrl: 'javascript:alert(1)',
    });

    const result = deduplicateArticles([tier2, dupCase, unsafeDup, tier1], []);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.duplicatesRemoved, 3);
    assert.equal(result.accepted[0].articleId, 'ART-T1');
    assert.equal(result.accepted[0].relatedCoverage.length, 1);
    assert.equal(result.accepted[0].relatedCoverage[0].publisher, 'Tech Blog');
  });

  it('keeps distinct multi-publisher angles while linking relatedCoverage and sharing duplicateGroupId without mutating existingArchive', () => {
    const existing = makeArticle({
      articleId: 'ART-EX-1',
      headline: 'Netflix expands automated dubbing workflow for global catalogs',
      publisher: 'Variety',
      duplicateGroupId: 'DG-ORIG',
      articleUrl: 'https://variety.example.com/dubbing-catalogs',
      relatedCoverage: [],
    });
    const related = makeArticle({
      articleId: 'ART-REL-2',
      headline: 'Hollywood unions respond to Netflix automated dubbing expansion',
      publisher: 'Deadline',
      description: 'Labor groups raised consent questions after Netflix expanded automated dubbing workflows for global catalogs.',
      duplicateGroupId: 'DG-NEW',
      articleUrl: 'https://deadline.example.com/unions-netflix-dubbing',
    });

    const result = deduplicateArticles([related], [existing]);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.duplicatesRemoved, 0);
    assert.equal(result.accepted[0].duplicateGroupId, 'DG-ORIG');
    assert.equal(result.accepted[0].relatedCoverage.length, 1);
    assert.equal(result.accepted[0].relatedCoverage[0].publisher, 'Variety');

    // Original existingArchive record must remain untouched (immutability guarantee)
    assert.equal(existing.relatedCoverage.length, 0);
    assert.equal(result.updatedExisting.length, 1);
    assert.equal(result.updatedExisting[0].articleId, 'ART-EX-1');
    assert.equal(result.updatedExisting[0].relatedCoverage.length, 1);
    assert.equal(result.updatedExisting[0].relatedCoverage[0].publisher, 'Deadline');
  });

  it('does not cluster unrelated articles or coverage outside the 72-hour window', () => {
    const existing = makeArticle({
      articleId: 'ART-OLD',
      publicationDate: '2026-12-10T10:00:00.000Z',
      headline: 'Netflix pilots AI dubbing tools across ten international languages',
      publisher: 'Variety',
      articleUrl: 'https://variety.example.com/old-dubbing',
    });
    const newer = makeArticle({
      articleId: 'ART-NEW',
      publicationDate: '2026-12-19T10:00:00.000Z',
      headline: 'Netflix pilots AI dubbing tools across ten international languages',
      publisher: 'Deadline',
      articleUrl: 'https://deadline.example.com/new-dubbing',
    });

    const result = deduplicateArticles([newer], [existing]);
    assert.equal(result.accepted.length, 1);
    assert.equal(result.duplicatesRemoved, 0);
    assert.equal(result.updatedExisting.length, 0);
  });
});
