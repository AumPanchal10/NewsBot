import type {
  AiUsageSummary,
  AppSettings,
  ArticleAiAnalysis,
  ArticleRecord,
  CategoryRuleConfig,
  DigestPayload,
  EmergingTrendReport,
  ExecutionLog,
  ExecutiveDiscussionPack,
  HealthCheckReport,
  PrimaryCategory,
  RegionCode,
  RuleBasedTrendCluster,
  ServerEmailCapabilities,
  SourceGroupCode,
  SourceRecord,
  TechnologyWatchlistTopicId,
  WeeklyExecutiveBriefing,
  WeeklyInsightRecord,
  WorkspaceMemberView,
  WorkspaceRole,
  WorkspaceSummary,
  WorkspaceUser,
} from '../shared/types';

export interface BootstrapResponse {
  settings: AppSettings;
  sources: SourceRecord[];
  categories: CategoryRuleConfig[];
  archive: ArticleRecord[];
  logs: ExecutionLog[];
  weeklyInsights: WeeklyInsightRecord[];
  weeklyBriefings?: WeeklyExecutiveBriefing[];
  trendReports?: EmergingTrendReport[];
  discussionPacks?: ExecutiveDiscussionPack[];
  isCollecting: boolean;
  activeWorkspaceId: string;
  activeWorkspaceName: string;
  role: WorkspaceRole;
  workspaces: WorkspaceSummary[];
  emailCapabilities: ServerEmailCapabilities;
  geminiConfigured?: boolean;
  aiUsage?: AiUsageSummary;
}

export interface AuthStatusResponse {
  authenticated: boolean;
  user: WorkspaceUser | null;
  hasRegisteredAccount: boolean;
  hasPassword: boolean;
  hasExistingSetup: boolean;
  savedProfile: { name: string; email: string } | null;
  emailCapabilities: ServerEmailCapabilities;
}

// Keep workspace session token strictly in memory (never localStorage/sessionStorage)
let sessionToken: string | null = null;
let onUnauthorizedCallback: (() => void) | null = null;

export function setApiSessionToken(token: string | null): void {
  sessionToken = token;
}

export function setOnUnauthorized(cb: (() => void) | null): void {
  onUnauthorizedCallback = cb;
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (sessionToken) {
    headers.Authorization = `Bearer ${sessionToken}`;
  }
  const res = await fetch(url, {
    ...options,
    headers: {
      ...headers,
      ...(options?.headers as Record<string, string> | undefined),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && sessionToken && onUnauthorizedCallback) {
    sessionToken = null;
    onUnauthorizedCallback();
  }
  if (!res.ok) {
    throw new Error(data?.error || `Request failed with status ${res.status}`);
  }
  return data as T;
}

export const api = {
  getAuthStatus: () => requestJson<AuthStatusResponse>('/api/auth/status'),

  register: (payload: { name: string; email: string; password: string }) =>
    requestJson<{ sessionToken: string; user: WorkspaceUser; settings: AppSettings }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  loginWithPassword: (payload: { email: string; password: string }) =>
    requestJson<{ sessionToken: string; user: WorkspaceUser; settings: AppSettings }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  forgotPassword: (email: string) =>
    requestJson<{ ok: boolean; emailDispatched: boolean; message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (payload: { token: string; newPassword: string }) =>
    requestJson<{ ok: boolean; message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  loginWithGoogle: (accessToken: string) =>
    requestJson<{ sessionToken: string; user: WorkspaceUser; settings: AppSettings }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ accessToken }),
    }),

  updatePassword: (payload: { currentPassword?: string; newPassword: string }) =>
    requestJson<{ ok: boolean; sessionToken: string; user: WorkspaceUser }>('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  logout: () =>
    requestJson<{ ok: boolean }>('/api/auth/logout', {
      method: 'POST',
    }),

  listWorkspaces: () =>
    requestJson<{ activeWorkspaceId: string; role: WorkspaceRole; workspaces: WorkspaceSummary[] }>(
      '/api/workspaces'
    ),

  createWorkspace: (name: string) =>
    requestJson<{ sessionToken: string; user: WorkspaceUser; workspace: WorkspaceSummary }>(
      '/api/workspaces',
      {
        method: 'POST',
        body: JSON.stringify({ name }),
      }
    ),

  switchWorkspace: (workspaceId: string) =>
    requestJson<{ sessionToken: string; user: WorkspaceUser }>('/api/workspaces/switch', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    }),

  listWorkspaceMembers: () =>
    requestJson<{
      workspaceId: string;
      workspaceName: string;
      currentUserRole: WorkspaceRole;
      members: WorkspaceMemberView[];
    }>('/api/workspaces/current/members'),

  inviteMember: (payload: { name?: string; email: string; role: WorkspaceRole }) =>
    requestJson<{ members: WorkspaceMemberView[] }>('/api/workspaces/current/members', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateMemberRole: (memberKey: string, role: WorkspaceRole) =>
    requestJson<{ members: WorkspaceMemberView[] }>(
      `/api/workspaces/current/members/${encodeURIComponent(memberKey)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      }
    ),

  removeMember: (memberKey: string) =>
    requestJson<{ members: WorkspaceMemberView[] }>(
      `/api/workspaces/current/members/${encodeURIComponent(memberKey)}`,
      {
        method: 'DELETE',
      }
    ),

  createMemberResetLink: (memberKey: string) =>
    requestJson<{ email: string; resetToken: string; expiresInMinutes: number }>(
      `/api/workspaces/current/members/${encodeURIComponent(memberKey)}/reset-link`,
      {
        method: 'POST',
      }
    ),

  getBootstrap: () => requestJson<BootstrapResponse>('/api/bootstrap'),

  runCollection: (triggerType: 'Manual' | 'Setup Health Check' = 'Manual') =>
    requestJson<{
      log: ExecutionLog;
      acceptedArticles: ArticleRecord[];
      sources: SourceRecord[];
      archiveCount: number;
    }>('/api/collect', {
      method: 'POST',
      body: JSON.stringify({ triggerType }),
    }),

  validateSource: (payload: {
    endpointUrl: string;
    sourceName?: string;
    sourceId?: string;
    requireHttps?: boolean;
  }) =>
    requestJson<{
      valid: boolean;
      httpStatus: number | null;
      detectedFormat: string;
      sampleCount: number;
      sampleTitle?: string;
      error?: string;
    }>('/api/sources/validate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  addSource: (payload: {
    sourceName: string;
    websiteUrl: string;
    endpointUrl: string;
    sourceGroup: SourceGroupCode;
    category: PrimaryCategory;
    region: RegionCode;
    sourceTier: 1 | 2 | 3;
  }) =>
    requestJson<SourceRecord>('/api/sources', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSource: (sourceId: string, partial: Partial<SourceRecord>) =>
    requestJson<SourceRecord>(`/api/sources/${encodeURIComponent(sourceId)}`, {
      method: 'PATCH',
      body: JSON.stringify(partial),
    }),

  deleteSource: (sourceId: string) =>
    requestJson<{ deleted: boolean }>(`/api/sources/${encodeURIComponent(sourceId)}`, {
      method: 'DELETE',
    }),

  updateCategory: (
    categoryId: string,
    partial: { enabled?: boolean; priorityWeight?: number; keywords?: string[] }
  ) =>
    requestJson<{ category: CategoryRuleConfig; enabledCategories: PrimaryCategory[] }>(
      `/api/categories/${encodeURIComponent(categoryId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(partial),
      }
    ),

  recategorizeArticle: (
    articleId: string,
    payload: { primaryCategory: PrimaryCategory; secondaryTags?: string[] }
  ) =>
    requestJson<ArticleRecord>(`/api/articles/${encodeURIComponent(articleId)}/recategorize`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  saveWeeklyInsight: (articleId: string, sessionNote: string) =>
    requestJson<WeeklyInsightRecord>('/api/weekly-insights', {
      method: 'POST',
      body: JSON.stringify({ articleId, sessionNote }),
    }),

  deleteWeeklyInsight: (insightId: string) =>
    requestJson<{ deleted: boolean }>(`/api/weekly-insights/${encodeURIComponent(insightId)}`, {
      method: 'DELETE',
    }),

  updateSettings: (partial: Partial<AppSettings>) =>
    requestJson<AppSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(partial),
    }),

  updateWatchlist: (watchedTopics: TechnologyWatchlistTopicId[]) =>
    requestJson<{ watchedTopics: TechnologyWatchlistTopicId[] }>('/api/watchlist', {
      method: 'PATCH',
      body: JSON.stringify({ watchedTopics }),
    }),

  previewDigest: () => requestJson<DigestPayload>('/api/digest/preview'),

  sendDigestViaServer: (payload?: { isTest?: boolean; toEmail?: string }) =>
    requestJson<{ ok: boolean; provider: string; messageId?: string; settings?: AppSettings }>(
      '/api/digest/send',
      {
        method: 'POST',
        body: JSON.stringify(payload || {}),
      }
    ),

  recordDigestSent: (payload: { fingerprint?: string; status: string; updateLatestLog?: boolean }) =>
    requestJson<{ ok: boolean; settings: AppSettings }>('/api/digest/record-sent', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  runHealthCheck: () =>
    requestJson<HealthCheckReport>('/api/health-check', {
      method: 'POST',
    }),

  analyzeArticle: (articleId: string, force = false) =>
    requestJson<{
      articleId: string;
      cached: boolean;
      deduplicated?: boolean;
      aiAnalysis: ArticleAiAnalysis;
      aiUsage?: AiUsageSummary;
    }>(
      `/api/articles/${encodeURIComponent(articleId)}/analyze`,
      {
        method: 'POST',
        body: JSON.stringify({ force }),
      }
    ),

  getWeeklyBriefings: () =>
    requestJson<{
      briefings: WeeklyExecutiveBriefing[];
      geminiConfigured: boolean;
      aiUsage?: AiUsageSummary;
    }>('/api/briefing/weekly'),

  generateWeeklyBriefing: () =>
    requestJson<{
      briefing: WeeklyExecutiveBriefing;
      briefings: WeeklyExecutiveBriefing[];
      aiUsage?: AiUsageSummary;
    }>('/api/briefing/weekly', {
      method: 'POST',
    }),

  getTrends: () =>
    requestJson<{
      trendReports: EmergingTrendReport[];
      ruleBasedClusters: RuleBasedTrendCluster[];
      geminiConfigured: boolean;
      aiUsage?: AiUsageSummary;
    }>('/api/trends'),

  detectTrends: () =>
    requestJson<{
      report: EmergingTrendReport;
      trendReports: EmergingTrendReport[];
      aiUsage?: AiUsageSummary;
    }>('/api/trends/detect', {
      method: 'POST',
    }),

  getDiscussionPacks: () =>
    requestJson<{
      discussionPacks: ExecutiveDiscussionPack[];
      geminiConfigured: boolean;
      aiUsage?: AiUsageSummary;
    }>('/api/discussion-pack'),

  generateDiscussionPack: () =>
    requestJson<{
      pack: ExecutiveDiscussionPack;
      discussionPacks: ExecutiveDiscussionPack[];
      aiUsage?: AiUsageSummary;
    }>('/api/discussion-pack', {
      method: 'POST',
    }),
};
