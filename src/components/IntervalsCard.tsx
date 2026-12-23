import { useState } from 'react';
import { forgetIcuKey, getIcuKey, saveIcuKey } from '../intervals.ts';

export default function IntervalsCard() {
  const [linked, setLinked] = useState(() => getIcuKey() !== '');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setBusy(true); setError('');
    try { await saveIcuKey(key); setKey(''); setLinked(true); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <section className="panel-card">
      <div className="section-heading compact"><h3>intervals.icu</h3></div>
      {linked ? <>
        <p className="mut">Cuenta conectada. Sube cada sesión desde Historial → Analizar sesión, y la HRV matutina desde su historial.</p>
        <button className="secondary-action" onClick={() => { forgetIcuKey(); setLinked(false); }}>Desconectar</button>
      </> : <>
        <p className="mut">Pega tu clave API personal (intervals.icu → Settings, al final de la página). Se guarda en este teléfono.</p>
        <label className="field">Clave API<input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} /></label>
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="primary-action" onClick={save} disabled={busy || !key.trim()}>{busy ? 'Comprobando…' : 'Conectar cuenta'}</button>
      </>}
    </section>
  );
}
