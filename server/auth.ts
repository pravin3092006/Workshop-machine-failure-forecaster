import { Router, type Request, type Response, type NextFunction } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { getDb, logAudit } from './db.ts';

export interface AuthUser {
  id: number;
  full_name: string;
  email: string;
  role: string;
  created_at: string;
  last_login_at: string | null;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

const SESSION_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SCRYPT_KEY_LENGTH = 64;

const signupSchema = z.object({
  full_name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(100, 'Full name is too long.'),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(180),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be 128 characters or fewer.'),
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(180),
  password: z.string().min(1, 'Enter your password.').max(128),
});

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const storedBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH);
  if (storedBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(storedBuf, derivedBuf);
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

function pruneExpiredSessions() {
  const db = getDb();
  db.prepare('DELETE FROM user_sessions WHERE expires_at <= ?').run(new Date().toISOString());
}

function createSession(userId: number): string {
  const db = getDb();
  pruneExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_MS).toISOString();
  db.prepare(
    'INSERT INTO user_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)'
  ).run(tokenHash, userId, expiresAt, now.toISOString());
  return token;
}

function getSessionUser(req: Request): AuthUser | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const db = getDb();
  const tokenHash = hashToken(token);
  const row = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.role, u.created_at, u.last_login_at, s.expires_at
       FROM user_sessions s
       INNER JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as (AuthUser & { expires_at: string }) | undefined;

  if (!row) return null;

  if (row.expires_at <= new Date().toISOString()) {
    db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  return {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    created_at: row.created_at,
    last_login_at: row.last_login_at,
  };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }
  req.user = user;
  next();
}

export const authRouter = Router();

authRouter.get('/status', (_req: Request, res: Response) => {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  res.json({ has_users: row.cnt > 0 });
});

authRouter.post('/signup', (req: Request, res: Response) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration details.' });
    return;
  }

  const { full_name, email, password } = parsed.data;
  const db = getDb();

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: number } | undefined;
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.' });
    return;
  }

  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
  const role = countRow.cnt === 0 ? 'Admin' : 'Engineer';
  const now = new Date().toISOString();
  const passwordHash = hashPassword(password);

  let userId: number;
  try {
    const result = db
      .prepare(
        `INSERT INTO users (full_name, email, password_hash, role, created_at, last_login_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(full_name, email, passwordHash, role, now, now);
    userId = Number(result.lastInsertRowid);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('unique')) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    throw err;
  }

  const token = createSession(userId);
  const user: AuthUser = {
    id: userId,
    full_name,
    email,
    role,
    created_at: now,
    last_login_at: now,
  };

  logAudit({
    action: 'User registered',
    category: 'Auth',
    entity_type: 'user',
    entity_id: String(userId),
    user_name: full_name,
    details: `Registered ${role} account (${email}).`,
  });

  res.status(201).json({ token, user });
});

authRouter.post('/login', (req: Request, res: Response) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid sign-in details.' });
    return;
  }

  const { email, password } = parsed.data;
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id, full_name, email, password_hash, role, created_at, last_login_at
       FROM users
       WHERE email = ?`
    )
    .get(email) as (AuthUser & { password_hash: string }) | undefined;

  if (!row || !verifyPassword(password, row.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, row.id);
  const token = createSession(row.id);

  const user: AuthUser = {
    id: row.id,
    full_name: row.full_name,
    email: row.email,
    role: row.role,
    created_at: row.created_at,
    last_login_at: now,
  };

  logAudit({
    action: 'User signed in',
    category: 'Auth',
    entity_type: 'user',
    entity_id: String(row.id),
    user_name: row.full_name,
    details: `Signed in (${email}).`,
  });

  res.json({ token, user });
});

authRouter.get('/me', (req: Request, res: Response) => {
  const user = getSessionUser(req);
  if (!user) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in.' });
    return;
  }
  res.json({ user });
});

authRouter.post('/logout', (req: Request, res: Response) => {
  const token = extractBearerToken(req);
  const user = getSessionUser(req);
  if (token) {
    const db = getDb();
    db.prepare('DELETE FROM user_sessions WHERE token_hash = ?').run(hashToken(token));
  }
  if (user) {
    logAudit({
      action: 'User signed out',
      category: 'Auth',
      entity_type: 'user',
      entity_id: String(user.id),
      user_name: user.full_name,
      details: `Signed out (${user.email}).`,
    });
  }
  res.json({ ok: true });
});
