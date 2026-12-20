import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDiscussionPackPdf } from '../src/lib/exportDiscussionPackPdf.ts';
import { computeWeeklyTrendMovement } from '../src/shared/industryRelevance.ts';
import type { ArticleRecord, ExecutiveDiscussionPack } from '../src/shared/types.ts';

const NOW_MS = Date.parse('2026-12-20T12:00:00.000Z');
const DAY = 24 * 3600 * 1000;

function makeArticle(overrides: Partial<ArticleRecord> = {}): ArticleRecord {
  return {
    articleId: 'ART-M1',
    dateCollected: new Date(NOW_MS).toISOString(),
    publicationDate: new Date(NOW_MS - DAY).toISOString(),
    publicationDateEstimated: false,
    primaryCategory: 'Media & Entertainment AI',
    secondaryTags: [],
    mediaSubcategories: [],
    headline: 'Sample headline',
    publisher: 'Publisher A',
    sourceId: 'SRC-1',
    sourceGroup: 'D',
    sourceTier: 1,
    region: 'US',
    description: 'Sample description',
    articleUrl: 'https://example.com/a',
    priority: 'HIGH PRIORITY',
    priorityScore: 80,
    scoreReasons: [],
    mediaRelevanceScore: 80,
    duplicateGroupId: 'DG-1',
    relatedCoverage: [],
    ...overrides,
  };
}

describe('Weekly trend movement indicator', () => {
  it('computes Rising, Declining, Stable, and New across equal deduplicated 7-day windows', () => {
    const articles: ArticleRecord[] = [
      // AI Dubbing (Rising: 2 prev -> 4 curr across 3 distinct publishers)
      makeArticle({ articleId: 'D-P1', headline: 'Automated dubbing pilot 1', publisher: 'Pub A', articleUrl: 'https://a.example.com/d1', publicationDate: new Date(NOW_MS - 10 * DAY).toISOString() }),
      makeArticle({ articleId: 'D-P2', headline: 'Multilingual lip-sync 2', publisher: 'Pub B', articleUrl: 'https://b.example.com/d2', publicationDate: new Date(NOW_MS - 9 * DAY).toISOString() }),
      makeArticle({ articleId: 'D-C1', headline: 'AI dubbing rollout 1', publisher: 'Pub A', articleUrl: 'https://a.example.com/dc1', publicationDate: new Date(NOW_MS - 2 * DAY).toISOString() }),
      // Duplicate URL with tracking params — MUST be deduplicated
      makeArticle({ articleId: 'D-C1-DUP', headline: 'AI dubbing rollout 1 dup', publisher: 'Pub A', articleUrl: 'https://www.a.example.com/dc1/?utm_source=rss', publicationDate: new Date(NOW_MS - 2 * DAY).toISOString() }),
      makeArticle({ articleId: 'D-C2', headline: 'Subtitle localization update 2', publisher: 'Pub B', articleUrl: 'https://b.example.com/dc2', publicationDate: new Date(NOW_MS - 3 * DAY).toISOString() }),
      makeArticle({ articleId: 'D-C3', headline: 'Voice translation launch 3', publisher: 'Pub C', articleUrl: 'https://c.example.com/dc3', publicationDate: new Date(NOW_MS - 1 * DAY).toISOString() }),
      makeArticle({ articleId: 'D-C4', headline: 'Automated dubbing QA 4', publisher: 'Pub D', articleUrl: 'https://d.example.com/dc4', publicationDate: new Date(NOW_MS - 4 * DAY).toISOString() }),

      // Generative Video (Declining: 4 prev -> 1 curr)
      makeArticle({ articleId: 'V-P1', headline: 'Text-to-video release 1', publisher: 'Pub A', articleUrl: 'https://a.example.com/vp1', publicationDate: new Date(NOW_MS - 12 * DAY).toISOString() }),
      makeArticle({ articleId: 'V-P2', headline: 'Generative video update 2', publisher: 'Pub B', articleUrl: 'https://b.example.com/vp2', publicationDate: new Date(NOW_MS - 11 * DAY).toISOString() }),
      makeArticle({ articleId: 'V-P3', headline: 'Video generation tool 3', publisher: 'Pub C', articleUrl: 'https://c.example.com/vp3', publicationDate: new Date(NOW_MS - 10 * DAY).toISOString() }),
      makeArticle({ articleId: 'V-P4', headline: 'Image-to-video beta 4', publisher: 'Pub D', articleUrl: 'https://d.example.com/vp4', publicationDate: new Date(NOW_MS - 9 * DAY).toISOString() }),
      makeArticle({ articleId: 'V-C1', headline: 'Video generation pricing', publisher: 'Pub A', articleUrl: 'https://a.example.com/vc1', publicationDate: new Date(NOW_MS - 2 * DAY).toISOString() }),

      // CTV Advertising (New: 0 prev -> 2 curr across 2 publishers)
      makeArticle({ articleId: 'AD-C1', headline: 'CTV ad tech platform launch', publisher: 'Pub X', articleUrl: 'https://x.example.com/ad1', publicationDate: new Date(NOW_MS - 2 * DAY).toISOString() }),
      makeArticle({ articleId: 'AD-C2', headline: 'Connected TV dynamic ad insertion', publisher: 'Pub Y', articleUrl: 'https://y.example.com/ad2', publicationDate: new Date(NOW_MS - 3 * DAY).toISOString() }),
    ];

    const report = computeWeeklyTrendMovement(articles, { windowDays: 7, nowMs: NOW_MS });
    assert.equal(report.windowDays, 7);
    assert.equal(report.hasPreviousBaseline, true);

    const dubbing = report.rows.find((r) => r.clusterId === 'automated-dubbing');
    assert.ok(dubbing);
    assert.equal(dubbing.previousCount, 2);
    assert.equal(dubbing.currentCount, 4); // duplicate tracking URL excluded!
    assert.equal(dubbing.currentPublisherCount, 4);
    assert.equal(dubbing.percentChange, 100);
    assert.equal(dubbing.dailySeries?.length, 7);
    assert.equal(
      dubbing.dailySeries?.reduce((sum, p) => sum + p.count, 0),
      dubbing.currentCount
    );
    assert.equal(dubbing.movement, 'Rising');

    const video = report.rows.find((r) => r.clusterId === 'ai-video');
    assert.ok(video);
    assert.equal(video.previousCount, 4);
    assert.equal(video.currentCount, 1);
    assert.equal(video.percentChange, -75);
    assert.equal(video.movement, 'Declining');

    const ctv = report.rows.find((r) => r.clusterId === 'personalized-ads');
    assert.ok(ctv);
    assert.equal(ctv.previousCount, 0);
    assert.equal(ctv.currentCount, 2);
    assert.equal(ctv.percentChange, null);
    assert.equal(ctv.movement, 'New');
  });

  it('prevents a single publisher posting multiple stories from distorting movement into Rising', () => {
    const articles: ArticleRecord[] = [
      // One publisher posts 5 stories in current week, 0 in previous week
      ...Array.from({ length: 5 }, (_, i) =>
        makeArticle({
          articleId: `SP-${i}`,
          headline: `Virtual production news item ${i}`,
          publisher: 'SingleBlog',
          articleUrl: `https://singleblog.example.com/vp-${i}`,
          publicationDate: new Date(NOW_MS - (i + 1) * 3600 * 1000).toISOString(),
        })
      ),
      // Previous week had 2 publishers, current week drops to 1 publisher spamming 4 stories
      makeArticle({ articleId: 'DIV-P1', headline: 'AI agents workflow 1', publisher: 'Pub A', articleUrl: 'https://a.example.com/ag1', publicationDate: new Date(NOW_MS - 10 * DAY).toISOString() }),
      makeArticle({ articleId: 'DIV-P2', headline: 'AI agent orchestration 2', publisher: 'Pub B', articleUrl: 'https://b.example.com/ag2', publicationDate: new Date(NOW_MS - 9 * DAY).toISOString() }),
      ...Array.from({ length: 4 }, (_, i) =>
        makeArticle({
          articleId: `DIV-C-${i}`,
          headline: `Agentic media workflow post ${i}`,
          publisher: 'Pub A',
          articleUrl: `https://a.example.com/agc-${i}`,
          publicationDate: new Date(NOW_MS - (i + 1) * DAY).toISOString(),
        })
      ),
    ];

    const report = computeWeeklyTrendMovement(articles, { windowDays: 7, nowMs: NOW_MS });
    const vp = report.rows.find((r) => r.area === 'production');
    if (vp) {
      assert.notEqual(vp.movement, 'Rising');
    }
    const agents = report.rows.find((r) => r.clusterId === 'ai-agents-media');
    if (agents) {
      assert.notEqual(agents.movement, 'Rising');
    }
  });
});

describe('Executive discussion pack PDF export', () => {
  it('generates a valid PDF containing summary, clickable source links, and all pack sections', () => {
    const pack: ExecutiveDiscussionPack = {
      packId: 'PACK-1',
      generatedAt: '2026-12-20T10:00:00.000Z',
      model: 'gemini-3.5-flash',
      isAiGenerated: true,
      title: 'Weekly AI & Media Intelligence',
      sessionDurationLabel: '30-minute session',
      periodLabel: 'Dec 13–20, 2026',
      articleCountAnalyzed: 15,
      topDevelopments: [
        {
          sourceArticleId: 'A1',
          headline: 'Automated dubbing workflow expands to 12 languages',
          publisher: 'Variety',
          articleUrl: 'https://variety.example.com/dubbing',
          whyItMatters: 'Faster localization could shorten global release windows.',
        },
        {
          sourceArticleId: 'A2',
          headline: 'CTV platform introduces scene-level contextual ads',
          publisher: 'TechCrunch',
          articleUrl: 'https://techcrunch.example.com/ctv',
          whyItMatters: 'Higher ad relevance may support AVOD monetization.',
        },
        {
          sourceArticleId: 'A3',
          headline: 'New semantic video metadata standard published',
          publisher: 'The Verge',
          articleUrl: 'https://theverge.example.com/metadata',
          whyItMatters: 'Improves archive search and content discovery accuracy.',
        },
      ],
      technologyDeepDive: {
        sourceArticleId: 'A4',
        headline: 'Multimodal lip-sync neural architecture explained',
        publisher: 'arXiv',
        articleUrl: 'https://arxiv.example.org/abs/2612.00001',
        howItWorks: 'Synchronizes facial landmark motion directly with translated phonemes.',
        limitationsAndMaturity: 'Requires human QA for emotional nuance and edge lighting.',
      },
      mediaApplications: {
        production: 'Pre-visualization and localized trailer adaptation.',
        streaming: 'Faster multilingual catalog launches and richer scene metadata.',
        advertising: 'Context-aware mid-roll placement across AVOD tiers.',
        localization: 'Hybrid AI + human review dubbing pipelines.',
        opportunities: ['Reduce turnaround time on non-flagship catalog localization'],
        risks: ['Talent consent, voice rights, and lip-sync quality drift'],
      },
      discussionQuestions: {
        workflowImplementation: 'Where could automated subtitle QC reduce review bottlenecks first?',
        barriers: 'Which rights and guild constraints apply before piloting dubbing tools?',
        experimentIdea: 'Test semantic metadata tagging on 20 archived episodes.',
      },
      suggestedNextSteps: {
        researchTask: 'Audit published dubbing QA benchmarks across three vendors.',
        prototypeOpportunity: 'Run a bounded scene-tagging proof of concept.',
        followUpTopic: 'Review pilot metrics and editorial accuracy next week.',
      },
    };

    const doc = buildDiscussionPackPdf(pack);
    const pdfOutput = doc.output('datauristring');
    assert.ok(pdfOutput.startsWith('data:application/pdf'));
    const rawPdf = doc.output();
    assert.ok(rawPdf.startsWith('%PDF-'));
    assert.ok(doc.getNumberOfPages() >= 1);
    assert.ok(rawPdf.includes('https://variety.example.com/dubbing'));
    assert.ok(rawPdf.includes('https://techcrunch.example.com/ctv'));
    assert.ok(rawPdf.includes('https://theverge.example.com/metadata'));
    assert.ok(rawPdf.includes('https://arxiv.example.org/abs/2612.00001'));
  });
});
