const COVER_WIDTH = 420;
const COVER_HEIGHT = 594;

const normalizeText = value => String(value ?? '').toLocaleLowerCase('az').normalize('NFD')
  .replace(/\p{M}/gu, '').replace(/ə/g, 'e').replace(/ı/g, 'i').trim();

const genericTitles = /^(?:microsoft word|untitled|document\d*|slide\d*|presentation\d*|adobe|layout\s*\d*|scan\d*|img_\d+)/i;
const genericAuthors = /^(?:user|admin|administrator|hp|dell|asus|lenovo|acer|pc|windows|mac|author)$/i;
const noiseLine = /^(?:issn\b|e-?issn\b|p-?issn\b|udk\b|uot\b|uət\b|doi\b|https?:\/\/|www\.|[\d\s.,/\\\-–—№#]+$)/i;

async function canvasToCoverFile(canvas) {
  const blob = await new Promise(resolve => {
    canvas.toBlob(b => {
      if (b) return resolve(b);
      canvas.toBlob(resolve, 'image/jpeg', 0.88);
    }, 'image/webp', 0.88);
  });
  if (!blob) throw new Error('Üz qabığı şəkli emal edilə bilmədi.');
  return new File([blob], blob.type === 'image/jpeg' ? 'cover.jpg' : 'cover.webp', { type: blob.type });
}

function fitSourceToA4(source, sourceWidth, sourceHeight) {
  const canvas = document.createElement('canvas');
  canvas.width = COVER_WIDTH;
  canvas.height = COVER_HEIGHT;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, COVER_WIDTH, COVER_HEIGHT);
  const scale = Math.max(COVER_WIDTH / sourceWidth, COVER_HEIGHT / sourceHeight);
  const drawW = sourceWidth * scale;
  const drawH = sourceHeight * scale;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, (COVER_WIDTH - drawW) / 2, (COVER_HEIGHT - drawH) / 2, drawW, drawH);
  return canvasToCoverFile(canvas);
}

export async function fitA4Cover(file) {
  const bitmap = await createImageBitmap(file);
  try {
    return await fitSourceToA4(bitmap, bitmap.width, bitmap.height);
  } finally {
    bitmap.close();
  }
}

function groupPageLines(items) {
  const rows = [];
  for (const item of items) {
    const str = String(item.str || '').replace(/\s+/g, ' ').trim();
    if (!str) continue;
    const y = item.transform?.[5] ?? 0;
    const x = item.transform?.[4] ?? 0;
    const fontSize = Math.max(Math.abs(item.transform?.[0] ?? 0), Math.abs(item.transform?.[3] ?? 0), item.height || 0);
    let row = rows.find(r => Math.abs(r.y - y) <= 4);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    row.parts.push({ x, str, fontSize });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(row => {
    row.parts.sort((a, b) => a.x - b.x);
    const text = row.parts.map(p => p.str).join(' ').replace(/\s+/g, ' ').trim();
    const fontSize = Math.max(...row.parts.map(p => p.fontSize));
    return { text, fontSize, y: row.y };
  }).filter(line => line.text);
}

function cleanFilenameTitle(filename) {
  return String(filename || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTitleFromLines(lines) {
  const candidates = lines.filter(line => line.text.length >= 3 && line.text.length <= 180 && !noiseLine.test(line.text));
  if (!candidates.length) return '';
  const maxFont = Math.max(...candidates.map(l => l.fontSize));
  if (maxFont <= 0) return candidates[0].text;
  const bigLines = [];
  for (const line of candidates) {
    if (line.fontSize >= maxFont * 0.82) {
      bigLines.push(line.text);
      if (bigLines.length >= 3) break;
    } else if (bigLines.length) {
      break;
    }
  }
  return bigLines.join(' ').replace(/\s+/g, ' ').trim().slice(0, 220);
}

function matchLabeled(text, pattern) {
  const m = text.match(pattern);
  return m?.[1]?.replace(/\s+/g, ' ').trim() || '';
}

export function extractMetadataFromText({ pages = [], info = {}, filename = '', institutions = [] }) {
  const allLines = pages.flatMap(p => p.lines || []);
  const rawText = pages.map(p => (p.lines || []).map(l => l.text).join('\n')).join('\n');
  const flatText = rawText.replace(/\s+/g, ' ');

  const issnMatch = flatText.match(/(?:e-?\s*issn|p-?\s*issn|issn)\s*[:№#-]?\s*(\d{4})\s*[-–—\s]?\s*(\d{3}[\dxX])/i);
  const issn = issnMatch ? `${issnMatch[1]}-${issnMatch[2].toUpperCase()}` : '';

  const labeledYear = matchLabeled(rawText, /(?:nəşr\s+ili|çap\s+ili|buraxılış\s+ili|\bil|\byear|\bгод)\s*[:\-–]\s*((?:19\d{2}|20[0-3]\d))\b/i);
  const contextYear = matchLabeled(rawText, /(?:bakı|baku|ganja|gəncə|sumqayıt|©|\(c\)|nəşriyyat)\s*[,–—-]?\s*((?:19\d{2}|20[0-3]\d))\b/i);
  const page1Year = pages[0]?.lines?.map(l => l.text).join(' ').match(/\b(20[0-3]\d|199\d)\b/)?.[1] || '';
  const anyYear = flatText.match(/\b(20[0-3]\d|199\d)\b/)?.[1] || '';
  const infoYear = String(info?.CreationDate || '').match(/D:(19\d{2}|20[0-3]\d)/)?.[1] || '';
  const fileYear = String(filename || '').match(/\b(19\d{2}|20[0-3]\d)\b/)?.[1] || '';
  const year = labeledYear || contextYear || page1Year || anyYear || fileYear || infoYear;

  const issueFromText = matchLabeled(
    flatText,
    /(?:jurnalın\s+nömrəsi|buraxılış|nömrə|sayı|\bsay\b|issue|vol\.?|\bno\.?|№)\s*[:.#-]?\s*([0-9]{1,4}(?:\s*[(\/-]\s*[0-9]{1,4}\s*\)?)?)/i
  );
  const issueFromFile = matchLabeled(
    filename,
    /(?:\b(?:no|say|sayı|buraxilis|buraxılış|vol|issue)\s*[:.#-]*\s*|№\s*)([0-9]{1,4}(?:\s*[-/()]\s*[0-9]{1,4}\)?)?)/i
  );
  const thesisNumber = issueFromText || issueFromFile;

  const infoTitle = typeof info?.Title === 'string' && !genericTitles.test(info.Title.trim()) && !/\.pdf$/i.test(info.Title.trim())
    ? info.Title.trim()
    : '';
  const pageTitle = extractTitleFromLines(pages[0]?.lines || []) || extractTitleFromLines(pages[1]?.lines || []);
  const title = (pageTitle.length >= 4 ? pageTitle : '') || infoTitle || cleanFilenameTitle(filename);

  const rawAuthor = matchLabeled(rawText, /^(?:müəllif(?:lər)?|tərtib\s+edən|authors?|автор)\s*[:\-–]\s*(.+)$/im);
  const infoAuthor = typeof info?.Author === 'string' && !genericAuthors.test(info.Author.trim()) ? info.Author.trim() : '';
  const author = (rawAuthor || infoAuthor).slice(0, 200);

  const advisor = matchLabeled(rawText, /^(?:elmi\s+rəhbər|rəhbər|advisor|supervisor|научный\s+руководитель)\s*[:\-–]\s*(.+)$/im).slice(0, 200);
  const rawTopic = matchLabeled(rawText, /^(?:mövzu|sahə|bölmə|topic|subject|рубрика)\s*[:\-–]\s*(.+)$/im);
  const topic = (rawTopic || (typeof info?.Subject === 'string' ? info.Subject.trim() : '')).slice(0, 200);

  const rawKeywords = matchLabeled(rawText, /^(?:açar\s+sözlər|key\s*words|keywords|ключевые\s+слова)\s*[:\-–]\s*(.+)$/im);
  const keywords = (rawKeywords || (typeof info?.Keywords === 'string' ? info.Keywords.trim() : '')).slice(0, 300);

  const summaryMatch = rawText.match(/(?:xülasə|annotasiya|abstract|summary|аннотация)\s*[:\-–]?\s*\n?([\s\S]{15,750}?)(?=\n\s*(?:açar\s+sözlər|keywords|key\s*words|giriş|introduction|mənbə|əlaqə|$))/i);
  const summary = summaryMatch?.[1]?.replace(/\s+/g, ' ').trim() || '';

  let institution = '';
  let institutionId = '';
  const normFull = normalizeText(flatText);
  const sortedInsts = [...institutions].sort((a, b) => b.name.length - a.name.length);
  const matchedInst = sortedInsts.find(inst => inst.name.length >= 3 && normFull.includes(normalizeText(inst.name)));
  if (matchedInst) {
    institution = matchedInst.name;
    institutionId = matchedInst.id;
  } else {
    const instLine = allLines.find(l =>
      l.text.length >= 6 &&
      l.text.length <= 140 &&
      /(?:nazirlik|nazirliyi|universitet|institut|institutu|akademiya|mərkəz|agentli|komitə|cəmiyyət|university|institute|academy|ministry|center)/i.test(l.text)
    );
    if (instLine) institution = instLine.text;
  }

  return { title, author, advisor, topic, institution, institutionId, year, issn, keywords, summary, thesisNumber };
}

export async function inspectDocumentFile(file, { needCover = false, institutions = [] } = {}) {
  if (!file) return { cover: null, metadata: {} };
  if (file.type.startsWith('image/')) {
    const cover = needCover ? await fitA4Cover(file) : null;
    return {
      cover,
      metadata: extractMetadataFromText({ filename: file.name, institutions })
    };
  }

  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) {
    return {
      cover: null,
      metadata: extractMetadataFromText({ filename: file.name, institutions })
    };
  }

  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdf = await loadingTask.promise;
  try {
    let info = {};
    try {
      const meta = await pdf.getMetadata();
      info = meta?.info || {};
    } catch {}

    const pageCount = Math.min(pdf.numPages || 1, 3);
    const pages = [];
    let page1 = null;
    for (let num = 1; num <= pageCount; num++) {
      const page = await pdf.getPage(num);
      if (num === 1) page1 = page;
      try {
        const tc = await page.getTextContent();
        pages.push({ lines: groupPageLines(tc.items || []) });
      } catch {
        pages.push({ lines: [] });
      }
    }

    let cover = null;
    if (needCover && page1) {
      const baseViewport = page1.getViewport({ scale: 1 });
      const renderScale = Math.max(COVER_WIDTH / baseViewport.width, COVER_HEIGHT / baseViewport.height) * 1.5;
      const viewport = page1.getViewport({ scale: renderScale });
      const renderCanvas = document.createElement('canvas');
      renderCanvas.width = Math.max(1, Math.round(viewport.width));
      renderCanvas.height = Math.max(1, Math.round(viewport.height));
      const renderCtx = renderCanvas.getContext('2d');
      renderCtx.fillStyle = '#ffffff';
      renderCtx.fillRect(0, 0, renderCanvas.width, renderCanvas.height);
      await page1.render({ canvas: renderCanvas, viewport }).promise;
      cover = await fitSourceToA4(renderCanvas, renderCanvas.width, renderCanvas.height);
    }

    return {
      cover,
      metadata: extractMetadataFromText({ pages, info, filename: file.name, institutions })
    };
  } finally {
    await pdf.cleanup?.();
    await loadingTask.destroy?.();
  }
}

export async function extractAutoCover(file) {
  const { cover } = await inspectDocumentFile(file, { needCover: true });
  return cover;
}
