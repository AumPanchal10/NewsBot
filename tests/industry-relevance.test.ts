import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  INTELLIGENCE_SCORE_WEIGHTS,
  computeIndustryRelevance,
  computeIntelligenceScore,
  detectRuleBasedTrends,
} from '../src/shared/industryRelevance.ts';
import type { ArticleRecord } from '../src/shared/types.ts';

function makeTrendArticle(overrides: Partial<ArticleRecord> = {}): ArticleRecord {
  return {
    articleId: 'ART-T1',
    dateCollected: '2026-12-19T00:00:00.000Z',
    publicationDate: '2026-12-18T00:00:00.000Z',
    publicationDateEstimated: false,
    primaryCategory: 'Media & Entertainment AI',
    secondaryTags: [],
    mediaSubcategories: [],
    headline: 'Sample headline',
    publisher: 'Pub A',
    sourceId: 'SRC-1',
    sourceGroup: 'D',
    sourceTier: 1,
    region: 'US',
    description: 'Sample description',
    articleUrl: 'https://example.com/story',
    priority: 'HIGH PRIORITY',
    priorityScore: 80,
    scoreReasons: [],
    mediaRelevanceScore: 80,
    duplicateGroupId: 'DG-1',
    relatedCoverage: [],
    ...overrides,
  };
}

describe('Rule-based Industry Relevance labeling', () => {
  it('tags AI dubbing & localization stories as High — localization', () => {
    const res = computeIndustryRelevance({
      headline: 'New AI-powered dubbing and lip-sync pipeline rolls out across streaming markets',
      description: 'Automated audio translation and subtitle workflows cut turnaround times.',
      primaryCategory: 'Media & Entertainment AI',
      secondaryTags: ['Localization'],
      mediaRelevanceScore: 88,
      sourceTier: 1,
    });
    assert.equal(res.level, 'High');
    assert.equal(res.area, 'localization');
    assert.equal(res.label, 'High — localization');
    assert.equal(res.confidence, 'High');
    assert.equal(res.confidenceLabel, 'Strong match');
  });

  it('flags incidental name-only studio mentions as lower confidence instead of over-claiming', () => {
    const res = computeIndustryRelevance({
      headline: 'Analyst compares quarterly revenue across Paramount and other firms',
      description: 'Brief financial market roundup with no AI or media workflow details.',
      primaryCategory: 'Global AI & Technology News',
      secondaryTags: ['Markets'],
      mediaRelevanceScore: 28,
      sourceTier: 2,
    });
    assert.equal(res.area, 'studios');
    assert.equal(res.level, 'Medium');
    assert.equal(res.confidence, 'Low');
    assert.equal(res.confidenceLabel, 'Weak keyword match');
  });

  it('tags video generation stories as High — production', () => {
    const res = computeIndustryRelevance({
      headline: 'Studio tests new text-to-video generation model for pre-visualization and VFX',
      description: 'Virtual production teams evaluate generative video acceleration.',
      primaryCategory: 'Media & Entertainment AI',
      secondaryTags: ['Video'],
      mediaRelevanceScore: 82,
    });
    assert.equal(res.level, 'High');
    assert.equal(res.area, 'production');
    assert.equal(res.label, 'High — production');
  });

  it('tags LLM benchmark papers as Medium — research', () => {
    const res = computeIndustryRelevance({
      headline: 'New LLM benchmark evaluates long-context reasoning models',
      description: 'An arXiv preprint introduces a new dataset and ablation study.',
      primaryCategory: 'AI Research & Academia',
      secondaryTags: ['LLM'],
      mediaRelevanceScore: 22,
    });
    assert.equal(res.level, 'Medium');
    assert.equal(res.area, 'research');
    assert.equal(res.label, 'Medium — research');
  });

  it('tags general AI developer updates as Medium/Low — technology and avoids claiming official Paramount initiatives', () => {
    const res = computeIndustryRelevance({
      headline: 'Developer framework releases faster workflow tooling',
      description: 'Updated SDK improves configuration and debugging.',
      primaryCategory: 'AI Products & Developer Tools',
      secondaryTags: ['SDK'],
      mediaRelevanceScore: 45,
    });
    assert.equal(res.level, 'Medium');
    assert.equal(res.area, 'technology');
    assert.equal(res.label, 'Medium — technology');
    assert.equal(res.note.toLowerCase().includes('official paramount'), false);
  });
});

describe('Rule-based multi-publisher trend grouping', () => {
  it('groups articles by theme, counts distinct publishers, and excludes unsafe URLs', () => {
    const articles = [
      makeTrendArticle({
        articleId: 'A1',
        headline: 'Automated dubbing speeds up global catalog launch',
        publisher: 'Variety',
        articleUrl: 'https://variety.example.com/1',
      }),
      makeTrendArticle({
        articleId: 'A2',
        headline: 'Startup releases multilingual lip-sync and subtitle engine',
        publisher: 'TechCrunch',
        articleUrl: 'https://techcrunch.example.com/2',
      }),
      makeTrendArticle({
        articleId: 'A3',
        headline: 'AI dubbing pilot with unsafe link',
        publisher: 'BadSite',
        articleUrl: 'javascript:alert(1)',
      }),
      makeTrendArticle({
        articleId: 'A4',
        headline: 'New text-to-video generation model targets trailers',
        publisher: 'The Verge',
        articleUrl: 'https://theverge.example.com/4',
      }),
    ];

    const clusters = detectRuleBasedTrends(articles, { minArticles: 2 });
    assert.equal(clusters.length, 1);
    assert.equal(clusters[0].clusterId, 'automated-dubbing');
    assert.equal(clusters[0].classification, 'multi-publisher-trend');
    assert.equal(clusters[0].articleCount, 2);
    assert.equal(clusters[0].publisherCount, 2);
    assert.deepEqual(clusters[0].publishers, ['Variety', 'TechCrunch']);
    assert.ok(clusters[0].confidence);

    // Same publisher writing twice should NOT produce a multi-publisher cluster
    const samePublisherOnly = [
      makeTrendArticle({
        articleId: 'SP1',
        headline: 'Automated dubbing pilot part one',
        publisher: 'Variety',
        articleUrl: 'https://variety.example.com/sp1',
      }),
      makeTrendArticle({
        articleId: 'SP2',
        headline: 'Automated dubbing pilot part two',
        publisher: ' variety ',
        articleUrl: 'https://variety.example.com/sp2',
      }),
    ];
    assert.equal(detectRuleBasedTrends(samePublisherOnly).length, 0);
  });
});

describe('M&E Intelligence Score prioritization', () => {
  it('sums illustrative weights to 100% and prioritizes high-credibility recent M&E workflow news over incidental mentions', () => {
    const weightSum = Object.values(INTELLIGENCE_SCORE_WEIGHTS).reduce((a, b) => a + b, 0);
    assert.equal(Number(weightSum.toFixed(6)), 1);

    const nowMs = Date.parse('2026-12-19T12:00:00.000Z');
    const strong = makeTrendArticle({
      articleId: 'INTEL-HIGH',
      headline: 'Global studio launches automated dubbing & localization workflow for streaming',
      description: 'Reduces multi-language turnaround across Tier 1 streaming regions.',
      primaryCategory: 'Media & Entertainment AI',
      mediaRelevanceScore: 95,
      priorityScore: 92,
      sourceTier: 1,
      publicationDate: '2026-12-19T06:00:00.000Z',
      relatedCoverage: [
        { publisher: 'TechCrunch', url: 'https://tc.example.com/1', sourceTier: 1 },
        { publisher: 'Variety', url: 'https://variety.example.com/1', sourceTier: 1 },
      ],
    });
    const incidental = makeTrendArticle({
      articleId: 'INTEL-LOW',
      headline: 'Disney and Netflix shares dip slightly on macro rates',
      description: 'Investors react to bond yields with no AI workflow impact.',
      primaryCategory: 'Global AI & Technology News',
      mediaRelevanceScore: 45,
      priorityScore: 30,
      sourceTier: 3,
      publicationDate: '2026-12-01T00:00:00.000Z',
      relatedCoverage: [],
    });

    const strongScore = computeIntelligenceScore(strong, nowMs);
    const incidentalScore = computeIntelligenceScore(incidental, nowMs);

    assert.ok(strongScore.total >= 75 && strongScore.total <= 100);
    assert.equal(strongScore.tier, 'High');
    assert.ok(incidentalScore.total >= 0 && incidentalScore.total < strongScore.total);
    assert.ok(strongScore.breakdown.sourceCredibility > incidentalScore.breakdown.sourceCredibility);
    assert.ok(strongScore.breakdown.recency > incidentalScore.breakdown.recency);
    assert.ok(strongScore.weightsNote.toLowerCase().includes('calibrated'));
    assert.ok(strongScore.weightsNote.includes('120-article'));
  });
});

