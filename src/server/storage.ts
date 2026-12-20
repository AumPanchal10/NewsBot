import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getDefaultCategoryRules, getDefaultSettings } from './config.ts';
import { getDefaultSources } from './sourceRegistry.ts';
import type {
  AiCostStatus,
  AiFailureRecord,
  AiOperationType,
  AiOperationUsageSummary,
  AiUsageSummary,
  AppSettings,
  ArticleRecord,
  CategoryRuleConfig,
  EmergingTrendReport,
  ExecutionLog,
  ExecutiveDiscussionPack,
  SourceRecord,
  WeeklyExecutiveBriefing,
  WeeklyInsightRecord,
  WorkspaceMemberView,
  WorkspaceRole,
  WorkspaceSummary,
} from '../shared/types.ts';

export const CURRENT_SCHEMA_VERSION = 2;
export const INSTANCE_ID =
  process.env.INSTANCE_ID?.trim() ||
  `${os.hostname().slice(0, 24)}-${process.pid}-${crypto.randomBytes(3).toString('hex')}`;

export interface AuthAccountRecord {
  userId: string;
  name: string;
  email: string;
  passwordHash?: string;
  googleLinked?: boolean;
  sessionEpoch?: number;
  createdAt: string;
}

export interface WorkspaceMemberRecord {
  userId: string;
  email: string;
  name: string;
  role: WorkspaceRole;
  joinedAt: string;
}

export interface DailyAiUsageUserRecord {
  requests: number;
  failedRequests?: number;
  timedOutRequests?: number;
  unknownCostRequests?: number;
  zeroCostRequests?: number;
  expiredReservations?: number;
  preProviderRejections?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens: number;
  estimatedCostUsd: number;
  failedCostUsd?: number;
}

export interface DailyAiUsageOperationRecord {
  requests: number;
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
  totalDurationMs: number;
}

export interface AiReservationRecord {
  reservationId: string;
  ownerToken: string;
  userId: string;
  operation: AiOperationType;
  reservedCostUsd: number;
  createdAtMs: number;
  expiresAtMs: number;
  renewalCount?: number;
  lastRenewedAtMs?: number;
}

export interface AiReservationOutcomeRecord {
  reservationId: string;
  status: 'settled' | 'released' | 'expired';
  atMs: number;
  userId?: string;
}

export interface DailyAiUsageRecord {
  dateKey: string;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  successfulCostUsd?: number;
  failedCostUsd?: number;
  failedTokens?: number;
  unknownCostRequests?: number;
  zeroCostRequests?: number;
  expiredReservations?: number;
  preProviderRejections?: number;
  tokensEstimated: boolean;
  failedRequests?: number;
  timedOutRequests?: number;
  pendingReservations?: AiReservationRecord[];
  reservationOutcomes?: AiReservationOutcomeRecord[];
  byOperation?: Partial<Record<AiOperationType, DailyAiUsageOperationRecord>>;
  errorCounts?: Record<string, number>;
  recentFailures?: AiFailureRecord[];
  byUser: Record<string, DailyAiUsageUserRecord>;
  updatedAt: string;
}

export interface AiFailureAccountingInput {
  operation: AiOperationType;
  userId?: string;
  ownerToken?: string;
  /** Whether the request actually reached the AI provider before failing/cancelling. */
  providerInvoked?: boolean;
  timedOut?: boolean;
  cancelled?: boolean;
  errorCode?: string;
  reason?: string;
  inputTokens?: number | null;
  outputTokens?: number | null;
  totalTokens?: number | null;
  /** null means provider cost is unknown (distinct from confirmed zero cost). */
  costUsd?: number | null;
  /** Conservative USD fallback charged to the daily budget when costUsd is null. */
  budgetCostUsd?: number;
  costStatus?: AiCostStatus;
  estimated?: boolean;
  durationMs?: number;
}

export interface WorkspaceRecord {
  workspaceId: string;
  name: string;
  createdBy: string;
  createdAt: string;
  members: WorkspaceMemberRecord[];
  settings: AppSettings;
  sources: SourceRecord[];
  categories: CategoryRuleConfig[];
  archive: ArticleRecord[];
  logs: ExecutionLog[];
  weeklyInsights: WeeklyInsightRecord[];
  weeklyBriefings: WeeklyExecutiveBriefing[];
  trendReports: EmergingTrendReport[];
  discussionPacks?: ExecutiveDiscussionPack[];
  aiUsage: DailyAiUsageRecord[];
}

export interface PasswordResetRecord {
  tokenHash: string;
  userId: string;
  email: string;
  expiresAt: number;
  createdAt: string;
}

export interface RevokedSessionRecord {
  jti: string;
  expiresAt: number;
  revokedAt: string;
}

export type ScheduledDeliveryStatus =
  | 'claimed'
  | 'collecting'
  | 'sent'
  | 'skipped'
  | 'duplicate_guarded'
  | 'failed';

export interface ScheduledDeliveryRecord {
  idempotencyKey: string;
  workspaceId: string;
  dateKey: string;
  status: ScheduledDeliveryStatus;
  ownerInstanceId: string;
  leaseExpiresAt: number;
  attemptCount: number;
  executionId?: string;
  digestFingerprint?: string;
  emailStatus?: ExecutionLog['emailStatus'];
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CollectionLockRecord {
  workspaceId: string;
  ownerInstanceId: string;
  leaseExpiresAt: number;
  startedAt: string;
}

export interface RateLimitBucketRecord {
  key: string;
  count: number;
  resetAt: number;
}

export interface PersistentDatabase {
  schemaVersion: number;
  users: AuthAccountRecord[];
  workspaces: WorkspaceRecord[];
  passwordResets: PasswordResetRecord[];
  revokedSessions: RevokedSessionRecord[];
  scheduledDeliveries: ScheduledDeliveryRecord[];
  collectionLocks: CollectionLockRecord[];
  rateLimits: RateLimitBucketRecord[];
}

const LOCK_STALE_MS = 30 * 1000;
const LOCK_RETRY_MS = 25;
const LOCK_TIMEOUT_MS = 10 * 1000;
const MAX_REVOKED_RECORDS = 5000;
const MAX_DELIVERY_RECORDS = 2000;
const MAX_RATE_LIMIT_BUCKETS = 10000;

function getStoragePaths(): { dataDir: string; dbPath: string; lockPath: string } {
  const dataDir = process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.resolve(process.cwd(), 'data');
  return {
    dataDir,
    dbPath: path.join(dataDir, 'store.json'),
    lockPath: path.join(dataDir, 'store.lock'),
  };
}

let memoryCache: PersistentDatabase | null = null;
let cachedMtimeMs = 0;
let cachedDbPath = '';
let writeQueue: Promise<unknown> = Promise.resolve();

export function resetStorageCacheForTesting(): void {
  memoryCache = null;
  cachedMtimeMs = 0;
  cachedDbPath = '';
}

function normalizeSources(rawSources: unknown): SourceRecord[] {
  const defaults = getDefaultSources();
  const loaded = Array.isArray(rawSources) && rawSources.length > 0 ? (rawSources as SourceRecord[]) : defaults;
  const defaultById = new Map(defaults.map((s) => [s.sourceId, s]));
  const merged = loaded.map((src) => {
    const def = defaultById.get(src.sourceId);
    if (def && def.endpointUrl !== src.endpointUrl && !src.sourceId.startsWith('SRC-CUSTOM-')) {
      return { ...src, endpointUrl: def.endpointUrl, notes: def.notes };
    }
    return src;
  });
  for (const def of defaults) {
    if (!merged.some((s) => s.sourceId === def.sourceId)) {
      merged.push(def);
    }
  }
  return merged;
}

function normalizeCategoriesAndSettings(
  rawCategories: unknown,
  rawSettings: Partial<AppSettings> | undefined,
  workspaceName: string
): { categories: CategoryRuleConfig[]; settings: AppSettings } {
  const defaultCats = getDefaultCategoryRules();
  const defaultSettings = getDefaultSettings();
  const loadedCats =
    Array.isArray(rawCategories) && rawCategories.length > 0
      ? (rawCategories as CategoryRuleConfig[])
      : defaultCats;

  const mergedCategories = [...loadedCats];
  const newlyAddedCategoryNames: AppSettings['enabledCategories'] = [];
  for (const defCat of defaultCats) {
    if (!mergedCategories.some((c) => c.id === defCat.id)) {
      mergedCategories.push(defCat);
      newlyAddedCategoryNames.push(defCat.category);
    }
  }

  const mergedSettings: AppSettings = {
    ...defaultSettings,
    ...(rawSettings || {}),
    workspaceName: (
      rawSettings?.workspaceName ||
      workspaceName ||
      defaultSettings.workspaceName ||
      'Primary Intelligence Workspace'
    ).trim(),
  };

  if (newlyAddedCategoryNames.length > 0) {
    const enabledSet = new Set(mergedSettings.enabledCategories);
    for (const name of newlyAddedCategoryNames) enabledSet.add(name);
    mergedSettings.enabledCategories = [...enabledSet];
  }

  return { categories: mergedCategories, settings: mergedSettings };
}

export function createWorkspaceRecord(params: {
  workspaceId?: string;
  name: string;
  owner: { userId: string; name: string; email: string };
}): WorkspaceRecord {
  const now = new Date().toISOString();
  const cleanName = params.name.trim() || 'Intelligence Workspace';
  const settings = getDefaultSettings();
  settings.workspaceName = cleanName;
  settings.userName = params.owner.name;
  settings.userEmail = params.owner.email;
  settings.recipientEmail = params.owner.email;

  return {
    workspaceId: params.workspaceId || `ws-${crypto.randomBytes(5).toString('hex')}`,
    name: cleanName,
    createdBy: params.owner.userId,
    createdAt: now,
    members: [
      {
        userId: params.owner.userId,
        email: params.owner.email.toLowerCase(),
        name: params.owner.name,
        role: 'admin',
        joinedAt: now,
      },
    ],
    settings,
    sources: getDefaultSources(),
    categories: getDefaultCategoryRules(),
    archive: [],
    logs: [],
    weeklyInsights: [],
    weeklyBriefings: [],
    trendReports: [],
    discussionPacks: [],
    aiUsage: [],
  };
}

export function createInitialDatabase(): PersistentDatabase {
  const now = new Date().toISOString();
  const defaultSettings = getDefaultSettings();
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    users: [],
    passwordResets: [],
    revokedSessions: [],
    scheduledDeliveries: [],
    collectionLocks: [],
    rateLimits: [],
    workspaces: [
      {
        workspaceId: 'ws-default',
        name: defaultSettings.workspaceName || 'Primary Intelligence Workspace',
        createdBy: '',
        createdAt: now,
        members: [],
        settings: defaultSettings,
        sources: getDefaultSources(),
        categories: getDefaultCategoryRules(),
        archive: [],
        logs: [],
        weeklyInsights: [],
        weeklyBriefings: [],
        trendReports: [],
        discussionPacks: [],
        aiUsage: [],
      },
    ],
  };
}

function pruneEphemeralRecords(db: PersistentDatabase, nowMs = Date.now()): void {
  db.passwordResets = (db.passwordResets || []).filter((r) => r.expiresAt > nowMs);
  db.revokedSessions = (db.revokedSessions || [])
    .filter((r) => r.expiresAt > nowMs)
    .slice(-MAX_REVOKED_RECORDS);
  db.collectionLocks = (db.collectionLocks || []).filter((l) => l.leaseExpiresAt > nowMs);
  const cutoffMs = nowMs - 90 * 24 * 3600 * 1000;
  db.scheduledDeliveries = (db.scheduledDeliveries || [])
    .filter((d) => Date.parse(d.updatedAt) >= cutoffMs || d.leaseExpiresAt > nowMs)
    .slice(-MAX_DELIVERY_RECORDS);
  db.rateLimits = (db.rateLimits || [])
    .filter((b) => b.resetAt > nowMs)
    .slice(-MAX_RATE_LIMIT_BUCKETS);

  const aiUsageCutoff = new Date(nowMs - 30 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  for (const ws of db.workspaces || []) {
    if (!Array.isArray(ws.aiUsage)) {
      ws.aiUsage = [];
    } else {
      ws.aiUsage = ws.aiUsage.filter((u) => u.dateKey >= aiUsageCutoff).slice(-31);
      for (const rec of ws.aiUsage) {
        if (Array.isArray(rec.pendingReservations) && rec.pendingReservations.length > 0) {
          expireStaleReservations(rec, nowMs);
        }
      }
    }
  }
}

/**
 * Pure migration/normalization helper that converts either a legacy single-tenant
 * store object or an older v1 multi-workspace object into schemaVersion 2 without
 * losing archived articles, sources, settings, logs, or weekly insights.
 */
export function normalizeOrMigrateDatabase(parsed: Record<string, unknown>): {
  db: PersistentDatabase;
  migrated: boolean;
} {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  // Case 1: Multi-workspace schema (v1 or v2)
  if (Array.isArray(parsed.workspaces)) {
    const priorVersion = Number(parsed.schemaVersion || 1);
    const users: AuthAccountRecord[] = Array.isArray(parsed.users)
      ? (parsed.users as AuthAccountRecord[]).map((u) => ({
          userId: String(u.userId || `usr-${crypto.randomBytes(5).toString('hex')}`),
          name: String(u.name || ''),
          email: String(u.email || '').toLowerCase(),
          passwordHash: typeof u.passwordHash === 'string' ? u.passwordHash : undefined,
          googleLinked: Boolean(u.googleLinked),
          sessionEpoch: Number.isInteger(u.sessionEpoch) && (u.sessionEpoch as number) >= 0 ? u.sessionEpoch : 0,
          createdAt: String(u.createdAt || nowIso),
        }))
      : [];

    const workspaces: WorkspaceRecord[] = (parsed.workspaces as WorkspaceRecord[]).map((ws) => {
      const wsName = String(ws.name || ws.settings?.workspaceName || 'Primary Intelligence Workspace');
      const { categories, settings } = normalizeCategoriesAndSettings(
        ws.categories,
        ws.settings,
        wsName
      );
      return {
        workspaceId: String(ws.workspaceId || `ws-${crypto.randomBytes(5).toString('hex')}`),
        name: wsName,
        createdBy: String(ws.createdBy || ''),
        createdAt: String(ws.createdAt || nowIso),
        members: Array.isArray(ws.members)
          ? ws.members.map((m) => ({
              userId: String(m.userId || ''),
              email: String(m.email || '').toLowerCase(),
              name: String(m.name || ''),
              role: (['admin', 'editor', 'viewer'].includes(m.role) ? m.role : 'viewer') as WorkspaceRole,
              joinedAt: String(m.joinedAt || nowIso),
            }))
          : [],
        settings,
        sources: normalizeSources(ws.sources),
        categories,
        archive: Array.isArray(ws.archive) ? ws.archive : [],
        logs: Array.isArray(ws.logs) ? ws.logs : [],
        weeklyInsights: Array.isArray(ws.weeklyInsights) ? ws.weeklyInsights : [],
        weeklyBriefings: Array.isArray(ws.weeklyBriefings) ? ws.weeklyBriefings : [],
        trendReports: Array.isArray(ws.trendReports) ? ws.trendReports : [],
        discussionPacks: Array.isArray(ws.discussionPacks) ? ws.discussionPacks : [],
        aiUsage: Array.isArray(ws.aiUsage) ? ws.aiUsage : [],
      };
    });

    const db: PersistentDatabase = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      users,
      workspaces: workspaces.length > 0 ? workspaces : createInitialDatabase().workspaces,
      passwordResets: Array.isArray(parsed.passwordResets)
        ? (parsed.passwordResets as PasswordResetRecord[])
        : [],
      revokedSessions: Array.isArray(parsed.revokedSessions)
        ? (parsed.revokedSessions as RevokedSessionRecord[])
        : [],
      scheduledDeliveries: Array.isArray(parsed.scheduledDeliveries)
        ? (parsed.scheduledDeliveries as ScheduledDeliveryRecord[])
        : [],
      collectionLocks: Array.isArray(parsed.collectionLocks)
        ? (parsed.collectionLocks as CollectionLockRecord[])
        : [],
      rateLimits: Array.isArray(parsed.rateLimits)
        ? (parsed.rateLimits as RateLimitBucketRecord[])
        : [],
    };
    pruneEphemeralRecords(db, nowMs);
    return { db, migrated: priorVersion < CURRENT_SCHEMA_VERSION };
  }

  // Case 2: Legacy single-tenant store.json -> migrate cleanly into ws-default
  const legacyAuth = parsed.authAccount as
    | { name?: string; email?: string; passwordHash?: string; googleLinked?: boolean }
    | undefined;
  const legacySettings = parsed.settings as Partial<AppSettings> | undefined;
  const wsName = legacySettings?.workspaceName || 'Primary Intelligence Workspace';
  const { categories, settings } = normalizeCategoriesAndSettings(
    parsed.categories,
    legacySettings,
    wsName
  );

  const users: AuthAccountRecord[] = [];
  const members: WorkspaceMemberRecord[] = [];
  let createdBy = '';

  if (legacyAuth?.email) {
    const uid = `usr-${crypto.randomBytes(5).toString('hex')}`;
    const cleanEmail = String(legacyAuth.email).trim().toLowerCase();
    const cleanName = String(legacyAuth.name || cleanEmail.split('@')[0]);
    createdBy = uid;
    users.push({
      userId: uid,
      name: cleanName,
      email: cleanEmail,
      passwordHash: typeof legacyAuth.passwordHash === 'string' ? legacyAuth.passwordHash : undefined,
      googleLinked: Boolean(legacyAuth.googleLinked),
      sessionEpoch: 0,
      createdAt: nowIso,
    });
    members.push({
      userId: uid,
      email: cleanEmail,
      name: cleanName,
      role: 'admin',
      joinedAt: nowIso,
    });
  }

  const db: PersistentDatabase = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    users,
    passwordResets: [],
    revokedSessions: [],
    scheduledDeliveries: [],
    collectionLocks: [],
    rateLimits: [],
    workspaces: [
      {
        workspaceId: 'ws-default',
        name: wsName,
        createdBy,
        createdAt: nowIso,
        members,
        settings,
        sources: normalizeSources(parsed.sources),
        categories,
        archive: Array.isArray(parsed.archive) ? (parsed.archive as ArticleRecord[]) : [],
        logs: Array.isArray(parsed.logs) ? (parsed.logs as ExecutionLog[]) : [],
        weeklyInsights: Array.isArray(parsed.weeklyInsights)
          ? (parsed.weeklyInsights as WeeklyInsightRecord[])
          : [],
        weeklyBriefings: [],
        trendReports: [],
        discussionPacks: [],
        aiUsage: [],
      },
    ],
  };

  return { db, migrated: true };
}

async function acquireFileLock(lockPath: string): Promise<() => Promise<void>> {
  const start = Date.now();
  while (true) {
    try {
      const handle = await fs.open(lockPath, 'wx');
      await handle.writeFile(JSON.stringify({ pid: process.pid, instanceId: INSTANCE_ID, ts: Date.now() }));
      await handle.close();
      return async () => {
        await fs.unlink(lockPath).catch(() => undefined);
      };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EEXIST') {
        throw err;
      }
      // Recover stale lock left behind by a crashed process
      try {
        const stat = await fs.stat(lockPath);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await fs.unlink(lockPath).catch(() => undefined);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() - start > LOCK_TIMEOUT_MS) {
        throw new Error('Timed out waiting for database lock.');
      }
      await new Promise((r) => setTimeout(r, LOCK_RETRY_MS));
    }
  }
}

async function writeFileAtomically(filePath: string, content: string): Promise<number> {
  const dir = path.dirname(filePath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  const handle = await fs.open(tmpPath, 'w', 0o600);
  try {
    await handle.writeFile(content, 'utf-8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmpPath, filePath);
  const stat = await fs.stat(filePath);
  return stat.mtimeMs;
}

async function readDatabaseFromDisk(): Promise<PersistentDatabase> {
  const { dataDir, dbPath } = getStoragePaths();
  await fs.mkdir(dataDir, { recursive: true });
  try {
    const stat = await fs.stat(dbPath);
    if (memoryCache && cachedDbPath === dbPath && stat.mtimeMs === cachedMtimeMs) {
      return memoryCache;
    }
    const raw = await fs.readFile(dbPath, 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const { db, migrated } = normalizeOrMigrateDatabase(parsed);
    memoryCache = db;
    cachedDbPath = dbPath;
    cachedMtimeMs = stat.mtimeMs;
    if (migrated) {
      const mtime = await writeFileAtomically(dbPath, JSON.stringify(db, null, 2));
      cachedMtimeMs = mtime;
    }
    return db;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      const initial = createInitialDatabase();
      const mtime = await writeFileAtomically(dbPath, JSON.stringify(initial, null, 2));
      memoryCache = initial;
      cachedDbPath = dbPath;
      cachedMtimeMs = mtime;
      return initial;
    }
    throw err;
  }
}

export async function loadDatabase(): Promise<PersistentDatabase> {
  const { dbPath } = getStoragePaths();
  if (memoryCache && cachedDbPath === dbPath) {
    try {
      const stat = await fs.stat(dbPath);
      if (stat.mtimeMs === cachedMtimeMs) {
        return memoryCache;
      }
    } catch {
      return memoryCache;
    }
  }
  return readDatabaseFromDisk();
}

export async function persistDatabase(db: PersistentDatabase): Promise<void> {
  const { dataDir, dbPath, lockPath } = getStoragePaths();
  pruneEphemeralRecords(db);
  const payload = JSON.stringify(db, null, 2);

  const task = writeQueue.then(async () => {
    await fs.mkdir(dataDir, { recursive: true });
    const release = await acquireFileLock(lockPath);
    try {
      const mtime = await writeFileAtomically(dbPath, payload);
      memoryCache = db;
      cachedDbPath = dbPath;
      cachedMtimeMs = mtime;
    } finally {
      await release();
    }
  });
  writeQueue = task.catch(() => undefined);
  await task;
}

/**
 * Transactional read-modify-write under an in-process queue and cross-process
 * advisory file lock. Prevents concurrent updates from clobbering each other.
 */
export async function mutateDatabase<T>(
  mutator: (db: PersistentDatabase) => Promise<T> | T
): Promise<T> {
  const { dataDir, dbPath, lockPath } = getStoragePaths();
  let result!: T;

  const task = writeQueue.then(async () => {
    await fs.mkdir(dataDir, { recursive: true });
    const release = await acquireFileLock(lockPath);
    try {
      const db = await readDatabaseFromDisk();
      result = await mutator(db);
      pruneEphemeralRecords(db);
      const mtime = await writeFileAtomically(dbPath, JSON.stringify(db, null, 2));
      memoryCache = db;
      cachedDbPath = dbPath;
      cachedMtimeMs = mtime;
    } finally {
      await release();
    }
  });
  writeQueue = task.catch(() => undefined);
  await task;
  return result;
}

export function findUserByEmail(db: PersistentDatabase, email: string): AuthAccountRecord | undefined {
  const clean = email.trim().toLowerCase();
  return db.users.find((u) => u.email.toLowerCase() === clean);
}

export function findUserById(db: PersistentDatabase, userId: string | undefined): AuthAccountRecord | undefined {
  if (!userId) return undefined;
  return db.users.find((u) => u.userId === userId);
}

export function linkUserMembershipAndEnsureWorkspace(
  db: PersistentDatabase,
  user: AuthAccountRecord
): WorkspaceRecord {
  const cleanEmail = user.email.toLowerCase();
  const joinedWorkspaces: WorkspaceRecord[] = [];
  for (const ws of db.workspaces) {
    for (const member of ws.members) {
      if (member.userId === user.userId || member.email.toLowerCase() === cleanEmail) {
        member.userId = user.userId;
        member.name = user.name || member.name;
        joinedWorkspaces.push(ws);
      }
    }
  }

  if (joinedWorkspaces.length > 0) {
    return joinedWorkspaces[0];
  }

  const unclaimedDefault = db.workspaces.find(
    (ws) => ws.workspaceId === 'ws-default' && ws.members.length === 0
  );
  if (unclaimedDefault) {
    unclaimedDefault.createdBy = user.userId;
    unclaimedDefault.members.push({
      userId: user.userId,
      email: cleanEmail,
      name: user.name,
      role: 'admin',
      joinedAt: new Date().toISOString(),
    });
    unclaimedDefault.settings.userName = user.name;
    unclaimedDefault.settings.userEmail = cleanEmail;
    if (!unclaimedDefault.settings.recipientEmail) {
      unclaimedDefault.settings.recipientEmail = cleanEmail;
    }
    return unclaimedDefault;
  }

  const fresh = createWorkspaceRecord({
    name: `${user.name.split(' ')[0] || 'My'}'s Workspace`,
    owner: { userId: user.userId, name: user.name, email: cleanEmail },
  });
  db.workspaces.push(fresh);
  return fresh;
}

export function getUserWorkspaceSummaries(db: PersistentDatabase, user: AuthAccountRecord): WorkspaceSummary[] {
  const cleanEmail = user.email.toLowerCase();
  const list: WorkspaceSummary[] = [];
  for (const ws of db.workspaces) {
    const member = ws.members.find(
      (m) => m.userId === user.userId || m.email.toLowerCase() === cleanEmail
    );
    if (member) {
      list.push({
        workspaceId: ws.workspaceId,
        name: ws.name,
        role: member.role,
        memberCount: ws.members.length,
        createdAt: ws.createdAt,
      });
    }
  }
  return list;
}

export function resolveWorkspaceForSession(
  db: PersistentDatabase,
  user: AuthAccountRecord,
  requestedWorkspaceId?: string
): { workspace: WorkspaceRecord; role: WorkspaceRole } | null {
  const cleanEmail = user.email.toLowerCase();
  if (requestedWorkspaceId) {
    const target = db.workspaces.find((ws) => ws.workspaceId === requestedWorkspaceId);
    const member = target?.members.find(
      (m) => m.userId === user.userId || m.email.toLowerCase() === cleanEmail
    );
    if (target && member) {
      return { workspace: target, role: member.role };
    }
  }

  for (const ws of db.workspaces) {
    const member = ws.members.find(
      (m) => m.userId === user.userId || m.email.toLowerCase() === cleanEmail
    );
    if (member) {
      return { workspace: ws, role: member.role };
    }
  }

  return null;
}

export function buildWorkspaceMemberViews(
  db: PersistentDatabase,
  workspace: WorkspaceRecord
): WorkspaceMemberView[] {
  const userByEmail = new Map(db.users.map((u) => [u.email.toLowerCase(), u]));
  return workspace.members.map((m) => {
    const matched = userByEmail.get(m.email.toLowerCase());
    return {
      userId: matched?.userId || m.userId,
      name: matched?.name || m.name,
      email: m.email,
      role: m.role,
      joinedAt: m.joinedAt,
      hasPassword: Boolean(matched?.passwordHash),
    };
  });
}

// Durable collection lease helpers
export async function acquireCollectionLease(
  workspaceId: string,
  leaseDurationMs = 5 * 60 * 1000
): Promise<boolean> {
  return mutateDatabase((db) => {
    const now = Date.now();
    const existing = db.collectionLocks.find((l) => l.workspaceId === workspaceId);
    if (existing && existing.leaseExpiresAt > now) {
      return false;
    }
    db.collectionLocks = db.collectionLocks.filter((l) => l.workspaceId !== workspaceId);
    db.collectionLocks.push({
      workspaceId,
      ownerInstanceId: INSTANCE_ID,
      leaseExpiresAt: now + leaseDurationMs,
      startedAt: new Date(now).toISOString(),
    });
    return true;
  });
}

export function isCollectionLeaseOwner(
  db: PersistentDatabase,
  workspaceId: string,
  ownerInstanceId = INSTANCE_ID,
  nowMs = Date.now()
): boolean {
  const lock = db.collectionLocks.find((l) => l.workspaceId === workspaceId);
  return Boolean(lock && lock.ownerInstanceId === ownerInstanceId && lock.leaseExpiresAt > nowMs);
}

export async function renewCollectionLease(
  workspaceId: string,
  leaseDurationMs = 5 * 60 * 1000,
  ownerInstanceId = INSTANCE_ID
): Promise<boolean> {
  return mutateDatabase((db) => {
    const now = Date.now();
    const existing = db.collectionLocks.find((l) => l.workspaceId === workspaceId);
    if (!existing || existing.ownerInstanceId !== ownerInstanceId) {
      return false;
    }
    existing.leaseExpiresAt = now + leaseDurationMs;
    return true;
  });
}

export async function releaseCollectionLease(workspaceId: string): Promise<void> {
  await mutateDatabase((db) => {
    db.collectionLocks = db.collectionLocks.filter(
      (l) => !(l.workspaceId === workspaceId && l.ownerInstanceId === INSTANCE_ID)
    );
  });
}

/**
 * Single-instance / shared-disk rate-limit adapter backed by PersistentDatabase.
 *
 * IMPORTANT: Local JSON file storage with advisory file locking is safe for a
 * single server instance (or instances sharing a POSIX volume), NOT for
 * horizontally scaled stateless containers. Before deploying multiple
 * independent replicas, replace mutateDatabase()/checkDurableRateLimit() with
 * a distributed store (e.g., Firestore transactions or Redis).
 */
export async function checkDurableRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number,
  nowMs = Date.now()
): Promise<boolean> {
  return mutateDatabase((db) => {
    if (!Array.isArray(db.rateLimits)) db.rateLimits = [];
    const existing = db.rateLimits.find((b) => b.key === key);
    if (!existing || existing.resetAt <= nowMs) {
      if (existing) {
        existing.count = 1;
        existing.resetAt = nowMs + windowMs;
      } else {
        db.rateLimits.push({ key, count: 1, resetAt: nowMs + windowMs });
      }
      return true;
    }
    if (existing.count >= maxRequests) {
      return false;
    }
    existing.count += 1;
    return true;
  });
}

function readPositiveEnvNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getAiUsageLimits(): {
  maxDailyRequests: number;
  maxDailyUserRequests: number;
  dailyBudgetUsd: number;
} {
  return {
    maxDailyRequests: Math.floor(readPositiveEnvNumber('AI_DAILY_WORKSPACE_MAX_REQUESTS', 50)),
    maxDailyUserRequests: Math.floor(readPositiveEnvNumber('AI_DAILY_USER_MAX_REQUESTS', 20)),
    dailyBudgetUsd: readPositiveEnvNumber('AI_DAILY_WORKSPACE_BUDGET_USD', 1.0),
  };
}

export function getUtcDateKey(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function getWorkspaceAiUsageSummary(
  workspace: WorkspaceRecord,
  userId?: string,
  nowMs = Date.now()
): AiUsageSummary {
  const dateKey = getUtcDateKey(nowMs);
  const limits = getAiUsageLimits();
  const record = (workspace.aiUsage || []).find((u) => u.dateKey === dateKey);
  const userBucket = userId && record?.byUser ? record.byUser[userId] : undefined;
  const activeReservations = (record?.pendingReservations || []).filter(
    (r) => r.expiresAtMs > nowMs
  );
  const userActiveReservationsList = userId
    ? activeReservations.filter((r) => r.userId === userId)
    : [];
  const reservedRequests = activeReservations.length;
  const userActiveReservations = userActiveReservationsList.length;
  const reservedCostUsd = Number(
    activeReservations.reduce((sum, r) => sum + Math.max(0, r.reservedCostUsd || 0), 0).toFixed(6)
  );
  const successfulRequests = record?.requests || 0;
  const failedRequests = record?.failedRequests || 0;
  const totalAttempts = successfulRequests + failedRequests;
  const userSuccessfulRequests = userBucket?.requests || 0;
  const userFailedRequests = userBucket?.failedRequests || 0;
  const userTotalAttempts = userSuccessfulRequests + userFailedRequests;
  const estimatedCostUsd = Number((record?.estimatedCostUsd || 0).toFixed(6));
  const failedCostUsd = Number((record?.failedCostUsd || 0).toFixed(6));
  const successfulCostUsd = Number(
    (record?.successfulCostUsd ?? Math.max(0, estimatedCostUsd - failedCostUsd)).toFixed(6)
  );
  const unknownCostRequests = record?.unknownCostRequests || 0;
  const zeroCostRequests = record?.zeroCostRequests || 0;
  const expiredReservations = record?.expiredReservations || 0;
  const preProviderRejections = record?.preProviderRejections || 0;
  const costStatus: AiCostStatus =
    unknownCostRequests > 0
      ? 'unknown'
      : record?.tokensEstimated
        ? 'estimated'
        : estimatedCostUsd === 0
          ? 'zero'
          : 'measured';
  const effectiveRequests = totalAttempts + reservedRequests;
  const effectiveUserRequests = userTotalAttempts + userActiveReservations;
  const effectiveCostUsd = Number((estimatedCostUsd + reservedCostUsd).toFixed(6));
  const budgetExceeded =
    effectiveRequests >= limits.maxDailyRequests ||
    effectiveUserRequests >= limits.maxDailyUserRequests ||
    effectiveCostUsd >= limits.dailyBudgetUsd;

  const byOperation: Partial<Record<AiOperationType, AiOperationUsageSummary>> = {};
  if (record?.byOperation) {
    for (const [op, bucket] of Object.entries(record.byOperation) as Array<
      [AiOperationType, DailyAiUsageOperationRecord | undefined]
    >) {
      if (!bucket) continue;
      const totalCalls = Math.max(0, bucket.requests);
      byOperation[op] = {
        requests: bucket.requests,
        successfulRequests: bucket.requests,
        failedRequests: bucket.failedRequests || 0,
        timedOutRequests: bucket.timedOutRequests || 0,
        inputTokens: bucket.inputTokens || 0,
        outputTokens: bucket.outputTokens || 0,
        totalTokens: bucket.totalTokens || 0,
        estimatedCostUsd: Number((bucket.estimatedCostUsd || 0).toFixed(6)),
        failedCostUsd: Number((bucket.failedCostUsd || 0).toFixed(6)),
        failedTokens: bucket.failedTokens || 0,
        unknownCostRequests: bucket.unknownCostRequests || 0,
        zeroCostRequests: bucket.zeroCostRequests || 0,
        avgDurationMs:
          totalCalls > 0 ? Math.round((bucket.totalDurationMs || 0) / totalCalls) : 0,
      };
    }
  }

  return {
    dateKey,
    requestsToday: successfulRequests,
    successfulRequests,
    failedRequests,
    totalAttempts,
    maxDailyRequests: limits.maxDailyRequests,
    userRequestsToday: userSuccessfulRequests,
    userFailedRequests,
    userTotalAttempts,
    userActiveReservations,
    maxDailyUserRequests: limits.maxDailyUserRequests,
    inputTokens: record?.inputTokens || 0,
    outputTokens: record?.outputTokens || 0,
    totalTokens: record?.totalTokens || 0,
    estimatedCostUsd,
    successfulCostUsd,
    failedCostUsd,
    failedTokens: record?.failedTokens || 0,
    unknownCostRequests,
    zeroCostRequests,
    costStatus,
    dailyBudgetUsd: limits.dailyBudgetUsd,
    tokensEstimated: Boolean(record?.tokensEstimated),
    budgetExceeded,
    timedOutRequests: record?.timedOutRequests || 0,
    reservedRequests,
    activeReservations: reservedRequests,
    expiredReservations,
    preProviderRejections,
    reservedCostUsd,
    byOperation,
    errorCounts: record?.errorCounts ? { ...record.errorCounts } : {},
    recentFailures: Array.isArray(record?.recentFailures) ? [...record.recentFailures] : [],
  };
}

export const AI_RESERVATION_TTL_MS = 3 * 60 * 1000;

const DEFAULT_OPERATION_MAX_COST_USD: Record<AiOperationType, number> = {
  article_analysis: 0.008,
  weekly_briefing: 0.015,
  trend_detection: 0.018,
  discussion_pack: 0.018,
};

export function estimateMaxAiReservationCostUsd(operation: AiOperationType): number {
  const override = Number(process.env.AI_RESERVATION_MAX_COST_USD);
  if (Number.isFinite(override) && override > 0) {
    return Number(override.toFixed(6));
  }
  return DEFAULT_OPERATION_MAX_COST_USD[operation];
}

function getOrCreateDailyAiRecord(
  ws: WorkspaceRecord,
  dateKey: string,
  nowIso: string
): DailyAiUsageRecord {
  if (!Array.isArray(ws.aiUsage)) ws.aiUsage = [];
  let record = ws.aiUsage.find((u) => u.dateKey === dateKey);
  if (!record) {
    record = {
      dateKey,
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
      tokensEstimated: false,
      failedRequests: 0,
      timedOutRequests: 0,
      pendingReservations: [],
      byOperation: {},
      byUser: {},
      updatedAt: nowIso,
    };
    ws.aiUsage.push(record);
  }
  if (!Array.isArray(record.pendingReservations)) {
    record.pendingReservations = [];
  }
  return record;
}

function sanitizeFailureReason(raw: string | undefined, fallback: string): string {
  const cleaned = String(raw ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
  return cleaned || fallback;
}

function getOrCreateOperationRecord(
  record: DailyAiUsageRecord,
  operation: AiOperationType
): DailyAiUsageOperationRecord {
  if (!record.byOperation) record.byOperation = {};
  const existing = record.byOperation[operation];
  if (existing) return existing;
  const fresh: DailyAiUsageOperationRecord = {
    requests: 0,
    failedRequests: 0,
    timedOutRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    failedCostUsd: 0,
    failedTokens: 0,
    unknownCostRequests: 0,
    zeroCostRequests: 0,
    totalDurationMs: 0,
  };
  record.byOperation[operation] = fresh;
  return fresh;
}

function getOrCreateUserUsageRecord(
  record: DailyAiUsageRecord,
  userId: string
): DailyAiUsageUserRecord {
  if (!record.byUser) record.byUser = {};
  const existing = record.byUser[userId];
  if (existing) return existing;
  const fresh: DailyAiUsageUserRecord = {
    requests: 0,
    failedRequests: 0,
    timedOutRequests: 0,
    unknownCostRequests: 0,
    zeroCostRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    failedCostUsd: 0,
  };
  record.byUser[userId] = fresh;
  return fresh;
}

function applyUsageToRecord(
  record: DailyAiUsageRecord,
  userId: string,
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    estimated: boolean;
    costStatus?: AiCostStatus;
    operation?: AiOperationType;
    durationMs?: number;
  },
  nowIso: string
): void {
  const inputTokens = Math.max(0, Math.round(usage.inputTokens));
  const outputTokens = Math.max(0, Math.round(usage.outputTokens));
  const totalTokens = Math.max(inputTokens + outputTokens, Math.round(usage.totalTokens));
  const cost = Math.max(0, Number(usage.estimatedCostUsd) || 0);
  const durationMs = Math.max(0, Math.round(usage.durationMs || 0));
  const isZero = usage.costStatus === 'zero';

  record.requests += 1;
  record.inputTokens += inputTokens;
  record.outputTokens += outputTokens;
  record.totalTokens += totalTokens;
  record.estimatedCostUsd = Number((record.estimatedCostUsd + cost).toFixed(6));
  record.successfulCostUsd = Number(((record.successfulCostUsd || 0) + cost).toFixed(6));
  if (isZero) {
    record.zeroCostRequests = (record.zeroCostRequests || 0) + 1;
  }
  record.tokensEstimated = record.tokensEstimated || usage.estimated;
  record.updatedAt = nowIso;

  if (usage.operation) {
    const opRec = getOrCreateOperationRecord(record, usage.operation);
    opRec.requests += 1;
    opRec.inputTokens += inputTokens;
    opRec.outputTokens += outputTokens;
    opRec.totalTokens += totalTokens;
    opRec.estimatedCostUsd = Number((opRec.estimatedCostUsd + cost).toFixed(6));
    if (isZero) {
      opRec.zeroCostRequests = (opRec.zeroCostRequests || 0) + 1;
    }
    opRec.totalDurationMs += durationMs;
  }

  const userRec = getOrCreateUserUsageRecord(record, userId);
  userRec.requests += 1;
  userRec.inputTokens = (userRec.inputTokens || 0) + inputTokens;
  userRec.outputTokens = (userRec.outputTokens || 0) + outputTokens;
  userRec.totalTokens += totalTokens;
  userRec.estimatedCostUsd = Number((userRec.estimatedCostUsd + cost).toFixed(6));
  if (isZero) {
    userRec.zeroCostRequests = (userRec.zeroCostRequests || 0) + 1;
  }
}

function applyFailureToRecord(
  record: DailyAiUsageRecord,
  failure: AiFailureAccountingInput,
  nowIso: string,
  fallbackReservedCostUsd = 0
): void {
  const timedOut = Boolean(failure.timedOut);
  const errorCode =
    sanitizeFailureReason(failure.errorCode, timedOut ? 'TIMEOUT' : failure.cancelled ? 'CANCELLED' : 'ERROR').slice(0, 40);
  const reason = sanitizeFailureReason(
    failure.reason,
    timedOut ? 'Provider request timed out.' : failure.cancelled ? 'Request cancelled.' : 'AI request failed.'
  );

  const rawIn = typeof failure.inputTokens === 'number' && Number.isFinite(failure.inputTokens) && failure.inputTokens >= 0
    ? Math.round(failure.inputTokens)
    : null;
  const rawOut = typeof failure.outputTokens === 'number' && Number.isFinite(failure.outputTokens) && failure.outputTokens >= 0
    ? Math.round(failure.outputTokens)
    : null;
  const rawTotal = typeof failure.totalTokens === 'number' && Number.isFinite(failure.totalTokens) && failure.totalTokens >= 0
    ? Math.round(failure.totalTokens)
    : rawIn !== null || rawOut !== null
      ? (rawIn ?? 0) + (rawOut ?? 0)
      : null;

  const explicitCost =
    typeof failure.costUsd === 'number' && Number.isFinite(failure.costUsd) && failure.costUsd >= 0
      ? Number(failure.costUsd.toFixed(6))
      : failure.costUsd === null
        ? null
        : undefined;

  const costStatus: AiCostStatus =
    failure.costStatus ??
    (explicitCost === null
      ? 'unknown'
      : explicitCost !== undefined
        ? explicitCost === 0 && !failure.estimated
          ? 'zero'
          : failure.estimated
            ? 'estimated'
            : 'measured'
        : failure.cancelled
          ? 'zero'
          : 'unknown');

  const budgetCostUsd = Number(
    Math.max(
      0,
      typeof failure.budgetCostUsd === 'number' && Number.isFinite(failure.budgetCostUsd)
        ? failure.budgetCostUsd
        : explicitCost !== undefined && explicitCost !== null
          ? explicitCost
          : costStatus === 'unknown'
            ? fallbackReservedCostUsd
            : 0
    ).toFixed(6)
  );

  const storedCostUsd: number | null =
    costStatus === 'unknown' ? null : explicitCost !== undefined ? explicitCost : budgetCostUsd;

  const countAsProviderAttempt = shouldCountAsProviderAttempt(failure, costStatus, budgetCostUsd);
  const countAsFailure = countAsProviderAttempt;
  const tokensIn = rawIn ?? 0;
  const tokensOut = rawOut ?? 0;
  const tokensTotal = rawTotal ?? 0;

  if (countAsFailure) {
    record.failedRequests = (record.failedRequests || 0) + 1;
    if (timedOut) {
      record.timedOutRequests = (record.timedOutRequests || 0) + 1;
    }
    if (!record.errorCounts) record.errorCounts = {};
    record.errorCounts[errorCode] = (record.errorCounts[errorCode] || 0) + 1;
  } else if (!failure.cancelled) {
    record.preProviderRejections = (record.preProviderRejections || 0) + 1;
  }

  record.inputTokens += tokensIn;
  record.outputTokens += tokensOut;
  record.totalTokens += tokensTotal;
  record.failedTokens = (record.failedTokens || 0) + tokensTotal;
  record.estimatedCostUsd = Number((record.estimatedCostUsd + budgetCostUsd).toFixed(6));
  record.failedCostUsd = Number(((record.failedCostUsd || 0) + budgetCostUsd).toFixed(6));

  if (costStatus === 'unknown') {
    record.unknownCostRequests = (record.unknownCostRequests || 0) + 1;
    record.tokensEstimated = true;
  } else if (costStatus === 'zero') {
    record.zeroCostRequests = (record.zeroCostRequests || 0) + 1;
  } else if (costStatus === 'estimated' || failure.estimated) {
    record.tokensEstimated = true;
  }
  record.updatedAt = nowIso;

  const opRec = getOrCreateOperationRecord(record, failure.operation);
  if (countAsFailure) {
    opRec.failedRequests += 1;
    if (timedOut) {
      opRec.timedOutRequests += 1;
    }
  }
  opRec.inputTokens += tokensIn;
  opRec.outputTokens += tokensOut;
  opRec.totalTokens += tokensTotal;
  opRec.failedTokens = (opRec.failedTokens || 0) + tokensTotal;
  opRec.estimatedCostUsd = Number((opRec.estimatedCostUsd + budgetCostUsd).toFixed(6));
  opRec.failedCostUsd = Number(((opRec.failedCostUsd || 0) + budgetCostUsd).toFixed(6));
  if (costStatus === 'unknown') {
    opRec.unknownCostRequests = (opRec.unknownCostRequests || 0) + 1;
  } else if (costStatus === 'zero') {
    opRec.zeroCostRequests = (opRec.zeroCostRequests || 0) + 1;
  }

  if (failure.userId) {
    const userRec = getOrCreateUserUsageRecord(record, failure.userId);
    if (countAsFailure) {
      userRec.failedRequests = (userRec.failedRequests || 0) + 1;
      if (timedOut) {
        userRec.timedOutRequests = (userRec.timedOutRequests || 0) + 1;
      }
    } else if (!failure.cancelled) {
      userRec.preProviderRejections = (userRec.preProviderRejections || 0) + 1;
    }
    userRec.inputTokens = (userRec.inputTokens || 0) + tokensIn;
    userRec.outputTokens = (userRec.outputTokens || 0) + tokensOut;
    userRec.totalTokens += tokensTotal;
    userRec.estimatedCostUsd = Number((userRec.estimatedCostUsd + budgetCostUsd).toFixed(6));
    userRec.failedCostUsd = Number(((userRec.failedCostUsd || 0) + budgetCostUsd).toFixed(6));
    if (costStatus === 'unknown') {
      userRec.unknownCostRequests = (userRec.unknownCostRequests || 0) + 1;
    } else if (costStatus === 'zero') {
      userRec.zeroCostRequests = (userRec.zeroCostRequests || 0) + 1;
    }
  }

  if (countAsFailure || costStatus === 'unknown' || budgetCostUsd > 0) {
    if (!Array.isArray(record.recentFailures)) record.recentFailures = [];
    record.recentFailures.unshift({
      at: nowIso,
      ...(failure.userId ? { userId: failure.userId } : {}),
      operation: failure.operation,
      errorCode,
      reason,
      timedOut,
      inputTokens: rawIn,
      outputTokens: rawOut,
      totalTokens: rawTotal,
      costUsd: storedCostUsd,
      budgetCostUsd,
      costStatus,
    });
    record.recentFailures = record.recentFailures.slice(0, 10);
  }
}

const MAX_RESERVATION_OUTCOMES = 500;
const PRE_PROVIDER_ERROR_CODES = new Set(['NOT_CONFIGURED', 'INVALID_INPUT', 'UNAUTHORIZED']);

function recordReservationOutcome(
  record: DailyAiUsageRecord,
  reservationId: string,
  status: AiReservationOutcomeRecord['status'],
  atMs: number,
  userId?: string
): void {
  if (!Array.isArray(record.reservationOutcomes)) {
    record.reservationOutcomes = [];
  }
  const existing = record.reservationOutcomes.find((o) => o.reservationId === reservationId);
  if (existing) {
    existing.status = status;
    existing.atMs = atMs;
    if (userId) existing.userId = userId;
    return;
  }
  record.reservationOutcomes.push({
    reservationId,
    status,
    atMs,
    ...(userId ? { userId } : {}),
  });
  if (record.reservationOutcomes.length > MAX_RESERVATION_OUTCOMES) {
    record.reservationOutcomes = record.reservationOutcomes.slice(-MAX_RESERVATION_OUTCOMES);
  }
}

function findReservationOutcomeAcrossDays(
  ws: WorkspaceRecord,
  reservationId: string
): { record: DailyAiUsageRecord; outcome: AiReservationOutcomeRecord } | null {
  for (const rec of ws.aiUsage || []) {
    const found = (rec.reservationOutcomes || []).find((o) => o.reservationId === reservationId);
    if (found) return { record: rec, outcome: found };
  }
  return null;
}

function expireStaleReservations(
  record: DailyAiUsageRecord,
  nowMs: number,
  skipReservationId?: string
): number {
  if (!Array.isArray(record.pendingReservations) || record.pendingReservations.length === 0) {
    return 0;
  }
  let expiredCount = 0;
  const kept: AiReservationRecord[] = [];
  for (const resv of record.pendingReservations) {
    if (resv.expiresAtMs <= nowMs && resv.reservationId !== skipReservationId) {
      expiredCount += 1;
      record.expiredReservations = (record.expiredReservations || 0) + 1;
      if (record.byUser && record.byUser[resv.userId]) {
        record.byUser[resv.userId].expiredReservations =
          (record.byUser[resv.userId].expiredReservations || 0) + 1;
      } else if (resv.userId) {
        const userRec = getOrCreateUserUsageRecord(record, resv.userId);
        userRec.expiredReservations = (userRec.expiredReservations || 0) + 1;
      }
      recordReservationOutcome(record, resv.reservationId, 'expired', nowMs, resv.userId);
    } else {
      kept.push(resv);
    }
  }
  record.pendingReservations = kept;
  if (expiredCount > 0) {
    record.updatedAt = new Date(nowMs).toISOString();
  }
  return expiredCount;
}

function shouldCountAsProviderAttempt(
  failure: AiFailureAccountingInput,
  costStatus: AiCostStatus,
  budgetCostUsd: number
): boolean {
  if (typeof failure.providerInvoked === 'boolean') {
    return failure.providerInvoked;
  }
  const code = String(failure.errorCode || '').trim().toUpperCase();
  if (PRE_PROVIDER_ERROR_CODES.has(code)) {
    return false;
  }
  if (failure.cancelled) {
    return (
      costStatus === 'unknown' ||
      costStatus === 'measured' ||
      costStatus === 'estimated' ||
      budgetCostUsd > 0
    );
  }
  return true;
}

function removeReservationAcrossDays(
  ws: WorkspaceRecord,
  reservationId: string,
  nowMs: number
): { record: DailyAiUsageRecord; removed: AiReservationRecord } | null {
  for (const rec of ws.aiUsage || []) {
    if (!Array.isArray(rec.pendingReservations)) continue;
    expireStaleReservations(rec, nowMs, reservationId);
    const idx = rec.pendingReservations.findIndex((r) => r.reservationId === reservationId);
    if (idx !== -1) {
      const [removed] = rec.pendingReservations.splice(idx, 1);
      return { record: rec, removed };
    }
  }
  return null;
}

export function checkWorkspaceAiQuota(
  workspace: WorkspaceRecord,
  userId: string,
  nowMs = Date.now()
): { allowed: boolean; reason?: string; summary: AiUsageSummary } {
  const summary = getWorkspaceAiUsageSummary(workspace, userId, nowMs);
  const effectiveRequests = (summary.totalAttempts ?? summary.requestsToday) + (summary.activeReservations ?? summary.reservedRequests ?? 0);
  const effectiveUserRequests =
    (summary.userTotalAttempts ?? summary.userRequestsToday) + (summary.userActiveReservations ?? 0);
  const effectiveCost = Number((summary.estimatedCostUsd + (summary.reservedCostUsd || 0)).toFixed(6));

  if (effectiveRequests >= summary.maxDailyRequests) {
    return {
      allowed: false,
      reason: `Daily workspace AI limit reached (${effectiveRequests}/${summary.maxDailyRequests} attempts including failures and active runs). Resets at 00:00 UTC.`,
      summary,
    };
  }
  if (effectiveUserRequests >= summary.maxDailyUserRequests) {
    return {
      allowed: false,
      reason: `Your daily AI analysis limit has been reached (${effectiveUserRequests}/${summary.maxDailyUserRequests} attempts including failures and active runs). Resets at 00:00 UTC.`,
      summary,
    };
  }
  if (effectiveCost >= summary.dailyBudgetUsd) {
    return {
      allowed: false,
      reason: `Daily workspace AI budget reached ($${effectiveCost.toFixed(4)} / $${summary.dailyBudgetUsd.toFixed(2)} including active holds). Resets at 00:00 UTC.`,
      summary,
    };
  }
  return { allowed: true, summary };
}

/**
 * Atomically reserves one AI request slot and an estimated maximum USD cost
 * inside mutateDatabase() so concurrent requests for different articles cannot
 * independently pass the same quota check and exceed shared workspace budgets.
 *
 * Daily request quota enforces: successfulRequests + failedRequests + activeReservations.
 */
export async function reserveWorkspaceAiQuota(
  workspaceId: string,
  userId: string,
  operation: AiOperationType,
  options?: {
    maxEstimatedCostUsd?: number;
    ttlMs?: number;
    nowMs?: number;
  }
): Promise<
  | { allowed: true; reservation: AiReservationRecord; summary: AiUsageSummary }
  | { allowed: false; reason: string; summary: AiUsageSummary }
> {
  const nowMs = options?.nowMs ?? Date.now();
  const dateKey = getUtcDateKey(nowMs);
  const nowIso = new Date(nowMs).toISOString();
  const ttlMs =
    typeof options?.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? Math.floor(options.ttlMs)
      : AI_RESERVATION_TTL_MS;
  const reservedCostUsd = Number(
    Math.max(
      0,
      options?.maxEstimatedCostUsd ?? estimateMaxAiReservationCostUsd(operation)
    ).toFixed(6)
  );
  const limits = getAiUsageLimits();

  return mutateDatabase((db) => {
    const ws = db.workspaces.find((w) => w.workspaceId === workspaceId);
    if (!ws) {
      throw new Error('Workspace not found for AI quota reservation.');
    }

    const record = getOrCreateDailyAiRecord(ws, dateKey, nowIso);
    expireStaleReservations(record, nowMs);

    const active = record.pendingReservations || [];
    const activeUserCount = active.filter((r) => r.userId === userId).length;
    const activeReservedCost = Number(
      active.reduce((sum, r) => sum + Math.max(0, r.reservedCostUsd || 0), 0).toFixed(6)
    );
    const totalAttempts = record.requests + (record.failedRequests || 0);
    const userRec = record.byUser?.[userId];
    const userTotalAttempts = (userRec?.requests || 0) + (userRec?.failedRequests || 0);

    const effectiveRequests = totalAttempts + active.length;
    const effectiveUserRequests = userTotalAttempts + activeUserCount;
    const projectedCost = Number(
      (record.estimatedCostUsd + activeReservedCost + reservedCostUsd).toFixed(6)
    );

    if (effectiveRequests + 1 > limits.maxDailyRequests) {
      return {
        allowed: false as const,
        reason: `Daily workspace AI limit reached (${effectiveRequests}/${limits.maxDailyRequests} attempts including failures and active runs). Resets at 00:00 UTC.`,
        summary: getWorkspaceAiUsageSummary(ws, userId, nowMs),
      };
    }

    if (effectiveUserRequests + 1 > limits.maxDailyUserRequests) {
      return {
        allowed: false as const,
        reason: `Your daily AI analysis limit has been reached (${effectiveUserRequests}/${limits.maxDailyUserRequests} attempts including failures and active runs). Resets at 00:00 UTC.`,
        summary: getWorkspaceAiUsageSummary(ws, userId, nowMs),
      };
    }

    if (projectedCost > limits.dailyBudgetUsd) {
      const committed = Number((record.estimatedCostUsd + activeReservedCost).toFixed(6));
      return {
        allowed: false as const,
        reason: `Daily workspace AI budget cannot reserve this run ($${committed.toFixed(4)} committed + $${reservedCostUsd.toFixed(4)} est. max > $${limits.dailyBudgetUsd.toFixed(2)} daily budget). Resets at 00:00 UTC.`,
        summary: getWorkspaceAiUsageSummary(ws, userId, nowMs),
      };
    }

    const reservation: AiReservationRecord = {
      reservationId: `AIR-${nowMs.toString(36)}-${crypto.randomBytes(4).toString('hex')}`,
      ownerToken: crypto.randomBytes(12).toString('hex'),
      userId,
      operation,
      reservedCostUsd,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + ttlMs,
      renewalCount: 0,
    };

    if (!Array.isArray(record.pendingReservations)) {
      record.pendingReservations = [];
    }
    record.pendingReservations.push(reservation);
    record.updatedAt = nowIso;

    return {
      allowed: true as const,
      reservation,
      summary: getWorkspaceAiUsageSummary(ws, userId, nowMs),
    };
  });
}

/**
 * Heartbeat renewal for a long-running AI reservation. Renews ONLY when the
 * reservation is still pending, unexpired, and owned by the caller's ownerToken.
 * Settled, released, or expired reservations cannot be renewed.
 */
export async function renewWorkspaceAiReservation(
  workspaceId: string,
  reservationId: string,
  ownerToken: string,
  options?: { ttlMs?: number; nowMs?: number }
): Promise<
  | { renewed: true; reservation: AiReservationRecord }
  | {
      renewed: false;
      reason:
        | 'workspace_not_found'
        | 'already_settled'
        | 'already_released'
        | 'expired'
        | 'owner_mismatch'
        | 'not_found';
    }
> {
  const nowMs = options?.nowMs ?? Date.now();
  const ttlMs =
    typeof options?.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? Math.floor(options.ttlMs)
      : AI_RESERVATION_TTL_MS;

  return mutateDatabase((db) => {
    const ws = db.workspaces.find((w) => w.workspaceId === workspaceId);
    if (!ws) {
      return { renewed: false as const, reason: 'workspace_not_found' as const };
    }

    const priorOutcome = findReservationOutcomeAcrossDays(ws, reservationId);
    if (priorOutcome) {
      if (priorOutcome.outcome.status === 'settled') {
        return { renewed: false as const, reason: 'already_settled' as const };
      }
      if (priorOutcome.outcome.status === 'released') {
        return { renewed: false as const, reason: 'already_released' as const };
      }
      return { renewed: false as const, reason: 'expired' as const };
    }

    for (const rec of ws.aiUsage || []) {
      const target = (rec.pendingReservations || []).find(
        (r) => r.reservationId === reservationId
      );
      if (!target) continue;

      if (target.expiresAtMs <= nowMs) {
        expireStaleReservations(rec, nowMs);
        return { renewed: false as const, reason: 'expired' as const };
      }

      if (!ownerToken || target.ownerToken !== ownerToken) {
        return { renewed: false as const, reason: 'owner_mismatch' as const };
      }

      target.expiresAtMs = nowMs + ttlMs;
      target.renewalCount = (target.renewalCount || 0) + 1;
      target.lastRenewedAtMs = nowMs;
      rec.updatedAt = new Date(nowMs).toISOString();

      return { renewed: true as const, reservation: { ...target } };
    }

    return { renewed: false as const, reason: 'not_found' as const };
  });
}

/**
 * Idempotently reconciles a previously reserved AI quota hold against actual
 * usage returned by Gemini. Re-settling an already-settled or released
 * reservation is a safe no-op that never double-counts requests, tokens, or cost.
 */
export async function settleWorkspaceAiReservationDetailed(
  workspaceId: string,
  reservationId: string,
  userId: string,
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    estimated: boolean;
    costStatus?: AiCostStatus;
    operation?: AiOperationType;
    durationMs?: number;
  },
  nowMs = Date.now(),
  ownerToken?: string
): Promise<{
  summary: AiUsageSummary | null;
  duplicate: boolean;
  ignoredReleased: boolean;
  ownerMismatch: boolean;
  recoveredFromExpiry: boolean;
}> {
  const nowIso = new Date(nowMs).toISOString();

  return mutateDatabase((db) => {
    const ws = db.workspaces.find((w) => w.workspaceId === workspaceId);
    if (!ws) {
      return {
        summary: null,
        duplicate: false,
        ignoredReleased: false,
        ownerMismatch: false,
        recoveredFromExpiry: false,
      };
    }

    const priorOutcome = findReservationOutcomeAcrossDays(ws, reservationId);
    if (priorOutcome?.outcome.status === 'settled') {
      return {
        summary: getWorkspaceAiUsageSummary(ws, userId, priorOutcome.outcome.atMs || nowMs),
        duplicate: true,
        ignoredReleased: false,
        ownerMismatch: false,
        recoveredFromExpiry: false,
      };
    }
    if (priorOutcome?.outcome.status === 'released') {
      return {
        summary: getWorkspaceAiUsageSummary(ws, userId, priorOutcome.outcome.atMs || nowMs),
        duplicate: false,
        ignoredReleased: true,
        ownerMismatch: false,
        recoveredFromExpiry: false,
      };
    }

    const match = removeReservationAcrossDays(ws, reservationId, nowMs);
    if (match && ownerToken && match.removed.ownerToken !== ownerToken) {
      // Restore reservation since caller does not own it
      if (!Array.isArray(match.record.pendingReservations)) {
        match.record.pendingReservations = [];
      }
      match.record.pendingReservations.push(match.removed);
      return {
        summary: getWorkspaceAiUsageSummary(ws, userId, nowMs),
        duplicate: false,
        ignoredReleased: false,
        ownerMismatch: true,
        recoveredFromExpiry: false,
      };
    }

    const recoveredFromExpiry = Boolean(priorOutcome?.outcome.status === 'expired');
    const targetRecord = match
      ? match.record
      : priorOutcome
        ? priorOutcome.record
        : getOrCreateDailyAiRecord(ws, getUtcDateKey(nowMs), nowIso);

    applyUsageToRecord(
      targetRecord,
      userId,
      {
        ...usage,
        operation: usage.operation ?? match?.removed.operation,
      },
      nowIso
    );
    recordReservationOutcome(targetRecord, reservationId, 'settled', nowMs, userId);

    return {
      summary: getWorkspaceAiUsageSummary(ws, userId, match?.removed.createdAtMs ?? nowMs),
      duplicate: false,
      ignoredReleased: false,
      ownerMismatch: false,
      recoveredFromExpiry,
    };
  });
}

export async function settleWorkspaceAiReservation(
  workspaceId: string,
  reservationId: string,
  userId: string,
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    estimated: boolean;
    costStatus?: AiCostStatus;
    operation?: AiOperationType;
    durationMs?: number;
  },
  nowMs = Date.now(),
  ownerToken?: string
): Promise<AiUsageSummary | null> {
  const result = await settleWorkspaceAiReservationDetailed(
    workspaceId,
    reservationId,
    userId,
    usage,
    nowMs,
    ownerToken
  );
  return result.summary;
}

/**
 * Idempotently releases an unused AI quota reservation when a request fails,
 * times out, or is cancelled. Provider-invoked failures/cancellations count
 * toward failedRequests and totalAttempts (consuming daily quota), while
 * pre-provider rejections/cancellations do not.
 */
export async function releaseWorkspaceAiReservation(
  workspaceId: string,
  reservationId: string,
  failure?: AiFailureAccountingInput,
  nowMs = Date.now()
): Promise<void> {
  const nowIso = new Date(nowMs).toISOString();

  await mutateDatabase((db) => {
    const ws = db.workspaces.find((w) => w.workspaceId === workspaceId);
    if (!ws) return;

    const priorOutcome = findReservationOutcomeAcrossDays(ws, reservationId);
    if (
      priorOutcome?.outcome.status === 'settled' ||
      priorOutcome?.outcome.status === 'released'
    ) {
      return;
    }

    const match = removeReservationAcrossDays(ws, reservationId, nowMs);
    if (match && failure?.ownerToken && match.removed.ownerToken !== failure.ownerToken) {
      if (!Array.isArray(match.record.pendingReservations)) {
        match.record.pendingReservations = [];
      }
      match.record.pendingReservations.push(match.removed);
      return;
    }

    const hasBillableSignal =
      Boolean(failure) &&
      (failure?.costStatus === 'unknown' ||
        failure?.costStatus === 'measured' ||
        failure?.costStatus === 'estimated' ||
        (typeof failure?.budgetCostUsd === 'number' && failure.budgetCostUsd > 0) ||
        (typeof failure?.costUsd === 'number' && failure.costUsd > 0));
    const inferredInvoked = failure
      ? typeof failure.providerInvoked === 'boolean'
        ? failure.providerInvoked
        : !PRE_PROVIDER_ERROR_CODES.has(String(failure.errorCode || '').toUpperCase()) &&
          (!failure.cancelled || hasBillableSignal)
      : false;

    const shouldRecordFailure = Boolean(failure) && (inferredInvoked || hasBillableSignal || !failure?.cancelled);

    const targetRecord = match
      ? match.record
      : priorOutcome
        ? priorOutcome.record
        : shouldRecordFailure
          ? getOrCreateDailyAiRecord(ws, getUtcDateKey(nowMs), nowIso)
          : null;

    if (targetRecord) {
      recordReservationOutcome(
        targetRecord,
        reservationId,
        'released',
        nowMs,
        failure?.userId ?? match?.removed.userId
      );
      if (failure && shouldRecordFailure) {
        const attributedFailure: AiFailureAccountingInput = {
          ...failure,
          userId: failure.userId ?? match?.removed.userId,
        };
        applyFailureToRecord(
          targetRecord,
          attributedFailure,
          nowIso,
          match?.removed.reservedCostUsd ?? 0
        );
      } else {
        targetRecord.updatedAt = nowIso;
      }
    }
  });
}

export async function recordWorkspaceAiUsage(
  workspaceId: string,
  userId: string,
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    estimatedCostUsd: number;
    estimated: boolean;
    operation?: AiOperationType;
    durationMs?: number;
  },
  nowMs = Date.now()
): Promise<AiUsageSummary | null> {
  const dateKey = getUtcDateKey(nowMs);
  const nowIso = new Date(nowMs).toISOString();

  return mutateDatabase((db) => {
    const ws = db.workspaces.find((w) => w.workspaceId === workspaceId);
    if (!ws) return null;
    if (!Array.isArray(ws.aiUsage)) ws.aiUsage = [];
    let record = ws.aiUsage.find((u) => u.dateKey === dateKey);
    if (!record) {
      record = {
        dateKey,
        requests: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        tokensEstimated: false,
        failedRequests: 0,
        timedOutRequests: 0,
        byOperation: {},
        byUser: {},
        updatedAt: nowIso,
      };
      ws.aiUsage.push(record);
    }

    const inputTokens = Math.max(0, Math.round(usage.inputTokens));
    const outputTokens = Math.max(0, Math.round(usage.outputTokens));
    const totalTokens = Math.max(inputTokens + outputTokens, Math.round(usage.totalTokens));
    const cost = Math.max(0, Number(usage.estimatedCostUsd) || 0);
    const durationMs = Math.max(0, Math.round(usage.durationMs || 0));

    record.requests += 1;
    record.inputTokens += inputTokens;
    record.outputTokens += outputTokens;
    record.totalTokens += totalTokens;
    record.estimatedCostUsd = Number((record.estimatedCostUsd + cost).toFixed(6));
    record.tokensEstimated = record.tokensEstimated || usage.estimated;
    record.updatedAt = nowIso;

    if (usage.operation) {
      if (!record.byOperation) record.byOperation = {};
      const opRec = record.byOperation[usage.operation] || {
        requests: 0,
        failedRequests: 0,
        timedOutRequests: 0,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        totalDurationMs: 0,
      };
      opRec.requests += 1;
      opRec.inputTokens += inputTokens;
      opRec.outputTokens += outputTokens;
      opRec.totalTokens += totalTokens;
      opRec.estimatedCostUsd = Number((opRec.estimatedCostUsd + cost).toFixed(6));
      opRec.totalDurationMs += durationMs;
      record.byOperation[usage.operation] = opRec;
    }

    if (!record.byUser) record.byUser = {};
    const userRec = record.byUser[userId] || {
      requests: 0,
      totalTokens: 0,
      estimatedCostUsd: 0,
    };
    userRec.requests += 1;
    userRec.totalTokens += totalTokens;
    userRec.estimatedCostUsd = Number((userRec.estimatedCostUsd + cost).toFixed(6));
    record.byUser[userId] = userRec;

    return getWorkspaceAiUsageSummary(ws, userId, nowMs);
  });
}

export async function recordWorkspaceAiFailure(
  workspaceId: string,
  operation: AiOperationType,
  timedOut: boolean,
  nowMs = Date.now(),
  details?: Omit<AiFailureAccountingInput, 'operation' | 'timedOut'>
): Promise<void> {
  const dateKey = getUtcDateKey(nowMs);
  const nowIso = new Date(nowMs).toISOString();

  await mutateDatabase((db) => {
    const ws = db.workspaces.find((w) => w.workspaceId === workspaceId);
    if (!ws) return;
    const record = getOrCreateDailyAiRecord(ws, dateKey, nowIso);
    applyFailureToRecord(
      record,
      {
        ...details,
        operation,
        timedOut,
      },
      nowIso,
      0
    );
  });
}

