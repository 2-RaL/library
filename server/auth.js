import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import express from 'express';

const sessionTime = 8 * 60 * 60 * 1000;
const cookieName = 'kitabxana_session';

export function configureAuth(app, env) {
  const production = env.NODE_ENV === 'production';
  const origin = new URL(env.APP_ORIGIN || 'http://localhost:3000').origin;
  const email = env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = env.ADMIN_PASSWORD;
  const secret = env.SESSION_SECRET;
  const invalid = [
    !email && 'ADMIN_EMAIL',
    (!password || password.length < 12) && 'ADMIN_PASSWORD (>=12 chars)',
    (!secret || secret.length < 32) && 'SESSION_SECRET (>=32 chars)'
  ].filter(Boolean);
  if (invalid.length) {
    throw new Error(`Set valid ${invalid.join(', ')}.`);
  }
  if (production && (!env.APP_ORIGIN || !origin.startsWith('https://'))) throw new Error('Set APP_ORIGIN to the HTTPS site origin.');
  const salt = randomBytes(16);
  const passwordHash = scryptSync(password, salt, 32);
  const sign = data => createHmac('sha256', secret).update(data).digest('base64url');
  const cookieOptions = {httpOnly:true, secure:origin.startsWith('https://'), sameSite:'strict', path:'/api/admin'};
  const authenticate = request => {
    const cookie = request.headers.cookie?.match(/(?:^|;\s*)kitabxana_session=([\w.-]+)(?:;|$)/)?.[1];
    if (!cookie) return false;
    const [expires, nonce, signature, extra] = cookie.split('.');
    if (extra !== undefined || !signature || !nonce || !/^\d{13}$/u.test(expires) || Number(expires) <= Date.now()) return false;
    const expected = Buffer.from(sign(expires + '.' + nonce));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given);
  };
  const sameOrigin = (req, res, next) => {
    if (req.get('Origin') !== origin) return res.status(403).json({error:'Sorğu qəbul edilmədi.'});
    next();
  };
  const requireAdmin = (req, res, next) => {
    if (!authenticate(req)) return res.status(401).json({error:'Admin panelinə daxil olun.'});
    next();
  };
  const limitLogin = rateLimit({windowMs:15 * 60 * 1000, limit:12, standardHeaders:'draft-8',
    legacyHeaders:false, message:{error:'Çox sayda giriş cəhdi. Bir qədər sonra yenidən yoxlayın.'}});
  app.get('/api/admin/session', (req, res) => res.json({authenticated:authenticate(req)}));
  app.post('/api/admin/login', sameOrigin, limitLogin, express.json({limit:'4kb'}), (req, res) => {
    const candidate = typeof req.body?.password === 'string' && req.body.password.length <= 256 ? req.body.password : '';
    const valid = timingSafeEqual(passwordHash, scryptSync(candidate, salt, 32));
    if (!valid || req.body?.email?.toString().trim().toLowerCase() !== email) {
      return res.status(401).json({error:'E-poçt və ya şifrə yanlışdır.'});
    }
    const data = (Date.now() + sessionTime) + '.' + randomBytes(16).toString('hex');
    res.cookie(cookieName, data + '.' + sign(data), {...cookieOptions,maxAge:sessionTime}).json({ok:true});
  });
  app.post('/api/admin/logout', sameOrigin, (req, res) => res.clearCookie(cookieName, cookieOptions).json({ok:true}));
  return {sameOrigin, requireAdmin};
}
