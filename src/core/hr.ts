/** Parsers GATT estándar: Heart Rate 0x2A37, Battery 0x2A19, RSC 0x2A53, Device Info. */
export interface HrPacket {
  hr: number;
  contact: boolean | null;
  contactSupported: boolean;
  energy: number | null;
  rr: number[];
  flags: number;
}
export function parseHeartRateMeasurement(dv: DataView): HrPacket {
  const flags = dv.getUint8(0);
  let i = 1;
  const hr16 = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  const contact = contactSupported ? (flags & 0x02) !== 0 : null;
  let hr: number;
  if (hr16) { hr = dv.getUint16(i, true); i += 2; } else { hr = dv.getUint8(i); i += 1; }
  let energy: number | null = null;
  if (flags & 0x08) {
    // Energy Expended is an optional uint16 in kJ; reject truncated packets safely.
    if (i + 1 < dv.byteLength) { energy = dv.getUint16(i, true); i += 2; }
    else i = dv.byteLength;
  }
  const rr: number[] = [];
  if (flags & 0x10) while (i + 1 < dv.byteLength) { rr.push((dv.getUint16(i, true) * 1000) / 1024); i += 2; }
  return { hr, contact, contactSupported, energy, rr, flags };
}
export function parseBatteryLevel(dv: DataView): number | null {
  return dv.byteLength ? Math.min(100, dv.getUint8(0)) : null;
}
export interface RscPacket {
  speedMps: number; cadenceSpm: number; strideLengthM: number | null;
  totalDistanceM: number | null; isRunning: boolean; flags: number;
}
export function parseRscMeasurement(dv: DataView): RscPacket | null {
  if (dv.byteLength < 4) return null;
  const flags = dv.getUint8(0);
  let i = 1;
  const speedMps = dv.getUint16(i, true) / 256; i += 2;
  const cadenceSpm = dv.getUint8(i); i += 1;
  let strideLengthM: number | null = null;
  if ((flags & 0x01) && i + 1 < dv.byteLength) { strideLengthM = dv.getUint16(i, true) / 100; i += 2; }
  let totalDistanceM: number | null = null;
  if ((flags & 0x02) && i + 3 < dv.byteLength) { totalDistanceM = dv.getUint32(i, true) / 10; i += 4; }
  return { speedMps, cadenceSpm, strideLengthM, totalDistanceM, isRunning: (flags & 0x04) !== 0, flags };
}
export function decodeUtf8(dv: DataView): string {
  const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
  return new TextDecoder().decode(bytes).replace(/\0.*$/, '').trim();
}
