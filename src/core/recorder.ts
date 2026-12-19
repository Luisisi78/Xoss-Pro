import { parseHeartRateMeasurement, type HrPacket } from './hr.ts';
import { hrvMetrics, type HrvMetrics } from './hrv.ts';

export interface HrSample { t: number; hr: number }
export interface RrSample { t: number; ms: number }
export interface RecorderData { hr: HrSample[]; rr: RrSample[]; startMs: number | null; endMs: number | null; packets: number }

export class Recorder {
  hr: HrSample[] = [];
  rr: RrSample[] = [];
  startMs: number | null = null;
  endMs: number | null = null;
  packets = 0;

  addPacket(dv: DataView, tMs: number = Date.now()): HrPacket {
    const p = parseHeartRateMeasurement(dv);
    this.packets++;
    if (this.startMs === null) this.startMs = tMs;
    this.endMs = tMs;
    if (p.hr > 0 && p.contact !== false) this.hr.push({ t: tMs, hr: p.hr });
    for (const ms of p.rr) this.rr.push({ t: tMs, ms });
    return p;
  }

  static from(o: RecorderData): Recorder {
    const r = new Recorder();
    r.hr = o.hr; r.rr = o.rr; r.startMs = o.startMs; r.endMs = o.endMs; r.packets = o.packets;
    return r;
  }
}

export interface Summary {
  startMs: number;
  durSec: number;
  avgHr: number;
  maxHr: number;
  minHr: number;
  rrCount: number;
  hrv: HrvMetrics | null;
}

export function summarize(rec: Recorder): Summary {
  const hrs = rec.hr.map((s) => s.hr);
  const startMs = rec.hr.length ? rec.hr[0].t : rec.startMs ?? Date.now();
  const endMs = rec.hr.length ? rec.hr[rec.hr.length - 1].t : rec.endMs ?? startMs;
  return {
    startMs,
    durSec: Math.round((endMs - startMs) / 1000),
    avgHr: hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : 0,
    maxHr: hrs.length ? Math.max(...hrs) : 0,
    minHr: hrs.length ? Math.min(...hrs) : 0,
    rrCount: rec.rr.length,
    hrv: hrvMetrics(rec.rr.map((x) => x.ms))
  };
}
