// How the booth page and the phone page talk to the postcard server function. The token belongs to one card.
export const PHOTO = { w: 1240, h: 850 };       // the picture on the card
export const cardApi = (api, token) => async (op, body, type = 'application/json') => {
  const r = await fetch(api, { method: 'POST', headers: { 'content-type': type, 'x-card-token': token, 'x-card-op': op },
    body: body instanceof Blob ? body : JSON.stringify(body ?? {}), signal: AbortSignal.timeout(60000) });
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  throw Object.assign(new Error(data.error || 'server_error'), { code: data.error || 'server_error', data });
};
const BY_NAME = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', '3gp': 'video/3gpp', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg' };
export const clipType = (file) => (file.type || BY_NAME[(file.name || '').split('.').pop().toLowerCase()] || '').split(';')[0].toLowerCase();
export async function uploadClip(call, file) {   // straight to storage, then the server checks what arrived
  const type = clipType(file), { url, name } = await call('clip-start', { type, size: file.size });
  const r = await fetch(url, { method: 'PUT', headers: { 'content-type': type }, body: file, signal: AbortSignal.timeout(180000) });
  if (!r.ok) throw Object.assign(new Error('upload'), { code: r.status === 413 ? 'too_large' : 'upload' });
  return call('clip-done', { name });
}
export const jpeg = (canvas, q = .92) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('picture'))), 'image/jpeg', q));
