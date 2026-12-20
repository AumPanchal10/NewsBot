import { classifyAndScoreArticle, isAiRelevantForBroadFeed } from './classifierAndScorer.ts';
import { createArticleId, canonicalizeUrl, deduplicateArticles } from './deduplicator.ts';
import { fetchAndParseSource } from './feedEngine.ts';
import {
  acquireCollectionLease,
  isCollectionLeaseOwner,
  loadDatabase,
  mutateDatabase,
  releaseCollectionLease,
  renewCollectionLease,
  type WorkspaceRecord,
} from './storage.ts';
import type { ArticleRecord, ExecutionLog, HealthCheckReport } from '../shared/types.ts';

const activeWorkspaceLocks = new Set<string>();
const COLLECTION_HEARTBEAT_MS = 60 * 1000;

export function isCollectionLocked(workspaceId = 'ws-default'): boolean {
  return activeWorkspaceLocks.has(workspaceId);
}

function getWorkspaceOrThrow(workspaces: WorkspaceRecord[], workspaceId?: string): WorkspaceRecord {
  const ws = workspaceId
    ? workspaces.find((w) => w.workspaceId === workspaceId)
    : workspaces[0];
  if (!ws) {
    throw new Error('Workspace not found.');
  }
  return ws;
}

export async function runCollectionPipeline(
  triggerType: ExecutionLog['triggerType'] = 'Manual',
  workspaceId?: string
): Promise<{
  log: ExecutionLog;
  acceptedArticles: ArticleRecord[];
}> {
  const initialDb = await loadDatabase();
  const initialWs = getWorkspaceOrThrow(initialDb.workspaces, workspaceId);
  const lockKey = initialWs.workspaceId;

  if (activeWorkspaceLocks.has(lockKey)) {
    throw new Error('A collection run is already in progress for this workspace.');
  }

  const leaseAcquired = await acquireCollectionLease(lockKey);
  if (!leaseAcquired) {
    throw new Error('A collection run is already in progress for this workspace on another instance.');
  }

  activeWorkspaceLocks.add(lockKey);
  const startMs = Date.now();
  const executionStart = new Date(startMs).toISOString();
  const executionId = `EXE-${startMs.toString(36).toUpperCase()}`;
  let leaseLost = false;
  const heartbeatTimer = setInterval(() => {
    renewCollectionLease(lockKey)
      .then((renewed) => {
        if (!renewed) leaseLost = true;
      })
      .catch(() => undefined);
  }, COLLECTION_HEARTBEAT_MS);
  heartbeatTimer.unref?.();

  try {
    const db = await loadDatabase();
    const ws = getWorkspaceOrThrow(db.workspaces, lockKey);
    const activeSources = ws.sources.filter((s) => s.active).map((s) => ({ ...s }));
    const enabledCategories = new Set(ws.settings.enabledCategories);
    const cutoffMs = startMs - Math.max(24, ws.settings.lookbackHours) * 3600 * 1000;
    const isInitialArchiveEmpty = ws.archive.length === 0;
    const categoriesSnapshot = ws.categories;

    const feedErrors: Array<{ sourceId: string; sourceName: string; error: string }> = [];
    const candidateArticles: ArticleRecord[] = [];
    let successfulSources = 0;
    let failedSources = 0;
    let articlesDiscovered = 0;

    // Fetch in bounded batches of 4 to stay polite to external RSS servers
    const batchSize = 4;
    for (let i = 0; i < activeSources.length; i += batchSize) {
      const batch = activeSources.slice(i, i + batchSize);
      const results = await Promise.all(batch.map((src) => fetchAndParseSource(src)));

      for (let j = 0; j < batch.length; j++) {
        const source = batch[j];
        const res = results[j];
        const checkedIso = new Date().toISOString();
        source.lastChecked = checkedIso;
        source.lastHttpStatus = res.httpStatus;

        if (!res.success) {
          failedSources += 1;
          source.validationStatus = 'Failed';
          source.errorDetails = res.error || 'Unknown feed error';
          feedErrors.push({
            sourceId: source.sourceId,
            sourceName: source.sourceName,
            error: source.errorDetails,
          });
          continue;
        }

        successfulSources += 1;
        source.lastSuccessfulFetch = checkedIso;
        source.validationStatus = res.items.length > 0 ? 'Valid' : 'Warning';
        source.errorDetails = res.items.length === 0 ? 'Feed returned 0 items.' : '';

        let sourceAccepted = 0;
        for (const rawItem of res.items) {
          const pubMs = Date.parse(rawItem.publicationDate) || startMs;
          // Allow up to 7 days on initial empty archive so first run always populates rich live articles
          const effectiveCutoff = isInitialArchiveEmpty ? startMs - 7 * 24 * 3600 * 1000 : cutoffMs;
          if (!rawItem.publicationDateEstimated && pubMs < effectiveCutoff) {
            continue;
          }
          if (!isAiRelevantForBroadFeed(rawItem, source)) {
            continue;
          }

          articlesDiscovered += 1;
          const canon = canonicalizeUrl(rawItem.link);
          const articleId = createArticleId(canon, rawItem.title);
          const classified = classifyAndScoreArticle(
            rawItem,
            source,
            categoriesSnapshot,
            articleId,
            checkedIso
          );

          if (!enabledCategories.has(classified.primaryCategory)) {
            continue;
          }

          candidateArticles.push(classified);
          sourceAccepted += 1;
        }

        source.articlesDiscovered = (source.articlesDiscovered || 0) + sourceAccepted;
      }
    }

    const sourceUpdates = new Map(activeSources.map((s) => [s.sourceId, s]));
    const endMs = Date.now();
    const executionStatus: ExecutionLog['executionStatus'] =
      successfulSources === 0 && activeSources.length > 0
        ? 'Failed'
        : failedSources > 0
          ? 'Partial Success'
          : 'Success';

    const resultPayload = await mutateDatabase((txDb) => {
      if (leaseLost || !isCollectionLeaseOwner(txDb, lockKey)) {
        throw new Error('Collection lease was lost before finalizing run.');
      }
      const targetWs = getWorkspaceOrThrow(txDb.workspaces, lockKey);
      for (const src of targetWs.sources) {
        const updated = sourceUpdates.get(src.sourceId);
        if (updated) {
          src.lastChecked = updated.lastChecked;
          src.lastHttpStatus = updated.lastHttpStatus;
          src.lastSuccessfulFetch = updated.lastSuccessfulFetch;
          src.validationStatus = updated.validationStatus;
          src.errorDetails = updated.errorDetails;
          src.articlesDiscovered = updated.articlesDiscovered;
        }
      }

      const dedup = deduplicateArticles(candidateArticles, targetWs.archive);
      const updatedById = new Map(dedup.updatedExisting.map((item) => [item.articleId, item]));
      const refreshedExisting = targetWs.archive.map(
        (existing) => updatedById.get(existing.articleId) ?? existing
      );
      targetWs.archive = [...dedup.accepted, ...refreshedExisting].sort(
        (a, b) => Date.parse(b.publicationDate) - Date.parse(a.publicationDate)
      );

      const log: ExecutionLog = {
        executionId,
        executionStart,
        executionEnd: new Date(endMs).toISOString(),
        durationMs: endMs - startMs,
        executionStatus,
        triggerType,
        sourcesAttempted: activeSources.length,
        successfulSources,
        failedSources,
        articlesDiscovered,
        articlesAccepted: dedup.accepted.length,
        duplicatesRemoved: dedup.duplicatesRemoved,
        emailStatus: 'Not Triggered',
        errorDetails:
          feedErrors.length > 0
            ? `${feedErrors.length} feed(s) encountered errors; remaining ${successfulSources} succeeded.`
            : '',
        feedErrors,
      };

      targetWs.logs.unshift(log);
      return {
        log,
        acceptedArticles: dedup.accepted,
      };
    });

    return resultPayload;
  } finally {
    clearInterval(heartbeatTimer);
    activeWorkspaceLocks.delete(lockKey);
    await releaseCollectionLease(lockKey).catch(() => undefined);
  }
}

export async function runSystemHealthCheck(workspaceId?: string): Promise<HealthCheckReport> {
  const db = await loadDatabase();
  const ws = getWorkspaceOrThrow(db.workspaces, workspaceId);
  const checks: HealthCheckReport['checks'] = [];

  // 1. Archive & Workspace Readiness
  checks.push({
    id: 'db_store',
    label: 'Workspace Store & Schema Readiness',
    status: 'passed',
    detail: `Workspace "${ws.name}" active (${ws.archive.length} articles, ${ws.members.length} member(s)). ${
      ws.settings.spreadsheetId
        ? `Linked to Google Sheet (${ws.settings.spreadsheetId}).`
        : 'Google Sheet link optional.'
    }`,
  });

  // 2. Active sources & live feed test
  const active = ws.sources.filter((s) => s.active);
  let liveFeedPassed = false;
  let testedDetail = 'No active sources enabled.';
  if (active.length > 0) {
    const sampleTargets = [
      active.find((s) => s.sourceId === 'SRC-A01') || active[0],
      active.find((s) => s.sourceId === 'SRC-B01') || active[Math.min(1, active.length - 1)],
    ];
    for (const target of sampleTargets) {
      const res = await fetchAndParseSource(target);
      if (res.success && res.items.length > 0) {
        liveFeedPassed = true;
        testedDetail = `${target.sourceName} returned ${res.items.length} live ${res.detectedFormat} items.`;
        break;
      }
    }
    if (!liveFeedPassed) {
      testedDetail = 'Sample live feeds could not be reached from this environment right now.';
    }
  }

  checks.push({
    id: 'feed_parser',
    label: 'Live Feed Fetcher & XML Parser',
    status: liveFeedPassed ? 'passed' : 'warning',
    detail: testedDetail,
  });

  // 3. Classifier & Deduplication Engine
  const sampleRaw = {
    title: 'NVIDIA introduces AI dubbing and OTT video metadata acceleration pipeline',
    link: 'https://blogs.nvidia.com/test-health-check',
    description: 'New generative video and streaming personalization workflow for broadcast media.',
    pubDateRaw: new Date().toUTCString(),
    publicationDate: new Date().toISOString(),
    publicationDateEstimated: false,
    publisher: 'NVIDIA Official Blog',
  };
  const classified = classifyAndScoreArticle(
    sampleRaw,
    ws.sources[0],
    ws.categories,
    'HEALTH-TEST',
    new Date().toISOString()
  );
  const dedupCheck = deduplicateArticles([classified, { ...classified }], []);

  checks.push({
    id: 'classifier_dedup',
    label: 'Categorization, Media Scoring & Deduplication',
    status:
      classified.mediaRelevanceScore >= 40 && dedupCheck.duplicatesRemoved === 1
        ? 'passed'
        : 'failed',
    detail: `Classified as ${classified.primaryCategory} (Media Relevance ${classified.mediaRelevanceScore}/100) and merged 1 duplicate.`,
  });

  // 4. Timezone & Recipient Email
  const hasEmail = Boolean(ws.settings.recipientEmail);
  checks.push({
    id: 'email_schedule',
    label: 'Recipient Email & Timezone Configuration',
    status: hasEmail ? 'passed' : 'warning',
    detail: hasEmail
      ? `Recipient ${ws.settings.recipientEmail} · ${ws.settings.timezone} at ${String(
          ws.settings.deliveryHour
        ).padStart(2, '0')}:${String(ws.settings.deliveryMinute).padStart(2, '0')}`
      : 'Recipient email not configured yet.',
  });

  const failedCount = checks.filter((c) => c.status === 'failed').length;
  const warningCount = checks.filter((c) => c.status === 'warning').length;

  return {
    checkedAt: new Date().toISOString(),
    overallStatus: failedCount > 0 ? 'failed' : warningCount > 0 ? 'degraded' : 'healthy',
    checks,
  };
}
