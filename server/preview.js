export const rasterTypes = new Map([
  ['png', 'image/png'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['gif', 'image/gif'], ['webp', 'image/webp']
]);
const textExtensions = new Set(['txt', 'csv', 'tsv', 'md', 'json', 'xml', 'log']);
const viewLimit = 256 * 1024;
export const escapeHtml = value => String(value).replace(/[&<>"']/g, character =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[character]);

export async function previewDocument(record, object, path, extension) {
  const title = escapeHtml(record.title);
  let content = '<p>Bu fayl formatı üçün brauzerdaxili önizləmə mövcud deyil. Faylı yükləyib aça bilərsiniz.</p>';
  if (rasterTypes.has(extension)) {
    content = '<img src="' + path + '?image=1" alt="' + title + '">';
  } else if (textExtensions.has(extension) && object.size <= viewLimit) {
    content = '<pre>' + escapeHtml(await object.text()) + '</pre>';
  } else if (textExtensions.has(extension)) {
    content = '<p>Fayl brauzerdaxili önizləmə üçün çox böyükdür.</p>';
  }
  return new Response(`<!doctype html><html lang="az"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{background:#f8f6ef;color:#222b22;font:16px system-ui,sans-serif;margin:0}main{max-width:68rem;margin:auto;padding:1.5rem}h1{font:normal 2rem Georgia,serif;overflow-wrap:anywhere}a{display:inline-block;background:#2f4b37;color:white;text-decoration:none;padding:.65rem 1rem;border-radius:.5rem}img{max-width:100%;height:auto;display:block;margin-top:1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:1rem;background:white;border:1px solid #dfdfd2}</style>
<main><h1>${title}</h1><a href="${path}?download=1">Yüklə</a>${content}</main></html>`, {
    headers:{
      'Content-Type':'text/html; charset=utf-8',
      'Cache-Control':'private, no-store',
      'Content-Security-Policy':"default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'"
    }
  });
}

