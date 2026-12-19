import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { computeIndustryRelevance } from '../src/shared/industryRelevance.ts';
import type { IndustryRelevanceArea, PrimaryCategory, SourceTier } from '../src/shared/types.ts';

interface EvalCase {
  id: string;
  headline: string;
  description: string;
  primaryCategory: PrimaryCategory;
  secondaryTags: string[];
  mediaRelevanceScore: number;
  sourceTier: SourceTier;
  expectedArea: IndustryRelevanceArea;
  expectedLevel: 'High' | 'Medium' | 'Low';
  incidentalTrap: boolean;
}

describe('Relevance scoring evaluation dataset', () => {
  it('meets area accuracy, level accuracy, and incidental-mention low-confidence thresholds', async () => {
    const datasetPath = path.join(process.cwd(), 'tests', 'fixtures', 'relevance-eval-dataset.json');
    const raw = await fs.readFile(datasetPath, 'utf8');
    const cases = JSON.parse(raw) as EvalCase[];

    assert.ok(cases.length >= 20, 'Evaluation dataset should contain at least 20 labeled cases');

    let areaCorrect = 0;
    let levelCorrect = 0;
    let trapsTotal = 0;
    let trapsFlaggedLowConfidence = 0;
    const areaMisses: string[] = [];
    const levelMisses: string[] = [];

    for (const c of cases) {
      const actual = computeIndustryRelevance({
        headline: c.headline,
        description: c.description,
        primaryCategory: c.primaryCategory,
        secondaryTags: c.secondaryTags,
        mediaRelevanceScore: c.mediaRelevanceScore,
        sourceTier: c.sourceTier,
      });

      if (actual.area === c.expectedArea) {
        areaCorrect += 1;
      } else {
        areaMisses.push(`${c.id}: expected area=${c.expectedArea}, got=${actual.area}`);
      }

      if (actual.level === c.expectedLevel) {
        levelCorrect += 1;
      } else {
        levelMisses.push(`${c.id}: expected level=${c.expectedLevel}, got=${actual.level}`);
      }

      if (c.incidentalTrap) {
        trapsTotal += 1;
        if (actual.confidence === 'Low' && actual.level !== 'High') {
          trapsFlaggedLowConfidence += 1;
        }
      }
    }

    const areaAccuracy = areaCorrect / cases.length;
    const levelAccuracy = levelCorrect / cases.length;
    const trapRate = trapsTotal > 0 ? trapsFlaggedLowConfidence / trapsTotal : 1;

    // Emit concise evaluation metrics for CI visibility
    console.info(
      JSON.stringify({
        event: 'relevance_eval_summary',
        totalCases: cases.length,
        areaAccuracy: Number(areaAccuracy.toFixed(3)),
        levelAccuracy: Number(levelAccuracy.toFixed(3)),
        incidentalTrapSuppression: Number(trapRate.toFixed(3)),
        areaMisses,
        levelMisses,
      })
    );

    assert.ok(
      areaAccuracy >= 0.8,
      `Area accuracy ${(areaAccuracy * 100).toFixed(1)}% below 80%: ${areaMisses.join('; ')}`
    );
    assert.ok(
      levelAccuracy >= 0.8,
      `Level accuracy ${(levelAccuracy * 100).toFixed(1)}% below 80%: ${levelMisses.join('; ')}`
    );
    assert.ok(
      trapRate >= 0.66,
      `Incidental studio mention trap suppression ${(trapRate * 100).toFixed(1)}% below 66%`
    );
  });
});
