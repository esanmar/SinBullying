import { createHash, randomBytes } from 'node:crypto';
import { sql } from '@vercel/postgres';

const COOKIE_NAME = 'sinbullying_session';
const SESSION_SECONDS = 12 * 60 * 60;

const hashToken = token => createHash('sha256').update(token).digest('hex');

function cookieValue(req) {
  const header = req.headers.cookie || '';
  const match = header.split(';').map(part => part.trim()).find(part => part.startsWith(`${COOKIE_NAME}=`));
  return match?.slice(COOKIE_NAME.length + 1) || null;
}

function setCookie(res, token, maxAge = SESSION_SECONDS) {
  const secure = (process.env.NODE_ENV === 'production' || process.env.VERCEL === '1') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
  res.setHeader('Cache-Control', 'no-store');
}

export function verifyRequestOrigin(req, res) {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return true;
  const origin = req.headers.origin;
  const fetchSite = req.headers['sec-fetch-site'];
  const host = req.headers.host;

  if (fetchSite && !['same-origin', 'none'].includes(fetchSite)) {
    res.status(403).json({ error: 'Origen no permitido' });
    return false;
  }
  if (origin) {
    try {
      const url = new URL(origin);
      if (url.host !== host || !['http:', 'https:'].includes(url.protocol)) {
        res.status(403).json({ error: 'Origen no permitido' });
        return false;
      }
    } catch {
      res.status(403).json({ error: 'Origen no permitido' });
      return false;
    }
  }
  return true;
}

// Also called by /api/setup. Keeping the migration idempotent lets the first
// login work on installations created before sessions were introduced.
export async function ensureSecurityTables() {
  await sql`
    CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      verified_email TEXT,
      verified_until TIMESTAMPTZ,
      otp_requested_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE user_sessions ADD COLUMN IF NOT EXISTS otp_requested_at TIMESTAMPTZ`;
  await sql`
    CREATE TABLE IF NOT EXISTS login_attempts (
      identity_key TEXT PRIMARY KEY,
      attempts INTEGER NOT NULL DEFAULT 0,
      reset_at TIMESTAMPTZ NOT NULL
    )
  `;
}

export function loginAttemptKey(req, email) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  return hashToken(`${email}|${ip}`);
}

export async function isLoginThrottled(key) {
  const { rows } = await sql`
    SELECT attempts FROM login_attempts WHERE identity_key=${key} AND reset_at > NOW()
  `;
  return rows.length > 0 && rows[0].attempts >= 10;
}

export async function recordLoginFailure(key) {
  await sql`
    INSERT INTO login_attempts (identity_key, attempts, reset_at)
    VALUES (${key}, 1, NOW() + INTERVAL '15 minutes')
    ON CONFLICT (identity_key) DO UPDATE SET
      attempts=CASE WHEN login_attempts.reset_at < NOW() THEN 1 ELSE login_attempts.attempts + 1 END,
      reset_at=CASE WHEN login_attempts.reset_at < NOW() THEN NOW() + INTERVAL '15 minutes' ELSE login_attempts.reset_at END
  `;
}

export async function clearLoginFailures(key) {
  await sql`DELETE FROM login_attempts WHERE identity_key=${key}`;
}

export async function ensureEvidenceTable() {
  await sql`
    CREATE TABLE IF NOT EXISTS evidence_uploads (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      uploaded_by TEXT NOT NULL,
      blob_url TEXT NOT NULL,
      file_name TEXT NOT NULL,
      file_type TEXT NOT NULL,
      case_id UUID REFERENCES cases(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS evidence_uploads_by_case ON evidence_uploads(case_id)`;
}

export async function issueSession(res, user) {
  await ensureSecurityTables();
  await sql`DELETE FROM user_sessions WHERE expires_at < NOW()`;
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  await sql`
    INSERT INTO user_sessions (token_hash, user_id, role, expires_at)
    VALUES (${hashToken(token)}, ${String(user.id)}, ${user.role}, ${expiresAt})
  `;
  setCookie(res, token);
}

export async function findSession(req) {
  const token = cookieValue(req);
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;

  const tokenHash = hashToken(token);
  const { rows } = await sql`
    SELECT user_id, role, verified_email, verified_until
    FROM user_sessions WHERE token_hash = ${tokenHash} AND expires_at > NOW()
  `;
  if (rows.length === 0) return null;

  const session = rows[0];
  if (session.role === 'admin') {
    if (session.user_id !== 'admin_master' || !process.env.ADMIN_EMAIL) return null;
    return {
      id: 'admin_master', name: 'Administrador', email: process.env.ADMIN_EMAIL,
      role: 'admin', tokenHash, verifiedEmail: session.verified_email,
      verifiedUntil: session.verified_until
    };
  }

  const { rows: users } = await sql`
    SELECT id, name, last_name, email, role, phone, center FROM users
    WHERE id::text = ${session.user_id} AND role = ${session.role}
  `;
  if (users.length === 0) return null;
  const user = users[0];
  return {
    id: user.id, name: user.name, lastName: user.last_name, email: user.email,
    role: user.role, phone: user.phone, center: user.center, tokenHash,
    verifiedEmail: session.verified_email, verifiedUntil: session.verified_until
  };
}

export async function requireSession(req, res, allowedRoles = []) {
  const user = await findSession(req);
  if (!user) {
    res.status(401).json({ error: 'Inicia sesión para continuar.' });
    return null;
  }
  if (allowedRoles.length && !allowedRoles.includes(user.role)) {
    res.status(403).json({ error: 'No tienes permiso para esta operación.' });
    return null;
  }
  return user;
}

export async function revokeSession(req, res) {
  const token = cookieValue(req);
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    await sql`DELETE FROM user_sessions WHERE token_hash = ${hashToken(token)}`;
  }
  setCookie(res, '', 0);
}

export function publicUser(user) {
  const { id, name, lastName, email, role, phone, center } = user;
  return { id, name, lastName, email, role, phone, center };
}

export function canReadCase(user, caseRow) {
  return user.role === 'admin' ||
    (user.role === 'student' && caseRow.student_id === String(user.id)) ||
    (user.role === 'technician' && caseRow.assigned_technician_id === user.id);
}

export function canManageCase(user, caseRow) {
  return user.role === 'admin' ||
    (user.role === 'technician' && caseRow.assigned_technician_id === user.id);
}
