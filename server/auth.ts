import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from './db.ts';
import type { UserRole, UserSummary } from '../src/types.ts';

// Keep signing secret in server memory with env override (never persisted to client or local files)
const TOKEN_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  email: string;
  role: UserRole;
  claimed: boolean;
  lifestylePreferences: string[];
  createdAt: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface DbUserRow {
  id: number;
  username: string;
  display_name: string;
  email: string;
  role: UserRole;
  password_hash: string | null;
  password_salt: string | null;
  claimed: number;
  lifestyle_preferences_json: string;
  created_at: string;
}

export function hashPassword(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password: string, storedHash: string, storedSalt: string): boolean {
  try {
    const derived = crypto.scryptSync(password, storedSalt, 64);
    const expected = Buffer.from(storedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signToken(userId: number): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, exp: Date.now() + TOKEN_TTL_MS }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token: string): number | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      uid?: number;
      exp?: number;
    };
    if (!decoded.uid || !decoded.exp || Date.now() > decoded.exp) {
      return null;
    }
    return decoded.uid;
  } catch {
    return null;
  }
}

export function mapUserRow(row: DbUserRow): UserSummary {
  let prefs: string[] = [];
  try {
    const parsed = JSON.parse(row.lifestyle_preferences_json);
    if (Array.isArray(parsed)) prefs = parsed.filter((x): x is string => typeof x === 'string');
  } catch {
    prefs = [];
  }
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    email: row.email,
    role: row.role,
    claimed: row.claimed === 1,
    lifestylePreferences: prefs,
    createdAt: row.created_at,
  };
}

export function getUserById(id: number): AuthUser | null {
  const row = db
    .prepare(
      'SELECT id, username, display_name, email, role, password_hash, password_salt, claimed, lifestyle_preferences_json, created_at FROM users WHERE id = ?'
    )
    .get(id) as DbUserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export function getUserByIdentifier(identifier: string): DbUserRow | undefined {
  const clean = identifier.trim().toLowerCase();
  return db
    .prepare(
      'SELECT id, username, display_name, email, role, password_hash, password_salt, claimed, lifestyle_preferences_json, created_at FROM users WHERE lower(username) = ? OR lower(email) = ?'
    )
    .get(clean, clean) as DbUserRow | undefined;
}

export function getOwnerBootstrapStatus(): {
  needsClaim: boolean;
  envPasscodeConfigured: boolean;
  ownerUsername: string;
} {
  const envPasscodeConfigured = Boolean(process.env.FOODCRAFT_ADMIN_PASSWORD?.trim());
  const owner = db
    .prepare("SELECT username, claimed, password_hash FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")
    .get() as { username: string; claimed: number; password_hash: string | null } | undefined;

  if (!owner) {
    return { needsClaim: false, envPasscodeConfigured, ownerUsername: 'xoxide101' };
  }
  const needsClaim = !envPasscodeConfigured && owner.claimed === 0 && !owner.password_hash;
  return {
    needsClaim,
    envPasscodeConfigured,
    ownerUsername: owner.username,
  };
}

export function attachUser(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    const uid = verifyToken(token);
    if (uid) {
      const user = getUserById(uid);
      if (user) req.user = user;
    }
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in to perform this action.' });
    return;
  }
  next();
}
