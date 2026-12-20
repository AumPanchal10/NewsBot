import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDailyDigest } from '../src/server/digestBuilder.ts';
import {
  detectRuleBasedTrends,
  getTrendDecisionGuidance,
} from '../src/shared/industryRelevance.ts';
import {
  groupWatchlistMatches,
  matchArticleToWatchlist,
  sanitizeWatchedTopicIds,
  TECHNOLOGY_WATCHLIST_TOPICS,
} from '../src/shared/watchlist.ts';
import type { AppSettings, ArticleRecord } from '../src/shared/types.ts';

function makeArticle(overrides: Partial<ArticleRecord> = {}): ArticleRecord {
  const recentIso = new Date(Date.now() - 2 * 3600 * 1000).toISOString();
  return {
    articleId: 'ART-WL-1',
    dateCollected: recentIso,
    publicationDate: recentIso,
    publicationDateEstimated: false,
    primaryCategory: 'Media & Entertainment AI',
    secondaryTags: [],
    mediaSubcategories: [],
    headline: 'Sample AI headline',
    publisher: 'Variety',
    sourceId: 'SRC-1',
    sourceGroup: 'D',
    sourceTier: 1,
    region: 'US',
    description: 'Sample article description.',
    articleUrl: 'https://example.com/article',
    priority: 'HIGH PRIORITY',
    priorityScore: 82,
    scoreReasons: [],
    mediaRelevanceScore: 80,
    duplicateGroupId: 'DG-1',
    relatedCoverage: [],
    ...overrides,
  };
}

function makeSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    workspaceName: 'Test Workspace',
    userName: 'Tester',
    userEmail: 'tester@example.com',
    recipientEmail: 'team@example.com',
    timezone: 'UTC',
    deliveryHour: 9,
    deliveryMinute: 0,
    lookbackHours: 24,
    maxArticlesInDigest: 30,
    regions: ['US', 'WORLDWIDE'],
    language: 'en',
    enabledCategories: [
      'AI Companies & Labs',
      'AI Research & Academia',
      'Global AI & Technology News',
      'Media & Entertainment AI',
      'Major Studios & Entertainment Giants',
      'AI Products & Developer Tools',
    ],
    noNewsBehavior: 'short_notice',
    archiveRetentionDays: 90,
    automationActive: true,
    nextScheduledRun: 'Tomorrow 09:00 UTC',
    spreadsheetId: '',
    spreadsheetUrl: '',
    lastDigestSentAt: null,
    lastDigestFingerprint: '',
    setupCompleted: true,
    walkthroughCompleted: true,
    emailDeliveryProvider: 'auto',
    ...overrides,
  };
}

describe('Technology Watchlist configuration and matching', () => {
  it('defines all 7 predefined technology areas', () => {
    const ids = TECHNOLOGY_WATCHLIST_TOPICS.map((t) => t.id);
    assert.deepEqual(ids, [
      'generative-video',
      'ai-dubbing-localization',
      'virtual-production',
      'ai-content-discovery',
      'ctv-advertising',
      'ai-agents-production',
      'cloud-rendering-infra',
    ]);
  });

  it('sanitizes watched topic IDs by removing duplicates, unknowns, and invalid types', () => {
    assert.deepEqual(sanitizeWatchedTopicIds(null), []);
    assert.deepEqual(sanitizeWatchedTopicIds('generative-video'), []);
    assert.deepEqual(
      sanitizeWatchedTopicIds([
        'generative-video',
        ' unknown-topic ',
        'generative-video',
        ' ctv-advertising ',
        42,
      ]),
      ['generative-video', 'ctv-advertising']
    );
  });

  it('matches articles to predefined areas and isolates unrelated stories', () => {
    const dubbing = makeArticle({
      articleId: 'WL-DUB',
      headline: 'Studio pilots AI dubbing and multilingual lip-sync for global catalog',
      description: 'Automated subtitling and voice translation shorten turnaround.',
    });
    const unrelated = makeArticle({
      articleId: 'WL-NONE',
      primaryCategory: 'Global AI & Technology News',
      headline: 'Quarterly office attendance trends across major cities',
      description: 'Commercial real estate leasing update.',
      mediaRelevanceScore: 5,
      priorityScore: 10,
    });

    const dubMatches = matchArticleToWatchlist(dubbing, [
      'ai-dubbing-localization',
      'ctv-advertising',
    ]);
    assert.deepEqual(
      dubMatches.map((t) => t.id),
      ['ai-dubbing-localization']
    );
    assert.equal(matchArticleToWatchlist(unrelated).length, 0);
  });

  it('groups watchlist matches by topic and ranks highest Intelligence Score first', () => {
    const nowMs = Date.now();
    const olderLower = makeArticle({
      articleId: 'WL-OLD',
      headline: 'Small blog tests CTV ad insertion plugin',
      description: 'Early experiment for connected TV.',
      sourceTier: 3,
      priorityScore: 35,
      mediaRelevanceScore: 40,
      publicationDate: new Date(nowMs - 5 * 86400 * 1000).toISOString(),
    });
    const newerHigher = makeArticle({
      articleId: 'WL-NEW',
      headline: 'Major streaming platform launches dynamic CTV advertising tech',
      description: 'Contextual ad targeting improves AVOD yield across connected TV.',
      sourceTier: 1,
      priorityScore: 90,
      mediaRelevanceScore: 92,
      publicationDate: new Date(nowMs - 2 * 3600 * 1000).toISOString(),
    });

    const groups = groupWatchlistMatches(
      [olderLower, newerHigher],
      ['ctv-advertising', 'virtual-production'],
      { maxPerTopic: 3, nowMs }
    );
    assert.equal(groups.length, 1);
    assert.equal(groups[0].topic.id, 'ctv-advertising');
    assert.deepEqual(
      groups[0].articles.map((a) => a.articleId),
      ['WL-NEW', 'WL-OLD']
    );
  });
});

describe('Story-to-trend decision guidance', () => {
  it('attaches whatChanged, potentialImplication, and suggestedInvestigation to rule-based trends', () => {
    const nowIso = new Date().toISOString();
    const articles = [
      makeArticle({
        articleId: 'TR-1',
        headline: 'AI dubbing workflow cuts localization turnaround',
        publisher: 'Publisher Alpha',
        articleUrl: 'https://alpha.example.com/1',
        publicationDate: nowIso,
      }),
      makeArticle({
        articleId: 'TR-2',
        headline: 'Multilingual lip-sync and subtitle automation expands',
        publisher: 'Publisher Beta',
        articleUrl: 'https://beta.example.com/2',
        publicationDate: nowIso,
      }),
    ];

    const clusters = detectRuleBasedTrends(articles, { minArticles: 2 });
    assert.equal(clusters.length, 1);
    const guidance = getTrendDecisionGuidance(clusters[0].area);
    assert.equal(clusters[0].whatChanged, guidance.whatChanged);
    assert.equal(clusters[0].potentialImplication, guidance.potentialImplication);
    assert.equal(clusters[0].suggestedInvestigation, guidance.suggestedInvestigation);
    assert.ok(clusters[0].whatChanged && clusters[0].whatChanged.length > 10);
    assert.ok(clusters[0].suggestedInvestigation && clusters[0].suggestedInvestigation.length > 10);
  });
});

describe('Daily briefing watchlist integration', () => {
  it('surfaces matched watched topics in digest payload, HTML, and plaintext with escaping', () => {
    const dubbingArticle = makeArticle({
      articleId: 'DIG-1',
      headline: 'New AI dubbing launch <script>alert(1)</script>',
      description: 'Automated lip-sync and subtitle workflow update.',
      publisher: 'Variety',
      articleUrl: 'https://variety.example.com/dubbing',
    });
    const generalArticle = makeArticle({
      articleId: 'DIG-2',
      primaryCategory: 'AI Research & Academia',
      headline: 'New theorem on matrix multiplication bounds',
      description: 'Academic paper on theoretical complexity.',
      publisher: 'arXiv',
      articleUrl: 'https://arxiv.example.org/abs/0000.0000',
      mediaRelevanceScore: 10,
      priorityScore: 40,
    });

    const withWatchlist = buildDailyDigest(
      [dubbingArticle, generalArticle],
      makeSettings({ watchedTopics: ['ai-dubbing-localization', 'virtual-production'] }),
      'https://app.example.com'
    );

    assert.ok(withWatchlist.watchlistSection);
    assert.equal(withWatchlist.watchlistSection.totalMatches, 1);
    assert.equal(withWatchlist.watchlistSection.matches[0].topic.id, 'ai-dubbing-localization');
    assert.ok(withWatchlist.htmlBody.includes('TECHNOLOGY WATCHLIST UPDATES'));
    assert.ok(withWatchlist.htmlBody.includes('AI dubbing and localization'));
    assert.equal(withWatchlist.htmlBody.includes('<script>alert(1)</script>'), false);
    assert.ok(withWatchlist.htmlBody.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(withWatchlist.textBody.includes('TECHNOLOGY WATCHLIST UPDATES'));

    const withoutWatchlist = buildDailyDigest(
      [dubbingArticle, generalArticle],
      makeSettings({ watchedTopics: [] }),
      'https://app.example.com'
    );
    assert.equal(withoutWatchlist.watchlistSection, undefined);
    assert.equal(withoutWatchlist.htmlBody.includes('TECHNOLOGY WATCHLIST UPDATES'), false);
    assert.equal(withoutWatchlist.textBody.includes('TECHNOLOGY WATCHLIST UPDATES'), false);
  });
});
