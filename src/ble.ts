import { BleClient, numberToUUID } from '@capacitor-community/bluetooth-le';
import { decodeUtf8, parseBatteryLevel, parseRscMeasurement, type RscPacket } from './core/hr.ts';
import { DemoGenerator } from './core/demo.ts';

const HR_SERVICE = numberToUUID(0x180d);
const HR_MEASUREMENT = numberToUUID(0x2a37);
const BATTERY_SERVICE = numberToUUID(0x180f);
const BATTERY_LEVEL = numberToUUID(0x2a19);
const DEVICE_INFO_SERVICE = numberToUUID(0x180a);
const RSC_SERVICE = numberToUUID(0x1814);
const RSC_MEASUREMENT = numberToUUID(0x2a53);
const DI: Record<string, string> = {
  manufacturer: numberToUUID(0x2a29), model: numberToUUID(0x2a24), serial: numberToUUID(0x2a25),
  firmware: numberToUUID(0x2a26), hardware: numberToUUID(0x2a27)
};

export interface DeviceInfo { manufacturer?: string; model?: string; serial?: string; firmware?: string; hardware?: string }
export interface BleMeta {
  battery: number | null;
  deviceInfo: DeviceInfo;
  rsc: RscPacket | null;
  services: string[];
}
export const emptyMeta = (): BleMeta => ({ battery: null, deviceInfo: {}, rsc: null, services: [] });

/** Banda FC estándar (XOSS X2 Pro, Polar H10…) + batería, Device Info y RSC pasivos. Solo lectura/notificación. */
export class HrSensor {
  name = '';
  meta: BleMeta = emptyMeta();
  demo = false;
  private deviceId: string | null = null;
  private want = false;
  private retry = 0;
  private listeners = new Set<(dv: DataView) => void>();
  private demoTimer: ReturnType<typeof setInterval> | null = null;
  private demoGen = new DemoGenerator('train');
  onState: (s: string) => void = () => {};
  onMeta: (m: BleMeta) => void = () => {};
  onRsc: (p: RscPacket) => void = () => {};

  subscribe(f: (dv: DataView) => void): () => void {
    this.listeners.add(f);
    return () => { this.listeners.delete(f); };
  }
  private emitMeta() { this.onMeta({ ...this.meta, deviceInfo: { ...this.meta.deviceInfo } }); }

  async connect(): Promise<void> {
    await BleClient.initialize();
    const dev = await BleClient.requestDevice({ services: [HR_SERVICE], optionalServices: [BATTERY_SERVICE, DEVICE_INFO_SERVICE, RSC_SERVICE] });
    this.deviceId = dev.deviceId;
    this.name = dev.name ?? 'sensor';
    this.want = true;
    this.onState('Conectando…');
    await this.link();
  }

  private async link(): Promise<void> {
    const id = this.deviceId;
    if (!id) return;
    await BleClient.connect(id, () => this.lost());
    await BleClient.startNotifications(id, HR_SERVICE, HR_MEASUREMENT, (v) => this.listeners.forEach((f) => f(v)));
    this.retry = 0;
    this.onState('Conectado: ' + this.name);
    void this.readMeta(id);
  }

  private async readMeta(id: string) {
    try {
      const services = await BleClient.getServices(id);
      this.meta.services = services.map((s) => s.uuid);
    } catch { /* sin inventario */ }
    try {
      const v = await BleClient.read(id, BATTERY_SERVICE, BATTERY_LEVEL);
      this.meta.battery = parseBatteryLevel(v);
      await BleClient.startNotifications(id, BATTERY_SERVICE, BATTERY_LEVEL, (x) => { this.meta.battery = parseBatteryLevel(x); this.emitMeta(); });
    } catch { /* sin batería */ }
    for (const [key, uuid] of Object.entries(DI)) {
      try {
        const v = await BleClient.read(id, DEVICE_INFO_SERVICE, uuid);
        (this.meta.deviceInfo as Record<string, string>)[key] = decodeUtf8(v);
      } catch { /* campo ausente */ }
    }
    try {
      await BleClient.startNotifications(id, RSC_SERVICE, RSC_MEASUREMENT, (x) => {
        const p = parseRscMeasurement(x);
        if (p) { this.meta.rsc = p; this.onRsc(p); this.emitMeta(); }
      });
    } catch { /* firmware sin RSC */ }
    this.emitMeta();
  }

  startDemo(mode: 'train' | 'morning' = 'train') {
    this.stopDemo();
    this.demo = true;
    this.name = 'Demo';
    this.demoGen.reset(mode);
    this.meta = { battery: 84, deviceInfo: { manufacturer: 'XOSS (demo)', model: 'X2 Pro U', firmware: 'demo' }, rsc: null, services: [HR_SERVICE, BATTERY_SERVICE, DEVICE_INFO_SERVICE] };
    this.onState('Conectado: Demo');
    this.emitMeta();
    this.demoTimer = setInterval(() => {
      const dv = this.demoGen.nextPacket();
      this.listeners.forEach((f) => f(dv));
    }, 1000);
  }
  stopDemo() {
    if (this.demoTimer) clearInterval(this.demoTimer);
    this.demoTimer = null;
    if (this.demo) { this.demo = false; this.onState('Desconectado'); }
  }

  private lost(): void {
    if (!this.want) { this.onState('Desconectado'); return; }
    this.onState('Reconectando…');
    this.scheduleRetry();
  }
  private scheduleRetry(): void {
    this.retry++;
    const wait = Math.min(1000 * this.retry, 8000);
    setTimeout(async () => {
      if (!this.want) return;
      try { await this.link(); } catch { this.scheduleRetry(); }
    }, wait);
  }
  async disconnect(): Promise<void> {
    this.stopDemo();
    this.want = false;
    const id = this.deviceId;
    if (!id) return;
    for (const [s, c] of [[HR_SERVICE, HR_MEASUREMENT], [BATTERY_SERVICE, BATTERY_LEVEL], [RSC_SERVICE, RSC_MEASUREMENT]] as const) {
      try { await BleClient.stopNotifications(id, s, c); } catch { /* ya desconectado */ }
    }
    try { await BleClient.disconnect(id); } catch { /* ya desconectado */ }
    this.onState('Desconectado');
  }
}
