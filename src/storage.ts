import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { recorderToFit, type Sport } from './core/fit.ts';
import { Recorder, summarize, type RecorderData } from './core/recorder.ts';
import { DEFAULT_PROFILE, toRrTimestampsCsv, toScientificCsv, type AthleteProfile, type SessionExportPayload } from './core/analytics.ts';
import { computeCardiacDrift, computeHrr, computeOnKinetics } from './core/analytics.ts';
import { fullHrv } from './core/hrv.ts';
import type { MorningResult, ReadinessStatus } from './core/morning.ts';

export interface SessionMeta {
  id: string;
  file: string;
  sport: Sport;
  startMs: number;
  durSec: number;
  avgHr: number;
  maxHr: number;
  minHr?: number;
  rrCount: number;
  rmssd: number | null;
  energyKj?: number | null;
  energySource?: 'sensor' | 'estimated' | null;
  trimpBanister?: number;
  trimpEdwards?: number;
  dfaAlpha1?: number | null;
  edrRpm?: number | null;
  sd1?: number | null;
  sd2?: number | null;
  baevskySi?: number | null;
  sampEn?: number | null;
  driftPct?: number | null;
  avgCadenceSpm?: number | null;
  lapsCount?: number;
  contactLossCount?: number;
  hrr60?: number | null;
  hrr120?: number | null;
  tauSec?: number | null;
  onKinetics63?: number | null;
  deviceName?: string;
  deviceFirmware?: string;
  isDemo?: boolean;
}

const INDEX_KEY = 'xoss_sessions';
const SNAP_KEY = 'xoss_snapshot';
const PROFILE_KEY = 'xoss_profile';
const THEME_KEY = 'xoss_theme';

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

export async function saveSession(rec: Recorder, sport: Sport, extra: { deviceName?: string; deviceFirmware?: string; isDemo?: boolean } = {}): Promise<SessionMeta> {
  const s = summarize(rec, loadProfile());
  const fit = recorderToFit(rec, { sport });
  const file = `xoss_${stamp(s.startMs)}.fit`;
  await Filesystem.writeFile({ path: `sessions/${file}`, data: b64(fit), directory: Directory.Data, recursive: true });
  const full = fullHrv(rec.rr.map((x) => x.ms), rec.contactLoss);
  const drift = computeCardiacDrift(rec.hr);
  const hrr = computeHrr(rec.hr, rec.laps)[0];
  const onk = computeOnKinetics(rec.hr);
  const meta: SessionMeta = {
    id: String(s.startMs), file, sport, startMs: s.startMs, durSec: s.durSec, avgHr: s.avgHr, maxHr: s.maxHr,
    minHr: s.minHr, rrCount: s.rrCount, rmssd: s.hrv ? s.hrv.rmssd : null,
    energyKj: s.energyKj, energySource: rec.energySource, trimpBanister: s.trimpBanister, trimpEdwards: s.trimpEdwards,
    dfaAlpha1: full?.dfa?.valid ? full.dfa.alpha1 : null,
    edrRpm: full?.freq ? full.freq.edrRpm : null,
    sd1: full?.poincare?.sd1 ?? null, sd2: full?.poincare?.sd2 ?? null,
    baevskySi: full?.baevskySi ?? null, sampEn: full?.sampEn ?? null,
    driftPct: drift?.driftPct ?? null, avgCadenceSpm: s.avgCadenceSpm,
    lapsCount: s.lapsCount, contactLossCount: s.contactLoss,
    hrr60: hrr?.drop60 ?? null, hrr120: hrr?.drop120 ?? null, tauSec: hrr?.tauSec ?? null,
    onKinetics63: onk.t63, deviceName: extra.deviceName, deviceFirmware: extra.deviceFirmware, isDemo: extra.isDemo
  };
  try {
    const payload: SessionExportPayload = { meta: { ...meta }, hr: rec.hr, rr: rec.rr, laps: rec.laps, rsc: rec.rsc };
    await Filesystem.writeFile({ path: `sessions/${file}.json`, data: JSON.stringify(payload), directory: Directory.Data, recursive: true, encoding: Encoding.UTF8 });
  } catch { /* payload opcional */ }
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
  isDemo?: boolean;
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

export async function saveMorning(r: MorningResult, status: ReadinessStatus, z: number | null, isDemo = false): Promise<MorningRecord> {
  const file = `xoss_morning_${stamp(r.startMs)}_rr.txt`;
  await Filesystem.writeFile({
    path: `morning/${file}`, data: r.rrMs.map((x) => x.toFixed(1)).join('\n') + '\n',
    directory: Directory.Data, recursive: true, encoding: Encoding.UTF8
  });
  const rec: MorningRecord = {
    id: String(r.startMs), file, startMs: r.startMs, measureSec: r.measureSec, n: r.n, artifactPct: r.artifactPct,
    meanHr: r.meanHr, rmssd: r.rmssd, lnRmssd: r.lnRmssd, valid: r.valid, reason: r.reason, status, z, isDemo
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


/* ---------- Perfil, tema y exportaciones ---------- */
function normalizeProfile(raw: Partial<AthleteProfile>): AthleteProfile {
  const merged = { ...DEFAULT_PROFILE, ...raw };
  // Repair legacy/corrupt values (e.g. hrMax=1 or hrRest=5) so they cannot
  // silently collapse every training zone or make the profile unusable.
  const hrMax = Number.isFinite(merged.hrMax) && merged.hrMax >= 100 && merged.hrMax <= 240 ? merged.hrMax : DEFAULT_PROFILE.hrMax;
  const hrRest = Number.isFinite(merged.hrRest) && merged.hrRest >= 25 && merged.hrRest < hrMax ? merged.hrRest : DEFAULT_PROFILE.hrRest;
  return {
    ...merged, hrMax, hrRest,
    sex: merged.sex === 'female' ? 'female' : 'male',
    zoneMethod: merged.zoneMethod === 'karvonen' ? 'karvonen' : 'pctMax',
    age: Number.isFinite(merged.age) && (merged.age ?? 0) >= 10 && (merged.age ?? 0) <= 100 ? merged.age : undefined,
    weightKg: Number.isFinite(merged.weightKg) && (merged.weightKg ?? 0) >= 25 && (merged.weightKg ?? 0) <= 250 ? merged.weightKg : undefined,
    heightCm: Number.isFinite(merged.heightCm) && (merged.heightCm ?? 0) >= 100 && (merged.heightCm ?? 0) <= 230 ? merged.heightCm : undefined,
    vt1Hr: Number.isFinite(merged.vt1Hr) && (merged.vt1Hr ?? 0) >= 80 && (merged.vt1Hr ?? 0) <= hrMax ? merged.vt1Hr : null,
    vt2Hr: Number.isFinite(merged.vt2Hr) && (merged.vt2Hr ?? 0) >= 80 && (merged.vt2Hr ?? 0) <= hrMax ? merged.vt2Hr : null
  };
}
export function loadProfile(): AthleteProfile {
  try { return normalizeProfile(JSON.parse(localStorage.getItem(PROFILE_KEY) ?? '{}') as Partial<AthleteProfile>); }
  catch { return { ...DEFAULT_PROFILE }; }
}
export function saveProfile(p: AthleteProfile) { localStorage.setItem(PROFILE_KEY, JSON.stringify(normalizeProfile(p))); }
export function loadTheme(): 'dark' | 'light' { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; }
export function saveTheme(t: 'dark' | 'light') { localStorage.setItem(THEME_KEY, t); }

export async function loadSessionPayload(m: SessionMeta): Promise<SessionExportPayload | null> {
  try {
    const r = await Filesystem.readFile({ path: `sessions/${m.file}.json`, directory: Directory.Data, encoding: Encoding.UTF8 });
    return JSON.parse(r.data as string) as SessionExportPayload;
  } catch { return null; }
}

async function shareText(name: string, text: string): Promise<void> {
  try {
    const out = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: name, files: [out.uri] });
  } catch {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  }
}
export async function shareSessionExport(m: SessionMeta, kind: 'fit' | 'csv' | 'rr' | 'kubios' | 'json'): Promise<void> {
  if (kind === 'fit') return shareSession(m);
  const payload = await loadSessionPayload(m);
  if (!payload) throw new Error('Sin datos crudos guardados para esta sesión');
  const base = m.file.replace(/\.fit$/, '');
  if (kind === 'csv') return shareText(`${base}.csv`, toScientificCsv(payload.hr, payload.rr, payload.laps, payload.rsc));
  if (kind === 'rr') return shareText(`${base}_rr.csv`, toRrTimestampsCsv(payload.rr));
  if (kind === 'kubios') return shareText(`${base}_rr.txt`, payload.rr.map((x) => x.ms.toFixed(1)).join('\n') + '\n');
  return shareText(`${base}.json`, JSON.stringify(payload, null, 2));
}

export function clearAllData() {
  for (const k of [INDEX_KEY, SNAP_KEY, MORNING_KEY]) localStorage.removeItem(k);
}
