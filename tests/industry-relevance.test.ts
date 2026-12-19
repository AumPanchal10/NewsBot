import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeIndustryRelevance } from '../src/shared/industryRelevance.ts';

describe('Rule-based Industry Relevance labeling', () => {
  it('tags AI dubbing & localization stories as High — localization', () => {
    const res = computeIndustryRelevance({
      headline: 'New AI-powered dubbing and lip-sync pipeline rolls out across streaming markets',
      description: 'Automated audio translation and subtitle workflows cut turnaround times.',
      primaryCategory: 'Media & Entertainment AI',
      secondaryTags: ['Localization'],
      mediaRelevanceScore: 88,
    });
    assert.equal(res.level, 'High');
    assert.equal(res.area, 'localization');
    assert.equal(res.label, 'High — localization');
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
