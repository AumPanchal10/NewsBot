import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { computeIndustryRelevance } from '../shared/industryRelevance.ts';
import type {
  ArticleAiAnalysis,
  ArticleRecord,
  IndustryRelevanceArea,
  WeeklyExecutiveBriefing,
} from '../shared/types.ts';

const INSIGHTS_MODEL = 'gemini-helium';

const ALLOWED_AREAS: IndustryRelevanceArea[] = [
  'localization',
  'production',
  'streaming',
  'advertising',
  'discovery',
  'infrastructure',
  'studios',
  'research',
  'technology',
];

const AREA_DISPLAY_LABELS: Record<IndustryRelevanceArea, string> = {
  localization: 'Localization & dubbing',
  production: 'Content production',
  streaming: 'Streaming & personalization',
  advertising: 'Advertising',
  discovery: 'Content discovery',
  infrastructure: 'Media infrastructure',
  studios: 'Studios & slate',
  research: 'AI research & models',
  technology: 'AI products & tools',
};

export class AiInsightError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 502) {
    super(message);
    this.name = 'AiInsightError';
    this.statusCode = statusCode;
  }
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiInsightError(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to generate AI briefings.',
      503
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function mapGeminiError(err: unknown): AiInsightError {
  if (err instanceof AiInsightError) return err;
  const rawMessage = err instanceof Error ? err.message : String(err || 'AI generation failed.');
  const lower = rawMessage.toLowerCase();
  if (lower.includes('429') || lower.includes('quota') || lower.includes('rate limit')) {
    return new AiInsightError(
      'AI analysis quota was temporarily reached. Please try again shortly.',
      429
    );
  }
  if (lower.includes('401') || lower.includes('403') || lower.includes('api key')) {
    return new AiInsightError(
      'GEMINI_API_KEY appears invalid or unauthorized. Please check Settings > Secrets.',
      503
    );
  }
  return new AiInsightError(`AI analysis failed: ${rawMessage.slice(0, 220)}`, 502);
}

function clampStringList(value: unknown, maxItems: number, maxLen = 240): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item || '').trim().slice(0, maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function parseJsonObject<T>(rawText: string | undefined): T {
  const cleaned = String(rawText || '').trim();
  if (!cleaned) {
    throw new AiInsightError('AI model returned an empty response.', 502);
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    throw new AiInsightError('AI model returned malformed JSON. Please retry.', 502);
  }
}

const ARTICLE_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    whatHappened: { type: 'string' },
    whyItMatters: { type: 'string' },
    whoIsAffected: { type: 'string' },
    whatCouldHappenNext: { type: 'string' },
    affectedAreas: {
      type: 'array',
      items: { type: 'string' },
    },
    opportunities: {
      type: 'array',
      items: { type: 'string' },
    },
    risks: {
      type: 'array',
      items: { type: 'string' },
    },
    practicalApplications: {
      type: 'array',
      items: { type: 'string' },
    },
    studioStreamingNote: { type: 'string' },
  },
  required: [
    'whatHappened',
    'whyItMatters',
    'whoIsAffected',
    'whatCouldHappenNext',
    'affectedAreas',
    'opportunities',
    'risks',
    'practicalApplications',
    'studioStreamingNote',
  ],
};

interface RawArticleAnalysisPayload {
  whatHappened?: string;
  whyItMatters?: string;
  whoIsAffected?: string;
  whatCouldHappenNext?: string;
  affectedAreas?: string[];
  opportunities?: string[];
  risks?: string[];
  practicalApplications?: string[];
  studioStreamingNote?: string;
}

export async function analyzeArticleWithGemini(article: ArticleRecord): Promise<ArticleAiAnalysis> {
  const client = getGeminiClient();
  const baseline = computeIndustryRelevance(article);

  const prompt = [
    'You are an executive analyst writing a concise, factual briefing for technology and Media & Entertainment leaders.',
    'Analyze ONLY the provided article details. Do not invent facts or claim any official Paramount initiative unless the source explicitly confirms it.',
    'Keep each answer crisp, practical, and easy to scan (1-2 sentences for string fields, 2-3 short items for array fields).',
    `Allowed affectedAreas values: ${ALLOWED_AREAS.join(', ')}.`,
    '',
    `Headline: ${article.headline}`,
    `Publisher: ${article.publisher}`,
    `Category: ${article.primaryCategory}`,
    `Tags: ${(article.secondaryTags || []).join(', ') || 'None'}`,
    `Published: ${article.publicationDate}`,
    `Rule-based industry relevance: ${baseline.label}`,
    `Description: ${article.description || 'No description provided.'}`,
  ].join('\n');

  try {
    const interaction = await client.interactions.create({
      model: INSIGHTS_MODEL,
      input: prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: ARTICLE_ANALYSIS_SCHEMA,
      },
    });

    const parsed = parseJsonObject<RawArticleAnalysisPayload>(interaction.output_text);
    const filteredAreas = (Array.isArray(parsed.affectedAreas) ? parsed.affectedAreas : [])
      .map((a) => String(a || '').trim())
      .filter((a) => ALLOWED_AREAS.includes(a as IndustryRelevanceArea))
      .map((a) => AREA_DISPLAY_LABELS[a as IndustryRelevanceArea])
      .slice(0, 4);

    return {
      analyzedAt: new Date().toISOString(),
      model: INSIGHTS_MODEL,
      whyItMatters: {
        whatHappened: String(parsed.whatHappened || '').trim().slice(0, 500),
        whyItMatters: String(parsed.whyItMatters || '').trim().slice(0, 500),
        whoIsAffected: String(parsed.whoIsAffected || '').trim().slice(0, 400),
        whatCouldHappenNext: String(parsed.whatCouldHappenNext || '').trim().slice(0, 500),
      },
      industryImpact: {
        affectedAreas:
          filteredAreas.length > 0 ? filteredAreas : [AREA_DISPLAY_LABELS[baseline.area]],
        opportunities: clampStringList(parsed.opportunities, 3),
        risks: clampStringList(parsed.risks, 3),
        practicalApplications: clampStringList(parsed.practicalApplications, 3),
        studioStreamingNote: String(parsed.studioStreamingNote || baseline.note).trim().slice(0, 420),
      },
    };
  } catch (err) {
    throw mapGeminiError(err);
  }
}

const WEEKLY_BRIEFING_SCHEMA = {
  type: 'object',
  properties: {
    fiveImportantDevelopments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          headline: { type: 'string' },
          summary: { type: 'string' },
          relevanceLabel: { type: 'string' },
          articleId: { type: 'string' },
        },
        required: ['headline', 'summary', 'relevanceLabel'],
      },
    },
    emergingTrends: {
      type: 'array',
      items: { type: 'string' },
    },
    industryImplications: {
      type: 'array',
      items: { type: 'string' },
    },
    notableCompanyAnnouncements: {
      type: 'array',
      items: { type: 'string' },
    },
    discussionQuestions: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: [
    'fiveImportantDevelopments',
    'emergingTrends',
    'industryImplications',
    'notableCompanyAnnouncements',
    'discussionQuestions',
  ],
};

interface RawWeeklyBriefingPayload {
  fiveImportantDevelopments?: Array<{
    headline?: string;
    summary?: string;
    relevanceLabel?: string;
    articleId?: string;
  }>;
  emergingTrends?: string[];
  industryImplications?: string[];
  notableCompanyAnnouncements?: string[];
  discussionQuestions?: string[];
}

export async function generateWeeklyBriefingWithGemini(
  articles: ArticleRecord[],
  periodLabel: string
): Promise<WeeklyExecutiveBriefing> {
  if (articles.length === 0) {
    throw new AiInsightError(
      'Not enough recent articles are archived yet. Run a collection first, then generate the weekly briefing.',
      400
    );
  }

  const client = getGeminiClient();
  const topArticles = [...articles]
    .sort(
      (a, b) =>
        b.priorityScore + b.mediaRelevanceScore * 0.4 -
        (a.priorityScore + a.mediaRelevanceScore * 0.4)
    )
    .slice(0, 15);

  const articleById = new Map(topArticles.map((a) => [a.articleId, a]));
  const articleDigest = topArticles
    .map((a, idx) => {
      const rel = computeIndustryRelevance(a);
      return [
        `${idx + 1}. [id=${a.articleId}] ${a.headline}`,
        `   Publisher: ${a.publisher} | Category: ${a.primaryCategory} | Relevance: ${rel.label}`,
        `   Summary: ${(a.description || '').slice(0, 240)}`,
      ].join('\n');
    })
    .join('\n');

  const prompt = [
    'Prepare a concise Weekly Executive Briefing for AI and Media & Entertainment stakeholders.',
    'Use ONLY the provided articles. Do not claim any official Paramount initiative unless an article explicitly confirms it.',
    'Return up to 5 important developments (referencing the matching articleId when applicable), 3-4 emerging technology trends, 3-4 industry implications (production, streaming, localization, discovery, ads, infrastructure), up to 5 notable company announcements (short single-line strings), and 3-4 thoughtful team discussion questions.',
    `Period: ${periodLabel}`,
    '',
    'Articles:',
    articleDigest,
  ].join('\n');

  try {
    const interaction = await client.interactions.create({
      model: INSIGHTS_MODEL,
      input: prompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: WEEKLY_BRIEFING_SCHEMA,
      },
    });

    const parsed = parseJsonObject<RawWeeklyBriefingPayload>(interaction.output_text);

    return {
      briefingId: `BRF-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex')}`,
      generatedAt: new Date().toISOString(),
      periodLabel,
      model: INSIGHTS_MODEL,
      articleCountAnalyzed: topArticles.length,
      fiveImportantDevelopments: (Array.isArray(parsed.fiveImportantDevelopments)
        ? parsed.fiveImportantDevelopments
        : []
      )
        .slice(0, 5)
        .map((item) => {
          const matched = item.articleId ? articleById.get(item.articleId) : undefined;
          return {
            headline: String(item.headline || matched?.headline || '').trim().slice(0, 200),
            publisher: matched?.publisher || 'Industry Briefing',
            articleUrl: matched?.articleUrl || '',
            summary: String(item.summary || '').trim().slice(0, 360),
            relevanceLabel: String(item.relevanceLabel || '').trim().slice(0, 80),
          };
        })
        .filter((item) => Boolean(item.headline)),
      emergingTrends: clampStringList(parsed.emergingTrends, 5),
      industryImplications: clampStringList(parsed.industryImplications, 5),
      notableCompanyAnnouncements: clampStringList(parsed.notableCompanyAnnouncements, 5),
      discussionQuestions: clampStringList(parsed.discussionQuestions, 5),
    };
  } catch (err) {
    throw mapGeminiError(err);
  }
}
