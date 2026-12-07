const COVER_WIDTH = 420;
const COVER_HEIGHT = 594;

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

export async function extractAutoCover(file) {
  if (!file) return null;
  if (file.type.startsWith('image/')) {
    return fitA4Cover(file);
  }
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  if (!isPdf) return null;

  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')
  ]);
  pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data: bytes });
  const pdf = await loadingTask.promise;
  try {
    const page = await pdf.getPage(1);
    const baseViewport = page.getViewport({ scale: 1 });
    const renderScale = Math.max(COVER_WIDTH / baseViewport.width, COVER_HEIGHT / baseViewport.height) * 1.5;
    const viewport = page.getViewport({ scale: renderScale });
    const renderCanvas = document.createElement('canvas');
    renderCanvas.width = Math.max(1, Math.round(viewport.width));
    renderCanvas.height = Math.max(1, Math.round(viewport.height));
    const renderCtx = renderCanvas.getContext('2d');
    renderCtx.fillStyle = '#ffffff';
    renderCtx.fillRect(0, 0, renderCanvas.width, renderCanvas.height);
    await page.render({ canvas: renderCanvas, viewport }).promise;
    return await fitSourceToA4(renderCanvas, renderCanvas.width, renderCanvas.height);
  } finally {
    await pdf.cleanup?.();
    await loadingTask.destroy?.();
  }
}
