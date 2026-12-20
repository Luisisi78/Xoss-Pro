import type { HrSample, RrSample, RscSample, LapMark } from './recorder.ts';
import { FIT_EPOCH_MS, crc16, type Sport } from './fit.ts';

export interface ParsedFitActivity {
  hr: HrSample[];
  rr: RrSample[];
  laps: LapMark[];
  rsc: RscSample[];
  startMs: number | null;
  endMs: number | null;
  sport: Sport;
}

interface FitField { num: number; size: number; base: number }
interface FitDefinition { global: number; little: boolean; fields: FitField[]; developerFields: FitField[] }

const INVALID = new Set([0xff, 0xffff, 0xffffffff]);
function scalar(dv: DataView, offset: number, size: number, base: number, little: boolean): number | null {
  if (offset + size > dv.byteLength) return null;
  let v: number;
  const type = base & 0x1f;
  if (size === 1) v = dv.getUint8(offset);
  else if (size === 2) v = dv.getUint16(offset, little);
  else if (size === 4) v = dv.getUint32(offset, little);
  else return null;
  if ((type === 0x02 || type === 0x84 || type === 0x86) && INVALID.has(v)) return null;
  if (type === 0x0a || type === 0x0c || type === 0x0e) {
    if (v === 0 || v === (size === 1 ? 0xff : size === 2 ? 0xffff : 0xffffffff)) return null;
  }
  if (type === 0x01 && size === 1) return (v << 24) >> 24;
  if (type === 0x03 && size === 2) return (v << 16) >> 16;
  if (type === 0x05 && size === 4) return v | 0;
  return v;
}
function fieldValue(dv: DataView, offset: number, field: FitField, little: boolean): number | number[] | null {
  const size = field.size;
  if (size === 1 || size === 2 || size === 4) return scalar(dv, offset, size, field.base, little);
  const width = (field.base & 0x1f) === 0x07 ? 1 : (field.base & 0x1f) === 0x04 || (field.base & 0x1f) === 0x0c ? 2 : 1;
  const values: number[] = [];
  for (let p = 0; p + width <= size; p += width) {
    const v = scalar(dv, offset + p, width, field.base, little);
    if (v != null) values.push(v);
  }
  return values;
}
function numberField(values: Map<number, number | number[] | null>, n: number): number | null {
  const v = values.get(n);
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function fitTime(seconds: number | null): number | null {
  return seconds == null ? null : FIT_EPOCH_MS + seconds * 1000;
}

export function parseFitActivity(bytes: Uint8Array): ParsedFitActivity {
  if (bytes.length < 14 || bytes[8] !== 0x2e || bytes[9] !== 0x46 || bytes[10] !== 0x49 || bytes[11] !== 0x54) {
    throw new Error('Archivo FIT no válido.');
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = bytes[0];
  const dataSize = dv.getUint32(4, true);
  const end = headerSize + dataSize;
  if (end + 2 > bytes.length) throw new Error('Archivo FIT truncado.');
  if (crc16(bytes.subarray(0, end)) !== dv.getUint16(end, true)) throw new Error('CRC FIT incorrecto.');

  const definitions = new Map<number, FitDefinition>();
  const hr: HrSample[] = [];
  const rr: RrSample[] = [];
  const laps: LapMark[] = [];
  const rsc: RscSample[] = [];
  let offset = headerSize;
  let lastTimestamp: number | null = null;
  let sport: Sport = 'generic';

  while (offset < end) {
    const header = bytes[offset++];
    const compressed = (header & 0x80) !== 0;
    const local = compressed ? ((header >> 5) & 0x03) : (header & 0x0f);
    const isDefinition = compressed ? false : (header & 0x40) !== 0;
    const hasDeveloper = !compressed && (header & 0x20) !== 0;

    if (isDefinition) {
      if (offset + 5 > end) throw new Error('Definición FIT incompleta.');
      offset++; // reserved
      const architecture = bytes[offset++];
      const little = architecture === 0;
      const global = little ? bytes[offset] | (bytes[offset + 1] << 8) : (bytes[offset] << 8) | bytes[offset + 1];
      offset += 2;
      const count = bytes[offset++];
      const fields: FitField[] = [];
      for (let i = 0; i < count; i++) {
        if (offset + 3 > end) throw new Error('Campo FIT incompleto.');
        fields.push({ num: bytes[offset++], size: bytes[offset++], base: bytes[offset++] });
      }
      const developerFields: FitField[] = [];
      if (hasDeveloper) {
        if (offset >= end) throw new Error('Definición de desarrollador FIT incompleta.');
        const devCount = bytes[offset++];
        for (let i = 0; i < devCount; i++) {
          if (offset + 3 > end) throw new Error('Campo de desarrollador FIT incompleto.');
          developerFields.push({ num: bytes[offset++], size: bytes[offset++], base: bytes[offset++] });
        }
      }
      definitions.set(local, { global, little, fields, developerFields });
      continue;
    }

    const def = definitions.get(local);
    if (!def) throw new Error(`Mensaje FIT sin definición local ${local}.`);
    const values = new Map<number, number | number[] | null>();
    let compressedTime: number | null = null;
    if (compressed) {
      const timeOffset = header & 0x1f;
      if (lastTimestamp != null) {
        let low = timeOffset;
        const prevLow = lastTimestamp & 0x1f;
        if (low < prevLow) low += 0x20;
        compressedTime = (lastTimestamp & ~0x1f) + low;
        lastTimestamp = compressedTime;
      }
    }
    for (const f of def.fields) {
      if (offset + f.size > end) throw new Error('Datos de campo FIT truncados.');
      values.set(f.num, fieldValue(dv, offset, f, def.little));
      offset += f.size;
    }
    for (const f of def.developerFields) {
      if (offset + f.size > end) throw new Error('Datos de desarrollador FIT truncados.');
      offset += f.size;
    }
    const timestampSeconds: number | null = compressedTime !== null ? compressedTime : numberField(values, 253);
    if (timestampSeconds !== null) lastTimestamp = timestampSeconds;
    const timeMs = fitTime(timestampSeconds);

    if (def.global === 20 && timeMs != null) { // record
      const heart = numberField(values, 3);
      if (heart != null && heart > 0 && heart < 255) hr.push({ t: timeMs, hr: heart });
      const cadence = numberField(values, 4);
      const speedRaw = numberField(values, 6);
      const distanceRaw = numberField(values, 5);
      if (cadence != null || speedRaw != null) {
        rsc.push({
          t: timeMs,
          speedMps: speedRaw != null ? speedRaw / 1000 : 0,
          cadenceSpm: cadence ?? 0,
          strideLengthM: null,
          totalDistanceM: distanceRaw != null ? distanceRaw / 100 : null,
          isRunning: true
        });
      }
    } else if (def.global === 18) { // session summary
      const sportCode = numberField(values, 5);
      if (sportCode === 1) sport = 'running';
      else if (sportCode === 2) sport = 'cycling';
      else if (sportCode === 10) sport = 'training';
    } else if (def.global === 78 && lastTimestamp != null) { // HRV: el mensaje estándar no lleva timestamp propio; hereda el último del archivo.
      const raw = values.get(0);
      if (Array.isArray(raw)) {
        let beatTime = fitTime(lastTimestamp)!;
        for (const interval of raw) {
          if (interval > 0 && interval < 65535) {
            const ms = interval; // FIT HRV field is milliseconds represented as uint16 in this export family.
            beatTime -= ms;
            rr.push({ t: beatTime, ms });
          }
        }
      }
    } else if (def.global === 19 && timeMs != null) { // lap
      laps.push({ t: timeMs, kind: 'lap', label: `Lap ${laps.length + 1}` });
    }
  }

  hr.sort((a, b) => a.t - b.t);
  rr.sort((a, b) => a.t - b.t);
  rsc.sort((a, b) => a.t - b.t);
  laps.sort((a, b) => a.t - b.t);
  const startMs = hr[0]?.t ?? rr[0]?.t ?? null;
  const endMs = hr[hr.length - 1]?.t ?? rr[rr.length - 1]?.t ?? null;
  return { hr, rr, laps, rsc, startMs, endMs, sport };
}
