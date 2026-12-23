/** Integración opcional con intervals.icu. Nada se envía sin que el usuario pulse un botón. */
import { CapacitorHttp } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { ICU_BASE, basicAuth, bytesToBase64, fitMultipart, icuError, uploadUrl, wellnessRecord } from './core/intervals.ts';
import type { MorningRecord, SessionMeta } from './storage.ts';

const KEY = 'xoss_icu_key';
const SENT = 'xoss_icu_sent';

export const getIcuKey = () => localStorage.getItem(KEY) ?? '';
export const forgetIcuKey = () => localStorage.removeItem(KEY);
export const clearIcuSent = () => localStorage.removeItem(SENT);

function sentMap(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(SENT) ?? '{}') as Record<string, number>; } catch { return {}; }
}
export const wasSent = (id: string) => id in sentMap();
const markSent = (id: string) => localStorage.setItem(SENT, JSON.stringify({ ...sentMap(), [id]: Date.now() }));

async function request(method: string, url: string, apiKey: string, extra: { headers?: Record<string, string>; data?: unknown; dataType?: 'file' } = {}) {
  let status: number;
  try {
    const res = await CapacitorHttp.request({
      method, url, data: extra.data, dataType: extra.dataType,
      headers: { Authorization: basicAuth(apiKey), ...extra.headers },
      connectTimeout: 15000, readTimeout: 60000
    });
    status = res.status;
  } catch {
    throw new Error('Sin conexión con intervals.icu. Revisa tu internet y vuelve a intentar.');
  }
  if (status < 200 || status >= 300) throw new Error(icuError(status));
}

function requireKey(): string {
  const k = getIcuKey();
  if (!k) throw new Error('Primero guarda tu clave de intervals.icu en la pestaña Perfil.');
  return k;
}

/** Comprueba la clave contra intervals.icu y solo la guarda si funciona. */
export async function saveIcuKey(apiKey: string): Promise<void> {
  await request('GET', ICU_BASE, apiKey);
  localStorage.setItem(KEY, apiKey.trim());
}

export async function uploadSessionToIcu(m: SessionMeta, name: string): Promise<void> {
  if (m.isDemo) throw new Error('Las sesiones de demostración no se suben.');
  const key = requireKey();
  const file = await Filesystem.readFile({ path: `sessions/${m.file}`, directory: Directory.Data });
  const fit = Uint8Array.from(atob(file.data as string), (c) => c.charCodeAt(0));
  const boundary = `xosspro${Date.now()}`;
  await request('POST', uploadUrl(name, `xosspro-${m.id}`), key, {
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
    data: bytesToBase64(fitMultipart(m.file, fit, boundary)),
    dataType: 'file' // Capacitor decodifica el base64 y envía los bytes tal cual
  });
  markSent(m.id);
}

export async function uploadMorningToIcu(m: MorningRecord): Promise<void> {
  if (m.isDemo || !m.valid) throw new Error('Solo se envían lecturas reales y válidas.');
  await request('PUT', `${ICU_BASE}/wellness-bulk`, requireKey(), {
    headers: { 'Content-Type': 'application/json' },
    data: [wellnessRecord(m.startMs, m.rmssd, m.meanHr)]
  });
  markSent(`morning-${m.id}`);
}
