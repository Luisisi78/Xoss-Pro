import { BleClient, numberToUUID } from '@capacitor-community/bluetooth-le';

const HR_SERVICE = numberToUUID(0x180d);
const HR_MEASUREMENT = numberToUUID(0x2a37);

/** Conexión a una banda/sensor de FC estándar (XOSS X2 Pro, Polar H10, etc.) con reconexión automática. */
export class HrSensor {
  name = '';
  private deviceId: string | null = null;
  private want = false;
  private retry = 0;
  private listeners = new Set<(dv: DataView) => void>();
  onState: (s: string) => void = () => {};

  /** Varias pantallas pueden escuchar los paquetes a la vez. Devuelve la función para cancelar. */
  subscribe(f: (dv: DataView) => void): () => void {
    this.listeners.add(f);
    return () => { this.listeners.delete(f); };
  }

  async connect(): Promise<void> {
    await BleClient.initialize();
    const dev = await BleClient.requestDevice({ services: [HR_SERVICE] });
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
    this.want = false;
    const id = this.deviceId;
    if (!id) return;
    try { await BleClient.stopNotifications(id, HR_SERVICE, HR_MEASUREMENT); } catch { /* ya desconectado */ }
    try { await BleClient.disconnect(id); } catch { /* ya desconectado */ }
    this.onState('Desconectado');
  }
}
