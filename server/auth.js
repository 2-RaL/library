import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import express from 'express';

const sessionTime = 8 * 60 * 60 * 1000;
const cookieName = 'kitabxana_session';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 32).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = scryptSync(password, salt, 32);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function configureAuth(app, env, getStorage) {
  const production = env.NODE_ENV === 'production';
  const origin = new URL(env.APP_ORIGIN || 'http://localhost:3000').origin;
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;
  const secret = env.SESSION_SECRET;
  const invalid = [
    !email && 'ADMIN_EMAIL',
    (!password || password.length < 8) && 'ADMIN_PASSWORD (>=8 chars)',
    (!secret || secret.length < 32) && 'SESSION_SECRET (>=32 chars)'
  ].filter(Boolean);
  if (invalid.length) {
    throw new Error(`Set valid ${invalid.join(', ')}.`);
  }
  if (production && (!env.APP_ORIGIN || !origin.startsWith('https://'))) {
    throw new Error('Set APP_ORIGIN to the HTTPS site origin.');
  }

  const salt = randomBytes(16);
  const passwordHash = scryptSync(password, salt, 32);
  const dummyHash = hashPassword('dummy-constant-timing-password');
  const sign = data => createHmac('sha256', secret).update(data).digest('base64url');
  const cookieOptions = { httpOnly: true, secure: origin.startsWith('https://'), sameSite: 'strict', path: '/api/admin' };
  const superAdmin = { id: 'admin', name: 'Baş admin', email, role: 'admin', institutionId: null, institutionName: null };

  const authenticate = async request => {
    const cookie = request.headers.cookie?.match(/(?:^|;\s*)kitabxana_session=([\w.-]+)(?:;|$)/)?.[1];
    if (!cookie) return null;
    const parts = cookie.split('.');
    if (parts.length !== 4) return null;
    const [expires, nonce, userId, signature] = parts;
    if (!signature || !nonce || !/^\d{13}$/u.test(expires) || Number(expires) <= Date.now()) return null;
    if (userId !== 'admin' && !/^[a-f0-9-]{36}$/u.test(userId)) return null;
    const expected = Buffer.from(sign(`${expires}.${nonce}.${userId}`));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
    if (userId === 'admin') return superAdmin;
    const storage = await getStorage();
    const user = await storage.getUserById(userId);
    if (!user || !user.active) return null;
    return user;
  };

  const sameOrigin = (req, res, next) => {
    if (req.get('Origin') !== origin) return res.status(403).json({ error: 'Sorğu qəbul edilmədi.' });
    next();
  };

  const requireAuth = async (req, res, next) => {
    const user = await authenticate(req);
    if (!user) return res.status(401).json({ error: 'Admin panelinə daxil olun.' });
    req.authUser = user;
    next();
  };

  const requireAdmin = async (req, res, next) => {
    const user = await authenticate(req);
    if (!user) return res.status(401).json({ error: 'Admin panelinə daxil olun.' });
    if (user.role !== 'admin') return res.status(403).json({ error: 'Bu əməliyyat üçün admin icazəsi tələb olunur.' });
    req.authUser = user;
    next();
  };

  const limitLogin = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: 'draft-8',
    legacyHeaders: false, message: { error: 'Çox sayda giriş cəhdi. Bir qədər sonra yenidən yoxlayın.' }
  });

  app.get('/api/admin/session', async (req, res) => {
    const user = await authenticate(req);
    res.json({ authenticated: Boolean(user), user });
  });

  app.post('/api/admin/login', sameOrigin, limitLogin, express.json({ limit: '4kb' }), async (req, res) => {
    const candidateEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const candidate = typeof req.body?.password === 'string' && req.body.password.length <= 256 ? req.body.password : '';
    let loggedUser = null;

    if (candidateEmail === email) {
      const valid = timingSafeEqual(passwordHash, scryptSync(candidate, salt, 32));
      if (valid) loggedUser = superAdmin;
    } else if (candidateEmail) {
      const storage = await getStorage();
      const dbUser = await storage.getUserByEmail(candidateEmail);
      const valid = verifyPassword(candidate, dbUser?.passwordHash || dummyHash);
      if (dbUser && valid) {
        if (!dbUser.active) return res.status(403).json({ error: 'Hesab deaktiv edilib.' });
        const { passwordHash: _ignored, ...safeUser } = dbUser;
        loggedUser = safeUser;
      }
    } else {
      verifyPassword(candidate, dummyHash);
    }

    if (!loggedUser) {
      return res.status(401).json({ error: 'E-poçt və ya şifrə yanlışdır.' });
    }
    const data = `${Date.now() + sessionTime}.${randomBytes(16).toString('hex')}.${loggedUser.id}`;
    res.cookie(cookieName, `${data}.${sign(data)}`, { ...cookieOptions, maxAge: sessionTime }).json({ ok: true, user: loggedUser });
  });

  app.post('/api/admin/logout', sameOrigin, (_req, res) => res.clearCookie(cookieName, cookieOptions).json({ ok: true }));

  return { sameOrigin, requireAuth, requireAdmin, superAdminEmail: email };
}
