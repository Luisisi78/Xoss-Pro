import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { decodeUtf8, parseBatteryLevel, parseHeartRateMeasurement, parseRscMeasurement } from '../src/core/hr.ts';
import { Recorder, summarize } from '../src/core/recorder.ts';
import { recorderToFit, crc16 } from '../src/core/fit.ts';
import { parseFitActivity } from '../src/core/fit-import.ts';
import { baevskySI, classifyRR, dfaAlpha1, frequencyDomain, hrvMetrics, poincareMetrics, sampleEntropy } from '../src/core/hrv.ts';
import { basicAuth, bytesToBase64, fitMultipart, icuError, uploadUrl, wellnessRecord } from '../src/core/intervals.ts';
import { morningFromRrText, parseBackupJson, safeName } from '../src/core/backup.ts';
import { findOffset } from '../src/core/sync.ts';
import { crc16Arc, crc8Xor, extractXossFitFilenames, makeXossCommand, parseYmodemBlock } from '../src/core/xoss-protocol.ts';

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
  assert.equal(p.hr, 142); assert.equal(p.rr.length, 2); assert.ok(Math.abs(p.rr[0] - 420) < 1); assert.equal(p.contact, true); assert.equal(p.contactSupported, true); assert.equal(p.flags, 0x16);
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
    const dv = pkt(hr, rr, { energy: Math.round(s * 0.8) });
    if (s >= 200 && s < 215) continue;
    if (s === 300) rec.addLap(t0 + s * 1000, 'rest', 'Descanso 1');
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
  assert.equal(s.lapsCount, 1);
  assert.ok(s.trimpBanister > 0 && s.trimpEdwards > 0);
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

import { analyzeMorning, analyzeOrthostatic, readiness } from '../src/core/morning.ts';
import { computeCardiacDrift, computeHrr, computeZonesAndTrimp, toRrTimestampsCsv, toScientificCsv } from '../src/core/analytics.ts';

test('lectura matutina: descarta estabilización, RMSSD 40 en ventana y es válida', () => {
  const t0 = 1_000_000_000_000;
  const rr: { t: number; ms: number }[] = [], hr: { t: number; hr: number }[] = [];
  let t = t0, i = 0;
  while (t < t0 + 60_000 + 180_000) {
    const ms = t < t0 + 60_000 ? 700 : (i % 2 ? 1040 : 1000); // primeros 60 s distintos: deben quedar fuera
    t += ms; i++;
    rr.push({ t, ms }); hr.push({ t, hr: Math.round(60000 / ms) });
  }
  const r = analyzeMorning({ hr, rr }, t0, 60, 180);
  assert.ok(r.valid, r.reason);
  assert.ok(Math.abs(r.rmssd - 40) < 1, 'rmssd ' + r.rmssd);
  assert.ok(Math.abs(r.lnRmssd - Math.log(r.rmssd)) < 1e-12);
  assert.ok(r.meanHr > 55 && r.meanHr < 62);
});

test('lectura matutina: inválida con artefactos o señal incompleta', () => {
  const t0 = 1_000_000_000_000;
  const mk = (every: number, stopAt = Infinity) => {
    const rr: { t: number; ms: number }[] = []; let t = t0 + 60_000, k = 0;
    while (t < t0 + 240_000 && t < stopAt) { const ms = k % every === 0 ? 1600 : 1000; t += ms; k++; rr.push({ t, ms }); }
    return { hr: [], rr };
  };
  const noisy = analyzeMorning(mk(5), t0, 60, 180);
  assert.equal(noisy.valid, false);
  const short = analyzeMorning(mk(1_000_000, t0 + 60_000 + 60_000), t0, 60, 180);
  assert.equal(short.valid, false);
});

test('readiness: línea base mínima y clasificación por z', () => {
  const base = [4.0, 4.1, 3.9, 4.05, 3.95, 4.0, 4.1, 3.9];
  assert.equal(readiness(base.slice(0, 4), 4.0).status, 'sin-base');
  assert.equal(readiness(base, 4.0).status, 'normal');
  assert.equal(readiness(base, 3.7).status, 'baja');
  assert.equal(readiness(base, 4.4).status, 'alta');
  assert.ok(readiness(base, 4.0).z7 !== null);
  const norm = readiness(base, 4.0);
  assert.ok(norm.swcLow !== null && norm.swcHigh !== null && norm.cv7 !== null);
});


test('parser RSC (0x2A53), batería (0x2A19) y Device Info UTF-8', () => {
  const buf = new ArrayBuffer(11);
  const dv = new DataView(buf);
  dv.setUint8(0, 0x07);
  dv.setUint16(1, 896, true);
  dv.setUint8(3, 180);
  dv.setUint16(4, 118, true);
  dv.setUint32(6, 12345, true);
  const rsc = parseRscMeasurement(dv)!;
  assert.ok(Math.abs(rsc.speedMps - 3.5) < 1e-6);
  assert.equal(rsc.cadenceSpm, 180);
  assert.ok(rsc.strideLengthM !== null && Math.abs(rsc.strideLengthM - 1.18) < 1e-6);
  assert.ok(rsc.totalDistanceM !== null && Math.abs(rsc.totalDistanceM - 1234.5) < 1e-6);
  assert.equal(rsc.isRunning, true);
  assert.equal(parseBatteryLevel(new DataView(Uint8Array.from([84]).buffer)), 84);
  const txt = new TextEncoder().encode('X2 PRO\0');
  assert.equal(decodeUtf8(new DataView(txt.buffer)), 'X2 PRO');
});

test('Poincaré, SQI clasificado, Baevsky y Sample Entropy', () => {
  const alt = Array.from({ length: 50 }, (_, i) => (i % 2 ? 840 : 800));
  const pc = poincareMetrics(alt)!;
  assert.ok(pc.sd1 > 20);
  assert.ok(pc.points.length > 40);
  const series = Array(20).fill(800);
  series[5] = 520; series[6] = 1080; series[12] = 2500; series[16] = 1250;
  const c = classifyRR(series, 3);
  assert.equal(c.sqi.ectopic, 2);
  assert.equal(c.sqi.outOfRange, 1);
  assert.equal(c.sqi.missedOrDouble, 1);
  assert.equal(c.sqi.contactLoss, 3);
});

test('Lomb-Scargle EDR recupera frecuencia respiratoria de 0.25 Hz (~15 rpm)', () => {
  const rr: number[] = [];
  let t = 0;
  for (let i = 0; i < 240; i++) {
    const val = 950 + 55 * Math.sin(2 * Math.PI * 0.25 * t);
    rr.push(val);
    t += val / 1000;
  }
  const f = frequencyDomain(rr)!;
  assert.ok(Math.abs(f.edrRpm - 15) < 1.5, `EDR rpm inesperada: ${f.edrRpm}`);
  assert.ok(f.hf > f.lf);
  assert.ok(baevskySI(rr)! > 0);
  const se = sampleEntropy(rr);
  assert.ok(se !== null && se >= 0);
});

test('DFA α1 devuelve valor válido y finito en serie larga limpia', () => {
  let x = 0;
  const rr: number[] = [];
  for (let i = 0; i < 220; i++) {
    x = 0.85 * x + (Math.sin(i * 0.37) * 10 + Math.cos(i * 1.13) * 6);
    rr.push(800 + x);
  }
  const d = dfaAlpha1(rr);
  assert.equal(d.valid, true);
  assert.ok(Number.isFinite(d.alpha1) && d.alpha1 > 0.2 && d.alpha1 < 2.0);
});

test('TRIMP, HRR con constante tau, deriva cardíaca y exportaciones CSV', () => {
  const t0 = 1_700_000_000_000;
  const hr = Array.from({ length: 300 }, (_, s) => {
    const val = s < 120 ? 175 : Math.round(175 - (1 - Math.exp(-(s - 120) / 50)) * 45);
    return { t: t0 + s * 1000, hr: val };
  });
  const zt = computeZonesAndTrimp(hr);
  assert.ok(zt.trimpBanister > 0 && zt.trimpEdwards > 0);
  const hrr = computeHrr(hr, [{ t: t0 + 120_000, kind: 'rest', label: 'Descanso 1', hrAtLap: 175 }]);
  assert.ok(hrr[0].drop60 !== null && hrr[0].drop60 > 20);
  assert.ok(hrr[0].tauSec !== null && Math.abs(hrr[0].tauSec - 50) < 25, `tau ${hrr[0].tauSec}`);
  const driftHrs = Array.from({ length: 400 }, (_, s) => ({ t: t0 + s * 1000, hr: s < 200 ? 140 : 154 }));
  const dr = computeCardiacDrift(driftHrs)!;
  assert.ok(dr.driftPct > 8 && dr.state === 'elevada');
  const csv = toScientificCsv(hr.slice(0, 5), [{ t: t0, ms: 800 }], [], []);
  assert.ok(csv.includes('timestamp_utc,epoch_ms,type'));
  assert.ok(toRrTimestampsCsv([{ t: t0, ms: 800 }]).includes('valid'));
});

test('test ortostático: calcula delta de FC e índice 30:15', () => {
  const t0 = 1_000_000_000_000;
  const rr: { t: number; ms: number }[] = [];
  const hr: { t: number; hr: number }[] = [];
  let t = t0;
  let stIdx = 0;
  while (t < t0 + 300_000) {
    let ms = 1000;
    if (t >= t0 + 180_000) {
      if (stIdx >= 10 && stIdx <= 18) ms = 650;
      else if (stIdx >= 26 && stIdx <= 34) ms = 880;
      else ms = 780;
      stIdx++;
    }
    t += ms;
    rr.push({ t, ms });
    hr.push({ t, hr: Math.round(60000 / ms) });
  }
  const res = analyzeOrthostatic({ hr, rr }, t0, 60, 120, 120);
  assert.ok(res.valid, res.reason);
  assert.ok(res.deltaHr > 12);
  assert.ok(res.ratio3015 !== null && res.ratio3015 > 1.2);
});

test('energía: fallback estimado solo con perfil completo y prioridad de dato BLE', () => {
  const rec = new Recorder();
  const profile = { hrMax: 210, hrRest: 55, sex: 'male' as const, zoneMethod: 'karvonen' as const, age: 24, weightKg: 50 };
  rec.addPacket(pkt(150, []), 1000, profile);
  assert.equal(rec.energySource, 'estimated');
  assert.ok((rec.energyKj ?? 0) > 0);
  rec.addPacket(pkt(150, [], { energy: 123 }), 2000, profile);
  assert.equal(rec.energyKj, 123);
  assert.equal(rec.energySource, 'sensor');
  rec.addPacket(pkt(150, []), 3000, profile);
  assert.equal(rec.energyKj, 123);
});


test('Recorder reconstruye timestamps RR individuales dentro del paquete', () => {
  const rec = new Recorder();
  const t = 1_700_000_000_000;
  rec.addPacket(pkt(150, [400, 410, 420]), t);
  assert.equal(rec.rr.length, 3);
  assert.ok(rec.rr[0].t < rec.rr[1].t && rec.rr[1].t < rec.rr[2].t);
  assert.equal(rec.rr[2].t, t);
  assert.ok(Math.abs(rec.rr[1].t - rec.rr[0].t - 410) <= 1);
});

test('dinámica RSC: ritmo, cadencia y distancia integradas', async () => {
  const { summarizeRunningDynamics, summarizeTrainingLoad } = await import('../src/core/analytics.ts');
  const rsc = [0, 1000, 2000].map((dt) => ({ t: 100000 + dt, speedMps: 3, cadenceSpm: 180, strideLengthM: 1.0, totalDistanceM: null, isRunning: true }));
  const d = summarizeRunningDynamics(rsc);
  assert.equal(d.avgCadenceSpm, 180);
  assert.equal(d.avgPaceSecKm, 1000 / 3);
  assert.equal(d.distanceSource, 'integrated');
  assert.equal(d.distanceM, 6);
  const load = summarizeTrainingLoad([{ startMs: 1000, trimpBanister: 10 }, { startMs: 86400000, trimpBanister: 20 }], 2 * 86400000);
  assert.equal(load.trimp7, 30);
  assert.equal(load.trimp28, 30);
});


test('importador FIT reconstruye frecuencia cardíaca y RR de una actividad', () => {
  const rec = new Recorder();
  const start = Date.UTC(2026, 11, 20, 10, 0, 0);
  rec.hr = Array.from({ length: 12 }, (_, i) => ({ t: start + i * 1000, hr: 135 + i }));
  rec.rr = Array.from({ length: 8 }, (_, i) => ({ t: start + i * 1000, ms: 900 + i }));
  rec.startMs = start; rec.endMs = start + 11000;
  const fit = recorderToFit(rec, { sport: 'running' });
  const parsed = parseFitActivity(fit);
  assert.equal(parsed.hr.length, 12);
  assert.equal(parsed.hr[0].hr, 135);
  assert.equal(parsed.hr[11].hr, 146);
  assert.equal(parsed.rr.length, 8);
  assert.equal(parsed.startMs, start);
  assert.equal(parsed.endMs, start + 11000);
  assert.equal(parsed.sport, 'running');
  const corrupted = fit.slice(); corrupted[corrupted.length - 5] ^= 0x01;
  assert.throws(() => parseFitActivity(corrupted), /CRC FIT incorrecto/);
});


test('protocolo de memoria XOSS: CRC, comandos y bloques YMODEM', () => {
  assert.equal(crc16Arc(new TextEncoder().encode('123456789')), 0xbb3d);
  const cmd = makeXossCommand(0x05, '20260712154302.fit');
  assert.equal(cmd[0], 0x05);
  assert.equal(crc8Xor(cmd), 0);
  const payload = new Uint8Array(128);
  payload.set(new TextEncoder().encode('20260712154302.fit 1234'));
  const block = new Uint8Array(133);
  block[0] = 0x01; block[1] = 0; block[2] = 0xff;
  block.set(payload, 3);
  const crc = crc16Arc(payload);
  block[131] = crc >> 8; block[132] = crc & 0xff;
  const parsed = parseYmodemBlock(block, 0);
  assert.equal(parsed.number, 0);
  assert.equal(new TextDecoder().decode(parsed.data).startsWith('20260712154302.fit 1234'), true);
  const broken = block.slice(); broken[10] ^= 0x01;
  assert.throws(() => parseYmodemBlock(broken, 0), /CRC16\/ARC/);
  assert.deepEqual(extractXossFitFilenames('20260712154302.fit\n20260407153401.fit\n20260712154302.fit'), [
    '20260712154302.fit', '20260407153401.fit'
  ]);
});

test('intervals.icu: multipart conserva el .fit byte por byte', async () => {
  const fit = Uint8Array.from({ length: 70000 }, (_, i) => i % 256);
  const body = fitMultipart('a.fit', fit, 'xosspro1700000000000');
  const form = await new Response(body, { headers: { 'Content-Type': 'multipart/form-data; boundary=xosspro1700000000000' } }).formData();
  const file = form.get('file') as File;
  assert.equal(file.name, 'a.fit');
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), fit);
  assert.deepEqual(new Uint8Array(Buffer.from(bytesToBase64(body), 'base64')), body);
});

test('intervals.icu: autenticación, URL, bienestar y errores', () => {
  assert.equal(Buffer.from(basicAuth(' abc ').slice(6), 'base64').toString(), 'API_KEY:abc');
  assert.ok(uploadUrl('Carrera (XOSS Pro)', 'xosspro-1').endsWith('/athlete/0/activities?name=Carrera%20(XOSS%20Pro)&external_id=xosspro-1'));
  assert.deepEqual(wellnessRecord(new Date(2026, 11, 23, 6, 30).getTime(), 45.26, 52.6), { id: '2026-12-23', hrv: 45.3, restingHR: 53 });
  assert.match(icuError(401), /clave/);
});

test('respaldo: acepta el .json antiguo y rechaza archivos ajenos', () => {
  const old = { meta: { id: '1', startMs: 1, durSec: 60, avgHr: 100, file: 'a.fit' }, hr: [], rr: [], laps: [], rsc: [] };
  assert.equal(parseBackupJson(JSON.stringify(old)).sessions.length, 1);
  assert.throws(() => parseBackupJson('{"x":1}'), /No es un respaldo/);
  assert.equal(safeName('../x.fit', 'b.fit'), 'b.fit');
  assert.equal(safeName('xoss_1.fit', 'b.fit'), 'xoss_1.fit');
});

test('respaldo: recupera una lectura matutina desde el .txt de RR', () => {
  const rr = Array.from({ length: 200 }, (_, i) => (i % 2 ? 1010 : 990)).join('\n');
  const m = morningFromRrText('xoss_morning_20261220_063000_rr.txt', rr)!;
  assert.equal(m.rec.startMs, new Date(2026, 11, 20, 6, 30).getTime());
  assert.equal(Math.round(m.rec.meanHr as number), 60);
  assert.equal(Math.round(m.rec.rmssd as number), 20);
});
