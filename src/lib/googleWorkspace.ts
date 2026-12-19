import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import type {
  AppSettings,
  ArticleRecord,
  CategoryRuleConfig,
  ExecutionLog,
  SourceRecord,
  WeeklyInsightRecord,
} from '../shared/types';

export const SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/gmail.send',
];

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

let isSigningIn = false;
let cachedAccessToken: string | null = null;

export function initGoogleAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthCleared?: () => void
) {
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onAuthSuccess?.(user, cachedAccessToken);
    } else if (!isSigningIn) {
      if (!user) cachedAccessToken = null;
      onAuthCleared?.();
    }
  });
}

export const GOOGLE_PROJECT_ID = firebaseConfig.projectId;

export async function googleSignIn(): Promise<{ user: User; accessToken: string }> {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google sign-in completed, but no Workspace access token was returned.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    if (
      code.includes('access-denied') ||
      rawMsg.toLowerCase().includes('access_denied') ||
      rawMsg.toLowerCase().includes('verification')
    ) {
      throw new Error(
        `Error 403 (access_denied): Google Cloud project "${firebaseConfig.projectId}" is in Testing mode. Add your Google email under OAuth Consent Screen -> Audience -> Test users, or sign in with your name and email to use local intelligence archiving.`
      );
    }
    throw err instanceof Error ? err : new Error('Google sign-in failed.');
  } finally {
    isSigningIn = false;
  }
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export async function googleSignOut(): Promise<void> {
  await auth.signOut();
  cachedAccessToken = null;
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sendHtmlEmailViaGmail(params: {
  accessToken: string;
  toEmail: string;
  subject: string;
  htmlBody: string;
  textBody: string;
}): Promise<{ id: string }> {
  const boundary = `ai_daily_${Date.now().toString(36)}`;
  const mime = [
    `To: ${params.toEmail}`,
    `Subject: =?UTF-8?B?${btoa(unescape(encodeURIComponent(params.subject)))}?=`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    params.textBody,
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: 7bit',
    '',
    params.htmlBody,
    '',
    `--${boundary}--`,
  ].join('\r\n');

  const raw = encodeBase64Url(mime);
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ raw }),
  });

  if (!res.ok) {
    const errPayload = await res.json().catch(() => ({}));
    const detail = errPayload?.error?.message || `Gmail API returned HTTP ${res.status}.`;
    throw new Error(detail);
  }
  return res.json();
}

const SHEET_TABS_ORDER = [
  'NEWS_ARCHIVE',
  'SOURCE_REGISTRY',
  'APP_SETTINGS',
  'EXECUTION_LOGS',
  'CATEGORY_CONFIG',
  'WEEKLY_INSIGHTS',
] as const;

export async function createOrSyncIntelligenceSpreadsheet(params: {
  accessToken: string;
  existingSpreadsheetId?: string;
  settings: AppSettings;
  sources: SourceRecord[];
  categories: CategoryRuleConfig[];
  archive: ArticleRecord[];
  logs: ExecutionLog[];
  weeklyInsights: WeeklyInsightRecord[];
}): Promise<{ spreadsheetId: string; spreadsheetUrl: string; rowsWritten: number }> {
  const { accessToken } = params;
  let spreadsheetId = params.existingSpreadsheetId || '';
  let spreadsheetUrl = '';
  let existingSheetTitles = new Set<string>();

  // 1. Check existing spreadsheet if ID present
  if (spreadsheetId) {
    const checkRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetId,spreadsheetUrl,sheets.properties.title`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (checkRes.ok) {
      const meta = await checkRes.json();
      spreadsheetId = meta.spreadsheetId;
      spreadsheetUrl = meta.spreadsheetUrl;
      existingSheetTitles = new Set(
        (meta.sheets || []).map((s: { properties?: { title?: string } }) => s.properties?.title || '')
      );
    } else {
      spreadsheetId = '';
    }
  }

  // 2. Create spreadsheet if missing
  if (!spreadsheetId) {
    const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        properties: { title: 'AI Intelligence Database' },
        sheets: SHEET_TABS_ORDER.map((title) => ({
          properties: {
            title,
            gridProperties: { frozenRowCount: 1 },
          },
        })),
      }),
    });

    if (!createRes.ok) {
      const err = await createRes.json().catch(() => ({}));
      throw new Error(err?.error?.message || `Google Sheets API returned HTTP ${createRes.status}.`);
    }

    const created = await createRes.json();
    spreadsheetId = created.spreadsheetId;
    spreadsheetUrl = created.spreadsheetUrl;
    existingSheetTitles = new Set(SHEET_TABS_ORDER);
  } else {
    // Ensure any missing tabs are added before writing
    const missing = SHEET_TABS_ORDER.filter((t) => !existingSheetTitles.has(t));
    if (missing.length > 0) {
      await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: missing.map((title) => ({
            addSheet: {
              properties: {
                title,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          })),
        }),
      });
    }
  }

  // 3. Prepare tabular datasets for all 6 tabs
  const newsRows = [
    [
      'Article ID',
      'Date Collected',
      'Publication Date',
      'Primary Category',
      'Secondary Tags',
      'Headline',
      'Publisher',
      'Source Group',
      'Source Tier',
      'Description / Abstract',
      'Article URL',
      'Priority',
      'Media Relevance Score',
      'Duplicate Group ID',
    ],
    ...params.archive.slice(0, 500).map((a) => [
      a.articleId,
      a.dateCollected,
      a.publicationDate,
      a.primaryCategory,
      a.secondaryTags.join(', '),
      a.headline,
      a.publisher,
      a.sourceGroup,
      String(a.sourceTier),
      a.description,
      a.articleUrl,
      a.priority,
      String(a.mediaRelevanceScore),
      a.duplicateGroupId,
    ]),
  ];

  const sourceRows = [
    [
      'Source ID',
      'Source Name',
      'Source Group',
      'Category',
      'Website URL',
      'Endpoint URL',
      'Region',
      'Language',
      'Source Tier',
      'Active Status',
      'Last Checked',
      'Last Successful Fetch',
      'Last HTTP Status',
      'Articles Discovered',
      'Validation Status',
      'Error Details',
    ],
    ...params.sources.map((s) => [
      s.sourceId,
      s.sourceName,
      s.sourceGroup,
      s.category,
      s.websiteUrl,
      s.endpointUrl,
      s.region,
      s.language,
      String(s.sourceTier),
      s.active ? 'TRUE' : 'FALSE',
      s.lastChecked || '',
      s.lastSuccessfulFetch || '',
      s.lastHttpStatus ? String(s.lastHttpStatus) : '',
      String(s.articlesDiscovered),
      s.validationStatus,
      s.errorDetails,
    ]),
  ];

  const settingsRows = [
    ['Key', 'Value', 'Updated At'],
    ...Object.entries(params.settings).map(([k, v]) => [k, JSON.stringify(v), new Date().toISOString()]),
  ];

  const logsRows = [
    [
      'Execution ID',
      'Execution Start',
      'Execution End',
      'Execution Status',
      'Sources Attempted',
      'Successful Sources',
      'Failed Sources',
      'Articles Discovered',
      'Articles Accepted',
      'Duplicates Removed',
      'Email Status',
      'Error Details',
    ],
    ...params.logs.slice(0, 100).map((l) => [
      l.executionId,
      l.executionStart,
      l.executionEnd,
      l.executionStatus,
      String(l.sourcesAttempted),
      String(l.successfulSources),
      String(l.failedSources),
      String(l.articlesDiscovered),
      String(l.articlesAccepted),
      String(l.duplicatesRemoved),
      l.emailStatus,
      l.errorDetails,
    ]),
  ];

  const categoryRows = [
    ['Category ID', 'Category Name', 'Group', 'Enabled', 'Priority Weight', 'Keywords'],
    ...params.categories.map((c) => [
      c.id,
      c.category,
      c.groupCode,
      c.enabled ? 'TRUE' : 'FALSE',
      String(c.priorityWeight),
      c.keywords.join(', '),
    ]),
  ];

  const insightRows = [
    ['Insight ID', 'Article ID', 'Headline', 'Publisher', 'Category', 'Media Score', 'URL', 'Notes', 'Added At'],
    ...params.weeklyInsights.map((w) => [
      w.insightId,
      w.articleId,
      w.headline,
      w.publisher,
      w.primaryCategory,
      String(w.mediaRelevanceScore),
      w.articleUrl,
      w.sessionNote,
      w.addedAt,
    ]),
  ];

  const valueRanges = [
    { range: 'NEWS_ARCHIVE!A1', values: newsRows },
    { range: 'SOURCE_REGISTRY!A1', values: sourceRows },
    { range: 'APP_SETTINGS!A1', values: settingsRows },
    { range: 'EXECUTION_LOGS!A1', values: logsRows },
    { range: 'CATEGORY_CONFIG!A1', values: categoryRows },
    { range: 'WEEKLY_INSIGHTS!A1', values: insightRows },
  ];

  const batchRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: valueRanges,
      }),
    }
  );

  if (!batchRes.ok) {
    const err = await batchRes.json().catch(() => ({}));
    throw new Error(err?.error?.message || `Failed to write tabs (HTTP ${batchRes.status}).`);
  }

  const rowsWritten =
    newsRows.length +
    sourceRows.length +
    settingsRows.length +
    logsRows.length +
    categoryRows.length +
    insightRows.length;

  return { spreadsheetId, spreadsheetUrl, rowsWritten };
}
