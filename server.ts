import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { buildDailyDigest } from './src/server/digestBuilder.ts';
import { getServerEmailCapabilities, sendEmailViaServerProvider } from './src/server/emailDelivery.ts';
import { validateFeedEndpoint } from './src/server/feedEngine.ts';
import { isCollectionLocked, runCollectionPipeline, runSystemHealthCheck } from './src/server/pipeline.ts';
import { computeNextScheduledRunDisplay, startDailyScheduler } from './src/server/scheduler.ts';
import {
  escapeHtml,
  isValidEmail,
  isValidTimezone,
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
  buildWorkspaceMemberViews,
  createWorkspaceRecord,
  findUserByEmail,
  findUserById,
  getUserWorkspaceSummaries,
  linkUserMembershipAndEnsureWorkspace,
  loadDatabase,
  persistDatabase,
  resolveWorkspaceForSession,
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

const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) {
      if (v.resetAt < now) rateBuckets.delete(k);
    }
  }
  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= maxRequests) return false;
  bucket.count += 1;
  return true;
}

function checkForgotRateLimit(key: string): boolean {
  return checkRateLimit(`forgot:${key}`, 5, 15 * 60 * 1000);
}

function getSafeBaseUrl(req: express.Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      // ignore invalid APP_URL
    }
  }
  const rawHost = String(req.get('host') || 'localhost:3000').trim();
  const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost:3000';
  const proto = req.protocol === 'https' ? 'https' : 'http';
  return `${proto}://${safeHost}`;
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
  const app = express();
  app.disable('x-powered-by');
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
      if (!checkRateLimit(`register:${req.ip || 'local'}`, 10, 15 * 60 * 1000)) {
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

      const db = await loadDatabase();
      let account = findUserByEmail(db, rawEmail);

      if (account?.passwordHash) {
        return res.status(409).json({
          error: 'An account with this Email ID is already registered. Please sign in or reset your password.',
        });
      }

      if (account) {
        account.name = rawName || account.name;
        account.passwordHash = hashPassword(password);
      } else {
        account = {
          userId: `usr-${crypto.randomBytes(5).toString('hex')}`,
          name: rawName,
          email: rawEmail,
          passwordHash: hashPassword(password),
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
      await persistDatabase(db);

      const userPayload = buildWorkspaceUserPayload(db, account, activeWs, role);
      const sessionToken = createSessionToken(userPayload, account.sessionEpoch || 0);

      return res.status(201).json({
        sessionToken,
        user: userPayload,
        settings: activeWs.settings,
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

      if (!checkRateLimit(`login:${req.ip || 'local'}:${rawEmail}`, 15, 15 * 60 * 1000)) {
        return res.status(429).json({ error: 'Too many sign-in attempts. Please wait 15 minutes.' });
      }
      if (!rawEmail || !isValidEmail(rawEmail)) {
        return res.status(400).json({ error: 'Please enter a valid email ID.' });
      }
      if (!password) {
        return res.status(400).json({ error: 'Please enter your password.' });
      }

      const db = await loadDatabase();
      const account = findUserByEmail(db, rawEmail);
      if (!account || !account.passwordHash) {
        return res.status(401).json({ error: 'Invalid email ID or password.' });
      }

      if (!verifyPassword(password, account.passwordHash)) {
        return res.status(401).json({ error: 'Invalid email ID or password.' });
      }

      const activeWs = linkUserMembershipAndEnsureWorkspace(db, account);
      const member = activeWs.members.find(
        (m) => m.userId === account.userId || m.email.toLowerCase() === rawEmail
      );
      const role: WorkspaceRole = member?.role || 'admin';
      await persistDatabase(db);

      const userPayload = buildWorkspaceUserPayload(db, account, activeWs, role);
      const sessionToken = createSessionToken(userPayload, account.sessionEpoch || 0);

      return res.json({
        sessionToken,
        user: userPayload,
        settings: activeWs.settings,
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
      if (!checkForgotRateLimit(clientKey)) {
        return res.status(429).json({
          error: 'Too many password reset attempts. Please wait 15 minutes before trying again.',
        });
      }

      const db = await loadDatabase();
      const account = findUserByEmail(db, rawEmail);
      const emailCaps = getServerEmailCapabilities();

      if (account) {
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
        await persistDatabase(db);

        const appUrl = getSafeBaseUrl(req);
        const resetLink = `${appUrl}/?resetToken=${encodeURIComponent(rawToken)}`;

        if (emailCaps.anyConfigured) {
          await sendEmailViaServerProvider({
            toEmail: rawEmail,
            subject: 'AI Intelligence Daily — Password Reset Request',
            textBody: `Use this link within 15 minutes to reset your password: ${resetLink}\n\nReset Code: ${rawToken}`,
            htmlBody: `<div style="font-family:Arial,sans-serif;padding:24px;background:#F5F7FB;"><div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #E5EAF2;border-radius:10px;padding:24px;"><h2 style="margin:0 0 8px;color:#182235;">Reset your password</h2><p style="color:#334155;font-size:14px;">Click below or paste the reset code in the sign-in screen within 15 minutes.</p><p style="margin:18px 0;"><a href="${escapeHtml(resetLink)}" style="background:#6558F5;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;">Reset Password</a></p><p style="font-size:12px;color:#64748B;">Reset code: <code>${escapeHtml(rawToken)}</code></p></div></div>`,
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
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Unable to process reset request.' });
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

      const db = await loadDatabase();
      const tokenHash = hashResetToken(rawToken);
      const now = Date.now();
      const idx = db.passwordResets.findIndex((r) => r.tokenHash === tokenHash && r.expiresAt > now);

      if (idx === -1) {
        return res.status(400).json({ error: 'Invalid or expired password reset token.' });
      }

      const resetEntry = db.passwordResets[idx];
      const account = findUserById(db, resetEntry.userId) || findUserByEmail(db, resetEntry.email);
      if (!account) {
        return res.status(404).json({ error: 'Account not found.' });
      }

      account.passwordHash = hashPassword(newPassword);
      account.sessionEpoch = (account.sessionEpoch || 0) + 1;
      db.passwordResets.splice(idx, 1);
      await persistDatabase(db);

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

      const db = await loadDatabase();
      let account = findUserByEmail(db, verifiedEmail);
      const cleanName =
        sanitizePlainText(String(profile.name || ''), 80) ||
        account?.name ||
        verifiedEmail.split('@')[0];

      if (account) {
        account.googleLinked = true;
        if (!account.name) account.name = cleanName;
      } else {
        account = {
          userId: `usr-${crypto.randomBytes(5).toString('hex')}`,
          name: cleanName,
          email: verifiedEmail,
          googleLinked: true,
          createdAt: new Date().toISOString(),
        };
        db.users.push(account);
      }

      const activeWs = linkUserMembershipAndEnsureWorkspace(db, account);
      const member = activeWs.members.find(
        (m) => m.userId === account!.userId || m.email.toLowerCase() === verifiedEmail
      );
      const role: WorkspaceRole = member?.role || 'admin';
      await persistDatabase(db);

      const userPayload = buildWorkspaceUserPayload(db, account, activeWs, role, true);
      const sessionToken = createSessionToken(userPayload, account.sessionEpoch || 0);

      return res.json({
        sessionToken,
        user: userPayload,
        settings: activeWs.settings,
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

      const ctx = await resolveContext(req, res);
      if (!ctx) return;

      if (ctx.account.passwordHash) {
        if (!currentPassword || !verifyPassword(currentPassword, ctx.account.passwordHash)) {
          return res.status(401).json({ error: 'Current password is incorrect.' });
        }
      }

      ctx.account.passwordHash = hashPassword(newPassword);
      ctx.account.sessionEpoch = (ctx.account.sessionEpoch || 0) + 1;
      await persistDatabase(ctx.db);

      const updatedUser = buildWorkspaceUserPayload(
        ctx.db,
        ctx.account,
        ctx.workspace,
        ctx.role,
        req.workspaceUser?.googleConnected
      );
      const sessionToken = createSessionToken(updatedUser, ctx.account.sessionEpoch);

      return res.json({ ok: true, sessionToken, user: updatedUser });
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
      const ctx = await resolveContext(req, res);
      if (!ctx) return;
      const cleanName = sanitizePlainText(String(req.body?.name || ''), 80);
      if (!cleanName || cleanName.length < 2) {
        return res.status(400).json({ error: 'Workspace name must be at least 2 characters.' });
      }

      const newWs = createWorkspaceRecord({
        name: cleanName,
        owner: {
          userId: ctx.account.userId,
          name: ctx.account.name,
          email: ctx.account.email,
        },
      });
      ctx.db.workspaces.push(newWs);
      await persistDatabase(ctx.db);

      const userPayload = buildWorkspaceUserPayload(
        ctx.db,
        ctx.account,
        newWs,
        'admin',
        req.workspaceUser?.googleConnected
      );
      const sessionToken = createSessionToken(userPayload, ctx.account.sessionEpoch || 0);

      return res.status(201).json({
        sessionToken,
        user: userPayload,
        workspace: {
          workspaceId: newWs.workspaceId,
          name: newWs.name,
          role: 'admin' as WorkspaceRole,
          memberCount: newWs.members.length,
          createdAt: newWs.createdAt,
        },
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

      const existingMember = ctx.workspace.members.find((m) => m.email.toLowerCase() === email);
      if (existingMember) {
        return res.status(409).json({ error: `${email} is already a member of this workspace.` });
      }

      const existingAccount = findUserByEmail(ctx.db, email);
      const memberId = existingAccount?.userId || `pending-${crypto.randomBytes(5).toString('hex')}`;
      ctx.workspace.members.push({
        userId: memberId,
        email,
        name: existingAccount?.name || name || email.split('@')[0],
        role,
        joinedAt: new Date().toISOString(),
      });
      await persistDatabase(ctx.db);

      return res.status(201).json({
        members: buildWorkspaceMemberViews(ctx.db, ctx.workspace),
      });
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

      const target = ctx.workspace.members.find(
        (m) => m.userId.toLowerCase() === key || m.email.toLowerCase() === key
      );
      if (!target) {
        return res.status(404).json({ error: 'Workspace member not found.' });
      }

      const adminCount = ctx.workspace.members.filter((m) => m.role === 'admin').length;
      if (target.role === 'admin' && nextRole !== 'admin' && adminCount <= 1) {
        return res.status(400).json({ error: 'Workspace must keep at least one Admin.' });
      }

      target.role = nextRole;
      await persistDatabase(ctx.db);

      return res.json({
        members: buildWorkspaceMemberViews(ctx.db, ctx.workspace),
      });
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
      const idx = ctx.workspace.members.findIndex(
        (m) => m.userId.toLowerCase() === key || m.email.toLowerCase() === key
      );
      if (idx === -1) {
        return res.status(404).json({ error: 'Workspace member not found.' });
      }

      const target = ctx.workspace.members[idx];
      const adminCount = ctx.workspace.members.filter((m) => m.role === 'admin').length;
      if (target.role === 'admin' && adminCount <= 1) {
        return res.status(400).json({ error: 'Cannot remove the only Admin from the workspace.' });
      }

      ctx.workspace.members.splice(idx, 1);
      await persistDatabase(ctx.db);

      return res.json({
        members: buildWorkspaceMemberViews(ctx.db, ctx.workspace),
      });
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
      const member = ctx.workspace.members.find(
        (m) => m.userId.toLowerCase() === key || m.email.toLowerCase() === key
      );
      if (!member) {
        return res.status(404).json({ error: 'Workspace member not found.' });
      }
      const targetAccount = findUserByEmail(ctx.db, member.email);
      if (!targetAccount) {
        return res.status(400).json({
          error: 'This invited user has not registered an account yet.',
        });
      }

      const { rawToken, tokenHash } = generateResetToken();
      const now = Date.now();
      ctx.db.passwordResets = ctx.db.passwordResets.filter(
        (r) => r.expiresAt > now && r.email.toLowerCase() !== targetAccount.email.toLowerCase()
      );
      ctx.db.passwordResets.push({
        tokenHash,
        userId: targetAccount.userId,
        email: targetAccount.email.toLowerCase(),
        expiresAt: now + 15 * 60 * 1000,
        createdAt: new Date(now).toISOString(),
      });
      await persistDatabase(ctx.db);

      return res.json({
        email: targetAccount.email,
        resetToken: rawToken,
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
        isCollecting: isCollectionLocked(ctx.workspace.workspaceId),
        activeWorkspaceId: ctx.workspace.workspaceId,
        activeWorkspaceName: ctx.workspace.name,
        role: ctx.role,
        workspaces: getUserWorkspaceSummaries(ctx.db, ctx.account),
        emailCapabilities: getServerEmailCapabilities(),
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

      if (existing) {
        existing.lastChecked = new Date().toISOString();
        existing.lastHttpStatus = result.httpStatus;
        existing.validationStatus = result.valid
          ? 'Valid'
          : result.httpStatus && result.httpStatus < 400
            ? 'Warning'
            : 'Failed';
        existing.errorDetails = result.error || '';
        if (result.valid) {
          existing.lastSuccessfulFetch = existing.lastChecked;
        }
        await persistDatabase(ctx.db);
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

      ctx.workspace.sources.push(newSource);
      await persistDatabase(ctx.db);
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

      const target = ctx.workspace.sources.find((s) => s.sourceId === req.params.sourceId);
      if (!target) {
        return res.status(404).json({ error: 'Source not found.' });
      }

      if (typeof req.body?.active === 'boolean') {
        target.active = req.body.active;
      }
      if (typeof req.body?.sourceName === 'string' && req.body.sourceName.trim()) {
        target.sourceName = sanitizePlainText(req.body.sourceName, 90);
      }
      if (typeof req.body?.endpointUrl === 'string' && req.body.endpointUrl.trim()) {
        const check = validateExternalFeedUrl(req.body.endpointUrl, { requireHttps: true });
        if (!check.valid || !check.normalizedUrl) {
          return res.status(400).json({ error: check.error || 'Feed URL must use HTTPS.' });
        }
        target.endpointUrl = check.normalizedUrl;
        target.validationStatus = 'Unchecked';
      }
      if (typeof req.body?.region === 'string') {
        target.region = req.body.region as RegionCode;
      }

      await persistDatabase(ctx.db);
      return res.json(target);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update source.' });
    }
  });

  app.delete('/api/sources/:sourceId', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const idx = ctx.workspace.sources.findIndex((s) => s.sourceId === req.params.sourceId);
      if (idx === -1) {
        return res.status(404).json({ error: 'Source not found.' });
      }
      ctx.workspace.sources.splice(idx, 1);
      await persistDatabase(ctx.db);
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

      const rule = ctx.workspace.categories.find((c) => c.id === req.params.categoryId);
      if (!rule) {
        return res.status(404).json({ error: 'Category rule not found.' });
      }

      if (typeof req.body?.enabled === 'boolean') {
        rule.enabled = req.body.enabled;
        const enabledSet = new Set(ctx.workspace.settings.enabledCategories);
        if (rule.enabled) enabledSet.add(rule.category);
        else enabledSet.delete(rule.category);
        ctx.workspace.settings.enabledCategories = [...enabledSet];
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

      await persistDatabase(ctx.db);
      return res.json({ category: rule, enabledCategories: ctx.workspace.settings.enabledCategories });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update category.' });
    }
  });

  // Manual recategorization of an archived article (Editor or Admin)
  app.patch('/api/articles/:articleId/recategorize', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const article = ctx.workspace.archive.find((a) => a.articleId === req.params.articleId);
      if (!article) {
        return res.status(404).json({ error: 'Article not found.' });
      }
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
      await persistDatabase(ctx.db);
      return res.json(article);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to recategorize article.' });
    }
  });

  // Weekly Insights curation (Editor or Admin)
  app.post('/api/weekly-insights', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      const articleId = String(req.body?.articleId || '');
      const sessionNote = sanitizePlainText(String(req.body?.sessionNote || ''), 400);
      const article = ctx.workspace.archive.find((a) => a.articleId === articleId);
      if (!article) {
        return res.status(404).json({ error: 'Article not found in archive.' });
      }
      const existing = ctx.workspace.weeklyInsights.find((w) => w.articleId === articleId);
      if (existing) {
        existing.sessionNote = sessionNote;
        await persistDatabase(ctx.db);
        return res.json(existing);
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
      ctx.workspace.weeklyInsights.unshift(record);
      await persistDatabase(ctx.db);
      return res.status(201).json(record);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save weekly insight.' });
    }
  });

  app.delete('/api/weekly-insights/:insightId', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res, ['admin', 'editor']);
      if (!ctx) return;

      ctx.workspace.weeklyInsights = ctx.workspace.weeklyInsights.filter(
        (w) => w.insightId !== req.params.insightId
      );
      await persistDatabase(ctx.db);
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

      if (typeof body.workspaceName === 'string' && body.workspaceName.trim().length >= 2) {
        const cleanWsName = sanitizePlainText(body.workspaceName, 80);
        ctx.workspace.name = cleanWsName;
        ctx.workspace.settings.workspaceName = cleanWsName;
      }

      if (body.recipientEmail !== undefined) {
        const email = String(body.recipientEmail).trim();
        if (email && !isValidEmail(email)) {
          return res.status(400).json({ error: 'Invalid recipient email address.' });
        }
        ctx.workspace.settings.recipientEmail = email;
      }

      if (
        typeof body.emailDeliveryProvider === 'string' &&
        ['auto', 'gmail', 'sendgrid', 'postmark', 'resend'].includes(body.emailDeliveryProvider)
      ) {
        ctx.workspace.settings.emailDeliveryProvider = body.emailDeliveryProvider as EmailDeliveryProvider;
      }

      if (body.timezone !== undefined) {
        const tz = String(body.timezone).trim();
        if (!isValidTimezone(tz)) {
          return res.status(400).json({ error: 'Invalid IANA timezone identifier.' });
        }
        ctx.workspace.settings.timezone = tz;
      }

      if (body.deliveryHour !== undefined) {
        ctx.workspace.settings.deliveryHour = Math.min(23, Math.max(0, Math.floor(Number(body.deliveryHour) || 0)));
      }
      if (body.deliveryMinute !== undefined) {
        ctx.workspace.settings.deliveryMinute = Math.min(59, Math.max(0, Math.floor(Number(body.deliveryMinute) || 0)));
      }
      if (body.lookbackHours !== undefined) {
        ctx.workspace.settings.lookbackHours = Math.min(168, Math.max(6, Math.floor(Number(body.lookbackHours) || 24)));
      }
      if (body.maxArticlesInDigest !== undefined) {
        ctx.workspace.settings.maxArticlesInDigest = Math.min(
          100,
          Math.max(5, Math.floor(Number(body.maxArticlesInDigest) || 30))
        );
      }
      if (Array.isArray(body.regions) && body.regions.length > 0) {
        ctx.workspace.settings.regions = body.regions as RegionCode[];
      }
      if (Array.isArray(body.enabledCategories)) {
        ctx.workspace.settings.enabledCategories = body.enabledCategories as PrimaryCategory[];
        for (const cat of ctx.workspace.categories) {
          cat.enabled = ctx.workspace.settings.enabledCategories.includes(cat.category);
        }
      }
      if (body.noNewsBehavior === 'skip' || body.noNewsBehavior === 'short_notice') {
        ctx.workspace.settings.noNewsBehavior = body.noNewsBehavior;
      }
      if (body.archiveRetentionDays !== undefined) {
        ctx.workspace.settings.archiveRetentionDays = Math.min(
          365,
          Math.max(7, Math.floor(Number(body.archiveRetentionDays) || 90))
        );
      }
      if (typeof body.spreadsheetId === 'string') {
        ctx.workspace.settings.spreadsheetId = body.spreadsheetId.trim();
      }
      if (typeof body.spreadsheetUrl === 'string') {
        ctx.workspace.settings.spreadsheetUrl = body.spreadsheetUrl.trim();
      }
      if (typeof body.setupCompleted === 'boolean') {
        ctx.workspace.settings.setupCompleted = body.setupCompleted;
      }
      if (typeof body.walkthroughCompleted === 'boolean') {
        ctx.workspace.settings.walkthroughCompleted = body.walkthroughCompleted;
      }
      if (typeof body.userName === 'string' && body.userName.trim()) {
        ctx.workspace.settings.userName = sanitizePlainText(body.userName, 80);
      }
      if (typeof body.automationActive === 'boolean') {
        ctx.workspace.settings.automationActive = body.automationActive;
      }

      ctx.workspace.settings.nextScheduledRun = computeNextScheduledRunDisplay(
        ctx.workspace.settings.timezone,
        ctx.workspace.settings.deliveryHour,
        ctx.workspace.settings.deliveryMinute,
        ctx.workspace.settings.automationActive
      );

      await persistDatabase(ctx.db);
      return res.json(ctx.workspace.settings);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save settings.' });
    }
  });

  // Preview daily digest HTML + text
  app.get('/api/digest/preview', async (req: AuthedRequest, res) => {
    try {
      const ctx = await resolveContext(req, res);
      if (!ctx) return;

      const dashboardUrl =
        process.env.APP_URL || `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
      const payload = buildDailyDigest(ctx.workspace.archive, ctx.workspace.settings, dashboardUrl);
      res.json(payload);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate digest.' });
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

      ctx.workspace.settings.lastDigestSentAt = new Date().toISOString();
      ctx.workspace.settings.lastDigestFingerprint = digest.fingerprint;
      if (ctx.workspace.logs.length > 0) {
        ctx.workspace.logs[0].emailStatus = 'Sent';
      }
      await persistDatabase(ctx.db);

      return res.json({
        ok: true,
        provider: result.provider,
        messageId: result.messageId,
        settings: ctx.workspace.settings,
      });
    } catch (err) {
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
      if (status === 'Sent') {
        ctx.workspace.settings.lastDigestSentAt = new Date().toISOString();
        if (fingerprint) ctx.workspace.settings.lastDigestFingerprint = fingerprint;
      }
      if (ctx.workspace.logs.length > 0 && req.body?.updateLatestLog) {
        ctx.workspace.logs[0].emailStatus = status as typeof ctx.workspace.logs[0]['emailStatus'];
      }
      await persistDatabase(ctx.db);
      res.json({ ok: true, settings: ctx.workspace.settings });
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
