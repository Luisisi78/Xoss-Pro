/** Encoder FIT mínimo (activity con FC por segundo + mensajes hrv con RR). Sin dependencias. */
import type { Recorder } from './recorder.ts';

export const FIT_EPOCH_MS = Date.UTC(1989, 11, 31, 0, 0, 0);

const CRC_T = [0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401, 0x5000, 0x9c01, 0x8801, 0x4400];
export function crc16(bytes: ArrayLike<number>, crc = 0): number {
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    let t = CRC_T[crc & 0xf]; crc = (crc >> 4) & 0x0fff; crc = crc ^ t ^ CRC_T[b & 0xf];
    t = CRC_T[crc & 0xf]; crc = (crc >> 4) & 0x0fff; crc = crc ^ t ^ CRC_T[(b >> 4) & 0xf];
  }
  return crc;
}

type FType = 'enum' | 'u8' | 'u16' | 'u32' | 'u32z' | 'str';
type Field = [num: number, type: FType, count?: number];
const BT: Record<FType, [number, number]> = { enum: [0x00, 1], u8: [0x02, 1], u16: [0x84, 2], u32: [0x86, 4], u32z: [0x8c, 4], str: [0x07, 1] };

class FitWriter {
  b: number[] = [];
  u8(v: number) { this.b.push(v & 0xff); }
  u16(v: number) { this.u8(v); this.u8(v >> 8); }
  u32(v: number) { this.u8(v); this.u8(v >> 8); this.u8(v >> 16); this.u8(v >> 24); }
  define(local: number, global: number, fields: Field[]) {
    this.u8(0x40 | local); this.u8(0); this.u8(0); this.u16(global); this.u8(fields.length);
    for (const [num, type, count = 1] of fields) { const [bt, sz] = BT[type]; this.u8(num); this.u8(sz * count); this.u8(bt); }
  }
  data(local: number, fields: Field[], values: Array<number | string | number[]>) {
    this.u8(local & 0x0f);
    fields.forEach(([, type, count = 1], k) => {
      const v = values[k];
      if (type === 'str') {
        const s = String(v);
        for (let i = 0; i < count; i++) this.u8(i < s.length && i < count - 1 ? s.charCodeAt(i) : 0);
      } else if (count > 1) {
        for (let i = 0; i < count; i++) this.w(type, (v as number[])[i]);
      } else this.w(type, v as number);
    });
  }
  w(type: FType, v: number) { if (type === 'u8' || type === 'enum') this.u8(v); else if (type === 'u16') this.u16(v); else this.u32(v); }
  finish(): Uint8Array {
    const body = Uint8Array.from(this.b);
    const dv = new DataView(new ArrayBuffer(14));
    dv.setUint8(0, 14); dv.setUint8(1, 0x20); dv.setUint16(2, 2132, true); dv.setUint32(4, body.length, true);
    [0x2e, 0x46, 0x49, 0x54].forEach((c, i) => dv.setUint8(8 + i, c));
    dv.setUint16(12, crc16(new Uint8Array(dv.buffer, 0, 12)), true);
    const out = new Uint8Array(14 + body.length + 2);
    out.set(new Uint8Array(dv.buffer), 0); out.set(body, 14);
    const c = crc16(out.subarray(0, 14 + body.length));
    out[out.length - 2] = c & 0xff; out[out.length - 1] = c >> 8;
    return out;
  }
}

export type Sport = 'generic' | 'running' | 'cycling' | 'training';
const SPORT: Record<Sport, [number, number]> = { generic: [0, 0], running: [1, 0], cycling: [2, 0], training: [10, 0] };
const fitTs = (ms: number) => Math.round((ms - FIT_EPOCH_MS) / 1000);

export function recorderToFit(rec: Recorder, opts: { sport?: Sport; deviceName?: string; serial?: number } = {}): Uint8Array {
  const sport = SPORT[opts.sport ?? 'generic'];
  const device = opts.deviceName ?? 'XOSS X2 PRO';
  const w = new FitWriter();
  const startMs = rec.hr.length ? rec.hr[0].t : rec.startMs ?? Date.now();
  const endMs = rec.hr.length ? rec.hr[rec.hr.length - 1].t : rec.endMs ?? startMs;
  const t0 = fitTs(startMs), t1 = Math.max(fitTs(endMs), t0);
  const elapsed = (t1 - t0) * 1000;

  const FID: Field[] = [[3, 'u32z'], [4, 'u32'], [1, 'u16'], [2, 'u16'], [0, 'enum']];
  w.define(0, 0, FID); w.data(0, FID, [opts.serial ?? 1, t0, 255, 0, 4]);

  const DEV: Field[] = [[253, 'u32'], [0, 'u8'], [2, 'u16'], [27, 'str', 20]];
  w.define(1, 23, DEV); w.data(1, DEV, [t0, 0, 255, device]);

  const EV: Field[] = [[253, 'u32'], [0, 'enum'], [1, 'enum']];
  w.define(2, 21, EV); w.data(2, EV, [t0, 0, 0]);

  const REC: Field[] = [[253, 'u32'], [3, 'u8'], [4, 'u8']];
  const HRV: Field[] = [[0, 'u16', 5]];
  w.define(3, 20, REC); w.define(4, 78, HRV);

  const hrBySec = new Map<number, number>();
  for (const s of rec.hr) hrBySec.set(fitTs(s.t), s.hr);
  const rrBySec = new Map<number, number[]>();
  for (const r of rec.rr) {
    const k = fitTs(r.t);
    const a = rrBySec.get(k);
    if (a) a.push(r.ms); else rrBySec.set(k, [r.ms]);
  }
  const secs = [...new Set([...hrBySec.keys(), ...rrBySec.keys()])].sort((a, b) => a - b);
  const hrVals: number[] = [];
  for (const s of secs) {
    const h = hrBySec.get(s);
    if (h !== undefined) {
      const cad = rec.rsc.filter((x) => fitTs(x.t) === s).pop();
      w.data(3, REC, [s, h, cad ? Math.min(254, cad.cadenceSpm) : 255]);
      hrVals.push(h);
    }
    const rr = rrBySec.get(s) ?? [];
    for (let i = 0; i < rr.length; i += 5) {
      const chunk = rr.slice(i, i + 5).map((ms) => Math.min(65534, Math.round(ms)));
      while (chunk.length < 5) chunk.push(0xffff);
      w.data(4, HRV, [chunk]);
    }
  }
  const avg = hrVals.length ? Math.round(hrVals.reduce((a, b) => a + b, 0) / hrVals.length) : 255;
  const max = hrVals.length ? Math.max(...hrVals) : 255;
  const min = hrVals.length ? Math.min(...hrVals) : 255;

  w.data(2, EV, [t1, 0, 4]);

  const LAP: Field[] = [[253, 'u32'], [2, 'u32'], [7, 'u32'], [8, 'u32'], [0, 'enum'], [1, 'enum'], [15, 'u8'], [16, 'u8']];
  w.define(5, 19, LAP);
  const lapBounds = [t0, ...rec.laps.map((l) => fitTs(l.t)).filter((x) => x > t0 && x < t1), t1];
  for (let i = 0; i + 1 < lapBounds.length; i++) {
    const a = lapBounds[i], b = lapBounds[i + 1];
    const vals = rec.hr.filter((x) => fitTs(x.t) >= a && fitTs(x.t) < b).map((x) => x.hr);
    const la = vals.length ? Math.round(vals.reduce((x, y) => x + y, 0) / vals.length) : avg;
    const lm = vals.length ? Math.max(...vals) : max;
    w.data(5, LAP, [b, a, (b - a) * 1000, (b - a) * 1000, 9, 1, la, lm]);
  }

  const SES: Field[] = [[253, 'u32'], [2, 'u32'], [7, 'u32'], [8, 'u32'], [5, 'enum'], [6, 'enum'], [16, 'u8'], [17, 'u8'], [64, 'u8'], [11, 'u16'], [0, 'enum'], [1, 'enum']];
  w.define(6, 18, SES); w.data(6, SES, [t1, t0, elapsed, elapsed, sport[0], sport[1], avg, max, min, rec.energyKj ? Math.round(rec.energyKj / 4.184) : 0, 8, 1]);

  const ACT: Field[] = [[253, 'u32'], [0, 'u32'], [1, 'u16'], [2, 'enum'], [3, 'enum'], [4, 'enum']];
  w.define(7, 34, ACT); w.data(7, ACT, [t1, elapsed, 1, 0, 26, 1]);
  return w.finish();
}
