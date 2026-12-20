export function crc8Xor(data: Uint8Array): number {
  return data.reduce((value, byte) => value ^ byte, 0) & 0xff;
}

export function crc16Arc(data: Uint8Array): number {
  let crc = 0;
  for (const x of data) {
    crc ^= x;
    for (let i = 0; i < 8; i++) crc = (crc & 1) ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
  }
  return crc & 0xffff;
}

export function makeXossCommand(cmd: number, name?: string): Uint8Array {
  const label = name ? new TextEncoder().encode(name) : new Uint8Array();
  const out = new Uint8Array(1 + label.length + 1);
  out[0] = cmd;
  out.set(label, 1);
  out[out.length - 1] = crc8Xor(out);
  return out;
}

export function parseYmodemBlock(packet: Uint8Array, expected: number): { number: number; data: Uint8Array } {
  const size = packet[0] === 0x01 ? 128 : packet[0] === 0x02 ? 1024 : 0;
  if (!size || packet.length !== size + 5) throw new Error('Bloque YMODEM con tamaño inválido.');
  const number = packet[1];
  if (packet[2] !== (0xff ^ number)) throw new Error('Complemento de secuencia YMODEM incorrecto.');
  if (number !== expected) throw new Error(`Secuencia YMODEM inesperada (${number}, se esperaba ${expected}).`);
  const payload = packet.subarray(3, 3 + size);
  const crc = (packet[packet.length - 2] << 8) | packet[packet.length - 1];
  if (crc16Arc(payload) !== crc) throw new Error('CRC16/ARC YMODEM incorrecto.');
  return { number, data: payload };
}

export function extractXossFitFilenames(listText: string): string[] {
  return [...new Set((listText.match(/\d{14}(?:\.fit)?/gi) ?? []).map((x) =>
    x.toLowerCase().endsWith('.fit') ? `${x.slice(0, -4)}.fit` : `${x}.fit`
  ))];
}
