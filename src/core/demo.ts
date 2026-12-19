/** Generador demo: paquetes 0x2A37 sintéticos (entreno progresivo o lectura matutina). */
export class DemoGenerator {
  private sec = 0;
  private energyKj = 0;
  constructor(private mode: 'train' | 'morning' = 'train') {}
  reset(mode?: 'train' | 'morning') { if (mode) this.mode = mode; this.sec = 0; this.energyKj = 0; }
  nextPacket(): DataView {
    this.sec++;
    let targetHr: number, rsaAmp: number, respHz: number, jitter: number;
    if (this.mode === 'morning') {
      targetHr = 58 + 2 * Math.sin(this.sec / 40);
      rsaAmp = 24; respHz = 0.27; jitter = 8;
    } else {
      const wave = 136 + 24 * Math.sin(this.sec / 45) + 10 * Math.sin(this.sec / 120);
      targetHr = Math.max(108, Math.min(184, wave));
      rsaAmp = 9 + Math.max(0, (150 - targetHr) * 0.14);
      respHz = 0.42 + Math.max(0, (targetHr - 130) * 0.006);
      jitter = 5;
      this.energyKj += targetHr > 150 ? 0.95 : 0.65;
    }
    const hr = Math.round(targetHr + (Math.random() - 0.5) * 2);
    const baseBeat = 60000 / Math.max(40, hr);
    const n = Math.max(1, Math.round(1000 / baseBeat));
    const rr: number[] = [];
    for (let k = 0; k < n; k++) {
      const phase = (this.sec + k / n) * respHz * 2 * Math.PI;
      rr.push(baseBeat + rsaAmp * Math.sin(phase) + (Math.random() - 0.5) * jitter);
    }
    const energy = Math.round(this.energyKj);
    const b = [0x04 | 0x02 | 0x08 | 0x10, hr, energy & 0xff, energy >> 8];
    for (const r of rr) { const raw = Math.round((r * 1024) / 1000); b.push(raw & 0xff, raw >> 8); }
    return new DataView(Uint8Array.from(b).buffer);
  }
}
