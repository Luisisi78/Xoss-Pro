/** Parser del Heart Rate Measurement estándar de Bluetooth (GATT 0x2A37). */
export interface HrPacket {
  hr: number;
  /** true/false si el sensor reporta contacto; null si no lo soporta */
  contact: boolean | null;
  energy: number | null;
  /** intervalos RR en ms */
  rr: number[];
}

export function parseHeartRateMeasurement(dv: DataView): HrPacket {
  const flags = dv.getUint8(0);
  let i = 1;
  const hr16 = (flags & 0x01) !== 0;
  const contactSupported = (flags & 0x04) !== 0;
  const contact = contactSupported ? (flags & 0x02) !== 0 : null;
  const hasEnergy = (flags & 0x08) !== 0;
  const hasRR = (flags & 0x10) !== 0;
  let hr: number;
  if (hr16) { hr = dv.getUint16(i, true); i += 2; } else { hr = dv.getUint8(i); i += 1; }
  let energy: number | null = null;
  if (hasEnergy) { energy = dv.getUint16(i, true); i += 2; }
  const rr: number[] = [];
  if (hasRR) {
    while (i + 1 < dv.byteLength) { rr.push((dv.getUint16(i, true) * 1000) / 1024); i += 2; }
  }
  return { hr, contact, energy, rr };
}
