import { parseHeartRateMeasurement, type HrPacket, type RscPacket } from './hr.ts';
import { hrvMetrics, type HrvMetrics } from './hrv.ts';
import { computeZonesAndTrimp, DEFAULT_PROFILE, type AthleteProfile } from './analytics.ts';

export interface HrSample { t: number; hr: number }
export interface RrSample { t: number; ms: number }
export interface RscSample { t: number; speedMps: number; cadenceSpm: number; strideLengthM: number | null; totalDistanceM: number | null; isRunning: boolean }
export interface LapMark { t: number; kind: 'lap' | 'rest'; label: string; hrAtLap?: number }
export interface RecorderData {
  hr: HrSample[]; rr: RrSample[]; laps?: LapMark[]; rsc?: RscSample[];
  startMs: number | null; endMs: number | null; packets: number;
  energyKj?: number | null; contactLoss?: number;
}

export class Recorder {
  hr: HrSample[] = [];
  rr: RrSample[] = [];
  laps: LapMark[] = [];
  rsc: RscSample[] = [];
  startMs: number | null = null;
  endMs: number | null = null;
  packets = 0;
  energyKj: number | null = null;
  contactLoss = 0;

  addPacket(dv: DataView, tMs: number = Date.now()): HrPacket {
    const p = parseHeartRateMeasurement(dv);
    this.packets++;
    if (this.startMs === null) this.startMs = tMs;
    this.endMs = tMs;
    if (p.contact === false) this.contactLoss++;
    if (p.energy !== null) this.energyKj = p.energy;
    if (p.hr > 0 && p.contact !== false) this.hr.push({ t: tMs, hr: p.hr });
    for (const ms of p.rr) this.rr.push({ t: tMs, ms });
    return p;
  }
  addRsc(p: RscPacket, tMs: number = Date.now()) {
    this.rsc.push({ t: tMs, speedMps: p.speedMps, cadenceSpm: p.cadenceSpm, strideLengthM: p.strideLengthM, totalDistanceM: p.totalDistanceM, isRunning: p.isRunning });
  }
  addLap(tMs: number, kind: 'lap' | 'rest' = 'lap', label?: string) {
    const last = this.hr[this.hr.length - 1];
    this.laps.push({ t: tMs, kind, label: label ?? (kind === 'rest' ? `Descanso ${this.laps.filter((l) => l.kind === 'rest').length + 1}` : `Lap ${this.laps.length + 1}`), hrAtLap: last?.hr });
  }
  static from(o: RecorderData): Recorder {
    const r = new Recorder();
    r.hr = o.hr; r.rr = o.rr; r.laps = o.laps ?? []; r.rsc = o.rsc ?? [];
    r.startMs = o.startMs; r.endMs = o.endMs; r.packets = o.packets;
    r.energyKj = o.energyKj ?? null; r.contactLoss = o.contactLoss ?? 0;
    return r;
  }
  toData(): RecorderData {
    return { hr: this.hr, rr: this.rr, laps: this.laps, rsc: this.rsc, startMs: this.startMs, endMs: this.endMs, packets: this.packets, energyKj: this.energyKj, contactLoss: this.contactLoss };
  }
}

export interface Summary {
  startMs: number; durSec: number; avgHr: number; maxHr: number; minHr: number;
  rrCount: number; hrv: HrvMetrics | null; lapsCount: number;
  trimpBanister: number; trimpEdwards: number; energyKj: number | null;
  avgCadenceSpm: number | null; contactLoss: number;
}
export function summarize(rec: Recorder, profile: AthleteProfile = DEFAULT_PROFILE): Summary {
  const hrs = rec.hr.map((s) => s.hr);
  const startMs = rec.hr.length ? rec.hr[0].t : rec.startMs ?? Date.now();
  const endMs = rec.hr.length ? rec.hr[rec.hr.length - 1].t : rec.endMs ?? startMs;
  const zt = computeZonesAndTrimp(rec.hr, profile);
  const cad = rec.rsc.filter((s) => s.cadenceSpm > 0);
  return {
    startMs, durSec: Math.round((endMs - startMs) / 1000),
    avgHr: hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : 0,
    maxHr: hrs.length ? Math.max(...hrs) : 0,
    minHr: hrs.length ? Math.min(...hrs) : 0,
    rrCount: rec.rr.length, hrv: hrvMetrics(rec.rr.map((x) => x.ms)),
    lapsCount: rec.laps.length, trimpBanister: zt.trimpBanister, trimpEdwards: zt.trimpEdwards,
    energyKj: rec.energyKj,
    avgCadenceSpm: cad.length ? Math.round(cad.reduce((a, s) => a + s.cadenceSpm, 0) / cad.length) : null,
    contactLoss: rec.contactLoss
  };
}
