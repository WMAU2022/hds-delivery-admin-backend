// Access control and request hardening for the backend.
//
// Admin routes accept either:
//   - Authorization: Bearer <session token>  issued by the admin frontend's
//     /api/auth/login, signed with AUTH_SECRET (must be the same value on the
//     frontend and backend services), or
//   - X-API-Key: <HDS_INTEGRATION_KEY>       for server-to-server callers.
// With neither secret configured every protected request is refused (fail closed).

const crypto = require('crypto');

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Same token format as the frontend's api/_auth.js: base64url(JSON{u, exp}).base64url(HMAC)
function verifyAdminToken(token, secret) {
  if (!token || !secret || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  if (!safeEqual(signature, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data && typeof data.exp === 'number' && data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  const authSecret = process.env.AUTH_SECRET;
  const integrationKey = process.env.HDS_INTEGRATION_KEY;

  if (!authSecret && !integrationKey) {
    console.error('🔒 AUTH_SECRET is not set: refusing admin API request');
    return res.status(503).json({ error: 'Authentication is not configured on the server' });
  }

  const header = req.get('Authorization') || '';
  if (authSecret && header.startsWith('Bearer ')) {
    const session = verifyAdminToken(header.slice(7).trim(), authSecret);
    if (session) {
      req.user = { username: session.u, via: 'session' };
      return next();
    }
  }

  const apiKey = req.get('X-API-Key');
  if (integrationKey && apiKey && safeEqual(apiKey, integrationKey)) {
    req.user = { username: 'integration', via: 'api-key' };
    return next();
  }

  return res.status(401).json({ error: 'Authentication required' });
}

// CORS for admin routes: only origins listed in ADMIN_ALLOWED_ORIGINS
// (comma-separated, e.g. https://hds-admin.example.com). Auth is by bearer
// token, never cookies, so credentials are not allowed cross-origin.
function adminCors() {
  const allowed = (process.env.ADMIN_ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);

  if (allowed.length === 0) {
    console.warn('⚠️  ADMIN_ALLOWED_ORIGINS is not set: admin API will reject all cross-origin browser requests');
  }

  return (req, res, next) => {
    const origin = req.get('Origin');
    if (origin && allowed.includes(origin)) {
      res.header('Access-Control-Allow-Origin', origin);
      res.header('Vary', 'Origin');
      res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
      res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-API-Key');
      res.header('Access-Control-Max-Age', '600');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(origin && allowed.includes(origin) ? 204 : 403);
    next();
  };
}

// CORS for the read-only public checkout API and nothing else.
function publicCors(req, res, next) {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
}

// Never send internal error details (SQL errors, stack messages) to callers
// unless NODE_ENV=development: any 5xx JSON body is replaced with a generic
// message, and the original is logged on the server.
function hideServerErrors(req, res, next) {
  if (process.env.NODE_ENV === 'development') return next();
  const json = res.json.bind(res);
  res.json = (body) => {
    if (res.statusCode >= 500) {
      console.error(`5xx on ${req.method} ${req.originalUrl}:`, body && (body.error || body.message));
      return json({ success: false, error: 'Internal server error' });
    }
    return json(body);
  };
  next();
}

module.exports = { requireAuth, adminCors, publicCors, hideServerErrors, safeEqual, verifyAdminToken };
