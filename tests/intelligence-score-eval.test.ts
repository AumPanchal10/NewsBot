import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  INTELLIGENCE_SCORE_WEIGHTS,
  computeIntelligenceScore,
} from '../src/shared/industryRelevance.ts';
import type { ArticleRecord, PrimaryCategory, SourceTier } from '../src/shared/types.ts';

interface IntelligenceEvalCase {
  id: string;
  expectedRelevance: 'High' | 'Medium' | 'Low';
  headline: string;
  description: string;
  primaryCategory: PrimaryCategory;
  secondaryTags: string[];
  mediaRelevanceScore: number;
  priorityScore: number;
  sourceTier: SourceTier;
  ageHours: number;
  relatedCount: number;
  publisher: string;
}

function toArticle(c: IntelligenceEvalCase, nowMs: number): ArticleRecord {
  return {
    articleId: c.id,
    dateCollected: new Date(nowMs).toISOString(),
    publicationDate: new Date(nowMs - c.ageHours * 3600_000).toISOString(),
    publicationDateEstimated: false,
    primaryCategory: c.primaryCategory,
    secondaryTags: c.secondaryTags,
    mediaSubcategories: [],
    headline: c.headline,
    publisher: c.publisher,
    sourceId: 'SRC-EVAL',
    sourceGroup: 'D',
    sourceTier: c.sourceTier,
    region: 'US',
    description: c.description,
    articleUrl: `https://example.com/${c.id}`,
    priority: c.priorityScore >= 70 ? 'HIGH PRIORITY' : c.priorityScore >= 48 ? 'MEDIUM PRIORITY' : 'LOW PRIORITY',
    priorityScore: c.priorityScore,
    scoreReasons: [],
    mediaRelevanceScore: c.mediaRelevanceScore,
    duplicateGroupId: `DG-${c.id}`,
    relatedCoverage: Array.from({ length: c.relatedCount }, (_, i) => ({
      publisher: `Corroborator ${i + 1}`,
      url: `https://corrob.example.com/${c.id}/${i}`,
      sourceTier: 2,
    })),
  };
}

describe('Intelligence Score empirical calibration & orthogonality', () => {
  it('prevents signal double-counting across sourceTier, corroboration, recency, and priorityScore', () => {
    const nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    const base = toArticle(
      {
        id: 'ORTH-1',
        expectedRelevance: 'High',
        headline: 'Studio deploys AI dubbing and lip-sync localization pipeline',
        description: 'Automated voice translation rolls out across streaming markets.',
        primaryCategory: 'Media & Entertainment AI',
        secondaryTags: ['Localization'],
        mediaRelevanceScore: 86,
        priorityScore: 50,
        sourceTier: 2,
        ageHours: 48,
        relatedCount: 0,
        publisher: 'Variety',
      },
      nowMs
    );

    const baseScore = computeIntelligenceScore(base, nowMs).breakdown;

    // 1. Changing sourceTier affects ONLY sourceCredibility
    const tier1Score = computeIntelligenceScore({ ...base, sourceTier: 1 }, nowMs).breakdown;
    assert.ok(tier1Score.sourceCredibility > baseScore.sourceCredibility);
    assert.equal(tier1Score.businessRelevance, baseScore.businessRelevance);
    assert.equal(tier1Score.industryImpact, baseScore.industryImpact);
    assert.equal(tier1Score.recency, baseScore.recency);
    assert.equal(tier1Score.strategicOpportunity, baseScore.strategicOpportunity);

    // 2. Adding relatedCoverage affects ONLY industryImpact (never sourceCredibility)
    const corrobScore = computeIntelligenceScore(
      {
        ...base,
        relatedCoverage: [
          { publisher: 'Deadline', url: 'https://deadline.example.com/1', sourceTier: 1 },
          { publisher: 'Adweek', url: 'https://adweek.example.com/2', sourceTier: 2 },
        ],
      },
      nowMs
    ).breakdown;
    assert.ok(corrobScore.industryImpact > baseScore.industryImpact);
    assert.equal(corrobScore.sourceCredibility, baseScore.sourceCredibility);
    assert.equal(corrobScore.businessRelevance, baseScore.businessRelevance);
    assert.equal(corrobScore.recency, baseScore.recency);
    assert.equal(corrobScore.strategicOpportunity, baseScore.strategicOpportunity);

    // 3. Changing publicationDate affects ONLY recency
    const freshScore = computeIntelligenceScore(
      { ...base, publicationDate: new Date(nowMs - 2 * 3600_000).toISOString() },
      nowMs
    ).breakdown;
    assert.ok(freshScore.recency > baseScore.recency);
    assert.equal(freshScore.businessRelevance, baseScore.businessRelevance);
    assert.equal(freshScore.industryImpact, baseScore.industryImpact);
    assert.equal(freshScore.sourceCredibility, baseScore.sourceCredibility);
    assert.equal(freshScore.strategicOpportunity, baseScore.strategicOpportunity);

    // 4. Changing legacy priorityScore does NOT change any dimension
    const priorityScoreChanged = computeIntelligenceScore(
      { ...base, priorityScore: 99 },
      nowMs
    ).breakdown;
    assert.deepEqual(priorityScoreChanged, baseScore);
  });

  it('meets Precision@10, Precision@20, NDCG@20, and class separation on the 120-article labelled dataset', async () => {
    const datasetPath = path.join(process.cwd(), 'tests', 'fixtures', 'intelligence-score-eval-dataset.json');
    const raw = await fs.readFile(datasetPath, 'utf8');
    const cases = JSON.parse(raw) as IntelligenceEvalCase[];

    assert.ok(cases.length >= 100 && cases.length <= 200, 'Expected 100-200 labelled evaluation articles');

    const nowMs = Date.parse('2026-12-20T00:00:00.000Z');
    const scored = cases
      .map((c) => {
        const result = computeIntelligenceScore(toArticle(c, nowMs), nowMs);
        return {
          id: c.id,
          expected: c.expectedRelevance,
          total: result.total,
        };
      })
      .sort((a, b) => b.total - a.total || a.id.localeCompare(b.id));

    const precisionAt = (k: number) =>
      scored.slice(0, k).filter((item) => item.expected === 'High').length / k;
    const gain = (label: IntelligenceEvalCase['expectedRelevance']) =>
      label === 'High' ? 2 : label === 'Medium' ? 1 : 0;
    const dcg = (arr: typeof scored) =>
      arr.reduce((sum, item, idx) => sum + (Math.pow(2, gain(item.expected)) - 1) / Math.log2(idx + 2), 0);
    const ideal = [...scored].sort((a, b) => gain(b.expected) - gain(a.expected));

    const precisionAt10 = precisionAt(10);
    const precisionAt20 = precisionAt(20);
    const recallAt40 = scored.slice(0, 40).filter((item) => item.expected === 'High').length / 40;
    const ndcgAt20 = dcg(scored.slice(0, 20)) / dcg(ideal.slice(0, 20));
    const ndcgAt40 = dcg(scored.slice(0, 40)) / dcg(ideal.slice(0, 40));

    const meanFor = (label: IntelligenceEvalCase['expectedRelevance']) => {
      const subset = scored.filter((item) => item.expected === label);
      return subset.reduce((sum, item) => sum + item.total, 0) / subset.length;
    };
    const meanHigh = meanFor('High');
    const meanMedium = meanFor('Medium');
    const meanLow = meanFor('Low');

    const top20Misses = scored
      .slice(0, 20)
      .filter((item) => item.expected !== 'High')
      .map((item) => `${item.id}:${item.expected}(${item.total})`);

    console.info(
      JSON.stringify({
        event: 'intelligence_score_eval_summary',
        totalCases: cases.length,
        weights: INTELLIGENCE_SCORE_WEIGHTS,
        precisionAt10: Number(precisionAt10.toFixed(3)),
        precisionAt20: Number(precisionAt20.toFixed(3)),
        recallAt40: Number(recallAt40.toFixed(3)),
        ndcgAt20: Number(ndcgAt20.toFixed(4)),
        ndcgAt40: Number(ndcgAt40.toFixed(4)),
        meanHigh: Number(meanHigh.toFixed(1)),
        meanMedium: Number(meanMedium.toFixed(1)),
        meanLow: Number(meanLow.toFixed(1)),
        top20Misses,
      })
    );

    // Calibrated weights must beat the uncalibrated 35/25/20/10/10 orthogonal baseline
    assert.ok(precisionAt10 >= 0.9, `Precision@10 ${precisionAt10} below 0.90`);
    assert.ok(precisionAt20 >= 0.95, `Precision@20 ${precisionAt20} below 0.95`);
    assert.ok(recallAt40 >= 0.85, `Recall@40 ${recallAt40} below 0.85`);
    assert.ok(ndcgAt20 >= 0.96, `NDCG@20 ${ndcgAt20} below 0.96`);
    assert.ok(meanHigh - meanMedium >= 18, `Expected >=18 pt High-Medium gap, got ${(meanHigh - meanMedium).toFixed(1)}`);
    assert.ok(meanMedium - meanLow >= 22, `Expected >=22 pt Medium-Low gap, got ${(meanMedium - meanLow).toFixed(1)}`);
  });
});
