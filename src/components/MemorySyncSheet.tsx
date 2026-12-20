import { useState } from 'react';
import { syncXossStoredWorkouts, type MemorySyncProgress, type MemorySyncResult } from '../xossMemorySync.ts';

const initial: MemorySyncProgress = { stage: 'checking', message: 'Listo para conectar con la banda.' };

export default function MemorySyncSheet({ open, onClose, onImported, onPrepare, canSync }: {
  open: boolean; onClose: () => void; onImported: () => void; onPrepare: () => Promise<void>; canSync: boolean;
}) {
  const [progress, setProgress] = useState<MemorySyncProgress>(initial);
  const [result, setResult] = useState<MemorySyncResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;
  async function start() {
    setBusy(true); setError(''); setResult(null);
    setProgress({ stage: 'connecting', message: 'Abriendo conexión BLE…' });
    try {
      if (!canSync) throw new Error('Primero detén y guarda la grabación en vivo. No se puede usar la conexión de banda para dos tareas a la vez.');
      await onPrepare();
      const r = await syncXossStoredWorkouts(setProgress, () => onImported());
      setResult(r);
      onImported();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setProgress({ stage: 'done', message: 'La sincronización no pudo completarse.' });
    } finally { setBusy(false); }
  }

  return (
    <div className="sheet-backdrop" onClick={() => !busy && onClose()}>
      <div className="sheet memory-sync-sheet" onClick={(e: { stopPropagation: () => void }) => e.stopPropagation()} role="dialog" aria-label="Sincronizar memoria XOSS">
        <div className="sheet-head">
          <div><span className="eyebrow">XOSS X2 PRO · IMPORTACIÓN BLE</span><h3>Memoria de entrenamientos</h3>
            <p className="mut">Descarga los archivos FIT almacenados en el sensor y añádelos al historial de XOSS Pro.</p>
          </div>
          <button className="icon-btn" onClick={() => !busy && onClose()} aria-label="Cerrar" disabled={busy}>×</button>
        </div>

        {!canSync && <div className="memory-sync-error"><b>Grabación en vivo activa</b><p>Detén y guarda la sesión antes de sincronizar la memoria interna.</p></div>}
        <div className="memory-sync-warning">
          <strong>Antes de conectar</strong>
          <p>Cierra o desconecta la aplicación oficial XOSS para liberar la conexión Bluetooth. Ponte la banda o activa su modo de sincronización según el firmware. No inicies un entrenamiento en vivo durante la descarga.</p>
        </div>

        <div className="memory-sync-status">
          <span className={`memory-sync-orb ${busy ? 'working' : result ? 'complete' : ''}`} />
          <div><b>{busy ? 'Sincronizando sensor' : result ? 'Proceso finalizado' : 'Sensor listo para sincronizar'}</b>
            <p>{progress.message}</p>
          </div>
        </div>
        {progress.total != null && <div className="memory-progress">
          <div><span style={{ width: `${progress.percent ?? (progress.current && progress.total ? progress.current / progress.total * 100 : 0)}%` }} /></div>
          <small>{progress.current ?? 0} / {progress.total} · {progress.filename ?? ''}</small>
        </div>}

        {result && <div className="memory-sync-result">
          <div><b>{result.imported}</b><span>Importados</span></div>
          <div><b>{result.skipped}</b><span>Ya existentes</span></div>
          <div><b>{result.downloaded.length}</b><span>Descargados</span></div>
          {result.storage && <p>Almacenamiento del sensor: {result.storage}</p>}
          {result.downloaded.length > 0 && <details><summary>Archivos FIT descargados ({result.downloaded.length})</summary>
            {result.downloaded.map((x) => <p key={x}>✓ {x}</p>)}
          </details>}
          {result.errors.length > 0 && <details><summary>{result.errors.length} avisos / errores</summary>
            {result.errors.map((x, i) => <p key={i}>{x}</p>)}
          </details>}
        </div>}
        {error && <div className="memory-sync-error"><b>No se pudo sincronizar</b><p>{error}</p>
          <p>Si no se encuentra Nordic UART Service, el X2 Pro V1.0.81 puede usar otra variante. El modo de diagnóstico BLE permite recoger sus servicios sin enviar comandos de escritura.</p>
        </div>}

        <div className="memory-sync-footnote">
          <b>Seguridad de la transferencia</b>
          <p>Esta función solo consulta el espacio disponible y solicita la lectura de archivos. No borra sesiones, no modifica ajustes y valida la secuencia YMODEM, el tamaño y los CRC antes de importar.</p>
        </div>
        <div className="row">
          <button className="primary-action" onClick={start} disabled={busy || !canSync}>{busy ? 'Sincronizando…' : result ? 'Volver a sincronizar' : 'Conectar y descargar entrenamientos'}</button>
          <button className="secondary-action" onClick={() => !busy && onClose()} disabled={busy}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
