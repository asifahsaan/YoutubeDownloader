const crypto = require('crypto');
const { parseCookies } = require('./stats');

const sessions = new Map(); // token -> expiry timestamp
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function login(password) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected || password !== expected) return null;
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function isValid(token) {
  if (!token) return false;
  const expiry = sessions.get(token);
  if (!expiry) return false;
  if (Date.now() > expiry) {
    sessions.delete(token);
    return false;
  }
  return true;
}

function logout(token) {
  if (token) sessions.delete(token);
}

function requireAdmin(req, res, next) {
  const cookies = parseCookies(req);
  if (!isValid(cookies.qt_admin)) {
    return res.status(401).json({ error: 'Not authenticated.' });
  }
  next();
}

function cookieHeader(token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `qt_admin=${token}; Max-Age=${SESSION_TTL_MS / 1000}; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

function clearCookieHeader() {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `qt_admin=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`;
}

module.exports = { login, logout, requireAdmin, cookieHeader, clearCookieHeader };
