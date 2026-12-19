import type { BleMeta } from '../ble.ts';
import type { HrPacket } from '../core/hr.ts';
import { IconAlert, IconClose } from './Icons.tsx';

export default function DiagnosticsSheet({ open, onClose, connected, sensorName, meta, lastPacket }: {
  open: boolean; onClose: () => void; connected: boolean; sensorName: string;
  meta: BleMeta; lastPacket: HrPacket | null;
}) {
  if (!open) return null;
  const flagHex = lastPacket ? `0x${lastPacket.flags.toString(16).toUpperCase().padStart(2, '0')}` : '--';
  const infoEntries: Array<[string, string | undefined]> = [
    ['Dispositivo', connected ? sensorName : undefined],
    ['Fabricante (0x2A29)', meta.deviceInfo.manufacturer],
    ['Modelo (0x2A24)', meta.deviceInfo.model],
    ['Firmware (0x2A26)', meta.deviceInfo.firmware],
    ['Hardware (0x2A27)', meta.deviceInfo.hardware],
    ['Serie (0x2A25)', meta.deviceInfo.serial]
  ];
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Diagnóstico BLE">
        <div className="sheet-head">
          <div>
            <h3>Diagnóstico BLE · XOSS X2 Pro</h3>
            <p className="mut">Solo lectura/notificación estándar. Nunca escribe en UUID propietarios.</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar"><IconClose /></button>
        </div>
        {!connected && <p className="mut"><IconAlert size={14} /> Sin conexión: conecta la banda para ver metadatos.</p>}
        <dl className="kv">
          {infoEntries.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? '—'}</dd></div>)}
          <div><dt>Batería (0x2A19)</dt><dd>{meta.battery !== null ? `${meta.battery} %` : '—'}</dd></div>
          <div><dt>Flags FC (0x2A37)</dt><dd>{flagHex}</dd></div>
          <div><dt>Contacto con piel</dt><dd>{lastPacket ? (lastPacket.contactSupported ? (lastPacket.contact ? 'Sí' : 'No') : 'No soportado') : '—'}</dd></div>
          <div><dt>Energía acumulada</dt><dd>{lastPacket?.energy != null ? `${lastPacket.energy} kJ` : '—'}</dd></div>
          <div><dt>RSC (0x2A53)</dt><dd>{meta.rsc ? `${meta.rsc.speedMps.toFixed(2)} m/s · ${meta.rsc.cadenceSpm} spm${meta.rsc.strideLengthM ? ` · zancada ${meta.rsc.strideLengthM.toFixed(2)} m` : ''}` : 'No expuesto por el firmware'}</dd></div>
        </dl>
        <h4>Servicios GATT</h4>
        {meta.services.length === 0
          ? <p className="mut">Sin inventario todavía.</p>
          : <ul className="svc">{meta.services.map((s) => <li key={s}><code>{s}</code></li>)}</ul>}
      </div>
    </div>
  );
}
