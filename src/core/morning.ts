import { hrvMetrics } from './hrv.ts';
import type { HrSample, RrSample } from './recorder.ts';

export interface MorningResult {
  startMs: number;
  stabilizeSec: number;
  measureSec: number;
  n: number;
  coverage: number;
  artifactPct: number;
  meanHr: number;
  rmssd: number;
  lnRmssd: number;
  sdnn: number;
  valid: boolean;
  reason?: string;
  /** RR crudos (ms) de la ventana de medición, para exportar a Kubios */
  rrMs: number[];
}

/**
 * Lectura matutina estándar: se descartan los primeros `stabilizeSec` (la FC aún se está asentando)
 * y se analiza la ventana siguiente de `measureSec`. Válida si hay cobertura de señal y pocos artefactos.
 */
export function analyzeMorning(rec: { hr: HrSample[]; rr: RrSample[] }, startMs: number, stabilizeSec: number, measureSec: number): MorningResult {
  const a = startMs + stabilizeSec * 1000;
  const b = a + measureSec * 1000;
  const rrMs = rec.rr.filter((x) => x.t >= a && x.t < b).map((x) => x.ms);
  const hrs = rec.hr.filter((x) => x.t >= a && x.t < b).map((x) => x.hr);
  const coverage = rrMs.reduce((p, c) => p + c, 0) / 1000 / measureSec;
  const m = hrvMetrics(rrMs);
  const meanHr = hrs.length ? hrs.reduce((p, c) => p + c, 0) / hrs.length : 0;
  let reason: string | undefined;
  if (!m) reason = 'Sin datos RR suficientes';
  else if (coverage < 0.85) reason = `Señal incompleta (${Math.round(coverage * 100)} % de cobertura)`;
  else if (m.artifactPct > 5) reason = `Demasiados artefactos (${m.artifactPct.toFixed(1)} %)`;
  const rmssd = m ? m.rmssd : 0;
  return {
    startMs, stabilizeSec, measureSec, n: m ? m.n : 0, coverage,
    artifactPct: m ? m.artifactPct : 100, meanHr, rmssd, lnRmssd: rmssd > 0 ? Math.log(rmssd) : 0,
    sdnn: m ? m.sdnn : 0, valid: reason === undefined, reason, rrMs
  };
}

export type ReadinessStatus = 'sin-base' | 'normal' | 'baja' | 'alta';
export interface Readiness {
  status: ReadinessStatus;
  z: number | null;
  z7: number | null;
  baseMean: number | null;
  baseSd: number | null;
  nBase: number;
  swcLow: number | null;
  swcHigh: number | null;
  cv7: number | null;
}

/**
 * Compara el ln(RMSSD) de hoy con tu línea base personal (últimas 30 lecturas válidas previas, mínimo 5).
 * Rango normal = media ± 0.75 DE. `z7` es lo mismo con el promedio de los últimos 7 días, menos ruidoso.
 */
export function readiness(prevLn: number[], today: number): Readiness {
  const base = prevLn.slice(-30);
  if (base.length < 5) return { status: 'sin-base', z: null, z7: null, baseMean: null, baseSd: null, nBase: base.length, swcLow: null, swcHigh: null, cv7: null };
  const mean = base.reduce((p, c) => p + c, 0) / base.length;
  const sd = Math.max(0.04, Math.sqrt(base.reduce((p, c) => p + (c - mean) ** 2, 0) / (base.length - 1)));
  const z = (today - mean) / sd;
  const last7 = [...prevLn.slice(-6), today];
  const z7 = (last7.reduce((p, c) => p + c, 0) / last7.length - mean) / sd;
  const status: ReadinessStatus = z < -0.75 ? 'baja' : z > 0.75 ? 'alta' : 'normal';
  const m7 = last7.reduce((p, c) => p + c, 0) / last7.length;
  const sd7 = Math.sqrt(last7.reduce((p, c) => p + (c - m7) ** 2, 0) / Math.max(1, last7.length - 1));
  return { status, z, z7, baseMean: mean, baseSd: sd, nBase: base.length, swcLow: mean - 0.5 * sd, swcHigh: mean + 0.5 * sd, cv7: m7 ? (100 * sd7) / m7 : null };
}

export interface OrthostaticResult {
  valid: boolean; reason?: string;
  lyingHr: number; standingHr: number; deltaHr: number;
  ratio3015: number | null; minRr15: number | null; maxRr30: number | null;
}
/** Test ortostático: tumbado → de pie. ΔFC e índice 30:15 (RR máx ~latido 30 / RR mín ~latido 15). */
export function analyzeOrthostatic(
  rec: { hr: HrSample[]; rr: RrSample[] }, startMs: number,
  prepSec = 60, lyingSec = 120, standingSec = 120
): OrthostaticResult {
  const standAt = startMs + (prepSec + lyingSec) * 1000;
  const endAt = standAt + standingSec * 1000;
  const lying = rec.hr.filter((s) => s.t >= startMs + prepSec * 1000 && s.t < standAt);
  const standing = rec.hr.filter((s) => s.t >= standAt && s.t < endAt);
  const avg = (a: HrSample[]) => (a.length ? a.reduce((x, s) => x + s.hr, 0) / a.length : 0);
  const lyingHr = avg(lying), standingHr = avg(standing.slice(Math.floor(standing.length / 2)));
  const rrStand = rec.rr.filter((s) => s.t >= standAt && s.t < endAt).map((s) => s.ms);
  const minRr15 = rrStand.length > 20 ? Math.min(...rrStand.slice(8, 22)) : null;
  const maxRr30 = rrStand.length > 35 ? Math.max(...rrStand.slice(22, 40)) : null;
  const valid = lying.length > 30 && standing.length > 30 && minRr15 !== null && maxRr30 !== null;
  return {
    valid, reason: valid ? undefined : 'Señal insuficiente en alguna fase',
    lyingHr, standingHr, deltaHr: standingHr - lyingHr,
    ratio3015: minRr15 && maxRr30 ? maxRr30 / minRr15 : null, minRr15, maxRr30
  };
}
