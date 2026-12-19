import crypto from 'node:crypto';
import { findUserByEmail, findUserById, loadDatabase, mutateDatabase } from './storage.ts';
import type { WorkspaceRole, WorkspaceUser } from '../shared/types.ts';

export const MIN_SESSION_SECRET_LENGTH = 32;
const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
let warnedEphemeral = false;

export function assertSessionSecurityConfig(): void {
  const configured = process.env.SESSION_SECRET?.trim() || '';
  if (process.env.NODE_ENV === 'production') {
    if (configured.length < MIN_SESSION_SECRET_LENGTH) {
      throw new Error(
        `SESSION_SECRET must be set to at least ${MIN_SESSION_SECRET_LENGTH} characters in production.`
      );
    }
    return;
  }
  if (!configured && !warnedEphemeral) {
    warnedEphemeral = true;
    console.warn(
      '[sessionAuth] SESSION_SECRET is not set; using an ephemeral in-memory signing key for development.'
    );
  }
}

function getSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim() || '';
  if (process.env.NODE_ENV === 'production') {
    if (configured.length < MIN_SESSION_SECRET_LENGTH) {
      throw new Error(
        `SESSION_SECRET must be set to at least ${MIN_SESSION_SECRET_LENGTH} characters in production.`
      );
    }
    return configured;
  }
  return configured || EPHEMERAL_FALLBACK_SECRET;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, hexKey] = storedHash.split(':');
  if (!salt || !hexKey) return false;
  try {
    const expectedBuf = Buffer.from(hexKey, 'hex');
    const actualBuf = crypto.scryptSync(password, salt, 64);
    if (expectedBuf.length !== actualBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}

export function hashResetToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function generateResetToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(24).toString('base64url');
  return { rawToken, tokenHash: hashResetToken(rawToken) };
}

export interface SessionPayload {
  jti: string;
  userId?: string;
  name: string;
  email: string;
  googleConnected?: boolean;
  hasPassword?: boolean;
  activeWorkspaceId?: string;
  role?: WorkspaceRole;
  sessionEpoch: number;
  exp: number;
}

export interface VerifiedSession extends WorkspaceUser {
  jti: string;
  sessionEpoch: number;
  exp: number;
}

export function createSessionToken(user: WorkspaceUser, sessionEpoch = 0): string {
  const payload: SessionPayload = {
    jti: crypto.randomUUID(),
    userId: user.userId,
    name: user.name,
    email: user.email,
    googleConnected: Boolean(user.googleConnected),
    hasPassword: Boolean(user.hasPassword),
    activeWorkspaceId: user.activeWorkspaceId,
    role: user.role,
    sessionEpoch,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionSignature(token: string | undefined): VerifiedSession | null {
  if (!token || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encodedPayload, signature] = parts;
  if (!encodedPayload || !signature) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');

  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf-8')
    ) as SessionPayload;
    if (!decoded.jti || !decoded.email || !decoded.exp || decoded.exp < Date.now()) {
      return null;
    }
    const epoch = Number.isInteger(decoded.sessionEpoch) ? decoded.sessionEpoch : 0;
    return {
      jti: decoded.jti,
      sessionEpoch: epoch,
      exp: decoded.exp,
      userId: decoded.userId,
      name: decoded.name || decoded.email.split('@')[0],
      email: decoded.email,
      googleConnected: Boolean(decoded.googleConnected),
      hasPassword: Boolean(decoded.hasPassword),
      activeWorkspaceId: decoded.activeWorkspaceId,
      role: decoded.role,
    };
  } catch {
    return null;
  }
}

/**
 * Verifies token signature, expiration, durable revocation list, and account
 * sessionEpoch (invalidated immediately across all instances on password reset/change).
 */
export async function verifySessionTokenDurable(
  token: string | undefined
): Promise<VerifiedSession | null> {
  const verified = verifySessionSignature(token);
  if (!verified) return null;

  const db = await loadDatabase();
  const isRevoked = db.revokedSessions.some(
    (entry) => entry.jti === verified.jti && entry.expiresAt > Date.now()
  );
  if (isRevoked) return null;

  const account = findUserById(db, verified.userId) || findUserByEmail(db, verified.email);
  if (account) {
    const currentEpoch = Number.isInteger(account.sessionEpoch) ? account.sessionEpoch! : 0;
    if (verified.sessionEpoch !== currentEpoch) {
      return null;
    }
  }

  return verified;
}

/**
 * Persists a revoked session ID durably so logouts remain enforced across
 * server restarts and horizontally scaled instances sharing storage.
 */
export async function revokeSessionTokenDurable(token: string | undefined): Promise<boolean> {
  const verified = verifySessionSignature(token);
  if (!verified) return false;

  await mutateDatabase((db) => {
    const exists = db.revokedSessions.some((entry) => entry.jti === verified.jti);
    if (!exists) {
      db.revokedSessions.push({
        jti: verified.jti,
        expiresAt: verified.exp,
        revokedAt: new Date().toISOString(),
      });
    }
  });
  return true;
}
