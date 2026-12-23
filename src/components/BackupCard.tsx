import { useState } from 'react';
import { exportBackup, importFiles } from '../backup.ts';

export default function BackupCard({ onImported }: { onImported: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  async function run(task: () => Promise<string>) {
    setBusy(true); setMsg('');
    try { setMsg(await task()); } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  }
  return (
    <section className="panel-card">
      <div className="section-heading compact"><h3>Respaldo de datos</h3></div>
      <p className="mut">Guarda tus entrenamientos en un archivo, en Drive o en Descargas, antes de desinstalar o cambiar de teléfono.</p>
      <button className="primary-action" disabled={busy} onClick={() => run(exportBackup)}>Exportar todo</button>
      <label className="field">Importar respaldo, sesiones .json o RR matutinos .txt
        <input type="file" multiple disabled={busy} onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void run(async () => { const r = await importFiles(files); onImported(); return r; });
        }} />
      </label>
      {msg && <p className="mut" role="status">{msg}</p>}
    </section>
  );
}
