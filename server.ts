import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  AiInsightError,
  analyzeArticleWithGemini,
  detectTrendsWithGemini,
  generateDiscussionPackWithGemini,
  generateWeeklyBriefingWithGemini,
  isGeminiConfigured,
} from './src/server/aiInsights.ts';
import { detectRuleBasedTrends } from './src/shared/industryRelevance.ts';
import { sanitizeWatchedTopicIds } from './src/shared/watchlist.ts';
import { buildDailyDigest } from './src/server/digestBuilder.ts';
import { getServerEmailCapabilities, sendEmailViaServerProvider } from './src/server/emailDelivery.ts';
import { validateFeedEndpoint } from './src/server/feedEngine.ts';
import { isCollectionLocked, runCollectionPipeline, runSystemHealthCheck } from './src/server/pipeline.ts';
import { computeNextScheduledRunDisplay, startDailyScheduler } from './src/server/scheduler.ts';
import {
  AppUrlConfigError,
  escapeHtml,
  isValidEmail,
  isValidTimezone,
  resolveSafeAppBaseUrl,
  sanitizeHeaderValue,
  sanitizePlainText,
  validateExternalFeedUrl,
} from './src/server/security.ts';
import {
  assertSessionSecurityConfig,
  createSessionToken,
  generateResetToken,
  hashPassword,
  hashResetToken,
  revokeSessionTokenDurable,
  verifyPassword,
  verifySessionTokenDurable,
} from './src/server/sessionAuth.ts';
import {
  AI_RESERVATION_TTL_MS,
  buildWorkspaceMemberViews,
  checkDurableRateLimit,
  createWorkspaceRecord,
  findUserByEmail,
  findUserById,
  getUserWorkspaceSummaries,
  getWorkspaceAiUsageSummary,
  linkUserMembershipAndEnsureWorkspace,
  loadDatabase,
  mutateDatabase,
  releaseWorkspaceAiReservation,
  renewWorkspaceAiReservation,
  reserveWorkspaceAiQuota,
  resolveWorkspaceForSession,
  settleWorkspaceAiReservation,
  type AuthAccountRecord,
  type PersistentDatabase,
  type WorkspaceRecord,
} from './src/server/storage.ts';
import type {
  EmailDeliveryProvider,
  PrimaryCategory,
  RegionCode,
  SourceGroupCode,
  SourceRecord,
  WorkspaceRole,
  WorkspaceUser,
} from './src/shared/types.ts';

interface AuthedRequest extends express.Request {
  workspaceUser?: WorkspaceUser;
}

async function checkRateLimit(key: string, maxRequests: number, windowMs: number): Promise<boolean> {
  return checkDurableRateLimit(key, maxRequests, windowMs);
}

async function checkForgotRateLimit(key: string): Promise<boolean> {
  return checkRateLimit(`forgot:${key}`, 5, 15 * 60 * 1000);
}

function getSafeBaseUrl(req: express.Request): string {
  return resolveSafeAppBaseUrl({
    reqHost: req.get('host'),
    reqProtocol: req.protocol,
  });
}

/**
 * Single-instance coordination boundary:
 * The app currently runs on a single instance without Redis. Before deploying
 * multiple independent replicas, migrate all 5 primitives below to Firestore
 * transactions or another shared transactional store:
 *   1. AI request reservations (reserve/settle/release in storage.ts)
 *   2. Daily AI quotas (workspace + per-user counters/budgets)
 *   3. Request deduplication (the inFlight* maps below)
 *   4. Workspace-level collection/delivery locks
 *   5. Rate-limit counters (checkRateLimit -> checkDurableRateLimit)
 */
// Deduplicate concurrent AI generation requests for the same article/workspace (process-local)
const inFlightArticleAnalyses = new Map<
  string,
  Promise<{
    articleId: string;
    aiAnalysis: Awaited<ReturnType<typeof analyzeArticleWithGemini>>['analysis'];
    aiUsage: Awaited<ReturnType<typeof settleWorkspaceAiReservation>>;
  }>
>();

const inFlightWeeklyBriefings = new Map<
  string,
  Promise<{
    briefing: Awaited<ReturnType<typeof generateWeeklyBriefingWithGemini>>['briefing'];
    briefings: NonNullable<WorkspaceRecord['weeklyBriefings']>;
    aiUsage: Awaited<ReturnType<typeof settleWorkspaceAiReservation>>;
  }>
>();

const inFlightTrendReports = new Map<
  string,
  Promise<{
    report: Awaited<ReturnType<typeof detectTrendsWithGemini>>['report'];
    reports: NonNullable<WorkspaceRecord['trendReports']>;
    aiUsage: Awaited<ReturnType<typeof settleWorkspaceAiReservation>>;
  }>
>();

const inFlightDiscussionPacks = new Map<
  string,
  Promise<{
    pack: Awaited<ReturnType<typeof generateDiscussionPackWithGemini>>['pack'];
    packs: NonNullable<WorkspaceRecord['discussionPacks']>;
    aiUsage: Awaited<ReturnType<typeof settleWorkspaceAiReservation>>;
  }>
>();

function startAiReservationHeartbeat(
  workspaceId: string,
  reservation: { reservationId: string; ownerToken: string }
): () => void {
  const intervalMs = Math.max(15_000, Math.floor(AI_RESERVATION_TTL_MS / 3));
  const timer = setInterval(() => {
    renewWorkspaceAiReservation(workspaceId, reservation.reservationId, reservation.ownerToken)
      .then((res) => {
        if (!res.renewed) clearInterval(timer);
      })
      .catch(() => undefined);
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

function extractBearerToken(req: express.Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice('Bearer '.length).trim() || undefined;
}

function buildWorkspaceUserPayload(
  db: PersistentDatabase,
  account: AuthAccountRecord,
  workspace: WorkspaceRecord,
  role: WorkspaceRole,
  googleConnectedOverride?: boolean
): WorkspaceUser {
  return {
    userId: account.userId,
    name: account.name,
    email: account.email,
    googleConnected: Boolean(googleConnectedOverride ?? account.googleLinked),
    hasPassword: Boolean(account.passwordHash),
    activeWorkspaceId: workspace.workspaceId,
    activeWorkspaceName: workspace.name,
    role,
    workspaces: getUserWorkspaceSummaries(db, account),
  };
}

async function requireWorkspaceSession(
  req: AuthedRequest,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    const user = await verifySessionTokenDurable(extractBearerToken(req));
    if (!user) {
      res.status(401).json({ error: 'Session expired or signed out. Please sign in.' });
      return;
    }
    req.workspaceUser = user;
    next();
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Session verification error.' });
  }
}

async function resolveContext(
  req: AuthedRequest,
  res: express.Response,
  allowedRoles?: WorkspaceRole[]
): Promise<{
  db: PersistentDatabase;
  account: AuthAccountRecord;
  workspace: WorkspaceRecord;
  role: WorkspaceRole;
} | null> {
  const session = req.workspaceUser;
  if (!session) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }

  const db = await loadDatabase();
  const account = findUserById(db, session.userId) || findUserByEmail(db, session.email);
  if (!account) {
    res.status(401).json({ error: 'Account no longer exists. Please sign in again.' });
    return null;
  }

  const resolved = resolveWorkspaceForSession(db, account, session.activeWorkspaceId);
  if (!resolved) {
    res.status(403).json({ error: 'You do not belong to any active workspace.' });
    return null;
  }

  if (allowedRoles && !allowedRoles.includes(resolved.role)) {
    res.status(403).json({
      error: `This action requires ${allowedRoles.join(' or ')} role permissions in "${resolved.workspace.name}".`,
    });
    return null;
  }

  return { db, account, workspace: resolved.workspace, role: resolved.role };
}

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  assertSessionSecurityConfig();
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[Storage Boundary Notice] Rate limits, collection locks, and persistent data currently use local JSON storage (data/store.json). Before scaling horizontally across multiple stateless replicas, connect a distributed adapter (Firestore transactions or Redis).'
    );
    if (!process.env.APP_URL?.trim()) {
      console.warn(
        '[Config Notice] APP_URL is not set in production. Outbound password-reset and digest links will return HTTP 503 until APP_URL is configured.'
      );
    }
  }
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY_HOPS !== undefined) {
    const parsedHops = Number(process.env.TRUST_PROXY_HOPS);
    app.set('trust proxy', Number.isFinite(parsedHops) && parsedHops >= 0 ? parsedHops : false);
  } else if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  // Public auth status check (never leaks private articles, secrets, or hashes)
  app.get('/api/auth/status', async (req, res) => {
    try {
      const token = extractBearerToken(req);
      const sessionUser = await verifySessionTokenDurable(token);
      const db = await loadDatabase();
      const firstUser = db.users[0];
      const defaultWs = db.workspaces[0];

      let hydratedUser: WorkspaceUser | null = null;
      if (sessionUser) {
        const acc = findUserById(db, sessionUser.userId) || findUserByEmail(db, sessionUser.email);
        if (acc) {
          const resolved = resolveWorkspaceForSession(db, acc, sessionUser.activeWorkspaceId);
          if (resolved) {
            hydratedUser = buildWorkspaceUserPayload(
              db,
              acc,
              resolved.workspace,
              resolved.role,
              sessionUser.googleConnected
            );
          }
        }
      }

      const hasRegisteredAccount = db.users.length > 0;
      const hasPassword = db.users.some((u) => Boolean(u.passwordHash));
      const hasExistingSetup = db.workspaces.some((w) => Boolean(w.settings.setupCompleted));
      const profileEmail = firstUser?.email || defaultWs?.settings.userEmail || '';
      const profileName = firstUser?.name || defaultWs?.settings.userName || '';

      res.json({
        authenticated: Boolean(hydratedUser),
        user: hydratedUser,
        hasRegisteredAccount,
        hasPassword,
        hasExistingSetup,
        savedProfile: profileEmail
          ? { name: profileName || profileEmail.split('@')[0], email: profileEmail }
          : null,
        emailCapabilities: getServerEmailCapabilities(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect auth status.' });
    }
  });

  // Email ID + Password account registration (multi-user enabled)
  app.post('/api/auth/register', async (req, res) => {
    try {
      if (!(await checkRateLimit(`register:${req.ip || 'local'}`, 10, 15 * 60 * 1000))) {
        return res.status(429).json({ error: 'Too many registration attempts. Please try again shortly.' });
      }
      const rawName = sanitizePlainText(String(req.body?.name || ''), 80);
      const rawEmail = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!rawName || rawName.length < 1) {
        return res.status(400).json({ error: 'Please enter your name.' });
      }
      if (!rawEmail || !isValidEmail(rawEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email ID.' });
      }
      if (password.length < 8 || password.length > 128) {
        return res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      }

      const passwordHash = hashPassword(password);
      const outcome = await mutateDatabase((db) => {
        let account = findUserByEmail(db, rawEmail);
        if (account?.passwordHash) {
          return { conflict: true as const };
        }

        if (account) {
          account.name = rawName || account.name;
          account.passwordHash = passwordHash;
        } else {
          account = {
            userId: `usr-${crypto.randomBytes(5).toString('hex')}`,
            name: rawName,
            email: rawEmail,
            passwordHash,
            googleLinked: false,
            sessionEpoch: 0,
            createdAt: new Date().toISOString(),
          };
          db.users.push(account);
        }

        const activeWs = linkUserMembershipAndEnsureWorkspace(db, account);
        const member = activeWs.members.find(
          (m) => m.userId === account!.userId || m.email.toLowerCase() === rawEmail
        );
        const role: WorkspaceRole = member?.role || 'admin';
        const userPayload = buildWorkspaceUserPayload(db, account, activeWs, role);
        return {
          conflict: false as const,
          userPayload,
          sessionEpoch: account.sessionEpoch || 0,
          settings: { ...activeWs.settings },
        };
      });

      if (outcome.conflict) {
        return res.status(409).json({
          error: 'An account with this Email ID is already registered. Please sign in or reset your password.',
        });
      }

      const sessionToken = createSessionToken(outcome.userPayload, outcome.sessionEpoch);
      return res.status(201).json({
        sessionToken,
        user: outcome.userPayload,
        settings: outcome.settings,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Account registration failed.' });
    }
  });

  // Email ID + Password login (multi-user enabled)
  app.post('/api/auth/login', async (req, res) => {
    try {
      const rawEmail = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!(await checkRateLimit(`login:${req.ip || 'local'}:${rawEmail}`, 15, 15 * 60 * 1000))) {
        return res.status(429).json({ error: 'Too many sign-in attempts. Please wait 15 minutes.' });
      }
      if (!rawEmail || !isValidEmail(rawEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email ID.' });
      }
      if (!password) {
        return res.status(400).json({ error: 'Please enter your password.' });
      }

      const outcome = await mutateDatabase((db) => {
        const account = findUserByEmail(db, rawEmail);
        if (!account || !account.passwordHash || !verifyPassword(password, account.passwordHash)) {
          return { ok: false as const };
        }
        const activeWs = linkUserMembershipAndEnsureWorkspace(db, account);
        const member = activeWs.members.find(
          (m) => m.userId === account.userId || m.email.toLowerCase() === rawEmail
        );
        const role: WorkspaceRole = member?.role || 'admin';
        const userPayload = buildWorkspaceUserPayload(db, account, activeWs, role);
        return {
          ok: true as const,
          userPayload,
          sessionEpoch: account.sessionEpoch || 0,
          settings: { ...activeWs.settings },
        };
      });

      if (!outcome.ok) {
        return res.status(401).json({ error: 'Invalid email ID or password.' });
      }

      const sessionToken = createSessionToken(outcome.userPayload, outcome.sessionEpoch);
      return res.json({
        sessionToken,
        user: outcome.userPayload,
        settings: outcome.settings,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Sign-in failed.' });
    }
  });

  // Request Password Reset link/token (dispatches email via configured server provider; never leaks tokens in HTTP response)
  app.post('/api/auth/forgot-password', async (req, res) => {
    try {
      const rawEmail = String(req.body?.email || '').trim().toLowerCase();
      if (!rawEmail || !isValidEmail(rawEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email ID.' });
      }

      const clientKey = `${req.ip || 'local'}:${rawEmail}`;
      if (!(await checkForgotRateLimit(clientKey))) {
        return res.status(429).json({
          error: 'Too many password reset attempts. Please wait 15 minutes before trying again.',
        });
      }

      // Enforce configured APP_URL in production before mutating reset tokens
      const appUrl = getSafeBaseUrl(req);
      const emailCaps = getServerEmailCapabilities();

      const issued = await mutateDatabase((db) => {
        const account = findUserByEmail(db, rawEmail);
        if (!account) return null;
        const { rawToken, tokenHash } = generateResetToken();
        const now = Date.now();
        db.passwordResets = db.passwordResets.filter(
          (r) => r.expiresAt > now && r.email.toLowerCase() !== rawEmail
        );
        db.passwordResets.push({
          tokenHash,
          userId: account.userId,
          email: rawEmail,
          expiresAt: now + 15 * 60 * 1000,
          createdAt: new Date(now).toISOString(),
        });
        return { rawToken };
      });

      if (issued) {
        const resetLink = `${appUrl}/?resetToken=${encodeURIComponent(issued.rawToken)}`;
        if (emailCaps.anyConfigured) {
          await sendEmailViaServerProvider({
            toEmail: rawEmail,
            subject: 'AI Intelligence Daily — Password Reset Request',
            textBody: `Use this link within 15 minutes to reset your password: ${resetLink}\n\nReset Code: ${issued.rawToken}`,
            htmlBody: `<div style="font-family:Arial,sans-serif;padding:24px;background:#F5F7FB;"><div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #E5EAF2;border-radius:10px;padding:24px;"><h2 style="margin:0 0 8px;color:#182235;">Reset your password</h2><p style="color:#334155;font-size:14px;">Click below or paste the reset code in the sign-in screen within 15 minutes.</p><p style="margin:18px 0;"><a href="${escapeHtml(resetLink)}" style="background:#6558F5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Reset Password</a></p><p style="font-size:12px;color:#64748B;">Reset code: <code>${escapeHtml(issued.rawToken)}</code></p></div></div>`,
          });
        } else if (process.env.NODE_ENV !== 'production') {
          console.info(`[Password Reset Preview] ${rawEmail} -> ${resetLink}`);
        }
      }

      return res.json({
        ok: true,
        emailDispatched: emailCaps.anyConfigured,
        message: emailCaps.anyConfigured
          ? 'If an account matches that Email ID, reset instructions have been sent to your inbox.'
          : 'If an account matches that Email ID, a password reset link was logged on the server. Ask your workspace admin or check server logs for the reset code.',
      });
    } catch (err) {
      if (err instanceof AppUrlConfigError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      const msg = err instanceof Error ? err.message : 'Unable to process reset request.';
      return res.status(500).json({ error: msg });
    }
  });

  // Complete Password Reset using single-use reset token
  app.post('/api/auth/reset-password', async (req, res) => {
    try {
      const rawToken = String(req.body?.token || '').trim();
      const newPassword = String(req.body?.newPassword || '');

      if (!rawToken) {
        return res.status(400).json({ error: 'Reset token is required.' });
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        return res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      }

      const tokenHash = hashResetToken(rawToken);
      const nextPasswordHash = hashPassword(newPassword);

      const outcome = await mutateDatabase((db) => {
        const now = Date.now();
        const idx = db.passwordResets.findIndex((r) => r.tokenHash === tokenHash && r.expiresAt > now);
        if (idx === -1) {
          return { status: 'invalid' as const };
        }
        const resetEntry = db.passwordResets[idx];
        const account = findUserById(db, resetEntry.userId) || findUserByEmail(db, resetEntry.email);
        if (!account) {
          return { status: 'missing' as const };
        }
        account.passwordHash = nextPasswordHash;
        account.sessionEpoch = (account.sessionEpoch || 0) + 1;
        db.passwordResets.splice(idx, 1);
        return { status: 'ok' as const };
      });

      if (outcome.status === 'invalid') {
        return res.status(400).json({ error: 'Invalid or expired password reset token.' });
      }
      if (outcome.status === 'missing') {
        return res.status(404).json({ error: 'Account not found.' });
      }

      return res.json({
        ok: true,
        message: 'Password updated successfully. You can now sign in with your Email ID and new password.',
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset password.' });
    }
  });

  // Server-verified Google OAuth sign-in (multi-user enabled)
  app.post('/api/auth/google', async (req, res) => {
    try {
      const accessToken = String(req.body?.accessToken || '').trim();
      if (!accessToken) {
        return res.status(400).json({ error: 'Google access token is required.' });
      }

      const googleRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(8000),
      });
      if (!googleRes.ok) {
        return res.status(401).json({ error: 'Unable to verify Google account token.' });
      }
      const profile = (await googleRes.json()) as {
        email?: string;
        email_verified?: boolean;
        name?: string;
      };
      const verifiedEmail = String(profile.email || '').trim().toLowerCase();
      if (!verifiedEmail || !isValidEmail(verifiedEmail) || profile.email_verified === false) {
        return res.status(401).json({ error: 'Google account email could not be verified.' });
      }

      const fallbackName = sanitizePlainText(String(profile.name || ''), 80);
      const outcome = await mutateDatabase((db) => {
        let account = findUserByEmail(db, verifiedEmail);
        const cleanName = fallbackName || account?.name || verifiedEmail.split('@')[0];

        if (account) {
          account.googleLinked = true;
          if (!account.name) account.name = cleanName;
        } else {
          account = {
            userId: `usr-${crypto.randomBytes(5).toString('hex')}`,
            name: cleanName,
            email: verifiedEmail,
            googleLinked: true,
            sessionEpoch: 0,
            createdAt: new Date().toISOString(),
          };
          db.users.push(account);
        }

        const activeWs = linkUserMembershipAndEnsureWorkspace(db, account);
        const member = activeWs.members.find(
          (m) => m.userId === account!.userId || m.email.toLowerCase() === verifiedEmail
        );
        const role: WorkspaceRole = member?.role || 'admin';
        const userPayload = buildWorkspaceUserPayload(db, account, activeWs, role, true);
        return {
          userPayload,
          sessionEpoch: account.sessionEpoch || 0,
          settings: { ...activeWs.settings },
        };
      });

      const sessionToken = createSessionToken(outcome.userPayload, outcome.sessionEpoch);
      return res.json({
        sessionToken,
        user: outcome.userPayload,
        settings: outcome.settings,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Google sign-in verification failed.' });
    }
  });

  // Revoke active workspace session durably on logout
  app.post('/api/auth/logout', async (req, res) => {
    try {
      await revokeSessionTokenDurable(extractBearerToken(req));
      res.json({ ok: true });
    } catch {
      res.json({ ok: true });
    }
  });

  // Require valid workspace session token for all workspace API routes below
  app.use('/api', requireWorkspaceSession);

  // Set or change password for the currently authenticated user
  app.post('/api/auth/password', async (req: AuthedRequest, res) => {
    try {
      const currentPassword = String(req.body?.currentPassword || '');
      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 8 || newPassword.length > 128) {
        return res.status(400).json({ error: 'New password must be between 8 and 128 characters.' });
      }

      const session = req.workspaceUser;
      if (!session) {
        return res.status(401).json({ error: 'Authentication required.' });
      }

      const nextHash = hashPassword(newPassword);
      const outcome = await mutateDatabase((db) => {
        const account = findUserById(db, session.userId) || findUserByEmail(db, session.email);
        if (!account) return { status: 'missing' as const };
        const resolved = resolveWorkspaceForSession(db, account, session.activeWorkspaceId);
        if (!resolved) return { status: 'forbidden' as const };
        if (account.passwordHash) {
          if (!currentPassword || !verifyPassword(currentPassword, account.passwordHash)) {
            return { status: 'bad_password' as const };
          }
        }
        account.passwordHash = nextHash;
        account.sessionEpoch = (account.sessionEpoch || 0) + 1;
        const updatedUser = buildWorkspaceUserPayload(
          db,
          account,
          resolved.workspace,
          resolved.role,
          session.googleConnected
        );
        return {
          status: 'ok' as const,
          updatedUser,
          sessionEpoch: account.sessionEpoch,
        };
      });

      if (outcome.status === 'missing') {
        return res.status(401).json({ error: 'Account no longer exists. Please sign in again.' });
      }
      if (outcome.status === 'forbidden') {
        return res.status(403).json({ error: 'You do not belong to any active workspace.' });
      }
      if (outcome.status === 'bad_password') {
        return res.status(401).json({ error: 'Current password is incorrect.' });
      }

      const sessionToken = createSessionToken(outcome.updatedUser, outcome.sessionEpoch);
      return res.json({ ok: true, sessionToken, user: outcome.updatedUser });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update password.' });
    }
  });

  // Server-side email provider capabilities (never exposes secrets)
  app.get('/api/email/providers', (_req, res) => {
    res.json(getServerEmailCapabilities());
  });

  // List user's workspaces
  app.get('/api/workspaces', async (req: AuthedRequest, res) => {
    const ctx = await resolveContext(req, res);
    if (!ctx) return;
    res.json({
      activeWorkspaceId: ctx.workspace.workspaceId,
      role: ctx.role,
      workspaces: getUserWorkspaceSummaries(ctx.db, ctx.account),
    });
  });

  // Create a new team workspace (caller becomes admin)
  app.post('/api/workspaces', async (req: AuthedRequest, res) => {
    try {
      const session = req.workspaceUser;
      if (!session) return res.status(401).json({ error: 'Authentication required.' });

      const cleanName = sanitizePlainText(String(req.body?.name || ''), 80);
      if (!cleanName || cleanName.length < 2) {
        return res.status(400).json({ error: 'Workspace name must be at least 2 characters.' });
      }

      const outcome = await mutateDatabase((db) => {
        const account = findUserById(db, session.userId) || findUserByEmail(db, session.email);
        if (!account) return null;
        const newWs = createWorkspaceRecord({
          name: cleanName,
          owner: {
            userId: account.userId,
            name: account.name,
            email: account.email,
          },
        });
        db.workspaces.push(newWs);
        const userPayload = buildWorkspaceUserPayload(
          db,
          account,
          newWs,
          'admin',
          session.googleConnected
        );
        return {
          userPayload,
          sessionEpoch: account.sessionEpoch || 0,
          workspace: {
            workspaceId: newWs.workspaceId,
            name: newWs.name,
            role: 'admin' as WorkspaceRole,
            memberCount: newWs.members.length,
            createdAt: newWs.createdAt,
          },
        };
      });

      if (!outcome) {
        return res.status(401).json({ error: 'Account no longer exists. Please sign in again.' });
      }

      const sessionToken = createSessionToken(outcome.userPayload, outcome.sessionEpoch);
      return res.status(201).json({
        sessionToken,
        user: outcome.userPayload,
        workspace: outcome.workspace,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create workspace.' });
    }
  });

  // Switch active workspace
  app.post('/api/workspaces/switch', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res);
      if (!ctx) return;
      const targetId = String(req.body?.workspaceId || '').trim();
      const target = ctx.db.workspaces.find((w) => w.workspaceId === targetId);
      const member = target?.members.find(
        (m) => m.userId === ctx.account.userId || m.email.toLowerCase() === ctx.account.email.toLowerCase()
      );
      if (!target || !member) {
        return res.status(403).json({ error: 'You do not have access to that workspace.' });
      }

      const userPayload = buildWorkspaceUserPayload(
        ctx.db,
        ctx.account,
        target,
        member.role,
        req.workspaceUser?.googleConnected
      );
      const sessionToken = createSessionToken(userPayload, ctx.account.sessionEpoch || 0);
      return res.json({ sessionToken, user: userPayload });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to switch workspace.' });
    }
  });

  // List members in the active workspace
  app.get('/api/workspaces/current/members', async (req: AuthedRequest, res) => {
    const ctx = await resolveContext(req, res);
    if (!ctx) return;
    res.json({
      workspaceId: ctx.workspace.workspaceId,
      workspaceName: ctx.workspace.name,
      currentUserRole: ctx.role,
      members: buildWorkspaceMemberViews(ctx.db, ctx.workspace),
    });
  });

  // Invite or add a member to the active workspace (Admin only)
  app.post('/api/workspaces/current/members', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin']);
      if (!ctx) return;

      const email = String(req.body?.email || '').trim().toLowerCase();
      const name = sanitizePlainText(String(req.body?.name || ''), 80);
      const role = req.body?.role as WorkspaceRole;

      if (!email || !isValidEmail(email)) {
        return res.status(400).json({ error: 'Enter a valid member email address.' });
      }
      if (!['admin', 'editor', 'viewer'].includes(role)) {
        return res.status(400).json({ error: 'Role must be admin, editor, or viewer.' });
      }

      const outcome = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return { status: 'missing_ws' as const };
        const actor = findUserById(db, ctx.account.userId) || findUserByEmail(db, ctx.account.email);
        const actorMember = actor && ws.members.find((m) => m.userId === actor.userId || m.email.toLowerCase() === actor.email.toLowerCase());
        if (!actorMember || actorMember.role !== 'admin') return { status: 'forbidden' as const };

        if (ws.members.some((m) => m.email.toLowerCase() === email)) {
          return { status: 'conflict' as const };
        }
        const existingAccount = findUserByEmail(db, email);
        const memberId = existingAccount?.userId || `pending-${crypto.randomBytes(5).toString('hex')}`;
        ws.members.push({
          userId: memberId,
          email,
          name: existingAccount?.name || name || email.split('@')[0],
          role,
          joinedAt: new Date().toISOString(),
        });
        return { status: 'ok' as const, members: buildWorkspaceMemberViews(db, ws) };
      });

      if (outcome.status === 'missing_ws') return res.status(404).json({ error: 'Workspace not found.' });
      if (outcome.status === 'forbidden') return res.status(403).json({ error: 'Admin permission required.' });
      if (outcome.status === 'conflict') {
        return res.status(409).json({ error: `${email} is already a member of this workspace.` });
      }
      return res.status(201).json({ members: outcome.members });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to invite member.' });
    }
  });

  // Update a member's RBAC role (Admin only)
  app.patch('/api/workspaces/current/members/:memberKey', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin']);
      if (!ctx) return;

      const key = decodeURIComponent(req.params.memberKey).toLowerCase();
      const nextRole = req.body?.role as WorkspaceRole;
      if (!['admin', 'editor', 'viewer'].includes(nextRole)) {
        return res.status(400).json({ error: 'Role must be admin, editor, or viewer.' });
      }

      const outcome = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return { status: 'missing' as const };
        const target = ws.members.find(
          (m) => m.userId.toLowerCase() === key || m.email.toLowerCase() === key
        );
        if (!target) return { status: 'missing' as const };
        const adminCount = ws.members.filter((m) => m.role === 'admin').length;
        if (target.role === 'admin' && nextRole !== 'admin' && adminCount <= 1) {
          return { status: 'last_admin' as const };
        }
        target.role = nextRole;
        return { status: 'ok' as const, members: buildWorkspaceMemberViews(db, ws) };
      });

      if (outcome.status === 'missing') return res.status(404).json({ error: 'Workspace member not found.' });
      if (outcome.status === 'last_admin') {
        return res.status(400).json({ error: 'Workspace must keep at least one Admin.' });
      }
      return res.json({ members: outcome.members });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update member role.' });
    }
  });

  // Remove a member from the active workspace (Admin only)
  app.delete('/api/workspaces/current/members/:memberKey', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin']);
      if (!ctx) return;

      const key = decodeURIComponent(req.params.memberKey).toLowerCase();
      const outcome = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return { status: 'missing' as const };
        const idx = ws.members.findIndex(
          (m) => m.userId.toLowerCase() === key || m.email.toLowerCase() === key
        );
        if (idx === -1) return { status: 'missing' as const };
        const target = ws.members[idx];
        const adminCount = ws.members.filter((m) => m.role === 'admin').length;
        if (target.role === 'admin' && adminCount <= 1) {
          return { status: 'last_admin' as const };
        }
        ws.members.splice(idx, 1);
        return { status: 'ok' as const, members: buildWorkspaceMemberViews(db, ws) };
      });

      if (outcome.status === 'missing') return res.status(404).json({ error: 'Workspace member not found.' });
      if (outcome.status === 'last_admin') {
        return res.status(400).json({ error: 'Cannot remove the only Admin from the workspace.' });
      }
      return res.json({ members: outcome.members });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to remove member.' });
    }
  });

  // Generate a temporary password reset token for a registered member (Admin only, authenticated)
  app.post('/api/workspaces/current/members/:memberKey/reset-link', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin']);
      if (!ctx) return;

      const key = decodeURIComponent(req.params.memberKey).toLowerCase();
      const outcome = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        const member = ws?.members.find(
          (m) => m.userId.toLowerCase() === key || m.email.toLowerCase() === key
        );
        if (!member) return { status: 'missing_member' as const };
        const targetAccount = findUserByEmail(db, member.email);
        if (!targetAccount) return { status: 'unregistered' as const };

        const { rawToken, tokenHash } = generateResetToken();
        const now = Date.now();
        db.passwordResets = db.passwordResets.filter(
          (r) => r.expiresAt > now && r.email.toLowerCase() !== targetAccount.email.toLowerCase()
        );
        db.passwordResets.push({
          tokenHash,
          userId: targetAccount.userId,
          email: targetAccount.email.toLowerCase(),
          expiresAt: now + 15 * 60 * 1000,
          createdAt: new Date(now).toISOString(),
        });
        return { status: 'ok' as const, email: targetAccount.email, rawToken };
      });

      if (outcome.status === 'missing_member') {
        return res.status(404).json({ error: 'Workspace member not found.' });
      }
      if (outcome.status === 'unregistered') {
        return res.status(400).json({
          error: 'This invited user has not registered an account yet.',
        });
      }
      return res.json({
        email: outcome.email,
        resetToken: outcome.rawToken,
        expiresInMinutes: 15,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to issue reset token.' });
    }
  });

  // Bootstrap full platform state for active workspace
  app.get('/api/bootstrap', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res);
      if (!ctx) return;
      ctx.workspace.settings.nextScheduledRun = computeNextScheduledRunDisplay(
        ctx.workspace.settings.timezone,
        ctx.workspace.settings.deliveryHour,
        ctx.workspace.settings.deliveryMinute,
        ctx.workspace.settings.automationActive
      );
      res.json({
        settings: ctx.workspace.settings,
        sources: ctx.workspace.sources,
        categories: ctx.workspace.categories,
        archive: ctx.workspace.archive,
        logs: ctx.workspace.logs,
        weeklyInsights: ctx.workspace.weeklyInsights,
        weeklyBriefings: ctx.workspace.weeklyBriefings || [],
        trendReports: ctx.workspace.trendReports || [],
        discussionPacks: ctx.workspace.discussionPacks || [],
        isCollecting: isCollectionLocked(ctx.workspace.workspaceId),
        activeWorkspaceId: ctx.workspace.workspaceId,
        activeWorkspaceName: ctx.workspace.name,
        role: ctx.role,
        workspaces: getUserWorkspaceSummaries(ctx.db, ctx.account),
        emailCapabilities: getServerEmailCapabilities(),
        geminiConfigured: isGeminiConfigured(),
        aiUsage: getWorkspaceAiUsageSummary(ctx.workspace, ctx.account.userId),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load state.' });
    }
  });

  // Trigger live RSS / Atom / arXiv collection pipeline (Editor or Admin)
  app.post('/api/collect', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const triggerType = req.body?.triggerType === 'Setup Health Check' ? 'Setup Health Check' : 'Manual';
      const result = await runCollectionPipeline(triggerType, ctx.workspace.workspaceId);
      const refreshed = await loadDatabase();
      const ws = refreshed.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId)!;
      res.json({
        ...result,
        sources: ws.sources,
        archiveCount: ws.archive.length,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Collection failed.';
      const status = msg.includes('already in progress') ? 409 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // Validate a source feed endpoint (Editor or Admin)
  app.post('/api/sources/validate', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const endpointUrl = String(req.body?.endpointUrl || '').trim();
      const sourceName = sanitizePlainText(String(req.body?.sourceName || 'Feed'), 100);
      const sourceId = typeof req.body?.sourceId === 'string' ? req.body.sourceId : '';
      const requireHttps = Boolean(req.body?.requireHttps);

      const urlCheck = validateExternalFeedUrl(endpointUrl, { requireHttps });
      if (!urlCheck.valid || !urlCheck.normalizedUrl) {
        return res.status(400).json({ valid: false, error: urlCheck.error });
      }

      const existing = sourceId
        ? ctx.workspace.sources.find((s) => s.sourceId === sourceId)
        : undefined;
      const result = await validateFeedEndpoint(
        urlCheck.normalizedUrl,
        existing?.sourceName || sourceName,
        existing?.endpointFormat || 'RSS'
      );

      if (sourceId) {
        await mutateDatabase((db) => {
          const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
          const target = ws?.sources.find((s) => s.sourceId === sourceId);
          if (!target) return;
          target.lastChecked = new Date().toISOString();
          target.lastHttpStatus = result.httpStatus;
          target.validationStatus = result.valid
            ? 'Valid'
            : result.httpStatus && result.httpStatus < 400
              ? 'Warning'
              : 'Failed';
          target.errorDetails = result.error || '';
          if (result.valid) {
            target.lastSuccessfulFetch = target.lastChecked;
          }
        });
      }

      return res.json(result);
    } catch (err) {
      return res.status(500).json({
        valid: false,
        error: err instanceof Error ? err.message : 'Validation failed.',
      });
    }
  });

  // Add custom HTTPS RSS/Atom feed (Editor or Admin)
  app.post('/api/sources', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const sourceName = sanitizePlainText(String(req.body?.sourceName || ''), 90);
      const websiteUrl = String(req.body?.websiteUrl || '').trim();
      const endpointUrl = String(req.body?.endpointUrl || '').trim();
      const sourceGroup = (req.body?.sourceGroup || 'E') as SourceGroupCode;
      const category = String(req.body?.category || 'AI Products & Developer Tools') as PrimaryCategory;
      const region = (req.body?.region || 'WORLDWIDE') as RegionCode;
      const sourceTier = ([1, 2, 3].includes(Number(req.body?.sourceTier)) ? Number(req.body?.sourceTier) : 3) as 1 | 2 | 3;

      if (!sourceName) {
        return res.status(400).json({ error: 'Source name is required.' });
      }
      const endpointCheck = validateExternalFeedUrl(endpointUrl, { requireHttps: true });
      if (!endpointCheck.valid || !endpointCheck.normalizedUrl) {
        return res.status(400).json({ error: endpointCheck.error || 'Custom endpoint must be HTTPS.' });
      }
      const siteCheck = validateExternalFeedUrl(websiteUrl || endpointCheck.normalizedUrl, { requireHttps: false });
      if (!siteCheck.valid || !siteCheck.normalizedUrl) {
        return res.status(400).json({ error: siteCheck.error || 'Invalid website URL.' });
      }

      const newSource: SourceRecord = {
        sourceId: `SRC-CUSTOM-${Date.now().toString(36).toUpperCase()}`,
        sourceName,
        sourceGroup,
        category,
        websiteUrl: siteCheck.normalizedUrl,
        endpointUrl: endpointCheck.normalizedUrl,
        endpointFormat: 'RSS',
        region,
        language: 'en',
        sourceTier,
        active: true,
        lastChecked: null,
        lastSuccessfulFetch: null,
        lastHttpStatus: null,
        articlesDiscovered: 0,
        validationStatus: 'Unchecked',
        errorDetails: '',
        notes: 'Custom HTTPS feed added by user.',
      };

      await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        ws?.sources.push(newSource);
      });
      return res.status(201).json(newSource);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create source.' });
    }
  });

  // Update source status or metadata (Editor or Admin)
  app.patch('/api/sources/:sourceId', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      let normalizedEndpointUrl: string | undefined;
      if (typeof req.body?.endpointUrl === 'string' && req.body.endpointUrl.trim()) {
        const check = validateExternalFeedUrl(req.body.endpointUrl, { requireHttps: true });
        if (!check.valid || !check.normalizedUrl) {
          return res.status(400).json({ error: check.error || 'Feed URL must use HTTPS.' });
        }
        normalizedEndpointUrl = check.normalizedUrl;
      }

      const updated = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        const target = ws?.sources.find((s) => s.sourceId === req.params.sourceId);
        if (!target) return null;
        if (typeof req.body?.active === 'boolean') target.active = req.body.active;
        if (typeof req.body?.sourceName === 'string' && req.body.sourceName.trim()) {
          target.sourceName = sanitizePlainText(req.body.sourceName, 90);
        }
        if (normalizedEndpointUrl) {
          target.endpointUrl = normalizedEndpointUrl;
          target.validationStatus = 'Unchecked';
        }
        if (typeof req.body?.region === 'string') {
          target.region = req.body.region as RegionCode;
        }
        return { ...target };
      });

      if (!updated) return res.status(404).json({ error: 'Source not found.' });
      return res.json(updated);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update source.' });
    }
  });

  app.delete('/api/sources/:sourceId', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const deleted = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return false;
        const idx = ws.sources.findIndex((s) => s.sourceId === req.params.sourceId);
        if (idx === -1) return false;
        ws.sources.splice(idx, 1);
        return true;
      });
      if (!deleted) return res.status(404).json({ error: 'Source not found.' });
      return res.json({ deleted: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete source.' });
    }
  });

  // Update Category rule config (Editor or Admin)
  app.patch('/api/categories/:categoryId', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const outcome = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        const rule = ws?.categories.find((c) => c.id === req.params.categoryId);
        if (!ws || !rule) return null;

        if (typeof req.body?.enabled === 'boolean') {
          rule.enabled = req.body.enabled;
          const enabledSet = new Set(ws.settings.enabledCategories);
          if (rule.enabled) enabledSet.add(rule.category);
          else enabledSet.delete(rule.category);
          ws.settings.enabledCategories = [...enabledSet];
        }
        if (typeof req.body?.priorityWeight === 'number' && Number.isFinite(req.body.priorityWeight)) {
          rule.priorityWeight = Math.min(2.5, Math.max(0.5, req.body.priorityWeight));
        }
        if (Array.isArray(req.body?.keywords)) {
          rule.keywords = req.body.keywords
            .map((k: unknown) => sanitizePlainText(String(k), 40).toLowerCase())
            .filter(Boolean)
            .slice(0, 60);
        }
        return {
          category: { ...rule },
          enabledCategories: [...ws.settings.enabledCategories],
        };
      });

      if (!outcome) return res.status(404).json({ error: 'Category rule not found.' });
      return res.json(outcome);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update category.' });
    }
  });

  // Manual recategorization of an archived article (Editor or Admin)
  app.patch('/api/articles/:articleId/recategorize', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const updated = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        const article = ws?.archive.find((a) => a.articleId === req.params.articleId);
        if (!article) return null;
        if (typeof req.body?.primaryCategory === 'string') {
          article.primaryCategory = req.body.primaryCategory as PrimaryCategory;
          article.manuallyRecategorized = true;
        }
        if (Array.isArray(req.body?.secondaryTags)) {
          article.secondaryTags = req.body.secondaryTags
            .map((t: unknown) => sanitizePlainText(String(t), 35))
            .filter(Boolean)
            .slice(0, 8);
        }
        return { ...article };
      });
      if (!updated) return res.status(404).json({ error: 'Article not found.' });
      return res.json(updated);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to recategorize article.' });
    }
  });

  // Selective AI analysis: "Why It Matters" + "Industry Impact" (Editor or Admin, cached per article)
  app.post('/api/articles/:articleId/analyze', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const force = Boolean(req.body?.force);
      const article = ctx.workspace.archive.find((a) => a.articleId === req.params.articleId);
      if (!article) {
        return res.status(404).json({ error: 'Article not found.' });
      }
      const currentUsage = getWorkspaceAiUsageSummary(ctx.workspace, ctx.account.userId);
      if (article.aiAnalysis && !force) {
        return res.json({
          articleId: article.articleId,
          cached: true,
          aiAnalysis: article.aiAnalysis,
          aiUsage: currentUsage,
        });
      }

      const lockKey = `${ctx.workspace.workspaceId}:${article.articleId}`;
      const existingFlight = inFlightArticleAnalyses.get(lockKey);
      if (existingFlight) {
        const joined = await existingFlight;
        return res.json({
          articleId: joined.articleId,
          cached: true,
          deduplicated: true,
          aiAnalysis: joined.aiAnalysis,
          aiUsage: joined.aiUsage || currentUsage,
        });
      }

      const userAllowed = await checkRateLimit(
        `ai-article-user:${ctx.workspace.workspaceId}:${ctx.account.userId}`,
        12,
        15 * 60 * 1000
      );
      if (!userAllowed) {
        return res.status(429).json({
          error: 'Too many AI analysis requests from your account right now. Please wait a few minutes.',
          limitType: 'rate_limit',
          aiUsage: currentUsage,
        });
      }

      const wsAllowed = await checkRateLimit(
        `ai-article-ws:${ctx.workspace.workspaceId}`,
        25,
        15 * 60 * 1000
      );
      if (!wsAllowed) {
        return res.status(429).json({
          error: 'Workspace AI analysis rate limit reached temporarily. Please wait a few minutes.',
          limitType: 'rate_limit',
          aiUsage: currentUsage,
        });
      }

      // Atomically reserve 1 request + estimated max cost against the daily quota before calling Gemini
      const reservationResult = await reserveWorkspaceAiQuota(
        ctx.workspace.workspaceId,
        ctx.account.userId,
        'article_analysis'
      );
      if (!reservationResult.allowed) {
        return res.status(429).json({
          error: reservationResult.reason,
          limitType: 'daily_quota',
          aiUsage: reservationResult.summary,
        });
      }
      const { reservation } = reservationResult;

      // Re-check in-flight map after awaiting async guards to prevent double reservations
      const raceFlight = inFlightArticleAnalyses.get(lockKey);
      if (raceFlight) {
        await releaseWorkspaceAiReservation(ctx.workspace.workspaceId, reservation.reservationId, {
          operation: 'article_analysis',
          ownerToken: reservation.ownerToken,
          cancelled: true,
          providerInvoked: false,
        }).catch(() => {});
        const joined = await raceFlight;
        return res.json({
          articleId: joined.articleId,
          cached: true,
          deduplicated: true,
          aiAnalysis: joined.aiAnalysis,
          aiUsage: joined.aiUsage || currentUsage,
        });
      }

      const work = (async () => {
        const stopHeartbeat = startAiReservationHeartbeat(ctx.workspace.workspaceId, reservation);
        let capturedUsage: Awaited<ReturnType<typeof analyzeArticleWithGemini>>['usage'] | undefined;
        try {
          const { analysis, usage } = await analyzeArticleWithGemini(article);
          capturedUsage = usage;
          await mutateDatabase((db) => {
            const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
            const target = ws?.archive.find((a) => a.articleId === article.articleId);
            if (target) {
              target.aiAnalysis = analysis;
            }
          });
          const updatedUsage = await settleWorkspaceAiReservation(
            ctx.workspace.workspaceId,
            reservation.reservationId,
            ctx.account.userId,
            usage,
            Date.now(),
            reservation.ownerToken
          );
          return { articleId: article.articleId, aiAnalysis: analysis, aiUsage: updatedUsage };
        } catch (workErr) {
          const isAiErr = workErr instanceof AiInsightError;
          const timedOut = isAiErr && workErr.code === 'TIMEOUT';
          const cancelled = isAiErr && workErr.code === 'CANCELLED';
          const errUsage = isAiErr ? workErr.usage : undefined;
          await releaseWorkspaceAiReservation(
            ctx.workspace.workspaceId,
            reservation.reservationId,
            {
              operation: 'article_analysis',
              userId: ctx.account.userId,
              ownerToken: reservation.ownerToken,
              timedOut,
              cancelled,
              providerInvoked: errUsage ? errUsage.providerInvoked : Boolean(capturedUsage),
              errorCode: isAiErr ? workErr.code : capturedUsage ? 'PROCESSING_ERROR' : 'INTERNAL',
              reason: errUsage?.reason ?? (workErr instanceof Error ? workErr.message : 'Article analysis failed.'),
              inputTokens: capturedUsage ? capturedUsage.inputTokens : errUsage?.inputTokens,
              outputTokens: capturedUsage ? capturedUsage.outputTokens : errUsage?.outputTokens,
              totalTokens: capturedUsage ? capturedUsage.totalTokens : errUsage?.totalTokens,
              costUsd: capturedUsage ? capturedUsage.estimatedCostUsd : errUsage?.costUsd,
              budgetCostUsd: capturedUsage ? capturedUsage.estimatedCostUsd : errUsage?.budgetCostUsd,
              costStatus: capturedUsage
                ? capturedUsage.costStatus ?? (capturedUsage.estimated ? 'estimated' : 'measured')
                : errUsage?.costStatus ?? (cancelled ? 'zero' : 'unknown'),
              estimated: capturedUsage ? capturedUsage.estimated : errUsage?.estimated,
              durationMs: capturedUsage ? capturedUsage.durationMs : errUsage?.durationMs,
            }
          ).catch(() => {});
          throw workErr;
        } finally {
          stopHeartbeat();
        }
      })();

      inFlightArticleAnalyses.set(lockKey, work);
      try {
        const result = await work;
        return res.json({
          articleId: result.articleId,
          cached: false,
          aiAnalysis: result.aiAnalysis,
          aiUsage: result.aiUsage || reservationResult.summary,
        });
      } finally {
        if (inFlightArticleAnalyses.get(lockKey) === work) {
          inFlightArticleAnalyses.delete(lockKey);
        }
      }
    } catch (err) {
      if (res.headersSent) return;
      if (err instanceof AiInsightError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to analyze article.',
      });
    }
  });

  // List saved Weekly Executive Briefings
  app.get('/api/briefing/weekly', async (req: AuthedRequest, res) => {
    const ctx = await resolveContext(req, res);
    if (!ctx) return;
    return res.json({
      briefings: ctx.workspace.weeklyBriefings || [],
      geminiConfigured: isGeminiConfigured(),
      aiUsage: getWorkspaceAiUsageSummary(ctx.workspace, ctx.account.userId),
    });
  });

  // Generate a new Weekly Executive Briefing from top recent articles (Editor or Admin)
  app.post('/api/briefing/weekly', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const lockKey = ctx.workspace.workspaceId;
      if (inFlightWeeklyBriefings.has(lockKey)) {
        return res.status(409).json({
          error: 'A weekly briefing is already being generated for this workspace. Please wait a moment.',
        });
      }

      const currentUsage = getWorkspaceAiUsageSummary(ctx.workspace, ctx.account.userId);
      const userAllowed = await checkRateLimit(
        `ai-weekly-user:${ctx.workspace.workspaceId}:${ctx.account.userId}`,
        4,
        15 * 60 * 1000
      );
      if (!userAllowed) {
        return res.status(429).json({
          error: 'Weekly briefing generation limit reached for your account. Please try again shortly.',
          limitType: 'rate_limit',
          aiUsage: currentUsage,
        });
      }

      const allowed = await checkRateLimit(
        `ai-weekly:${ctx.workspace.workspaceId}`,
        6,
        15 * 60 * 1000
      );
      if (!allowed) {
        return res.status(429).json({
          error: 'Weekly briefing generation limit reached temporarily. Please try again in a few minutes.',
          limitType: 'rate_limit',
          aiUsage: currentUsage,
        });
      }

      const reservationResult = await reserveWorkspaceAiQuota(
        ctx.workspace.workspaceId,
        ctx.account.userId,
        'weekly_briefing'
      );
      if (!reservationResult.allowed) {
        return res.status(429).json({
          error: reservationResult.reason,
          limitType: 'daily_quota',
          aiUsage: reservationResult.summary,
        });
      }
      const { reservation } = reservationResult;

      if (inFlightWeeklyBriefings.has(lockKey)) {
        await releaseWorkspaceAiReservation(ctx.workspace.workspaceId, reservation.reservationId, {
          operation: 'weekly_briefing',
          ownerToken: reservation.ownerToken,
          cancelled: true,
          providerInvoked: false,
        }).catch(() => {});
        return res.status(409).json({
          error: 'A weekly briefing is already being generated for this workspace. Please wait a moment.',
        });
      }

      const nowMs = Date.now();
      const sevenDaysAgoMs = nowMs - 7 * 24 * 3600 * 1000;
      const recent = ctx.workspace.archive.filter((a) => {
        const pub = Date.parse(a.publicationDate);
        return Number.isFinite(pub) && pub >= sevenDaysAgoMs;
      });
      const pool = recent.length >= 5 ? recent : ctx.workspace.archive.slice(0, 15);
      const startLabel = new Date(sevenDaysAgoMs).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });
      const endLabel = new Date(nowMs).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const periodLabel = `${startLabel} – ${endLabel}`;

      const abortController = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      res.on('close', onClose);

      const work = (async () => {
        const stopHeartbeat = startAiReservationHeartbeat(ctx.workspace.workspaceId, reservation);
        let capturedUsage:
          | Awaited<ReturnType<typeof generateWeeklyBriefingWithGemini>>['usage']
          | undefined;
        try {
          const { briefing, usage } = await generateWeeklyBriefingWithGemini(pool, periodLabel, {
            signal: abortController.signal,
          });
          capturedUsage = usage;
          const savedBriefings = await mutateDatabase((db) => {
            const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
            if (!ws) return [];
            if (!Array.isArray(ws.weeklyBriefings)) ws.weeklyBriefings = [];
            ws.weeklyBriefings.unshift(briefing);
            ws.weeklyBriefings = ws.weeklyBriefings.slice(0, 10);
            return [...ws.weeklyBriefings];
          });
          const updatedUsage = await settleWorkspaceAiReservation(
            ctx.workspace.workspaceId,
            reservation.reservationId,
            ctx.account.userId,
            usage,
            Date.now(),
            reservation.ownerToken
          );
          return { briefing, briefings: savedBriefings, aiUsage: updatedUsage };
        } catch (workErr) {
          const isAiErr = workErr instanceof AiInsightError;
          const timedOut = isAiErr && workErr.code === 'TIMEOUT';
          const cancelled = isAiErr && workErr.code === 'CANCELLED';
          const errUsage = isAiErr ? workErr.usage : undefined;
          await releaseWorkspaceAiReservation(
            ctx.workspace.workspaceId,
            reservation.reservationId,
            {
              operation: 'weekly_briefing',
              userId: ctx.account.userId,
              ownerToken: reservation.ownerToken,
              timedOut,
              cancelled,
              providerInvoked: errUsage ? errUsage.providerInvoked : Boolean(capturedUsage),
              errorCode: isAiErr ? workErr.code : capturedUsage ? 'PROCESSING_ERROR' : 'INTERNAL',
              reason: errUsage?.reason ?? (workErr instanceof Error ? workErr.message : 'Weekly briefing failed.'),
              inputTokens: capturedUsage ? capturedUsage.inputTokens : errUsage?.inputTokens,
              outputTokens: capturedUsage ? capturedUsage.outputTokens : errUsage?.outputTokens,
              totalTokens: capturedUsage ? capturedUsage.totalTokens : errUsage?.totalTokens,
              costUsd: capturedUsage ? capturedUsage.estimatedCostUsd : errUsage?.costUsd,
              budgetCostUsd: capturedUsage ? capturedUsage.estimatedCostUsd : errUsage?.budgetCostUsd,
              costStatus: capturedUsage
                ? capturedUsage.costStatus ?? (capturedUsage.estimated ? 'estimated' : 'measured')
                : errUsage?.costStatus ?? (cancelled ? 'zero' : 'unknown'),
              estimated: capturedUsage ? capturedUsage.estimated : errUsage?.estimated,
              durationMs: capturedUsage ? capturedUsage.durationMs : errUsage?.durationMs,
            }
          ).catch(() => {});
          throw workErr;
        } finally {
          stopHeartbeat();
        }
      })();

      inFlightWeeklyBriefings.set(lockKey, work);
      try {
        const result = await work;
        if (res.writableEnded) return;
        return res.status(201).json({
          briefing: result.briefing,
          briefings: result.briefings,
          aiUsage: result.aiUsage || reservationResult.summary,
        });
      } finally {
        res.off('close', onClose);
        if (inFlightWeeklyBriefings.get(lockKey) === work) {
          inFlightWeeklyBriefings.delete(lockKey);
        }
      }
    } catch (err) {
      if (res.writableEnded || res.headersSent) return;
      if (err instanceof AiInsightError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate weekly briefing.',
      });
    }
  });

  // List saved AI trend reports and zero-cost rule-based clusters
  app.get('/api/trends', async (req: AuthedRequest, res) => {
    const ctx = await resolveContext(req, res);
    if (!ctx) return;
    const nowMs = Date.now();
    const sevenDaysAgoMs = nowMs - 7 * 24 * 3600 * 1000;
    const recent = ctx.workspace.archive.filter((a) => {
      const pub = Date.parse(a.publicationDate);
      return Number.isFinite(pub) && pub >= sevenDaysAgoMs;
    });
    const pool = recent.length >= 6 ? recent : ctx.workspace.archive.slice(0, 60);
    return res.json({
      trendReports: ctx.workspace.trendReports || [],
      ruleBasedClusters: detectRuleBasedTrends(pool, { minArticles: 2, maxClusters: 6, maxPerCluster: 5 }),
      geminiConfigured: isGeminiConfigured(),
      aiUsage: getWorkspaceAiUsageSummary(ctx.workspace, ctx.account.userId),
    });
  });

  // Detect multi-publisher emerging trends with AI (Editor or Admin)
  app.post('/api/trends/detect', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const lockKey = ctx.workspace.workspaceId;
      if (inFlightTrendReports.has(lockKey)) {
        return res.status(409).json({
          error: 'Trend detection is already running for this workspace. Please wait a moment.',
        });
      }

      const currentUsage = getWorkspaceAiUsageSummary(ctx.workspace, ctx.account.userId);
      const userAllowed = await checkRateLimit(
        `ai-trends-user:${ctx.workspace.workspaceId}:${ctx.account.userId}`,
        6,
        15 * 60 * 1000
      );
      if (!userAllowed) {
        return res.status(429).json({
          error: 'Trend detection limit reached for your account. Please try again shortly.',
          limitType: 'rate_limit',
          aiUsage: currentUsage,
        });
      }

      const wsAllowed = await checkRateLimit(
        `ai-trends-ws:${ctx.workspace.workspaceId}`,
        10,
        15 * 60 * 1000
      );
      if (!wsAllowed) {
        return res.status(429).json({
          error: 'Workspace trend detection limit reached temporarily. Please try again shortly.',
          limitType: 'rate_limit',
          aiUsage: currentUsage,
        });
      }

      const reservationResult = await reserveWorkspaceAiQuota(
        ctx.workspace.workspaceId,
        ctx.account.userId,
        'trend_detection'
      );
      if (!reservationResult.allowed) {
        return res.status(429).json({
          error: reservationResult.reason,
          limitType: 'daily_quota',
          aiUsage: reservationResult.summary,
        });
      }
      const { reservation } = reservationResult;

      if (inFlightTrendReports.has(lockKey)) {
        await releaseWorkspaceAiReservation(ctx.workspace.workspaceId, reservation.reservationId, {
          operation: 'trend_detection',
          ownerToken: reservation.ownerToken,
          cancelled: true,
          providerInvoked: false,
        }).catch(() => {});
        return res.status(409).json({
          error: 'Trend detection is already running for this workspace. Please wait a moment.',
        });
      }

      const nowMs = Date.now();
      const sevenDaysAgoMs = nowMs - 7 * 24 * 3600 * 1000;
      const recent = ctx.workspace.archive.filter((a) => {
        const pub = Date.parse(a.publicationDate);
        return Number.isFinite(pub) && pub >= sevenDaysAgoMs;
      });
      const pool = recent.length >= 6 ? recent : ctx.workspace.archive.slice(0, 24);
      const startLabel = new Date(sevenDaysAgoMs).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });
      const endLabel = new Date(nowMs).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const periodLabel = `${startLabel} – ${endLabel}`;

      const abortController = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      res.on('close', onClose);

      const work = (async () => {
        const stopHeartbeat = startAiReservationHeartbeat(ctx.workspace.workspaceId, reservation);
        let capturedUsage:
          | Awaited<ReturnType<typeof detectTrendsWithGemini>>['usage']
          | undefined;
        try {
          const { report, usage } = await detectTrendsWithGemini(pool, periodLabel, {
            signal: abortController.signal,
          });
          capturedUsage = usage;
          const savedReports = await mutateDatabase((db) => {
            const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
            if (!ws) return [];
            if (!Array.isArray(ws.trendReports)) ws.trendReports = [];
            ws.trendReports.unshift(report);
            ws.trendReports = ws.trendReports.slice(0, 10);
            return [...ws.trendReports];
          });
          const updatedUsage = await settleWorkspaceAiReservation(
            ctx.workspace.workspaceId,
            reservation.reservationId,
            ctx.account.userId,
            usage,
            Date.now(),
            reservation.ownerToken
          );
          return { report, reports: savedReports, aiUsage: updatedUsage };
        } catch (workErr) {
          const isAiErr = workErr instanceof AiInsightError;
          const timedOut = isAiErr && workErr.code === 'TIMEOUT';
          const cancelled = isAiErr && workErr.code === 'CANCELLED';
          const errUsage = isAiErr ? workErr.usage : undefined;
          await releaseWorkspaceAiReservation(
            ctx.workspace.workspaceId,
            reservation.reservationId,
            {
              operation: 'trend_detection',
              userId: ctx.account.userId,
              ownerToken: reservation.ownerToken,
              timedOut,
              cancelled,
              providerInvoked: errUsage ? errUsage.providerInvoked : Boolean(capturedUsage),
              errorCode: isAiErr ? workErr.code : capturedUsage ? 'PROCESSING_ERROR' : 'INTERNAL',
              reason: errUsage?.reason ?? (workErr instanceof Error ? workErr.message : 'Trend detection failed.'),
              inputTokens: capturedUsage ? capturedUsage.inputTokens : errUsage?.inputTokens,
              outputTokens: capturedUsage ? capturedUsage.outputTokens : errUsage?.outputTokens,
              totalTokens: capturedUsage ? capturedUsage.totalTokens : errUsage?.totalTokens,
              costUsd: capturedUsage ? capturedUsage.estimatedCostUsd : errUsage?.costUsd,
              budgetCostUsd: capturedUsage ? capturedUsage.estimatedCostUsd : errUsage?.budgetCostUsd,
              costStatus: capturedUsage
                ? capturedUsage.costStatus ?? (capturedUsage.estimated ? 'estimated' : 'measured')
                : errUsage?.costStatus ?? (cancelled ? 'zero' : 'unknown'),
              estimated: capturedUsage ? capturedUsage.estimated : errUsage?.estimated,
              durationMs: capturedUsage ? capturedUsage.durationMs : errUsage?.durationMs,
            }
          ).catch(() => {});
          throw workErr;
        } finally {
          stopHeartbeat();
        }
      })();

      inFlightTrendReports.set(lockKey, work);
      try {
        const result = await work;
        if (res.writableEnded) return;
        return res.status(201).json({
          report: result.report,
          trendReports: result.reports,
          aiUsage: result.aiUsage || reservationResult.summary,
        });
      } finally {
        res.off('close', onClose);
        if (inFlightTrendReports.get(lockKey) === work) {
          inFlightTrendReports.delete(lockKey);
        }
      }
    } catch (err) {
      if (res.writableEnded || res.headersSent) return;
      if (err instanceof AiInsightError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to detect emerging trends.',
      });
    }
  });

  // List saved Executive Discussion Packs
  app.get('/api/discussion-pack', async (req: AuthedRequest, res) => {
    const ctx = await resolveContext(req, res);
    if (!ctx) return;
    return res.json({
      discussionPacks: ctx.workspace.discussionPacks || [],
      geminiConfigured: isGeminiConfigured(),
      aiUsage: getWorkspaceAiUsageSummary(ctx.workspace, ctx.account.userId),
    });
  });

  // Generate a 30-minute Weekly AI & Media Intelligence discussion pack (Editor or Admin)
  app.post('/api/discussion-pack', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const lockKey = ctx.workspace.workspaceId;
      if (inFlightDiscussionPacks.has(lockKey)) {
        return res.status(409).json({
          error: 'An executive discussion pack is already being generated for this workspace. Please wait a moment.',
        });
      }

      const currentUsage = getWorkspaceAiUsageSummary(ctx.workspace, ctx.account.userId);
      const userAllowed = await checkRateLimit(
        `ai-pack-user:${ctx.workspace.workspaceId}:${ctx.account.userId}`,
        4,
        15 * 60 * 1000
      );
      if (!userAllowed) {
        return res.status(429).json({
          error: 'Discussion pack generation limit reached for your account. Please try again shortly.',
          limitType: 'rate_limit',
          aiUsage: currentUsage,
        });
      }

      const wsAllowed = await checkRateLimit(
        `ai-pack-ws:${ctx.workspace.workspaceId}`,
        6,
        15 * 60 * 1000
      );
      if (!wsAllowed) {
        return res.status(429).json({
          error: 'Workspace discussion pack generation limit reached temporarily. Please try again shortly.',
          limitType: 'rate_limit',
          aiUsage: currentUsage,
        });
      }

      const reservationResult = await reserveWorkspaceAiQuota(
        ctx.workspace.workspaceId,
        ctx.account.userId,
        'discussion_pack'
      );
      if (!reservationResult.allowed) {
        return res.status(429).json({
          error: reservationResult.reason,
          limitType: 'daily_quota',
          aiUsage: reservationResult.summary,
        });
      }
      const { reservation } = reservationResult;

      if (inFlightDiscussionPacks.has(lockKey)) {
        await releaseWorkspaceAiReservation(ctx.workspace.workspaceId, reservation.reservationId, {
          operation: 'discussion_pack',
          ownerToken: reservation.ownerToken,
          cancelled: true,
          providerInvoked: false,
        }).catch(() => {});
        return res.status(409).json({
          error: 'An executive discussion pack is already being generated for this workspace. Please wait a moment.',
        });
      }

      const nowMs = Date.now();
      const sevenDaysAgoMs = nowMs - 7 * 24 * 3600 * 1000;
      const recent = ctx.workspace.archive.filter((a) => {
        const pub = Date.parse(a.publicationDate);
        return Number.isFinite(pub) && pub >= sevenDaysAgoMs;
      });
      const pool = recent.length >= 3 ? recent : ctx.workspace.archive.slice(0, 15);
      const startLabel = new Date(sevenDaysAgoMs).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
      });
      const endLabel = new Date(nowMs).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      const periodLabel = `${startLabel} – ${endLabel}`;

      const abortController = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      };
      res.on('close', onClose);

      const work = (async () => {
        const stopHeartbeat = startAiReservationHeartbeat(ctx.workspace.workspaceId, reservation);
        let capturedUsage:
          | Awaited<ReturnType<typeof generateDiscussionPackWithGemini>>['usage']
          | undefined;
        try {
          const { pack, usage } = await generateDiscussionPackWithGemini(pool, periodLabel, {
            signal: abortController.signal,
          });
          capturedUsage = usage;
          const savedPacks = await mutateDatabase((db) => {
            const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
            if (!ws) return [];
            if (!Array.isArray(ws.discussionPacks)) ws.discussionPacks = [];
            ws.discussionPacks.unshift(pack);
            ws.discussionPacks = ws.discussionPacks.slice(0, 10);
            return [...ws.discussionPacks];
          });
          const updatedUsage = await settleWorkspaceAiReservation(
            ctx.workspace.workspaceId,
            reservation.reservationId,
            ctx.account.userId,
            usage,
            Date.now(),
            reservation.ownerToken
          );
          return { pack, packs: savedPacks, aiUsage: updatedUsage };
        } catch (workErr) {
          const isAiErr = workErr instanceof AiInsightError;
          const timedOut = isAiErr && workErr.code === 'TIMEOUT';
          const cancelled = isAiErr && workErr.code === 'CANCELLED';
          const errUsage = isAiErr ? workErr.usage : undefined;
          await releaseWorkspaceAiReservation(
            ctx.workspace.workspaceId,
            reservation.reservationId,
            {
              operation: 'discussion_pack',
              userId: ctx.account.userId,
              ownerToken: reservation.ownerToken,
              timedOut,
              cancelled,
              providerInvoked: errUsage ? errUsage.providerInvoked : Boolean(capturedUsage),
              errorCode: isAiErr ? workErr.code : capturedUsage ? 'PROCESSING_ERROR' : 'INTERNAL',
              reason: errUsage?.reason ?? (workErr instanceof Error ? workErr.message : 'Discussion pack generation failed.'),
              inputTokens: capturedUsage ? capturedUsage.inputTokens : errUsage?.inputTokens,
              outputTokens: capturedUsage ? capturedUsage.outputTokens : errUsage?.outputTokens,
              totalTokens: capturedUsage ? capturedUsage.totalTokens : errUsage?.totalTokens,
              costUsd: capturedUsage ? capturedUsage.estimatedCostUsd : errUsage?.costUsd,
              budgetCostUsd: capturedUsage ? capturedUsage.estimatedCostUsd : errUsage?.budgetCostUsd,
              costStatus: capturedUsage
                ? capturedUsage.costStatus ?? (capturedUsage.estimated ? 'estimated' : 'measured')
                : errUsage?.costStatus ?? (cancelled ? 'zero' : 'unknown'),
              estimated: capturedUsage ? capturedUsage.estimated : errUsage?.estimated,
              durationMs: capturedUsage ? capturedUsage.durationMs : errUsage?.durationMs,
            }
          ).catch(() => {});
          throw workErr;
        } finally {
          stopHeartbeat();
        }
      })();

      inFlightDiscussionPacks.set(lockKey, work);
      try {
        const result = await work;
        if (res.writableEnded) return;
        return res.status(201).json({
          pack: result.pack,
          discussionPacks: result.packs,
          aiUsage: result.aiUsage || reservationResult.summary,
        });
      } finally {
        res.off('close', onClose);
        if (inFlightDiscussionPacks.get(lockKey) === work) {
          inFlightDiscussionPacks.delete(lockKey);
        }
      }
    } catch (err) {
      if (res.writableEnded || res.headersSent) return;
      if (err instanceof AiInsightError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to generate discussion pack.',
      });
    }
  });

  // Weekly Insights curation (Editor or Admin)
  app.post('/api/weekly-insights', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const articleId = String(req.body?.articleId || '');
      const sessionNote = sanitizePlainText(String(req.body?.sessionNote || ''), 400);

      const outcome = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        const article = ws?.archive.find((a) => a.articleId === articleId);
        if (!ws || !article) return null;
        const existing = ws.weeklyInsights.find((w) => w.articleId === articleId);
        if (existing) {
          existing.sessionNote = sessionNote;
          return { created: false, record: { ...existing } };
        }
        const record = {
          insightId: `INS-${Date.now().toString(36).toUpperCase()}`,
          articleId: article.articleId,
          headline: article.headline,
          publisher: article.publisher,
          primaryCategory: article.primaryCategory,
          mediaRelevanceScore: article.mediaRelevanceScore,
          articleUrl: article.articleUrl,
          sessionNote,
          addedAt: new Date().toISOString(),
        };
        ws.weeklyInsights.unshift(record);
        return { created: true, record };
      });

      if (!outcome) return res.status(404).json({ error: 'Article not found in archive.' });
      return res.status(outcome.created ? 201 : 200).json(outcome.record);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save weekly insight.' });
    }
  });

  app.delete('/api/weekly-insights/:insightId', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return;
        ws.weeklyInsights = ws.weeklyInsights.filter((w) => w.insightId !== req.params.insightId);
      });
      return res.json({ deleted: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete insight.' });
    }
  });

  // Update workspace settings & schedule (Admin only)
  app.patch('/api/settings', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin']);
      if (!ctx) return;

      const body = req.body || {};
      if (body.recipientEmail !== undefined) {
        const email = String(body.recipientEmail).trim();
        if (email && !isValidEmail(email)) {
          return res.status(400).json({ error: 'Invalid recipient email address.' });
        }
      }
      if (body.timezone !== undefined) {
        const tz = String(body.timezone).trim();
        if (!isValidTimezone(tz)) {
          return res.status(400).json({ error: 'Invalid IANA timezone identifier.' });
        }
      }

      const updatedSettings = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return null;

        if (typeof body.workspaceName === 'string' && body.workspaceName.trim().length >= 2) {
          const cleanWsName = sanitizePlainText(body.workspaceName, 80);
          ws.name = cleanWsName;
          ws.settings.workspaceName = cleanWsName;
        }
        if (body.recipientEmail !== undefined) {
          ws.settings.recipientEmail = String(body.recipientEmail).trim();
        }
        if (
          typeof body.emailDeliveryProvider === 'string' &&
          ['auto', 'gmail', 'sendgrid', 'postmark', 'resend'].includes(body.emailDeliveryProvider)
        ) {
          ws.settings.emailDeliveryProvider = body.emailDeliveryProvider as EmailDeliveryProvider;
        }
        if (body.timezone !== undefined) {
          ws.settings.timezone = String(body.timezone).trim();
        }
        if (body.deliveryHour !== undefined) {
          ws.settings.deliveryHour = Math.min(23, Math.max(0, Math.floor(Number(body.deliveryHour) || 0)));
        }
        if (body.deliveryMinute !== undefined) {
          ws.settings.deliveryMinute = Math.min(59, Math.max(0, Math.floor(Number(body.deliveryMinute) || 0)));
        }
        if (body.lookbackHours !== undefined) {
          ws.settings.lookbackHours = Math.min(168, Math.max(6, Math.floor(Number(body.lookbackHours) || 24)));
        }
        if (body.maxArticlesInDigest !== undefined) {
          ws.settings.maxArticlesInDigest = Math.min(
            100,
            Math.max(5, Math.floor(Number(body.maxArticlesInDigest) || 30))
          );
        }
        if (Array.isArray(body.regions) && body.regions.length > 0) {
          ws.settings.regions = body.regions as RegionCode[];
        }
        if (Array.isArray(body.enabledCategories)) {
          ws.settings.enabledCategories = body.enabledCategories as PrimaryCategory[];
          for (const cat of ws.categories) {
            cat.enabled = ws.settings.enabledCategories.includes(cat.category);
          }
        }
        if (body.noNewsBehavior === 'skip' || body.noNewsBehavior === 'short_notice') {
          ws.settings.noNewsBehavior = body.noNewsBehavior;
        }
        if (body.archiveRetentionDays !== undefined) {
          ws.settings.archiveRetentionDays = Math.min(
            365,
            Math.max(7, Math.floor(Number(body.archiveRetentionDays) || 90))
          );
        }
        if (typeof body.spreadsheetId === 'string') {
          ws.settings.spreadsheetId = body.spreadsheetId.trim();
        }
        if (typeof body.spreadsheetUrl === 'string') {
          ws.settings.spreadsheetUrl = body.spreadsheetUrl.trim();
        }
        if (typeof body.setupCompleted === 'boolean') {
          ws.settings.setupCompleted = body.setupCompleted;
        }
        if (typeof body.walkthroughCompleted === 'boolean') {
          ws.settings.walkthroughCompleted = body.walkthroughCompleted;
        }
        if (typeof body.userName === 'string' && body.userName.trim()) {
          ws.settings.userName = sanitizePlainText(body.userName, 80);
        }
        if (typeof body.automationActive === 'boolean') {
          ws.settings.automationActive = body.automationActive;
        }
        if (Array.isArray(body.watchedTopics)) {
          ws.settings.watchedTopics = sanitizeWatchedTopicIds(body.watchedTopics);
        }

        ws.settings.nextScheduledRun = computeNextScheduledRunDisplay(
          ws.settings.timezone,
          ws.settings.deliveryHour,
          ws.settings.deliveryMinute,
          ws.settings.automationActive
        );
        return { ...ws.settings };
      });

      if (!updatedSettings) return res.status(404).json({ error: 'Workspace not found.' });
      return res.json(updatedSettings);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save settings.' });
    }
  });

  // Update followed technology watchlist topics (Admin or Editor)
  app.patch('/api/watchlist', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const rawTopics = req.body?.watchedTopics;
      if (!Array.isArray(rawTopics)) {
        return res.status(400).json({ error: 'watchedTopics must be an array of topic IDs.' });
      }
      const nextTopics = sanitizeWatchedTopicIds(rawTopics);

      const saved = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return null;
        ws.settings.watchedTopics = nextTopics;
        return [...nextTopics];
      });

      if (!saved) return res.status(404).json({ error: 'Workspace not found.' });
      return res.json({ watchedTopics: saved });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update watchlist.' });
    }
  });

  // Preview daily digest HTML + text
  app.get('/api/digest/preview', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res);
      if (!ctx) return;

      const dashboardUrl = getSafeBaseUrl(req);
      const payload = buildDailyDigest(ctx.workspace.archive, ctx.workspace.settings, dashboardUrl);
      res.json(payload);
    } catch (err) {
      if (err instanceof AppUrlConfigError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate digest.' });
    }
  });

  // Send daily digest or test email via server-side provider (Resend / SendGrid / Postmark)
  app.post('/api/digest/send', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const isTest = Boolean(req.body?.isTest);
      const toEmail = String(req.body?.toEmail || ctx.workspace.settings.recipientEmail || '').trim();
      if (!toEmail || !isValidEmail(toEmail)) {
        return res.status(400).json({ error: 'Configure a valid recipient email first.' });
      }

      const dashboardUrl = getSafeBaseUrl(req);

      if (isTest) {
        const result = await sendEmailViaServerProvider({
          toEmail,
          subject: sanitizeHeaderValue(`AI Intelligence Daily (${ctx.workspace.name}) — Server Delivery Test`),
          textBody: `Server-side automated delivery verified for ${toEmail} (${ctx.workspace.settings.timezone} at ${String(
            ctx.workspace.settings.deliveryHour
          ).padStart(2, '0')}:00).`,
          htmlBody: `<div style="font-family:Arial,sans-serif;padding:24px;background:#F5F7FB;"><div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #E5EAF2;border-radius:10px;padding:24px;"><h2 style="margin:0 0 8px;color:#182235;">AI Intelligence Daily</h2><p style="margin:0;color:#334155;font-size:14px;">Server-side automated delivery verified for <strong>${escapeHtml(toEmail)}</strong> (${escapeHtml(ctx.workspace.settings.timezone)} at ${String(
            ctx.workspace.settings.deliveryHour
          ).padStart(2, '0')}:00).</p></div></div>`,
          preferredProvider: ctx.workspace.settings.emailDeliveryProvider,
        });
        if (!result.sent) {
          return res.status(400).json({ error: result.error });
        }
        return res.json({ ok: true, provider: result.provider, messageId: result.messageId });
      }

      const digest = buildDailyDigest(ctx.workspace.archive, ctx.workspace.settings, dashboardUrl);
      if (
        ctx.workspace.settings.lastDigestFingerprint &&
        ctx.workspace.settings.lastDigestFingerprint === digest.fingerprint
      ) {
        return res.status(409).json({
          error: 'Duplicate send prevented: this exact briefing digest was already delivered.',
        });
      }

      const result = await sendEmailViaServerProvider({
        toEmail,
        subject: digest.subject,
        htmlBody: digest.htmlBody,
        textBody: digest.textBody,
        preferredProvider: ctx.workspace.settings.emailDeliveryProvider,
      });

      if (!result.sent) {
        return res.status(400).json({ error: result.error });
      }

      const updatedSettings = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return ctx.workspace.settings;
        ws.settings.lastDigestSentAt = new Date().toISOString();
        ws.settings.lastDigestFingerprint = digest.fingerprint;
        if (ws.logs.length > 0) {
          ws.logs[0].emailStatus = 'Sent';
        }
        return { ...ws.settings };
      });

      return res.json({
        ok: true,
        provider: result.provider,
        messageId: result.messageId,
        settings: updatedSettings,
      });
    } catch (err) {
      if (err instanceof AppUrlConfigError) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Server email send failed.' });
    }
  });

  // Record email delivery status after client-side Gmail API send
  app.post('/api/digest/record-sent', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const fingerprint = typeof req.body?.fingerprint === 'string' ? req.body.fingerprint : '';
      const status = typeof req.body?.status === 'string' ? req.body.status : 'Sent';
      const updatedSettings = await mutateDatabase((db) => {
        const ws = db.workspaces.find((w) => w.workspaceId === ctx.workspace.workspaceId);
        if (!ws) return null;
        if (status === 'Sent') {
          ws.settings.lastDigestSentAt = new Date().toISOString();
          if (fingerprint) ws.settings.lastDigestFingerprint = fingerprint;
        }
        if (ws.logs.length > 0 && req.body?.updateLatestLog) {
          ws.logs[0].emailStatus = status as typeof ws.logs[0]['emailStatus'];
        }
        return { ...ws.settings };
      });
      if (!updatedSettings) return res.status(404).json({ error: 'Workspace not found.' });
      res.json({ ok: true, settings: updatedSettings });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to record send status.' });
    }
  });

  // Live system health check
  app.post('/api/health-check', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res);
      if (!ctx) return;
      const report = await runSystemHealthCheck(ctx.workspace.workspaceId);
      res.json(report);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Health check failed.' });
    }
  });

  // Vite dev middleware or static production serving
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found.');
      }
    });
  }

  startDailyScheduler();

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AI Intelligence Daily listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
