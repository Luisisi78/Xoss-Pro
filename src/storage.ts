import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { recorderToFit, type Sport } from './core/fit.ts';
import { Recorder, summarize, type RecorderData } from './core/recorder.ts';
import type { MorningResult, ReadinessStatus } from './core/morning.ts';

export interface SessionMeta {
  id: string;
  file: string;
  sport: Sport;
  startMs: number;
  durSec: number;
  avgHr: number;
  maxHr: number;
  rrCount: number;
  rmssd: number | null;
}

const INDEX_KEY = 'xoss_sessions';
const SNAP_KEY = 'xoss_snapshot';

function b64(bytes: Uint8Array): string {
  let s = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode(...bytes.subarray(i, i + CH));
  return btoa(s);
}

export function listSessions(): SessionMeta[] {
  try { return JSON.parse(localStorage.getItem(INDEX_KEY) ?? '[]') as SessionMeta[]; } catch { return []; }
}
function writeIndex(a: SessionMeta[]) { localStorage.setItem(INDEX_KEY, JSON.stringify(a)); }

const pad = (n: number) => String(n).padStart(2, '0');
function stamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export async function saveSession(rec: Recorder, sport: Sport): Promise<SessionMeta> {
  const s = summarize(rec);
  const fit = recorderToFit(rec, { sport });
  const file = `xoss_${stamp(s.startMs)}.fit`;
  await Filesystem.writeFile({ path: `sessions/${file}`, data: b64(fit), directory: Directory.Data, recursive: true });
  const meta: SessionMeta = {
    id: String(s.startMs), file, sport, startMs: s.startMs, durSec: s.durSec, avgHr: s.avgHr, maxHr: s.maxHr,
    rrCount: s.rrCount, rmssd: s.hrv ? s.hrv.rmssd : null
  };
  writeIndex([meta, ...listSessions()]);
  clearSnapshot();
  return meta;
}

export async function shareSession(m: SessionMeta): Promise<void> {
  const r = await Filesystem.readFile({ path: `sessions/${m.file}`, directory: Directory.Data });
  const out = await Filesystem.writeFile({ path: m.file, data: r.data as string, directory: Directory.Cache });
  await Share.share({ title: m.file, files: [out.uri] });
}

export async function deleteSession(m: SessionMeta): Promise<void> {
  try { await Filesystem.deleteFile({ path: `sessions/${m.file}`, directory: Directory.Data }); } catch { /* ya no existe */ }
  writeIndex(listSessions().filter((x) => x.id !== m.id));
}

export function saveSnapshot(rec: Recorder) { try { localStorage.setItem(SNAP_KEY, JSON.stringify(rec)); } catch { /* cuota */ } }
export function loadSnapshot(): Recorder | null {
  try {
    const raw = localStorage.getItem(SNAP_KEY);
    return raw ? Recorder.from(JSON.parse(raw) as RecorderData) : null;
  } catch { return null; }
}
export function clearSnapshot() { localStorage.removeItem(SNAP_KEY); }

/* ---------- Lecturas matutinas de HRV ---------- */
export interface MorningRecord {
  id: string;
  file: string;
  startMs: number;
  measureSec: number;
  n: number;
  artifactPct: number;
  meanHr: number;
  rmssd: number;
  lnRmssd: number;
  valid: boolean;
  reason?: string;
  status: ReadinessStatus;
  z: number | null;
}
const MORNING_KEY = 'xoss_morning';

/** Más reciente primero. */
export function listMorning(): MorningRecord[] {
  try { return JSON.parse(localStorage.getItem(MORNING_KEY) ?? '[]') as MorningRecord[]; } catch { return []; }
}
/** ln(RMSSD) de lecturas válidas, en orden cronológico (para la línea base). */
export function validLn(): number[] {
  return listMorning().filter((m) => m.valid).map((m) => m.lnRmssd).reverse();
}

export async function saveMorning(r: MorningResult, status: ReadinessStatus, z: number | null): Promise<MorningRecord> {
  const file = `xoss_morning_${stamp(r.startMs)}_rr.txt`;
  await Filesystem.writeFile({
    path: `morning/${file}`, data: r.rrMs.map((x) => x.toFixed(1)).join('\n') + '\n',
    directory: Directory.Data, recursive: true, encoding: Encoding.UTF8
  });
  const rec: MorningRecord = {
    id: String(r.startMs), file, startMs: r.startMs, measureSec: r.measureSec, n: r.n, artifactPct: r.artifactPct,
    meanHr: r.meanHr, rmssd: r.rmssd, lnRmssd: r.lnRmssd, valid: r.valid, reason: r.reason, status, z
  };
  localStorage.setItem(MORNING_KEY, JSON.stringify([rec, ...listMorning()]));
  return rec;
}

/** RR en texto plano (un valor en ms por línea): formato que acepta Kubios HRV. */
export async function shareMorningRr(m: MorningRecord): Promise<void> {
  const r = await Filesystem.readFile({ path: `morning/${m.file}`, directory: Directory.Data, encoding: Encoding.UTF8 });
  const out = await Filesystem.writeFile({ path: m.file, data: r.data as string, directory: Directory.Cache, encoding: Encoding.UTF8 });
  await Share.share({ title: m.file, files: [out.uri] });
}

export async function deleteMorning(m: MorningRecord): Promise<void> {
  try { await Filesystem.deleteFile({ path: `morning/${m.file}`, directory: Directory.Data }); } catch { /* ya no existe */ }
  localStorage.setItem(MORNING_KEY, JSON.stringify(listMorning().filter((x) => x.id !== m.id)));
}
