import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDefaultCategoryRules, getDefaultSettings } from './config.ts';
import { getDefaultSources } from './sourceRegistry.ts';
import type {
  AppSettings,
  ArticleRecord,
  CategoryRuleConfig,
  ExecutionLog,
  SourceRecord,
  WeeklyInsightRecord,
  WorkspaceMemberView,
  WorkspaceRole,
  WorkspaceSummary,
} from '../shared/types.ts';

export interface AuthAccountRecord {
  userId: string;
  name: string;
  email: string;
  passwordHash?: string;
  googleLinked?: boolean;
  createdAt: string;
}

export interface WorkspaceMemberRecord {
  userId: string;
  email: string;
  name: string;
  role: WorkspaceRole;
  joinedAt: string;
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
}

export interface PasswordResetRecord {
  tokenHash: string;
  userId: string;
  email: string;
  expiresAt: number;
  createdAt: string;
}

export interface PersistentDatabase {
  users: AuthAccountRecord[];
  workspaces: WorkspaceRecord[];
  passwordResets: PasswordResetRecord[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DATA_DIR, 'store.json');

let memoryCache: PersistentDatabase | null = null;
let writeQueue: Promise<void> = Promise.resolve();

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
    workspaceName: (rawSettings?.workspaceName || workspaceName || defaultSettings.workspaceName || 'Primary Intelligence Workspace').trim(),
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
  };
}

function createInitialDatabase(): PersistentDatabase {
  const now = new Date().toISOString();
  const defaultSettings = getDefaultSettings();
  return {
    users: [],
    passwordResets: [],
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
      },
    ],
  };
}

export async function loadDatabase(): Promise<PersistentDatabase> {
  if (memoryCache) return memoryCache;

  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(DB_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;

    // Case 1: Already migrated multi-workspace schema
    if (Array.isArray(parsed.workspaces)) {
      const users: AuthAccountRecord[] = Array.isArray(parsed.users)
        ? (parsed.users as AuthAccountRecord[]).map((u) => ({
            userId: String(u.userId || `usr-${crypto.randomBytes(5).toString('hex')}`),
            name: String(u.name || ''),
            email: String(u.email || '').toLowerCase(),
            passwordHash: typeof u.passwordHash === 'string' ? u.passwordHash : undefined,
            googleLinked: Boolean(u.googleLinked),
            createdAt: String(u.createdAt || new Date().toISOString()),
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
          createdAt: String(ws.createdAt || new Date().toISOString()),
          members: Array.isArray(ws.members)
            ? ws.members.map((m) => ({
                userId: String(m.userId || ''),
                email: String(m.email || '').toLowerCase(),
                name: String(m.name || ''),
                role: (['admin', 'editor', 'viewer'].includes(m.role) ? m.role : 'viewer') as WorkspaceRole,
                joinedAt: String(m.joinedAt || new Date().toISOString()),
              }))
            : [],
          settings,
          sources: normalizeSources(ws.sources),
          categories,
          archive: Array.isArray(ws.archive) ? ws.archive : [],
          logs: Array.isArray(ws.logs) ? ws.logs : [],
          weeklyInsights: Array.isArray(ws.weeklyInsights) ? ws.weeklyInsights : [],
        };
      });

      const nowMs = Date.now();
      const passwordResets: PasswordResetRecord[] = Array.isArray(parsed.passwordResets)
        ? (parsed.passwordResets as PasswordResetRecord[]).filter((r) => r.expiresAt > nowMs)
        : [];

      memoryCache = {
        users,
        workspaces: workspaces.length > 0 ? workspaces : createInitialDatabase().workspaces,
        passwordResets,
      };
      return memoryCache;
    }

    // Case 2: Migrate legacy single-tenant store.json cleanly into ws-default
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
      const now = new Date().toISOString();
      createdBy = uid;
      users.push({
        userId: uid,
        name: cleanName,
        email: cleanEmail,
        passwordHash: typeof legacyAuth.passwordHash === 'string' ? legacyAuth.passwordHash : undefined,
        googleLinked: Boolean(legacyAuth.googleLinked),
        createdAt: now,
      });
      members.push({
        userId: uid,
        email: cleanEmail,
        name: cleanName,
        role: 'admin',
        joinedAt: now,
      });
    }

    memoryCache = {
      users,
      passwordResets: [],
      workspaces: [
        {
          workspaceId: 'ws-default',
          name: wsName,
          createdBy,
          createdAt: new Date().toISOString(),
          members,
          settings,
          sources: normalizeSources(parsed.sources),
          categories,
          archive: Array.isArray(parsed.archive) ? (parsed.archive as ArticleRecord[]) : [],
          logs: Array.isArray(parsed.logs) ? (parsed.logs as ExecutionLog[]) : [],
          weeklyInsights: Array.isArray(parsed.weeklyInsights)
            ? (parsed.weeklyInsights as WeeklyInsightRecord[])
            : [],
        },
      ],
    };
    await persistDatabase(memoryCache);
  } catch {
    memoryCache = createInitialDatabase();
    await persistDatabase(memoryCache);
  }
  return memoryCache;
}

export async function persistDatabase(db: PersistentDatabase): Promise<void> {
  memoryCache = db;
  const payload = JSON.stringify(db, null, 2);
  writeQueue = writeQueue.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(DB_PATH, payload, 'utf-8');
  });
  await writeQueue;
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
  // 1. Bind any pre-invited pending member records matching this user's email
  let joinedWorkspaces: WorkspaceRecord[] = [];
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

  // 2. If initial ws-default exists with 0 members (fresh install), claim it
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

  // 3. Otherwise create a fresh personal/team workspace for this new user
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
