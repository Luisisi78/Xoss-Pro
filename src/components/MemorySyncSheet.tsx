import { useState } from 'react';
import { syncXossStoredWorkouts, withXossDevice, type MemorySyncProgress, type MemorySyncResult } from '../xossMemorySync.ts';

const initial: MemorySyncProgress = { stage: 'checking', message: 'Listo para conectar con la banda.' };

export default function MemorySyncSheet({ open, onClose, onImported, onPrepare, canSync }: {
  open: boolean; onClose: () => void; onImported: () => void; onPrepare: () => Promise<void>; canSync: boolean;
}) {
  const [progress, setProgress] = useState<MemorySyncProgress>(initial);
  const [result, setResult] = useState<MemorySyncResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deviceFiles, setDeviceFiles] = useState<string[]>([]);
  const [selectedFile, setSelectedFile] = useState('');
  const [editText, setEditText] = useState('');
  const [fileBusy, setFileBusy] = useState(false);
  const [fileMessage, setFileMessage] = useState('');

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

  async function inspectFiles() {
    setFileBusy(true); setFileMessage('Conectando para leer el índice…');
    try {
      if (!canSync) throw new Error('Detén primero la grabación en vivo.');
      await onPrepare();
      const names = await withXossDevice(setProgress, d => d.listFiles());
      setDeviceFiles(names); setSelectedFile(names[0] ?? '');
      setFileMessage(names.length ? `${names.length} archivos detectados.` : 'El índice no devolvió nombres reconocibles.');
    } catch (e) { setFileMessage(e instanceof Error ? e.message : String(e)); }
    finally { setFileBusy(false); }
  }
  async function loadSelected() {
    if (!selectedFile) return;
    if (!/\.(json|txt|cfg|ini)$/i.test(selectedFile)) { setFileMessage('El editor integrado solo modifica archivos de texto (.json, .txt, .cfg, .ini). Los FIT y binarios se deben subir como archivos completos, sin convertirlos a texto.'); return; }
    setFileBusy(true); setFileMessage('Leyendo archivo…');
    try {
      await onPrepare();
      const data = await withXossDevice(setProgress, d => d.readFile(selectedFile));
      setEditText(new TextDecoder().decode(data).replace(/\0/g, ''));
      setFileMessage(`Archivo ${selectedFile} cargado para edición de texto.`);
    } catch (e) { setFileMessage(e instanceof Error ? e.message : String(e)); }
    finally { setFileBusy(false); }
  }
  async function saveEdited() {
    if (!selectedFile) return;
    if (!window.confirm(`¿Subir la versión modificada de ${selectedFile} al sensor? Esta operación puede reemplazar el archivo existente.`)) return;
    setFileBusy(true); setFileMessage('Subiendo archivo modificado…');
    try {
      await onPrepare();
      const data = new TextEncoder().encode(editText);
      await withXossDevice(setProgress, d => d.uploadFile(selectedFile, data));
      setFileMessage('Archivo modificado y enviado.');
    } catch (e) { setFileMessage(e instanceof Error ? e.message : String(e)); }
    finally { setFileBusy(false); }
  }
  async function uploadLocal(file?: File) {
    if (!file) return;
    setFileBusy(true); setFileMessage(`Subiendo ${file.name}…`);
    try {
      await onPrepare();
      const data = new Uint8Array(await file.arrayBuffer());
      await withXossDevice(setProgress, d => d.uploadFile(file.name, data));
      setFileMessage(`${file.name} enviado al dispositivo.`);
    } catch (e) { setFileMessage(e instanceof Error ? e.message : String(e)); }
    finally { setFileBusy(false); }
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
          <p>Dispositivo: {result.deviceName}</p>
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

        <section className="memory-sync-warning" style={{ marginTop: 14 }}>
          <strong>Administrar archivos del dispositivo</strong>
          <p>Funciones avanzadas basadas en FILE_FETCH / FILE_SEND de XOSS Sync. La compatibilidad de escritura depende del firmware y no está confirmada en X2 Pro.</p>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="secondary-action" disabled={busy || fileBusy || !canSync} onClick={inspectFiles}>{fileBusy ? 'Trabajando…' : 'Leer archivos'}</button>
          </div>
          {deviceFiles.length > 0 && <>
            <label className="field-label" style={{ display: 'block', marginTop: 10 }}>Archivo del dispositivo</label>
            <select value={selectedFile} onChange={e => setSelectedFile(e.target.value)} style={{ width: '100%' }}>
              {deviceFiles.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
            <button className="secondary-action" style={{ marginTop: 8 }} disabled={fileBusy || !selectedFile} onClick={loadSelected}>Leer para modificar (texto)</button>
            {editText.length > 0 && <>
              <textarea value={editText} onChange={e => setEditText(e.target.value)} rows={7} spellCheck={false} style={{ width: '100%', marginTop: 8, fontFamily: 'monospace' }} />
              <button className="primary-action" style={{ marginTop: 8 }} disabled={fileBusy} onClick={saveEdited}>Subir modificación al sensor</button>
            </>}
          </>}
          <label className="field-label" style={{ display: 'block', marginTop: 12 }}>Subir archivo local</label>
          <input type="file" onChange={e => void uploadLocal(e.target.files?.[0])} disabled={fileBusy || busy || !canSync} />
          {fileMessage && <p style={{ marginTop: 8, overflowWrap: 'anywhere' }}>{fileMessage}</p>}
        </section>

        <div className="memory-sync-footnote">
          <b>Seguridad de la transferencia</b>
          <p>La descarga valida secuencia YMODEM, tamaño y CRC. La subida y modificación están habilitadas como funciones experimentales; no se implementa borrado remoto. No modifiques archivos del sistema del sensor.</p>
        </div>
        <div className="row">
          <button className="primary-action" onClick={start} disabled={busy || !canSync}>{busy ? 'Sincronizando…' : result ? 'Volver a sincronizar' : 'Conectar y descargar entrenamientos'}</button>
          <button className="secondary-action" onClick={() => !busy && onClose()} disabled={busy}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
