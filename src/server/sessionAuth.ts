import crypto from 'node:crypto';
import type { WorkspaceRole, WorkspaceUser } from '../shared/types.ts';

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const revokedTokenIds = new Set<string>();

function getSigningSecret(): string {
  return process.env.SESSION_SECRET || EPHEMERAL_FALLBACK_SECRET;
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

interface SessionPayload {
  jti: string;
  userId?: string;
  name: string;
  email: string;
  googleConnected?: boolean;
  hasPassword?: boolean;
  activeWorkspaceId?: string;
  role?: WorkspaceRole;
  exp: number;
}

export function createSessionToken(user: WorkspaceUser): string {
  const payload: SessionPayload = {
    jti: crypto.randomUUID(),
    userId: user.userId,
    name: user.name,
    email: user.email,
    googleConnected: Boolean(user.googleConnected),
    hasPassword: Boolean(user.hasPassword),
    activeWorkspaceId: user.activeWorkspaceId,
    role: user.role,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signature = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
  return `${encodedPayload}.${signature}`;
}

export function verifySessionToken(token: string | undefined): WorkspaceUser | null {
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
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf-8')) as SessionPayload;
    if (!decoded.jti || !decoded.email || !decoded.exp || decoded.exp < Date.now()) {
      return null;
    }
    if (revokedTokenIds.has(decoded.jti)) {
      return null;
    }
    return {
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

export function revokeSessionToken(token: string | undefined): void {
  if (!token || !token.includes('.')) return;
  const [encodedPayload] = token.split('.');
  try {
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf-8')) as SessionPayload;
    if (decoded.jti) {
      revokedTokenIds.add(decoded.jti);
    }
  } catch {
    // ignore malformed token
  }
}
