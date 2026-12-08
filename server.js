import express from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fields, isFieldHiddenForKind, kinds, lockedNotice } from './shared/catalog.js';
import { openStorage } from './server/storage.js';
import { configureAuth, hashPassword } from './server/auth.js';
import { previewDocument, rasterTypes } from './server/preview.js';

const envPath = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);
else if (existsSync('.env')) process.loadEnvFile('.env');

const app = express();
const maxFile = 20 * 1024 * 1024;
const maxCover = 5 * 1024 * 1024;
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
const uuidPattern = /^[a-f0-9-]{36}$/u;
const isDuplicateError = error => error?.code === 'ER_DUP_ENTRY' || error?.code === 'ERR_SQLITE_ERROR' || String(error?.message).includes('UNIQUE');

function detectImageMime(bytes) {
  if (bytes.length < 12) return null;
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.subarray(0, 4).equals(Buffer.from('GIF8'))) return 'image/gif';
  if (bytes.subarray(0, 4).equals(Buffer.from('RIFF')) && bytes.subarray(8, 12).equals(Buffer.from('WEBP'))) return 'image/webp';
  return null;
}

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.use('/api', (_, res, next) => {
  res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  next();
});

let storagePromise = null;
function getStorage() {
  storagePromise ??= openStorage(process.env).catch(error => {
    storagePromise = null;
    throw error;
  });
  return storagePromise;
}
getStorage().catch(error => console.error('Storage init error:', error.code || error.message));

const auth = configureAuth(app, process.env, getStorage);

function belongsToInstitution(record, user) {
  if (!user || user.role === 'admin') return true;
  if (record.institutionId && user.institutionId) return record.institutionId === user.institutionId;
  return Boolean(user.institutionName && record.institution === user.institutionName);
}

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/documents', async (_req, res) => {
  const storage = await getStorage();
  res.json({ records: await storage.list() });
});

app.get('/api/announcements', async (_req, res) => {
  const storage = await getStorage();
  res.json({ items: await storage.listAnnouncements() });
});

app.get('/api/admin/documents', auth.requireAuth, async (req, res) => {
  const storage = await getStorage();
  const records = await storage.list();
  res.json({
    records: req.authUser.role === 'admin' ? records : records.filter(record => belongsToInstitution(record, req.authUser))
  });
});

async function parseDocumentPayload(req, authUser, storage, existingRecord = null) {
  let data;
  try {
    if (!Buffer.isBuffer(req.body)) throw new Error();
    const request = new Request('http://localhost', {
      method: 'POST', headers: { 'Content-Type': req.get('Content-Type') }, body: req.body
    });
    data = await request.formData();
  } catch { return { status: 400, error: 'Yükləmə formasını yoxlayın.' }; }

  const file = data.get('file');
  const hasNewFile = file instanceof File && file.size > 0;
  const type = data.get('type');
  if (!kinds.includes(type) || (!existingRecord && !hasNewFile)) {
    return { status: 400, error: 'Sənəd növünü seçin və fayl əlavə edin.' };
  }
  if (hasNewFile && file.size > maxFile) return { status: 413, error: 'Fayl 20 MB-dan böyükdür.' };

  const record = existingRecord
    ? { ...existingRecord, type }
    : { id: randomUUID(), type, created: new Date().toISOString() };

  for (const key of Object.keys(fields)) {
    if (isFieldHiddenForKind(type, key)) {
      record[key] = '';
      continue;
    }
    const value = data.get(key);
    record[key] = typeof value === 'string' ? value.trim() : '';
    if (record[key].length > (key === 'summary' ? 4000 : 500)) {
      return { status: 400, error: 'Sənəd məlumatları çox uzundur.' };
    }
  }
  if (!record.title) return { status: 400, error: 'Sənədin adını daxil edin.' };

  if (authUser.role === 'editor') {
    record.institutionId = authUser.institutionId;
    record.institution = authUser.institutionName;
  } else {
    const institutionId = typeof data.get('institutionId') === 'string' ? data.get('institutionId').trim() : '';
    if (institutionId) {
      if (!uuidPattern.test(institutionId)) return { status: 400, error: 'Qurum seçimi yanlışdır.' };
      const inst = await storage.getInstitution(institutionId);
      if (!inst) return { status: 400, error: 'Seçilən qurum tapılmadı.' };
      record.institutionId = inst.id;
      record.institution = inst.name;
    } else {
      delete record.institutionId;
    }
  }
  if (!existingRecord) record.createdBy = authUser.email;
  record.locked = data.get('locked') === '1';

  let bytes = null;
  if (hasNewFile) {
    bytes = Buffer.from(await file.arrayBuffer());
    record.filename = [...file.name].slice(0, 160).join('').toWellFormed();
    record.isPdf = bytes.subarray(0, 5).equals(Buffer.from('%PDF-'));
  }

  let cover = null;
  const removeCover = Boolean(existingRecord) && data.get('removeCover') === '1';
  if (removeCover) {
    record.hasCover = false;
    delete record.coverVersion;
  } else {
    const coverFile = data.get('cover');
    if (coverFile instanceof File && coverFile.size > 0) {
      if (coverFile.size > maxCover) {
        return { status: 413, error: 'Üz qabığı şəkli 5 MB-dan böyükdür.' };
      }
      const coverBytes = Buffer.from(await coverFile.arrayBuffer());
      const coverMime = detectImageMime(coverBytes);
      if (!coverMime) {
        return { status: 400, error: 'Üz qabığı yalnız PNG, JPG, WebP və ya GIF ola bilər.' };
      }
      cover = { mime: coverMime, bytes: coverBytes };
      record.hasCover = true;
      record.coverVersion = Date.now();
    }
  }

  return { record, bytes, cover, removeCover };
}

app.post('/api/admin/documents', auth.sameOrigin, auth.requireAuth,
  express.raw({ type: 'multipart/form-data', limit: maxFile + maxCover + 65536 }),
  async (req, res) => {
    if (req.authUser.role === 'editor' && (!req.authUser.institutionId || !req.authUser.institutionName)) {
      return res.status(403).json({ error: 'Sizə qurum təhkim olunmayıb.' });
    }
    const storage = await getStorage();
    const parsed = await parseDocumentPayload(req, req.authUser, storage);
    if (parsed.error) return res.status(parsed.status).json({ error: parsed.error });
    await storage.add(parsed.record, parsed.bytes, parsed.cover);
    res.status(201).json(parsed.record);
  }
);

app.put('/api/admin/documents/:id', auth.sameOrigin, auth.requireAuth,
  express.raw({ type: 'multipart/form-data', limit: maxFile + maxCover + 65536 }),
  async (req, res) => {
    const { id } = req.params;
    if (!uuidPattern.test(id)) return res.status(404).json({ error: 'Sənəd tapılmadı.' });
    const storage = await getStorage();
    const entry = await storage.get(id);
    if (!entry) return res.status(404).json({ error: 'Sənəd tapılmadı.' });
    if (!belongsToInstitution(entry.record, req.authUser)) {
      return res.status(403).json({ error: 'Yalnız öz qurumunuzun sənədlərini redaktə edə bilərsiniz.' });
    }
    const parsed = await parseDocumentPayload(req, req.authUser, storage, entry.record);
    if (parsed.error) return res.status(parsed.status).json({ error: parsed.error });
    const updated = await storage.updateDocument(id, parsed.record, parsed.bytes, parsed.cover, parsed.removeCover);
    res.json(updated);
  }
);

app.delete('/api/admin/documents/:id', auth.sameOrigin, auth.requireAuth, async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) return res.status(404).json({ error: 'Sənəd tapılmadı.' });
  const storage = await getStorage();
  const entry = await storage.get(id);
  if (!entry) return res.status(404).json({ error: 'Sənəd tapılmadı.' });
  if (!belongsToInstitution(entry.record, req.authUser)) {
    return res.status(403).json({ error: 'Yalnız öz qurumunuzun sənədlərini silə bilərsiniz.' });
  }
  await storage.deleteDocument(id);
  res.json({ ok: true });
});

app.get('/api/admin/institutions', auth.requireAuth, async (_req, res) => {
  const storage = await getStorage();
  res.json({ institutions: await storage.listInstitutions() });
});

app.post('/api/admin/institutions', auth.sameOrigin, auth.requireAdmin, express.json({ limit: '4kb' }), async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (name.length < 2 || name.length > 200) {
    return res.status(400).json({ error: 'Qurum adı 2-200 simvol arasında olmalıdır.' });
  }
  const storage = await getStorage();
  try {
    const inst = await storage.addInstitution({ id: randomUUID(), name, created: new Date().toISOString() });
    res.status(201).json(inst);
  } catch (error) {
    if (isDuplicateError(error)) return res.status(409).json({ error: 'Bu adda qurum artıq mövcuddur.' });
    throw error;
  }
});

app.delete('/api/admin/institutions/:id', auth.sameOrigin, auth.requireAdmin, async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) return res.status(404).json({ error: 'Qurum tapılmadı.' });
  const storage = await getStorage();
  const result = await storage.deleteInstitution(id);
  if (!result.ok && result.reason === 'in_use') {
    return res.status(409).json({ error: 'Bu quruma təhkim olunmuş redaktor var. Əvvəlcə redaktoru dəyişin və ya silin.' });
  }
  if (!result.ok) return res.status(404).json({ error: 'Qurum tapılmadı.' });
  res.json({ ok: true });
});

app.get('/api/admin/users', auth.requireAdmin, async (_req, res) => {
  const storage = await getStorage();
  res.json({ users: await storage.listUsers() });
});

app.post('/api/admin/users', auth.sameOrigin, auth.requireAdmin, express.json({ limit: '8kb' }), async (req, res) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const institutionId = typeof req.body?.institutionId === 'string' ? req.body.institutionId.trim() : '';

  if (name.length < 2 || name.length > 150) return res.status(400).json({ error: 'Ad 2-150 simvol arasında olmalıdır.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || email.length > 250) {
    return res.status(400).json({ error: 'Düzgün e-poçt ünvanı daxil edin.' });
  }
  if (email === auth.superAdminEmail) {
    return res.status(409).json({ error: 'Bu e-poçt baş admin üçün istifadə olunur.' });
  }
  if (password.length < 8 || password.length > 256) {
    return res.status(400).json({ error: 'Şifrə ən azı 8 simvol olmalıdır.' });
  }
  if (!uuidPattern.test(institutionId)) return res.status(400).json({ error: 'Redaktor üçün qurum seçin.' });

  const storage = await getStorage();
  const inst = await storage.getInstitution(institutionId);
  if (!inst) return res.status(400).json({ error: 'Seçilən qurum tapılmadı.' });

  try {
    const user = await storage.addUser({
      id: randomUUID(),
      name,
      email,
      passwordHash: hashPassword(password),
      role: 'editor',
      institutionId: inst.id,
      active: true,
      created: new Date().toISOString()
    });
    res.status(201).json(user);
  } catch (error) {
    if (isDuplicateError(error)) return res.status(409).json({ error: 'Bu e-poçtla istifadəçi artıq mövcuddur.' });
    throw error;
  }
});

app.patch('/api/admin/users/:id', auth.sameOrigin, auth.requireAdmin, express.json({ limit: '8kb' }), async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) return res.status(404).json({ error: 'İstifadəçi tapılmadı.' });
  const storage = await getStorage();
  const existing = await storage.getUserById(id);
  if (!existing) return res.status(404).json({ error: 'İstifadəçi tapılmadı.' });

  const patch = {};
  if (req.body?.name !== undefined) {
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2 || name.length > 150) return res.status(400).json({ error: 'Ad 2-150 simvol arasında olmalıdır.' });
    patch.name = name;
  }
  if (req.body?.email !== undefined) {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || email.length > 250) {
      return res.status(400).json({ error: 'Düzgün e-poçt ünvanı daxil edin.' });
    }
    if (email === auth.superAdminEmail) {
      return res.status(409).json({ error: 'Bu e-poçt baş admin üçün istifadə olunur.' });
    }
    patch.email = email;
  }
  if (req.body?.institutionId !== undefined) {
    const institutionId = typeof req.body.institutionId === 'string' ? req.body.institutionId.trim() : '';
    if (!uuidPattern.test(institutionId) || !(await storage.getInstitution(institutionId))) {
      return res.status(400).json({ error: 'Seçilən qurum tapılmadı.' });
    }
    patch.institutionId = institutionId;
  }
  if (req.body?.active !== undefined) patch.active = Boolean(req.body.active);
  if (typeof req.body?.password === 'string' && req.body.password.length > 0) {
    if (req.body.password.length < 8 || req.body.password.length > 256) {
      return res.status(400).json({ error: 'Şifrə ən azı 8 simvol olmalıdır.' });
    }
    patch.passwordHash = hashPassword(req.body.password);
  }
  try {
    const updated = await storage.updateUser(id, patch);
    res.json(updated);
  } catch (error) {
    if (isDuplicateError(error)) return res.status(409).json({ error: 'Bu e-poçtla istifadəçi artıq mövcuddur.' });
    throw error;
  }
});

app.delete('/api/admin/users/:id', auth.sameOrigin, auth.requireAdmin, async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) return res.status(404).json({ error: 'İstifadəçi tapılmadı.' });
  const storage = await getStorage();
  const deleted = await storage.deleteUser(id);
  if (!deleted) return res.status(404).json({ error: 'İstifadəçi tapılmadı.' });
  res.json({ ok: true });
});

app.post('/api/admin/announcements', auth.sameOrigin, auth.requireAdmin, express.json({ limit: '16kb' }), async (req, res) => {
  const kind = req.body?.kind;
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (kind !== 'news' && kind !== 'notification') {
    return res.status(400).json({ error: 'Növ xəbər və ya bildiriş olmalıdır.' });
  }
  if (!title || title.length > 250) return res.status(400).json({ error: 'Başlıq 1-250 simvol olmalıdır.' });
  if (!body || body.length > 4000) return res.status(400).json({ error: 'Mətn 1-4000 simvol olmalıdır.' });

  const storage = await getStorage();
  const item = await storage.addAnnouncement({
    id: randomUUID(), kind, title, body, created: new Date().toISOString()
  });
  res.status(201).json(item);
});

app.delete('/api/admin/announcements/:id', auth.sameOrigin, auth.requireAdmin, async (req, res) => {
  const { id } = req.params;
  if (!uuidPattern.test(id)) return res.status(404).json({ error: 'Qeyd tapılmadı.' });
  const storage = await getStorage();
  const deleted = await storage.deleteAnnouncement(id);
  if (!deleted) return res.status(404).json({ error: 'Qeyd tapılmadı.' });
  res.json({ ok: true });
});

app.get('/api/cover/:id', async (req, res) => {
  const { id } = req.params;
  const storage = await getStorage();
  const cover = uuidPattern.test(id) ? await storage.getCover(id) : null;
  if (!cover) return res.status(404).json({ error: 'Üz qabığı tapılmadı.' });
  res.set({
    'Content-Type': cover.mime,
    'Cache-Control': 'public, max-age=31536000, immutable'
  }).send(cover.bytes);
});

async function sendDocumentFile(req, res, entry) {
  const { record, bytes } = entry;
  const download = Object.hasOwn(req.query, 'download');
  const extension = record.filename.split('.').pop().toLowerCase();
  if (!download && req.query.view && !record.isPdf) {
    const response = await previewDocument(record, { size: bytes.length, text: async () => bytes.toString('utf8') }, req.path, extension);
    response.headers.forEach((value, key) => res.set(key, value));
    return res.send(await response.text());
  }
  const imageType = !download && req.query.image ? rasterTypes.get(extension) : undefined;
  const inline = !download && (record.isPdf || imageType);
  const filename = encodeURIComponent(record.filename).replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16));
  res.set({
    'Content-Type': record.isPdf ? 'application/pdf' : imageType || 'application/octet-stream',
    'Content-Disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + filename
  }).send(bytes);
}

app.get('/api/admin/file/:id', auth.requireAuth, async (req, res) => {
  const { id } = req.params;
  const storage = await getStorage();
  const entry = uuidPattern.test(id) ? await storage.get(id) : null;
  if (!entry) return res.status(404).json({ error: 'Fayl tapılmadı.' });
  if (!belongsToInstitution(entry.record, req.authUser)) {
    return res.status(403).json({ error: 'Bu fayla baxmaq icazəniz yoxdur.' });
  }
  return sendDocumentFile(req, res, entry);
});

app.get('/api/file/:id', async (req, res) => {
  const { id } = req.params;
  const storage = await getStorage();
  const entry = uuidPattern.test(id) ? await storage.get(id) : null;
  if (!entry) return res.status(404).json({ error: 'Fayl tapılmadı.' });
  if (entry.record.locked) {
    return res.status(403).json({ error: lockedNotice(entry.record.type) });
  }
  return sendDocumentFile(req, res, entry);
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Səhifə tapılmadı.' }));
app.use(express.static(dist, { index: false, redirect: false }));
app.get(['/', '/admin', '/admin/'], (_req, res) => res.sendFile('index.html', { root: dist }));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status === 413) return res.status(413).json({ error: 'Göndərilən məlumat çox böyükdür.' });
  if (error.status === 400) return res.status(400).json({ error: 'Sorğunu yoxlayın.' });
  console.error(error.code || error.name);
  res.status(500).json({ error: 'Əməliyyat alınmadı. Yenidən cəhd edin.' });
});
app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Kitabxana serveri hazırdır.'));
