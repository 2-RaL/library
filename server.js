import express from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fields, kinds } from './shared/catalog.js';
import { openStorage } from './server/storage.js';
import { configureAuth } from './server/auth.js';
import { previewDocument, rasterTypes } from './server/preview.js';

const envPath = fileURLToPath(new URL('./.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);
else if (existsSync('.env')) process.loadEnvFile('.env');

const app = express();
const maxFile = 20 * 1024 * 1024;
const dist = fileURLToPath(new URL('./dist/', import.meta.url));
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.use('/api', (_, res, next) => {
  res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  next();
});
const auth = configureAuth(app, process.env);
let storagePromise = null;
function getStorage() {
  storagePromise ??= openStorage(process.env).catch(error => {
    storagePromise = null;
    throw error;
  });
  return storagePromise;
}
getStorage().catch(error => console.error('Storage init error:', error.code || error.message));

app.get('/api/health', (_req, res) => res.json({ok:true}));
app.get('/api/documents', async (_req, res) => {
  const storage = await getStorage();
  res.json({records:await storage.list()});
});

app.post('/api/admin/documents', auth.sameOrigin, auth.requireAdmin,
  express.raw({type:'multipart/form-data', limit:maxFile + 65536}),
  async (req, res) => {
    let data;
    try {
      if (!Buffer.isBuffer(req.body)) throw new Error();
      const request = new Request('http://localhost', {
        method:'POST', headers:{'Content-Type':req.get('Content-Type')}, body:req.body
      });
      data = await request.formData();
    } catch { return res.status(400).json({error:'Yükləmə formasını yoxlayın.'}); }
    const file = data.get('file');
    const type = data.get('type');
    if (!(file instanceof File) || !file.size || !kinds.includes(type)) return res.status(400).json({error:'Sənəd növünü seçin və fayl əlavə edin.'});
    if (file.size > maxFile) return res.status(413).json({error:'Fayl 20 MB-dan böyükdür.'});
    const record = {id:randomUUID(),type,created:new Date().toISOString()};
    for (const key of Object.keys(fields)) {
      const value = data.get(key);
      record[key] = typeof value === 'string' ? value.trim() : '';
      if (record[key].length > (key === 'summary' ? 4000 : 500)) return res.status(400).json({error:'Sənəd məlumatları çox uzundur.'});
    }
    if (!record.title) return res.status(400).json({error:'Sənədin adını daxil edin.'});
    const bytes = Buffer.from(await file.arrayBuffer());
    record.filename = [...file.name].slice(0,160).join('').toWellFormed();
    record.isPdf = bytes.subarray(0,5).equals(Buffer.from('%PDF-'));
    const storage = await getStorage();
    await storage.add(record, bytes);
    res.status(201).json(record);
  }
);
app.get('/api/file/:id', async (req, res) => {
  const {id} = req.params;
  const storage = await getStorage();
  const entry = /^[a-f0-9-]{36}$/u.test(id) ? await storage.get(id) : null;
  if (!entry) return res.status(404).json({error:'Fayl tapılmadı.'});
  const {record, bytes} = entry;
  const download = Object.hasOwn(req.query, 'download');
  const extension = record.filename.split('.').pop().toLowerCase();
  if (!download && req.query.view && !record.isPdf) {
    const response = await previewDocument(record, {size:bytes.length,text:async () => bytes.toString('utf8')}, req.path, extension);
    response.headers.forEach((value, key) => res.set(key, value));
    return res.send(await response.text());
  }
  const imageType = !download && req.query.image ? rasterTypes.get(extension) : undefined;
  const inline = !download && (record.isPdf || imageType);
  const filename = encodeURIComponent(record.filename).replace(/['()*]/g, character => '%' + character.charCodeAt(0).toString(16));
  res.set({
    'Content-Type':record.isPdf ? 'application/pdf' : imageType || 'application/octet-stream',
    'Content-Disposition':(inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + filename
  }).send(bytes);
});
app.use('/api', (_req, res) => res.status(404).json({error:'Səhifə tapılmadı.'}));
app.use(express.static(dist, {index:false,redirect:false}));
app.get(['/', '/admin', '/admin/'], (_req, res) => res.sendFile('index.html', {root:dist}));
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(error);
  if (error.status === 413) return res.status(413).json({error:'Göndərilən məlumat çox böyükdür.'});
  if (error.status === 400) return res.status(400).json({error:'Sorğunu yoxlayın.'});
  console.error(error.code || error.name);
  res.status(500).json({error:'Əməliyyat alınmadı. Yenidən cəhd edin.'});
});
app.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => console.log('Kitabxana serveri hazırdır.'));
