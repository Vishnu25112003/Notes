import { createHash, randomBytes } from 'crypto';

export const SESSION_COOKIE = 'ns_session';
const DAY = 24 * 60 * 60 * 1000;
export const SESSION_DURATION_MS = 7 * DAY;
// The Android and Windows apps have their own lock (fingerprint or PIN), so they stay signed in for longer
const APP_SESSION_MS = 90 * DAY;
const MAX_SESSIONS = 10;

const isProd = () => process.env.NODE_ENV === 'production';

// Only the hash is stored, so a database leak does not hand out live sessions
export function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function getRequestToken(req) {
  return req.cookies?.[SESSION_COOKIE] || null;
}

// The apps name themselves in this header; a browser never sends it
function appName(req) {
  try { return decodeURIComponent(req.get('X-Notespace-App') || '').slice(0, 60); } catch { return ''; }
}

// Issues a new session on the user document (caller saves) and sets its cookie
export function addSessionToUser(req, res, user) {
  const token = randomBytes(32).toString('base64url');
  const now = new Date();
  // Legacy plaintext-token sessions have no tokenHash; dropping them here logs those devices out once
  user.sessions = user.sessions.filter(s => s.tokenHash && s.expiresAt > now);
  while (user.sessions.length >= MAX_SESSIONS) user.sessions.shift();
  const app = appName(req);
  const duration = app ? APP_SESSION_MS : SESSION_DURATION_MS;
  user.sessions.push({
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + duration),
    createdAt: now,
    lastUsedAt: now,
    app: !!app,
    name: app || browserName(req.get('User-Agent')),
  });
  setSessionCookie(res, token, duration);
}

function browserName(ua = '') {
  const browser = [['Edg', 'Edge'], ['OPR', 'Opera'], ['Firefox', 'Firefox'], ['Chrome', 'Chrome'], ['Safari', 'Safari']].find(([k]) => ua.includes(k))?.[1] || 'Browser';
  const system = [['Android', 'Android'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Windows', 'Windows'], ['Mac OS', 'Mac'], ['Linux', 'Linux']].find(([k]) => ua.includes(k))?.[1];
  return system ? `${browser} on ${system}` : browser;
}

// Once a day: notes when a device was last used, and gives an app another 90 days
export async function touchSession(req, res, user, session) {
  if (session.lastUsedAt && Date.now() - session.lastUsedAt < DAY) return;
  const set = { 'sessions.$.lastUsedAt': new Date() };
  if (session.app) {
    set['sessions.$.expiresAt'] = new Date(Date.now() + APP_SESSION_MS);
    setSessionCookie(res, getRequestToken(req), APP_SESSION_MS);
  }
  await user.constructor.updateOne({ _id: user._id, 'sessions.tokenHash': session.tokenHash }, { $set: set });
}

const cookieOptions = () => ({
  httpOnly: true,
  // Safari refuses Secure cookies on http://localhost, so only require HTTPS in production
  secure: isProd(),
  sameSite: 'strict',
  path: '/api',
});

function setSessionCookie(res, token, maxAge) {
  res.cookie(SESSION_COOKIE, token, { ...cookieOptions(), maxAge });
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
}
