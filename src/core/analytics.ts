import type { HrSample, LapMark, RrSample, RscSample } from './recorder.ts';
import { classifyRR } from './hrv.ts';

export interface AthleteProfile {
  hrMax: number; hrRest: number; sex: 'male' | 'female';
  zoneMethod: 'pctMax' | 'karvonen';
  age?: number; weightKg?: number; heightCm?: number; vt1Hr?: number | null; vt2Hr?: number | null;
}
export const DEFAULT_PROFILE: AthleteProfile = { hrMax: 210, hrRest: 55, sex: 'male', zoneMethod: 'pctMax', age: undefined, weightKg: undefined, heightCm: undefined, vt1Hr: null, vt2Hr: null };

export interface ZoneSummary { zone: number; name: string; low: number; high: number; sec: number; pct: number }
export interface ZonesTrimp { zones: ZoneSummary[]; trimpBanister: number; trimpEdwards: number; durSec: number }

export function zoneBounds(p: AthleteProfile): Array<[number, number]> {
  const fr = [[0.5, 0.6], [0.6, 0.7], [0.7, 0.8], [0.8, 0.9], [0.9, 1.01]];
  return fr.map(([a, b]) => p.zoneMethod === 'karvonen'
    ? [p.hrRest + a * (p.hrMax - p.hrRest), p.hrRest + b * (p.hrMax - p.hrRest)]
    : [a * p.hrMax, b * p.hrMax]);
}

/** Zonas Z1–Z5 + TRIMP Banister (ponderación exponencial por sexo) y Edwards (minutos×zona). */
export function computeZonesAndTrimp(hr: HrSample[], profile: AthleteProfile = DEFAULT_PROFILE): ZonesTrimp {
  const bounds = zoneBounds(profile);
  const sec = [0, 0, 0, 0, 0];
  let banister = 0;
  const k = profile.sex === 'female' ? 0.86 : 0.64;
  const b = profile.sex === 'female' ? 1.67 : 1.92;
  for (let i = 0; i < hr.length; i++) {
    const dt = i + 1 < hr.length ? Math.min(10, Math.max(0, (hr[i + 1].t - hr[i].t) / 1000)) : 1;
    const v = hr[i].hr;
    const z = bounds.findIndex(([lo, hi]) => v >= lo && v < hi);
    if (z >= 0) sec[z] += dt;
    const hrr = Math.max(0, Math.min(1, (v - profile.hrRest) / Math.max(1, profile.hrMax - profile.hrRest)));
    banister += (dt / 60) * hrr * k * Math.exp(b * hrr);
  }
  const durSec = sec.reduce((a, x) => a + x, 0);
  return {
    zones: sec.map((s, i) => ({ zone: i + 1, name: `Z${i + 1}`, low: Math.round(bounds[i][0]), high: Math.round(Math.min(bounds[i][1], profile.hrMax)), sec: Math.round(s), pct: durSec ? (100 * s) / durSec : 0 })),
    trimpBanister: banister,
    trimpEdwards: sec.reduce((a, s, i) => a + (s / 60) * (i + 1), 0),
    durSec: Math.round(durSec)
  };
}

export interface HrrResult {
  label: string; t: number; hrAtLap: number;
  drop30: number | null; drop60: number | null; drop120: number | null; tauSec: number | null;
}
/** Recuperación tras cada lap de descanso: caídas a 30/60/120 s y τ del ajuste exponencial. */
export function computeHrr(hr: HrSample[], laps: LapMark[]): HrrResult[] {
  const at = (t: number) => {
    let best: HrSample | null = null;
    for (const s of hr) if (!best || Math.abs(s.t - t) < Math.abs(best.t - t)) best = s;
    return best && Math.abs(best.t - t) <= 5000 ? best.hr : null;
  };
  return laps.filter((l) => l.kind === 'rest').map((lap) => {
    const base = lap.hrAtLap ?? at(lap.t) ?? 0;
    const drop = (s: number) => { const v = at(lap.t + s * 1000); return v === null ? null : base - v; };
    // τ: regresión de ln(FC - FC∞) con FC∞ = mínimo en 180 s
    const win = hr.filter((s) => s.t >= lap.t && s.t <= lap.t + 180000);
    let tauSec: number | null = null;
    if (win.length > 20) {
      const floor = Math.min(...win.map((s) => s.hr));
      const pts = win.filter((s) => s.hr > floor + 2).map((s) => ({ x: (s.t - lap.t) / 1000, y: Math.log(s.hr - floor) }));
      if (pts.length > 10) {
        const mx = pts.reduce((a, p) => a + p.x, 0) / pts.length, my = pts.reduce((a, p) => a + p.y, 0) / pts.length;
        let sxy = 0, sxx = 0;
        for (const p of pts) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; }
        const slope = sxy / (sxx || 1);
        if (slope < -0.001) tauSec = -1 / slope;
      }
    }
    return { label: lap.label, t: lap.t, hrAtLap: base, drop30: drop(30), drop60: drop(60), drop120: drop(120), tauSec };
  });
}

export interface DriftResult { firstHr: number; secondHr: number; driftPct: number; state: 'normal' | 'moderada' | 'elevada' }
/** Deriva cardíaca: FC media segunda mitad vs primera (descartando arranque). */
export function computeCardiacDrift(hr: HrSample[]): DriftResult | null {
  if (hr.length < 120) return null;
  const body = hr.slice(Math.floor(hr.length * 0.1));
  const half = Math.floor(body.length / 2);
  const avg = (a: HrSample[]) => a.reduce((x, s) => x + s.hr, 0) / a.length;
  const firstHr = avg(body.slice(0, half)), secondHr = avg(body.slice(half));
  const driftPct = (100 * (secondHr - firstHr)) / firstHr;
  return { firstHr, secondHr, driftPct, state: driftPct > 8 ? 'elevada' : driftPct > 5 ? 'moderada' : 'normal' };
}

/** On-kinetics: tiempo a 63 % y 90 % del aumento de FC al arrancar. */
export function computeOnKinetics(hr: HrSample[]): { t63: number | null; t90: number | null } {
  if (hr.length < 60) return { t63: null, t90: null };
  const base = hr.slice(0, 10).reduce((a, s) => a + s.hr, 0) / 10;
  const peak = Math.max(...hr.slice(0, 300).map((s) => s.hr));
  const find = (fr: number) => {
    const target = base + fr * (peak - base);
    const hit = hr.find((s) => s.hr >= target);
    return hit ? Math.round((hit.t - hr[0].t) / 1000) : null;
  };
  return { t63: find(0.63), t90: find(0.9) };
}

export interface SessionExportPayload {
  meta: Record<string, unknown>;
  hr: HrSample[]; rr: RrSample[]; laps: LapMark[]; rsc: RscSample[];
}

const iso = (t: number) => new Date(t).toISOString();
/** CSV científico: una fila por muestra FC/RR/lap/RSC con UTC y epoch ms. */
export function toScientificCsv(hr: HrSample[], rr: RrSample[], laps: LapMark[] = [], rsc: RscSample[] = []): string {
  const rows: Array<[number, string]> = [];
  for (const s of hr) rows.push([s.t, `${iso(s.t)},${s.t},hr,${s.hr},,,,,`]);
  for (const s of rr) rows.push([s.t, `${iso(s.t)},${s.t},rr,,${s.ms.toFixed(1)},,,,`]);
  for (const l of laps) rows.push([l.t, `${iso(l.t)},${l.t},lap_${l.kind},${l.hrAtLap ?? ''},,${JSON.stringify(l.label)},,,`]);
  for (const s of rsc) rows.push([s.t, `${iso(s.t)},${s.t},rsc,,,,${s.speedMps.toFixed(2)},${s.cadenceSpm},${s.strideLengthM ?? ''}`]);
  rows.sort((a, b) => a[0] - b[0]);
  return ['timestamp_utc,epoch_ms,type,hr_bpm,rr_ms,label,speed_mps,cadence_spm,stride_m', ...rows.map((r) => r[1])].join('\n') + '\n';
}
/** RR con timestamp y validez SQI, para análisis externo. */
export function toRrTimestampsCsv(rr: RrSample[]): string {
  const { clean } = classifyRR(rr.map((x) => x.ms));
  const cleanSet = new Map<number, number>();
  for (const v of clean) cleanSet.set(v, (cleanSet.get(v) ?? 0) + 1);
  const lines = rr.map((s) => {
    const left = cleanSet.get(s.ms) ?? 0;
    const valid = left > 0;
    if (valid) cleanSet.set(s.ms, left - 1);
    return `${iso(s.t)},${s.t},${s.ms.toFixed(1)},${valid ? 1 : 0}`;
  });
  return ['timestamp_utc,epoch_ms,rr_ms,valid', ...lines].join('\n') + '\n';
}

export interface RunningDynamicsSummary {
  samples: number;
  avgSpeedMps: number | null;
  maxSpeedMps: number | null;
  avgPaceSecKm: number | null;
  avgCadenceSpm: number | null;
  maxCadenceSpm: number | null;
  avgStrideLengthM: number | null;
  distanceM: number | null;
  distanceSource: 'sensor' | 'integrated' | null;
}
/** Resume el servicio BLE Running Speed & Cadence cuando el periférico lo expone. */
export function summarizeRunningDynamics(rsc: RscSample[]): RunningDynamicsSummary {
  const valid = rsc.filter((s) => Number.isFinite(s.speedMps) && s.speedMps >= 0 && s.cadenceSpm >= 0);
  if (!valid.length) return { samples: 0, avgSpeedMps: null, maxSpeedMps: null, avgPaceSecKm: null, avgCadenceSpm: null, maxCadenceSpm: null, avgStrideLengthM: null, distanceM: null, distanceSource: null };
  const avg = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
  const speeds = valid.map((s) => s.speedMps).filter((v) => v > 0);
  const cads = valid.map((s) => s.cadenceSpm).filter((v) => v > 0);
  const strides = valid.map((s) => s.strideLengthM).filter((v): v is number => v != null && v > 0);
  const distanceValues = valid.map((s) => s.totalDistanceM).filter((v): v is number => v != null && Number.isFinite(v));
  let distanceM: number | null = null, distanceSource: 'sensor' | 'integrated' | null = null;
  if (distanceValues.length >= 2) { distanceM = Math.max(...distanceValues) - Math.min(...distanceValues); distanceSource = 'sensor'; }
  else if (valid.length >= 2) {
    let total = 0;
    for (let i = 1; i < valid.length; i++) {
      const dt = Math.max(0, Math.min(10, (valid[i].t - valid[i - 1].t) / 1000));
      total += ((valid[i].speedMps + valid[i - 1].speedMps) / 2) * dt;
    }
    distanceM = total; distanceSource = 'integrated';
  }
  const avgSpeedMps = avg(speeds);
  return {
    samples: valid.length, avgSpeedMps, maxSpeedMps: speeds.length ? Math.max(...speeds) : null,
    avgPaceSecKm: avgSpeedMps && avgSpeedMps > 0 ? 1000 / avgSpeedMps : null,
    avgCadenceSpm: avg(cads), maxCadenceSpm: cads.length ? Math.max(...cads) : null,
    avgStrideLengthM: avg(strides), distanceM, distanceSource
  };
}

/** Relación de cambio FC/velocidad entre mitades; solo orientativa si el ritmo fue estable. */
export function computeHrSpeedDecoupling(hr: HrSample[], rsc: RscSample[]): number | null {
  if (hr.length < 120 || rsc.length < 30) return null;
  const start = Math.max(hr[0].t, rsc[0].t), end = Math.min(hr[hr.length - 1].t, rsc[rsc.length - 1].t);
  if (end - start < 600000) return null;
  const mid = (start + end) / 2;
  const nearestHr = (t: number) => hr.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a);
  const halves = [rsc.filter((s) => s.t >= start && s.t < mid), rsc.filter((s) => s.t >= mid && s.t <= end)];
  const ratios = halves.map((samples) => {
    const pairs = samples.filter((s) => s.speedMps > 0.5).map((s) => ({ speed: s.speedMps, hr: nearestHr(s.t).hr }));
    if (pairs.length < 10) return null;
    const meanSpeed = pairs.reduce((a, x) => a + x.speed, 0) / pairs.length;
    const meanHr = pairs.reduce((a, x) => a + x.hr, 0) / pairs.length;
    return meanHr / meanSpeed;
  });
  if (ratios[0] == null || ratios[1] == null || ratios[0] === 0) return null;
  return 100 * (ratios[1] / ratios[0] - 1);
}


export interface TrainingLoadSummary { trimp7: number; trimp28: number; weeklyAverage28: number; acuteChronicRatio: number | null }
/** Carga interna agregada por ventanas móviles. No es un predictor individual de lesión. */
export function summarizeTrainingLoad(sessions: Array<{ startMs: number; trimpBanister?: number | null }>, now = Date.now()): TrainingLoadSummary {
  const sum = (days: number) => sessions.filter((s) => s.startMs <= now && s.startMs >= now - days * 86400000)
    .reduce((a, s) => a + (Number.isFinite(s.trimpBanister) ? Number(s.trimpBanister) : 0), 0);
  const trimp7 = sum(7), trimp28 = sum(28), weeklyAverage28 = trimp28 / 4;
  return { trimp7, trimp28, weeklyAverage28, acuteChronicRatio: weeklyAverage28 > 0 ? trimp7 / weeklyAverage28 : null };
}
