/** Formato de respaldo e importación (lógica pura, sin almacenamiento). */
import { hrvMetrics } from './hrv.ts';
import type { SessionExportPayload } from './analytics.ts';

export const BACKUP_APP = 'xosspro-backup';

export interface BackupSession { meta: Record<string, unknown>; payload: SessionExportPayload | null; fit: string | null }
export interface BackupMorning { rec: Record<string, unknown>; rr: string }
export interface Backup {
  app: typeof BACKUP_APP; version: 1; createdMs: number;
  sessions: BackupSession[]; morning: BackupMorning[];
  profile?: Record<string, unknown>; icuSent?: Record<string, number>;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isMeta = (m: unknown): m is Record<string, unknown> =>
  isObj(m) && typeof m.id === 'string' && Number.isFinite(m.startMs) && Number.isFinite(m.durSec) && Number.isFinite(m.avgHr);
const isPayload = (p: unknown): p is SessionExportPayload =>
  isObj(p) && isMeta(p.meta) && ['hr', 'rr', 'laps'].every((k) => Array.isArray(p[k]));

/** Acepta un respaldo completo o el .json de una sesión exportado por versiones anteriores. */
export function parseBackupJson(text: string): Backup {
  let o: unknown;
  try { o = JSON.parse(text); } catch { throw new Error('El archivo no es un JSON válido.'); }
  if (isObj(o) && o.app === BACKUP_APP) {
    if (o.version !== 1 || !Array.isArray(o.sessions) || !Array.isArray(o.morning)) throw new Error('Respaldo dañado o de una versión más nueva.');
    const b = o as unknown as Backup;
    return {
      ...b,
      sessions: b.sessions.filter((s) => isObj(s) && isMeta(s.meta) && (isPayload(s.payload) || typeof s.fit === 'string')),
      morning: b.morning.filter((m) => isObj(m) && isObj(m.rec) && typeof m.rec.id === 'string' && Number.isFinite(m.rec.startMs) && typeof m.rr === 'string')
    };
  }
  if (isPayload(o)) {
    return { app: BACKUP_APP, version: 1, createdMs: 0, sessions: [{ meta: o.meta, payload: o, fit: null }], morning: [] };
  }
  throw new Error('No es un respaldo ni una sesión de XOSS Pro.');
}

export const safeName = (name: unknown, fallback: string) =>
  typeof name === 'string' && /^[\w-]+(\.[\w-]+)+$/.test(name) ? name : fallback;

/** Reconstruye una lectura matutina a partir del .txt "RR para Kubios" de versiones anteriores. */
export function morningFromRrText(fileName: string, text: string): BackupMorning | null {
  const d = fileName.match(/xoss_morning_(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)_rr/);
  if (!d) return null;
  const [, y, mo, day, h, mi, s] = d.map(Number);
  const rr = text.split(/\s+/).filter(Boolean).map(Number).filter((x) => Number.isFinite(x) && x > 0);
  const m = hrvMetrics(rr);
  if (!m) return null;
  const startMs = new Date(y, mo - 1, day, h, mi, s).getTime();
  const total = rr.reduce((a, b) => a + b, 0);
  const valid = m.artifactPct <= 5 && m.rmssd > 0;
  return {
    rec: {
      id: String(startMs), file: `xoss_morning_${d[1]}${d[2]}${d[3]}_${d[4]}${d[5]}${d[6]}_rr.txt`,
      startMs, measureSec: Math.round(total / 1000), n: m.n, artifactPct: m.artifactPct,
      meanHr: 60000 / (total / rr.length), rmssd: m.rmssd, lnRmssd: m.rmssd > 0 ? Math.log(m.rmssd) : 0,
      valid, status: 'sin-base', z: null
    },
    rr: text
  };
}
