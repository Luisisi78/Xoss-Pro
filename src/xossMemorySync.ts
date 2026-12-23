import { BleClient } from '@capacitor-community/bluetooth-le';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Recorder } from './core/recorder.ts';
import { saveSession } from './storage.ts';
import { parseFitActivity } from './core/fit-import.ts';
import { crc8Xor, crc16Arc, extractXossFitFilenames, makeXossCommand, parseYmodemBlock } from './core/xoss-protocol.ts';

// Protocol reference: ekspla/xoss_sync (MIT), tested on XOSS G+; X2 Pro compatibility is detected at runtime and remains experimental.
const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
const RX_CHAR = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // phone -> sensor
const TX_CHAR = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // sensor -> phone, file data
const CTL_CHAR = '6e400004-b5a3-f393-e0a9-e50e24dcca9e'; // control notifications

const IDLE = Uint8Array.of(0x04, 0x00, 0x04);
const STATUS = Uint8Array.of(0xff, 0x00, 0xff);
const DISKSPACE = Uint8Array.of(0x09, 0x00, 0x09);
const FETCH = 0x05;
const OK_FETCH = 0x06;
const SOH = 0x01;
const STX = 0x02;
const ACK = 0x06;
const NAK = 0x15;
const EOT = 0x04;
const CAN = 0x18;
const CRC_REQUEST = 0x43;
const IMPORTED_KEY = 'xoss_sensor_imported_v1';

export interface MemorySyncProgress {
  stage: 'connecting' | 'checking' | 'listing' | 'downloading' | 'importing' | 'done';
  message: string;
  current?: number;
  total?: number;
  filename?: string;
  percent?: number;
}
export interface MemorySyncResult {
  deviceName: string;
  storage: string | null;
  downloaded: string[];
  imported: number;
  skipped: number;
  errors: string[];
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const bytes = (dv: DataView) => new Uint8Array(dv.buffer.slice(dv.byteOffset, dv.byteOffset + dv.byteLength));
const view = (a: Uint8Array) => new DataView(a.buffer, a.byteOffset, a.byteLength);
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);
function base64(a: Uint8Array): string {
  let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s);
}
function validateFit(data: Uint8Array, expectedSize?: number): void {
  if (data.length < 14 || data[8] !== 0x2e || data[9] !== 0x46 || data[10] !== 0x49 || data[11] !== 0x54) {
    throw new Error('El archivo recibido no contiene una cabecera FIT válida.');
  }
  const headerSize = data[0];
  if (headerSize !== 12 && headerSize !== 14) throw new Error(`Cabecera FIT no compatible (${headerSize} bytes).`);
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const dataSize = dv.getUint32(4, true);
  const total = headerSize + dataSize + 2;
  if (total > data.length || total < headerSize) throw new Error('El tamaño declarado del FIT no coincide con los datos recibidos.');
  if (expectedSize != null && expectedSize !== total) throw new Error(`Tamaño incompleto: esperado ${expectedSize}, recibido ${total}.`);
  if (total !== data.length) throw new Error(`El archivo tiene bytes sobrantes o truncados (${data.length}/${total}).`);
  const storedHeaderCrc = headerSize >= 14 ? dv.getUint16(12, true) : null;
  if (storedHeaderCrc != null && crc16Arc(data.subarray(0, 12)) !== storedHeaderCrc) {
    throw new Error('CRC de cabecera FIT incorrecto.');
  }
  const storedFileCrc = dv.getUint16(total - 2, true);
  if (crc16Arc(data.subarray(0, total - 2)) !== storedFileCrc) throw new Error('CRC final FIT incorrecto.');
}

class XossNusTransfer {
  private ctlQueue: Uint8Array[] = [];
  private dataQueue: Uint8Array[] = [];
  private handshakeQueue: number[] = [];
  private txBuffer = new Uint8Array();
  private deviceId = '';
  private connected = false;
  private deviceName = 'XOSS X2 Pro';
  private progressCurrent = 0;
  private progressTotal = 0;
  private onProgress: (p: MemorySyncProgress) => void;

  constructor(onProgress: (p: MemorySyncProgress) => void) { this.onProgress = onProgress; }

  private ctlNotify = (dv: DataView) => { this.ctlQueue.push(bytes(dv)); };
  // Parse the TX byte stream, not individual BLE notifications. Android may split
  // a YMODEM block at any byte boundary; a one-byte payload fragment can itself
  // equal ACK/NAK/'C', so handshake bytes are only recognized between blocks.
  private txNotify = (dv: DataView) => {
    const part = bytes(dv);
    let offset = 0;
    while (offset < part.length) {
      if (this.txBuffer.length === 0) {
        const marker = part[offset++];
        if ([CRC_REQUEST, ACK, NAK, CAN].includes(marker)) {
          this.handshakeQueue.push(marker);
          continue;
        }
        if (marker === EOT) {
          this.dataQueue.push(Uint8Array.of(EOT));
          continue;
        }
        if (marker !== SOH && marker !== STX) {
          this.dataQueue.push(Uint8Array.of(marker));
          continue;
        }
        this.txBuffer = Uint8Array.of(marker);
      }

      const expected = this.txBuffer[0] === SOH ? 133 : 1029;
      const take = Math.min(expected - this.txBuffer.length, part.length - offset);
      if (take > 0) {
        const joined = new Uint8Array(this.txBuffer.length + take);
        joined.set(this.txBuffer);
        joined.set(part.subarray(offset, offset + take), this.txBuffer.length);
        this.txBuffer = joined;
        offset += take;
      }
      if (this.txBuffer.length === expected) {
        this.dataQueue.push(this.txBuffer);
        this.txBuffer = new Uint8Array();
      }
    }
  };

  private async write(char: string, value: Uint8Array, delayMs = 80): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        BleClient.writeWithoutResponse(this.deviceId, NUS_SERVICE, char, view(value)),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`Tiempo agotado escribiendo BLE en ${char}.`)), 6000);
        })
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    if (delayMs > 0) await sleep(delayMs);
  }
  private async next(queue: Uint8Array[], timeout = 6000, label = 'respuesta BLE'): Promise<Uint8Array> {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const v = queue.shift();
      if (v) return v;
      await sleep(10);
    }
    throw new Error(`Tiempo de espera agotado esperando ${label}.`);
  }
  private async ctlMatch(predicate: (v: Uint8Array) => boolean, timeout = 6000): Promise<Uint8Array> {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const v = this.ctlQueue.shift();
      if (v && predicate(v)) return v;
      await sleep(10);
    }
    throw new Error('La banda no respondió al comando de sincronización.');
  }
  private async nextTransferEvent(timeout: number, label: string): Promise<Uint8Array> {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const data = this.dataQueue.shift();
      if (data) return data;
      const eotIndex = this.ctlQueue.findIndex((x) => x.length === 1 && x[0] === EOT);
      if (eotIndex >= 0) return this.ctlQueue.splice(eotIndex, 1)[0];
      await sleep(10);
    }
    throw new Error(`Tiempo de espera agotado esperando ${label}.`);
  }
  private async idle(): Promise<void> {
    this.ctlQueue = [];
    await this.write(CTL_CHAR, STATUS);
    try {
      const response = await this.ctlMatch((v) => eq(v, IDLE), 4500);
      if (eq(response, IDLE)) return;
    } catch { /* fallback documentado por el protocolo XOSS */ }
    this.ctlQueue = [];
    await this.write(CTL_CHAR, IDLE);
    await this.ctlMatch((v) => eq(v, IDLE), 2500);
  }
  async connect(): Promise<{ name: string; services: string[] }> {
    this.onProgress({ stage: 'connecting', message: 'Buscando XOSS X2 Pro…' });
    await BleClient.initialize();
    // Match the advertised/local device name like xoss_sync does, rather than hard-coding one firmware prefix.
    const dev = await BleClient.requestDevice({ namePrefix: 'XOSS', optionalServices: [NUS_SERVICE] });
    this.deviceId = dev.deviceId;
    this.deviceName = dev.name?.trim() || 'XOSS (nombre no anunciado)';
    await BleClient.connect(this.deviceId);
    this.connected = true;
    const services = await BleClient.getServices(this.deviceId);
    const service = services.find((s) => s.uuid.toLowerCase() === NUS_SERVICE);
    const chars = service?.characteristics.map((c) => c.uuid.toLowerCase()) ?? [];
    if (!service || !chars.includes(RX_CHAR) || !chars.includes(TX_CHAR) || !chars.includes(CTL_CHAR)) {
      const inventory = services.map((s) => `${s.uuid} [${s.characteristics.map((c) => c.uuid).join(', ')}]`).join(' · ');
      throw new Error(`La banda no expone Nordic UART Service (NUS) con los canales de transferencia esperados. No se enviaron comandos de descarga. Dispositivo: ${dev.name ?? 'XOSS'}. Servicios detectados: ${inventory || 'ninguno'}. Comparte este inventario para adaptar el protocolo del firmware X2 Pro.`);
    }
    await BleClient.startNotifications(this.deviceId, NUS_SERVICE, CTL_CHAR, this.ctlNotify);
    await BleClient.startNotifications(this.deviceId, NUS_SERVICE, TX_CHAR, this.txNotify);
    return { name: dev.name ?? 'XOSS', services: services.map((s) => s.uuid) };
  }
  async storage(): Promise<string | null> {
    this.ctlQueue = [];
    await this.write(CTL_CHAR, DISKSPACE);
    try {
      const v = await this.ctlMatch((x) => x[0] === 0x0a, 3000);
      if (crc8Xor(v) !== 0) return null;
      return new TextDecoder().decode(v.slice(1, -1)).trim();
    } catch { return null; }
  }
  private async fetchFile(filename: string): Promise<Uint8Array> {
    await this.idle();
    this.ctlQueue = [];
    this.dataQueue = [];
    this.handshakeQueue = [];
    this.txBuffer = new Uint8Array();
    await this.write(CTL_CHAR, makeXossCommand(FETCH, filename));
    const response = await this.ctlMatch((v) => v[0] === OK_FETCH || v[0] === 0x12 || v[0] === 0x15, 5000);
    if (response[0] !== OK_FETCH || !eq(response, makeXossCommand(OK_FETCH, filename))) {
      throw new Error(`La banda rechazó ${filename} (respuesta ${response[0]?.toString(16) ?? 'vacía'}).`);
    }

    // The XOSS reference implementation gives the firmware time to start its
    // YMODEM sender after FILE_FETCH before requesting block zero.
    await sleep(1000);
    await this.write(RX_CHAR, Uint8Array.of(CRC_REQUEST), 100);
    let block0: { number: number; data: Uint8Array } | null = null;
    let lastHeaderError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      const first = await this.next(this.dataQueue, 15000, 'bloque YMODEM inicial');
      try {
        block0 = parseYmodemBlock(first, 0);
        break;
      } catch (e) {
        lastHeaderError = e;
        await this.write(RX_CHAR, Uint8Array.of(NAK), 100);
      }
    }
    if (!block0) {
      await this.write(RX_CHAR, Uint8Array.of(CAN), 50);
      throw lastHeaderError instanceof Error ? lastHeaderError : new Error('No se pudo validar el bloque inicial YMODEM.');
    }
    const headerText = new TextDecoder().decode(block0.data).replace(/\0.*$/s, '').trim();
    const match = headerText.match(/^(.+?)\s+(\d+)$/);
    if (!match) throw new Error(`Cabecera YMODEM inválida para ${filename}: ${headerText.slice(0, 80)}`);
    const fileSize = Number(match[2]);
    if (!Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > 16 * 1024 * 1024) throw new Error('Tamaño de archivo no permitido.');
    await this.write(RX_CHAR, Uint8Array.of(ACK));
    await this.write(RX_CHAR, Uint8Array.of(CRC_REQUEST));

    const output = new Uint8Array(fileSize);
    let offset = 0;
    let expectedBlock = 1;
    let retries = 0;
    let receivedFirstEot = false;
    while (offset < fileSize) {
      const packet = await this.nextTransferEvent(15000, `bloque ${expectedBlock} de ${filename}`);
      if (packet.length === 1 && packet[0] === EOT) { receivedFirstEot = true; break; }
      let parsed: { number: number; data: Uint8Array };
      try {
        const marker = packet[0];
        const blockSize = marker === SOH ? 128 : marker === STX ? 1024 : 0;
        if (!blockSize || packet.length !== blockSize + 5) throw new Error('Bloque YMODEM con tamaño inválido.');
        const number = packet[1];
        if (packet[2] !== (0xff ^ number)) throw new Error('Complemento de secuencia YMODEM incorrecto.');
        const payload = packet.subarray(3, 3 + blockSize);
        const stored = (packet[packet.length - 2] << 8) | packet[packet.length - 1];
        if (crc16Arc(payload) !== stored) throw new Error('CRC16/ARC YMODEM incorrecto.');
        if (number !== expectedBlock) {
          // A repeated previous block means our ACK was lost: ACK it again, never append twice.
          if (number === ((expectedBlock - 1) & 0xff)) { await this.write(RX_CHAR, Uint8Array.of(ACK)); continue; }
          throw new Error(`Secuencia YMODEM inesperada (${number}, se esperaba ${expectedBlock}).`);
        }
        parsed = { number, data: payload };
      } catch (e) {
        if (++retries > 5) { await this.write(RX_CHAR, Uint8Array.of(CAN)); throw e; }
        await this.write(RX_CHAR, Uint8Array.of(NAK));
        continue;
      }
      retries = 0;
      const take = Math.min(parsed.data.length, fileSize - offset);
      output.set(parsed.data.subarray(0, take), offset);
      offset += take;
      expectedBlock = (expectedBlock + 1) & 0xff;
      this.onProgress({
        stage: 'downloading',
        message: `Recibiendo ${filename}: ${offset.toLocaleString()} / ${fileSize.toLocaleString()} bytes`,
        filename,
        current: this.progressCurrent || undefined,
        total: this.progressTotal || undefined,
        percent: Math.min(100, offset / fileSize * 100)
      });
      await this.write(RX_CHAR, Uint8Array.of(ACK), 2);
    }

    // YMODEM EOT handshake: first EOT, NAK, second EOT, ACK, then IDLE.
    if (!receivedFirstEot) {
      const firstEot = await this.nextTransferEvent(8000, 'EOT final de transferencia');
      if (firstEot.length !== 1 || firstEot[0] !== EOT) throw new Error('La banda no terminó la transferencia con EOT.');
      receivedFirstEot = true;
    }
    await this.write(RX_CHAR, Uint8Array.of(NAK), 100);
    const secondEot = await this.nextTransferEvent(5000, 'segundo EOT');
    if (secondEot.length !== 1 || secondEot[0] !== EOT) throw new Error('Handshake EOT inesperado.');
    await this.write(RX_CHAR, Uint8Array.of(ACK), 100);
    try { await this.ctlMatch((v) => eq(v, IDLE), 3500); } catch { /* validar el archivo es el control final */ }

    if (offset !== fileSize) throw new Error(`Descarga incompleta de ${filename}: ${offset}/${fileSize} bytes.`);
    return output;
  }
  private async nextHandshake(timeout = 8000): Promise<number> {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const value = this.handshakeQueue.shift();
      if (value != null) return value;
      await sleep(10);
    }
    throw new Error('Tiempo de espera agotado esperando ACK/NAK/C del dispositivo.');
  }
  async listFiles(): Promise<string[]> {
    await this.idle();
    let raw: Uint8Array | null = null;
    for (const name of ['filelist.txt', 'workouts.json']) {
      try { raw = await this.fetchFile(name); break; } catch { /* probar índice alternativo */ }
    }
    if (!raw) throw new Error('No se pudo leer el índice de archivos del dispositivo.');
    const text = new TextDecoder().decode(raw).replace(/\0/g, '');
    return [...new Set((text.match(/[A-Za-z0-9_.-]+\.(?:fit|json|txt|cfg|bin)/gi) ?? []).map(x => x.trim()))];
  }
  async readFile(filename: string): Promise<Uint8Array> { return this.fetchFile(filename); }
  private async writePacket(packet: Uint8Array): Promise<void> {
    // Conservative ATT payload for broad BLE firmware compatibility.
    for (let i = 0; i < packet.length; i += 20) await this.write(RX_CHAR, packet.subarray(i, Math.min(i + 20, packet.length)), 25);
  }
  private makeYBlock(number: number, payload: Uint8Array, blockSize: 128 | 1024): Uint8Array {
    const out = new Uint8Array(blockSize + 5);
    out[0] = blockSize === 128 ? SOH : STX;
    out[1] = number & 0xff; out[2] = 0xff ^ out[1];
    out.set(payload.subarray(0, blockSize), 3);
    const crc = crc16Arc(out.subarray(3, 3 + blockSize));
    out[out.length - 2] = (crc >> 8) & 0xff; out[out.length - 1] = crc & 0xff;
    return out;
  }
  async uploadFile(filename: string, content: Uint8Array): Promise<void> {
    if (!/^[A-Za-z0-9_.-]{1,120}$/.test(filename) || filename.includes('..')) throw new Error('Nombre de archivo no permitido.');
    if (!content.length || content.length > 16 * 1024 * 1024) throw new Error('Tamaño de archivo no permitido (1 byte–16 MB).');
    await this.idle(); this.handshakeQueue = []; this.ctlQueue = [];
    await this.write(CTL_CHAR, makeXossCommand(0x07, filename));
    const accepted = await this.ctlMatch(v => v[0] === 0x08 || v[0] === 0x15, 6000);
    if (accepted[0] !== 0x08 || !eq(accepted, makeXossCommand(0x08, filename))) throw new Error('El dispositivo rechazó la subida del archivo.');
    const initial = await this.nextHandshake(10000);
    if (initial !== CRC_REQUEST) throw new Error(`Handshake inicial inesperado: 0x${initial.toString(16)}.`);
    const header = new TextEncoder().encode(`${filename} ${content.length}`);
    const headerPayload = new Uint8Array(128); headerPayload.set(header);
    await this.writePacket(this.makeYBlock(0, headerPayload, 128));
    let h = await this.nextHandshake();
    if (h !== ACK) throw new Error('El dispositivo no confirmó la cabecera YMODEM.');
    h = await this.nextHandshake();
    if (h !== CRC_REQUEST) throw new Error('El dispositivo no solicitó los bloques de datos.');
    let offset = 0, seq = 1;
    while (offset < content.length) {
      const payload = content.subarray(offset, Math.min(offset + 1024, content.length));
      const packet = this.makeYBlock(seq, payload, 1024);
      let attempts = 0;
      while (true) {
        this.handshakeQueue = [];
        await this.writePacket(packet);
        const response = await this.nextHandshake(10000);
        if (response === ACK) break;
        if (response === CAN || ++attempts >= 5) throw new Error(`Transferencia cancelada/rechazada en bloque ${seq}.`);
      }
      offset += payload.length; seq = (seq + 1) & 0xff;
    }
    this.handshakeQueue = [];
    await this.write(RX_CHAR, Uint8Array.of(EOT));
    if (await this.nextHandshake(10000) !== NAK) throw new Error('Handshake EOT: se esperaba NAK.');
    this.handshakeQueue = [];
    await this.write(RX_CHAR, Uint8Array.of(EOT));
    if (await this.nextHandshake(10000) !== ACK) throw new Error('Handshake EOT: se esperaba ACK.');
    try { await this.ctlMatch(v => eq(v, IDLE) || v[0] === 0x15, 5000); } catch { /* firmware puede omitir confirmación */ }
  }
  async sync(onImported: (count: number) => void): Promise<MemorySyncResult> {
    const deviceName = this.deviceName;
    const result: MemorySyncResult = { deviceName, storage: null, downloaded: [], imported: 0, skipped: 0, errors: [] };
    try {
      const storage = await this.storage();
      result.storage = storage;
      this.onProgress({ stage: 'checking', message: storage ? `Memoria del sensor: ${storage}` : 'Consultando memoria del sensor…' });
      this.onProgress({ stage: 'listing', message: 'Leyendo el índice de entrenamientos…' });
      let listBytes: Uint8Array | null = null;
      let listName = '';
      for (const candidate of ['filelist.txt', 'workouts.json']) {
        try { listBytes = await this.fetchFile(candidate); listName = candidate; break; }
        catch (e) { result.errors.push(`${candidate}: ${String(e)}`); }
      }
      if (!listBytes) throw new Error('No se pudo leer filelist.txt ni workouts.json. Es posible que el X2 Pro use otra variante del protocolo.');
      const listText = new TextDecoder().decode(listBytes).replace(/\0/g, '');
      const names = extractXossFitFilenames(listText);
      if (!names.length) throw new Error(`Se recibió ${listName}, pero no contiene nombres de entrenamientos reconocibles.`);
      const known = new Set<string>();
      try { for (const x of JSON.parse(localStorage.getItem(IMPORTED_KEY) ?? '[]') as string[]) known.add(x); } catch { /* índice nuevo */ }
      let idx = 0;
      for (const filename of names) {
        idx++;
        if (known.has(filename)) { result.skipped++; continue; }
        this.progressCurrent = idx;
        this.progressTotal = names.length;
        this.onProgress({ stage: 'downloading', message: `Solicitando ${filename}…`, current: idx, total: names.length, filename, percent: 0 });
        try {
          const raw = await this.fetchFile(filename);
          validateFit(raw);
          await Filesystem.writeFile({
            path: `xoss-memory/${filename}`,
            data: base64(raw),
            directory: Directory.Data,
            recursive: true
          });
          result.downloaded.push(filename);
          this.onProgress({ stage: 'importing', message: `Analizando ${filename}`, current: idx, total: names.length, filename });
          const parsed = parseFitActivity(raw);
          if (parsed.hr.length >= 5) {
            const rec = new Recorder();
            rec.hr = parsed.hr;
            rec.rr = parsed.rr;
            rec.laps = parsed.laps;
            rec.rsc = parsed.rsc;
            rec.startMs = parsed.startMs;
            rec.endMs = parsed.endMs;
            rec.packets = parsed.hr.length;
            await saveSession(rec, parsed.sport, { deviceName: `${deviceName} · memoria` });
            result.imported++;
            onImported(result.imported);
            known.add(filename);
            localStorage.setItem(IMPORTED_KEY, JSON.stringify([...known]));
          } else {
            result.errors.push(`${filename}: FIT válido, pero no contiene suficientes registros de FC para crear una sesión analizable. Se podrá reintentar después de mejorar el parser.`);
          }
        } catch (e) {
          result.errors.push(`${filename}: ${String(e)}`);
        }
      }
      this.onProgress({ stage: 'done', message: `Sincronización terminada: ${result.imported} importados, ${result.skipped} ya estaban importados.` });
      return result;
    } finally {
      await this.disconnect();
    }
  }
  async disconnect(): Promise<void> {
    if (!this.connected || !this.deviceId) return;
    for (const [service, characteristic] of [[NUS_SERVICE, CTL_CHAR], [NUS_SERVICE, TX_CHAR]] as const) {
      try { await BleClient.stopNotifications(this.deviceId, service, characteristic); } catch { /* ya desconectado */ }
    }
    try { await BleClient.disconnect(this.deviceId); } catch { /* ya desconectado */ }
    this.connected = false;
  }
}

export async function syncXossStoredWorkouts(onProgress: (p: MemorySyncProgress) => void, onImported: (count: number) => void): Promise<MemorySyncResult> {
  const transfer = new XossNusTransfer(onProgress);
  try {
    const { name } = await transfer.connect();
    const result = await transfer.sync(onImported);
    result.deviceName = name;
    return result;
  } catch (e) {
    await transfer.disconnect();
    throw e;
  }
}


export async function withXossDevice<T>(onProgress: (p: MemorySyncProgress) => void, action: (device: XossNusTransfer) => Promise<T>): Promise<T> {
  const transfer = new XossNusTransfer(onProgress);
  try { await transfer.connect(); return await action(transfer); }
  finally { await transfer.disconnect(); }
}
