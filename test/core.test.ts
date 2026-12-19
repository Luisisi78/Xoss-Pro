import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { parseHeartRateMeasurement } from '../src/core/hr.ts';
import { Recorder, summarize } from '../src/core/recorder.ts';
import { recorderToFit, crc16 } from '../src/core/fit.ts';
import { hrvMetrics } from '../src/core/hrv.ts';
import { findOffset } from '../src/core/sync.ts';

function pkt(hr: number, rrMs: number[], o: { hr16?: boolean; energy?: number; contact?: boolean } = {}): DataView {
  const { hr16 = false, energy, contact = true } = o;
  let flags = 0x04 | (contact ? 0x02 : 0);
  if (hr16) flags |= 1;
  if (energy !== undefined) flags |= 8;
  if (rrMs.length) flags |= 0x10;
  const b = [flags, hr & 0xff];
  if (hr16) b.push(hr >> 8);
  if (energy !== undefined) b.push(energy & 0xff, energy >> 8);
  for (const r of rrMs) { const raw = Math.round((r * 1024) / 1000); b.push(raw & 0xff, raw >> 8); }
  return new DataView(Uint8Array.from(b).buffer);
}

test('parser 8/16 bit, energía, contacto, RR', () => {
  let p = parseHeartRateMeasurement(pkt(142, [420, 430]));
  assert.equal(p.hr, 142); assert.equal(p.rr.length, 2); assert.ok(Math.abs(p.rr[0] - 420) < 1); assert.equal(p.contact, true);
  p = parseHeartRateMeasurement(pkt(300, [800], { hr16: true, energy: 55 }));
  assert.equal(p.hr, 300); assert.equal(p.energy, 55); assert.equal(p.rr.length, 1);
  p = parseHeartRateMeasurement(pkt(0, [], { contact: false }));
  assert.equal(p.contact, false);
});

test('sesión simulada → FIT válido (CRC) con hueco y RR', () => {
  const rec = new Recorder();
  const t0 = Date.UTC(2026, 11, 19, 14, 0, 0);
  let rng = 12345; const rnd = () => (rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const rrIn: number[] = [];
  for (let s = 0; s < 600; s++) {
    const hr = Math.round(120 + 30 * Math.sin(s / 90) + 3 * (rnd() - 0.5));
    const beat = 60000 / hr; const n = Math.round(1000 / beat) || 1; const rr: number[] = [];
    for (let k = 0; k < n; k++) rr.push(beat + 25 * (rnd() - 0.5));
    const dv = pkt(hr, rr);
    if (s >= 200 && s < 215) continue;
    const p = rec.addPacket(dv, t0 + s * 1000); rrIn.push(...p.rr);
  }
  const fit = recorderToFit(rec, { sport: 'training' });
  writeFileSync('/tmp/ts_sim.fit', fit);
  // CRC de archivo y cabecera
  assert.equal(crc16(fit.subarray(0, fit.length - 2)), fit[fit.length - 2] | (fit[fit.length - 1] << 8));
  assert.equal(crc16(fit.subarray(0, 12)), fit[12] | (fit[13] << 8));
  assert.equal(String.fromCharCode(...fit.subarray(8, 12)), '.FIT');
  const s = summarize(rec);
  assert.equal(s.rrCount, rrIn.length);
  assert.equal(s.durSec, 599);
  assert.ok(s.hrv && s.hrv.n > 1000);
});

test('HRV: RR constantes → RMSSD 0; alternancia → RMSSD conocido', () => {
  const flat = Array(50).fill(800);
  assert.equal(hrvMetrics(flat)!.rmssd, 0);
  const alt = Array.from({ length: 50 }, (_, i) => (i % 2 ? 840 : 800));
  assert.ok(Math.abs(hrvMetrics(alt)!.rmssd - 40) < 1e-9);
  assert.equal(hrvMetrics([800, 810])!, null);
});

test('sync: recupera desfase de 95 s', () => {
  const t0 = Date.UTC(2026, 11, 19, 14, 0, 0);
  const a = Array.from({ length: 1500 }, (_, s) => ({ t: t0 + s * 1000, hr: 110 + 35 * Math.sin(s / 140) + 12 * Math.sin(s / 37) }));
  const b = a.map((x) => ({ t: x.t - 95000, hr: x.hr }));
  const r = findOffset(a, b);
  assert.equal(r.lag, 95); assert.ok(r.r > 0.99);
});
