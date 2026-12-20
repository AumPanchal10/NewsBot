export type SourceGroupCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export type PrimaryCategory =
  | 'AI Companies & Labs'
  | 'AI Research & Academia'
  | 'Global AI & Technology News'
  | 'Media & Entertainment AI'
  | 'Major Studios & Entertainment Giants'
  | 'AI Products & Developer Tools';

export type PriorityLevel = 'HIGH PRIORITY' | 'MEDIUM PRIORITY' | 'LOW PRIORITY';

export type SourceTier = 1 | 2 | 3;

export type EndpointFormat = 'RSS' | 'Atom' | 'arXiv API' | 'Google News RSS';

export type ValidationStatus = 'Valid' | 'Warning' | 'Failed' | 'Unchecked';

export type RegionCode = 'WORLDWIDE' | 'US' | 'UK' | 'IN' | 'CA' | 'AU';

export type NoNewsBehavior = 'skip' | 'short_notice';

export interface SourceRecord {
  sourceId: string;
  sourceName: string;
  sourceGroup: SourceGroupCode;
  category: PrimaryCategory;
  websiteUrl: string;
  endpointUrl: string;
  endpointFormat: EndpointFormat;
  region: RegionCode;
  language: string;
  sourceTier: SourceTier;
  active: boolean;
  lastChecked: string | null;
  lastSuccessfulFetch: string | null;
  lastHttpStatus: number | null;
  articlesDiscovered: number;
  validationStatus: ValidationStatus;
  errorDetails: string;
  notes?: string;
}

export interface RelatedCoverage {
  publisher: string;
  url: string;
  sourceTier: SourceTier;
}

export interface ArticleRecord {
  articleId: string;
  dateCollected: string;
  publicationDate: string;
  publicationDateEstimated: boolean;
  primaryCategory: PrimaryCategory;
  secondaryTags: string[];
  mediaSubcategories: string[];
  headline: string;
  publisher: string;
  sourceId: string;
  sourceGroup: SourceGroupCode;
  sourceTier: SourceTier;
  region: RegionCode;
  description: string;
  articleUrl: string;
  /** Optional publisher/article thumbnail URL (only rendered when valid https://). */
  imageUrl?: string;
  priority: PriorityLevel;
  priorityScore: number;
  scoreReasons: string[];
  mediaRelevanceScore: number;
  duplicateGroupId: string;
  relatedCoverage: RelatedCoverage[];
  manuallyRecategorized?: boolean;
  aiAnalysis?: ArticleAiAnalysis;
}

export type IndustryRelevanceArea =
  | 'localization'
  | 'production'
  | 'streaming'
  | 'advertising'
  | 'discovery'
  | 'infrastructure'
  | 'studios'
  | 'research'
  | 'technology';

export type RelevanceConfidence = 'High' | 'Medium' | 'Low';

export type AssessmentTimeHorizon = 'Immediate' | 'Medium-term' | 'Long-term';

export interface IndustryRelevanceInfo {
  level: 'High' | 'Medium' | 'Low';
  area: IndustryRelevanceArea;
  label: string;
  note: string;
  confidence: RelevanceConfidence;
  confidenceScore: number;
  confidenceLabel: string;
  matchedSignals: string[];
  stage: 'rule-based';
}

export interface Stage2RelevanceAssessment {
  level: 'High' | 'Medium' | 'Low';
  confidence: RelevanceConfidence;
  businessFunction: string;
  explanation: string;
  /** AI-generated evidence summary derived from source metadata (not a verbatim quote). */
  supportingEvidence: string;
  /** @deprecated Legacy field retained only for backward-compatible rendering of older cached analyses. */
  evidenceQuote?: string;
  sourcePublisher: string;
  sourceUrl: string;
}

export interface IntelligenceScoreResult {
  total: number;
  tier: 'High' | 'Medium' | 'Low';
  breakdown: {
    businessRelevance: number;
    industryImpact: number;
    sourceCredibility: number;
    recency: number;
    strategicOpportunity: number;
  };
  weightsNote: string;
}

export interface OpportunityRiskAssessment {
  businessOpportunity: string;
  operationalImpact: string;
  financialImpact: string;
  technicalFeasibility: string;
  risk: string;
  timeHorizon: AssessmentTimeHorizon;
}

export interface ParamountRelevanceAssessment {
  streaming: string;
  contentProduction: string;
  advertising: string;
  localization: string;
  contentIntelligence: string;
  infrastructure: string;
  disclaimer: string;
}

export interface ArticleAiAnalysis {
  analyzedAt: string;
  model: string;
  isAiGenerated?: true;
  relevanceAssessment?: Stage2RelevanceAssessment;
  opportunityRiskAssessment?: OpportunityRiskAssessment;
  paramountRelevance?: ParamountRelevanceAssessment;
  whyItMatters: {
    whatHappened: string;
    whyItMatters: string;
    whoIsAffected: string;
    whatCouldHappenNext: string;
  };
  industryImpact: {
    affectedAreas: string[];
    opportunities: string[];
    risks: string[];
    practicalApplications: string[];
    studioStreamingNote: string;
  };
}

export interface WeeklyExecutiveBriefing {
  briefingId: string;
  generatedAt: string;
  model: string;
  isAiGenerated?: true;
  periodLabel: string;
  articleCountAnalyzed: number;
  fiveImportantDevelopments: Array<{
    sourceArticleId?: string;
    headline: string;
    publisher: string;
    articleUrl: string;
    summary: string;
    relevanceLabel: string;
  }>;
  emergingTrends: string[];
  industryImplications: string[];
  notableCompanyAnnouncements: string[];
  discussionQuestions: string[];
}

export interface TrendSupportingArticle {
  sourceArticleId: string;
  headline: string;
  publisher: string;
  articleUrl: string;
  publicationDate: string;
}

export type TrendClassification = 'multi-publisher-trend' | 'single-source-development';

export interface EmergingTrendItem {
  trendId: string;
  title: string;
  businessArea: string;
  summary: string;
  whyItMatters: string;
  suggestedInvestigation?: string;
  timeHorizon: AssessmentTimeHorizon;
  articleCount: number;
  publisherCount: number;
  publishers: string[];
  supportingArticles: TrendSupportingArticle[];
  classification?: TrendClassification;
  confidence?: RelevanceConfidence;
  confidenceScore?: number;
  confidenceReason?: string;
}

export interface EmergingTrendReport {
  reportId: string;
  generatedAt: string;
  model: string;
  isAiGenerated: true;
  periodLabel: string;
  articleCountAnalyzed: number;
  trends: EmergingTrendItem[];
  singleSourceDevelopments?: EmergingTrendItem[];
}

export interface RuleBasedTrendCluster {
  clusterId: string;
  title: string;
  area: IndustryRelevanceArea;
  articleCount: number;
  publisherCount: number;
  publishers: string[];
  articles: TrendSupportingArticle[];
  classification?: TrendClassification;
  confidence?: RelevanceConfidence;
  confidenceScore?: number;
  confidenceReason?: string;
  whatChanged?: string;
  potentialImplication?: string;
  suggestedInvestigation?: string;
}

export type TrendMovementStatus =
  | 'Rising'
  | 'Stable'
  | 'Declining'
  | 'New'
  | 'Single-source';

export interface WeeklyTrendMovementRow {
  clusterId: string;
  title: string;
  area: IndustryRelevanceArea;
  previousCount: number;
  currentCount: number;
  previousPublisherCount: number;
  currentPublisherCount: number;
  previousPublishers: string[];
  currentPublishers: string[];
  delta: number;
  percentChange?: number | null;
  dailySeries?: Array<{ date: string; label: string; count: number }>;
  movement: TrendMovementStatus;
  diversityNote: string;
}

export interface WeeklyTrendMovementReport {
  windowDays: number;
  previousWindowStart: string;
  previousWindowEnd: string;
  currentWindowStart: string;
  currentWindowEnd: string;
  previousWindowArticles: number;
  currentWindowArticles: number;
  hasPreviousBaseline: boolean;
  rows: WeeklyTrendMovementRow[];
}

export type TechnologyWatchlistTopicId =
  | 'generative-video'
  | 'ai-dubbing-localization'
  | 'virtual-production'
  | 'ai-content-discovery'
  | 'ctv-advertising'
  | 'ai-agents-production'
  | 'cloud-rendering-infra';

export interface TechnologyWatchlistTopic {
  id: TechnologyWatchlistTopicId;
  label: string;
  description: string;
  keywords: string[];
}

export interface WatchlistMatchGroup {
  topic: TechnologyWatchlistTopic;
  articles: ArticleRecord[];
}

export interface DiscussionPackDevelopment {
  sourceArticleId: string;
  headline: string;
  publisher: string;
  articleUrl: string;
  whyItMatters: string;
}

export interface DiscussionPackDeepDive {
  sourceArticleId: string;
  headline: string;
  publisher: string;
  articleUrl: string;
  howItWorks: string;
  limitationsAndMaturity: string;
}

export interface ExecutiveDiscussionPack {
  packId: string;
  generatedAt: string;
  model: string;
  isAiGenerated: true;
  title: string;
  sessionDurationLabel: string;
  periodLabel: string;
  articleCountAnalyzed: number;
  topDevelopments: DiscussionPackDevelopment[];
  technologyDeepDive: DiscussionPackDeepDive;
  mediaApplications: {
    production: string;
    streaming: string;
    advertising: string;
    localization: string;
    opportunities: string[];
    risks: string[];
  };
  discussionQuestions: {
    workflowImplementation: string;
    barriers: string;
    experimentIdea: string;
  };
  suggestedNextSteps: {
    researchTask: string;
    prototypeOpportunity: string;
    followUpTopic: string;
  };
}

export type AiOperationType =
  | 'article_analysis'
  | 'weekly_briefing'
  | 'trend_detection'
  | 'discussion_pack';

export type AiCostStatus = 'measured' | 'estimated' | 'zero' | 'unknown';

export interface AiFailureRecord {
  at: string;
  userId?: string;
  operation: AiOperationType;
  errorCode: string;
  reason: string;
  timedOut: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  /** null means provider cost is unknown (distinct from confirmed 0). */
  costUsd: number | null;
  /** Actual or conservative fallback USD counted against the daily budget. */
  budgetCostUsd: number;
  costStatus: AiCostStatus;
}

export interface AiOperationUsageSummary {
  requests: number;
  successfulRequests?: number;
  failedRequests: number;
  timedOutRequests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  failedCostUsd?: number;
  failedTokens?: number;
  unknownCostRequests?: number;
  zeroCostRequests?: number;
  avgDurationMs: number;
}

export interface AiUsageSummary {
  dateKey: string;
  requestsToday: number;
  successfulRequests?: number;
  failedRequests?: number;
  /** successfulRequests + failedRequests (excludes pre-provider rejections and pre-dispatch cancellations). */
  totalAttempts?: number;
  maxDailyRequests: number;
  userRequestsToday: number;
  userFailedRequests?: number;
  userTotalAttempts?: number;
  userActiveReservations?: number;
  maxDailyUserRequests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  successfulCostUsd?: number;
  failedCostUsd?: number;
  failedTokens?: number;
  unknownCostRequests?: number;
  zeroCostRequests?: number;
  costStatus?: AiCostStatus;
  dailyBudgetUsd: number;
  tokensEstimated: boolean;
  budgetExceeded: boolean;
  timedOutRequests?: number;
  reservedRequests?: number;
  activeReservations?: number;
  expiredReservations?: number;
  preProviderRejections?: number;
  reservedCostUsd?: number;
  byOperation?: Partial<Record<AiOperationType, AiOperationUsageSummary>>;
  errorCounts?: Record<string, number>;
  recentFailures?: AiFailureRecord[];
}

export interface CategoryRuleConfig {
  id: string;
  category: PrimaryCategory;
  groupCode: SourceGroupCode;
  enabled: boolean;
  priorityWeight: number;
  accentColor: string;
  description: string;
  keywords: string[];
}

export interface MediaSubcategoryRule {
  code: string;
  name: string;
  keywords: string[];
}

export type WorkspaceRole = 'admin' | 'editor' | 'viewer';

export type EmailDeliveryProvider = 'auto' | 'gmail' | 'sendgrid' | 'postmark' | 'resend';

export interface WorkspaceSummary {
  workspaceId: string;
  name: string;
  role: WorkspaceRole;
  memberCount: number;
  createdAt: string;
}

export interface WorkspaceMemberView {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  joinedAt: string;
  hasPassword: boolean;
}

export interface ServerEmailCapabilities {
  sendgridConfigured: boolean;
  postmarkConfigured: boolean;
  resendConfigured: boolean;
  anyConfigured: boolean;
  fromAddress: string;
}

export interface WorkspaceUser {
  userId?: string;
  name: string;
  email: string;
  googleConnected?: boolean;
  hasPassword?: boolean;
  activeWorkspaceId?: string;
  activeWorkspaceName?: string;
  role?: WorkspaceRole;
  workspaces?: WorkspaceSummary[];
}

export interface AppSettings {
  workspaceName?: string;
  setupCompleted: boolean;
  walkthroughCompleted: boolean;
  userName: string;
  userEmail: string;
  automationActive: boolean;
  recipientEmail: string;
  emailDeliveryProvider?: EmailDeliveryProvider;
  timezone: string;
  deliveryHour: number;
  deliveryMinute: number;
  lookbackHours: number;
  maxArticlesInDigest: number;
  regions: RegionCode[];
  language: string;
  enabledCategories: PrimaryCategory[];
  watchedTopics?: TechnologyWatchlistTopicId[];
  noNewsBehavior: NoNewsBehavior;
  archiveRetentionDays: number;
  spreadsheetId: string;
  spreadsheetUrl: string;
  lastDigestSentAt: string | null;
  lastDigestFingerprint: string | null;
  nextScheduledRun: string | null;
}

export interface ExecutionLog {
  executionId: string;
  executionStart: string;
  executionEnd: string;
  durationMs: number;
  executionStatus: 'Success' | 'Partial Success' | 'Failed' | 'Skipped';
  triggerType: 'Manual' | 'Scheduled' | 'Setup Health Check';
  sourcesAttempted: number;
  successfulSources: number;
  failedSources: number;
  articlesDiscovered: number;
  articlesAccepted: number;
  duplicatesRemoved: number;
  emailStatus: 'Sent' | 'Skipped (No New Articles)' | 'Not Triggered' | 'Failed' | 'Duplicate Guarded';
  errorDetails: string;
  feedErrors: Array<{ sourceId: string; sourceName: string; error: string }>;
}

export interface WeeklyInsightRecord {
  insightId: string;
  articleId: string;
  headline: string;
  publisher: string;
  primaryCategory: PrimaryCategory;
  mediaRelevanceScore: number;
  articleUrl: string;
  sessionNote: string;
  addedAt: string;
}

export interface DigestSection {
  title: string;
  subtitle: string;
  accentColor: string;
  isMediaSpotlight?: boolean;
  articles: ArticleRecord[];
}

export interface DiscussionTopic {
  headline: string;
  publisher: string;
  articleUrl: string;
  category: PrimaryCategory;
  questions: string[];
}

export interface DigestPayload {
  generatedAt: string;
  dateLabel: string;
  coveragePeriod: string;
  totalNewArticles: number;
  sourcesCoveredCount: number;
  topDevelopments: ArticleRecord[];
  watchlistSection?: {
    watchedTopics: TechnologyWatchlistTopic[];
    matches: WatchlistMatchGroup[];
    totalMatches: number;
  };
  sections: DigestSection[];
  discussionTopics: DiscussionTopic[];
  subject: string;
  htmlBody: string;
  textBody: string;
  fingerprint: string;
}

export interface HealthCheckItem {
  id: string;
  label: string;
  status: 'passed' | 'warning' | 'failed';
  detail: string;
}

export interface HealthCheckReport {
  checkedAt: string;
  overallStatus: 'healthy' | 'degraded' | 'failed';
  checks: HealthCheckItem[];
}
