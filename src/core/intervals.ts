/** Peticiones a intervals.icu: lógica pura (sin red ni almacenamiento) para poder probarla en Node. */
export const ICU_BASE = 'https://intervals.icu/api/v1/athlete/0'; // 0 = el atleta dueño de la clave

export const basicAuth = (apiKey: string) => 'Basic ' + btoa(`API_KEY:${apiKey.trim()}`);

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Cuerpo multipart/form-data con un solo campo `file`. */
export function fitMultipart(fileName: string, fit: Uint8Array, boundary: string): Uint8Array {
  const enc = new TextEncoder();
  const safe = fileName.replace(/["\r\n]/g, '_');
  const head = enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safe}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--\r\n`);
  const out = new Uint8Array(head.length + fit.length + tail.length);
  out.set(head, 0); out.set(fit, head.length); out.set(tail, head.length + fit.length);
  return out;
}

export function uploadUrl(name: string, externalId: string): string {
  return `${ICU_BASE}/activities?name=${encodeURIComponent(name)}&external_id=${encodeURIComponent(externalId)}`;
}

/** Fecha local AAAA-MM-DD, que es el id del registro de bienestar. */
export function localDate(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function wellnessRecord(startMs: number, rmssd: number, restingHr: number) {
  return { id: localDate(startMs), hrv: Math.round(rmssd * 10) / 10, restingHR: Math.round(restingHr) };
}

export function icuError(status: number): string {
  if (status === 401 || status === 403) return 'intervals.icu rechazó la clave. Cópiala de nuevo desde Settings en intervals.icu.';
  if (status === 429) return 'intervals.icu pide esperar. Inténtalo en unos minutos.';
  if (status >= 500) return `intervals.icu no está disponible (${status}). Inténtalo más tarde.`;
  return `intervals.icu no aceptó el envío (error ${status}).`;
}
