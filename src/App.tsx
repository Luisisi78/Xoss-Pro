import { useEffect, useRef, useState } from 'react';
import { HrSensor } from './ble';
import Morning from './Morning';
import { Recorder, summarize } from './core/recorder';
import { hrvMetrics } from './core/hrv';
import { parseHeartRateMeasurement } from './core/hr';
import type { Sport } from './core/fit';
import { clearSnapshot, deleteSession, listSessions, loadSnapshot, saveSession, saveSnapshot, shareSession, type SessionMeta } from './storage';

const fmtDur = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
};

export default function App() {
  const sensor = useRef(new HrSensor());
  const rec = useRef(new Recorder());
  const recording = useRef(false);
  const t0 = useRef(0);
  const wake = useRef<WakeLockSentinel | null>(null);

  const [state, setState] = useState('Sin conexión');
  const [connected, setConnected] = useState(false);
  const [hr, setHr] = useState<number | null>(null);
  const [isRec, setIsRec] = useState(false);
  const [dur, setDur] = useState(0);
  const [rrN, setRrN] = useState(0);
  const [rmssd, setRmssd] = useState<number | null>(null);
  const [art, setArt] = useState<number | null>(null);
  const [sport, setSport] = useState<Sport>('training');
  const [sessions, setSessions] = useState<SessionMeta[]>(listSessions());
  const [pending, setPending] = useState<Recorder | null>(loadSnapshot());
  const [msg, setMsg] = useState('');
  const [tab, setTab] = useState<'train' | 'morning'>('train');

  useEffect(() => {
    const s = sensor.current;
    s.onState = (x) => { setState(x); setConnected(x.startsWith('Conectado') || x === 'Reconectando…'); };
    const unsub = s.subscribe((dv) => {
      const p = parseHeartRateMeasurement(dv);
      if (recording.current) rec.current.addPacket(dv, Date.now());
      setHr(p.hr > 0 && p.contact !== false ? p.hr : null);
    });
    const tick = setInterval(() => {
      if (recording.current) setDur(Math.floor((Date.now() - t0.current) / 1000));
      setRrN(rec.current.rr.length);
      const m = hrvMetrics(rec.current.rr.slice(-120).map((x) => x.ms));
      setRmssd(m ? m.rmssd : null);
      setArt(m ? m.artifactPct : null);
    }, 1000);
    const snap = setInterval(() => { if (recording.current && rec.current.hr.length) saveSnapshot(rec.current); }, 10000);
    return () => { unsub(); clearInterval(tick); clearInterval(snap); };
  }, []);

  async function connect() {
    try { await sensor.current.connect(); } catch (e) { setMsg('Error BLE: ' + String(e)); setState('Error'); }
  }

  async function toggleRec() {
    if (!recording.current) {
      rec.current = new Recorder();
      recording.current = true; t0.current = Date.now(); setIsRec(true); setDur(0); setMsg('');
      try { wake.current = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* sin wake lock */ }
    } else {
      recording.current = false; setIsRec(false);
      try { await wake.current?.release(); } catch { /* nada */ }
      const r = rec.current;
      if (r.hr.length < 5) { setMsg('Grabación demasiado corta, descartada.'); return; }
      try {
        await saveSession(r, sport);
        setSessions(listSessions());
        const s = summarize(r);
        setMsg(`Guardada: ${fmtDur(s.durSec)}, FC media ${s.avgHr}, ${s.rrCount} RR.`);
      } catch (e) { setMsg('No se pudo guardar: ' + String(e)); saveSnapshot(r); setPending(r); }
    }
  }

  async function recover() {
    if (!pending) return;
    try { await saveSession(pending, sport); setSessions(listSessions()); setPending(null); setMsg('Sesión recuperada y guardada.'); }
    catch (e) { setMsg('No se pudo guardar: ' + String(e)); }
  }
  function discard() { clearSnapshot(); setPending(null); }

  return (
    <main>
      <h1>XOSS Recorder</h1>
      <nav className="tabs">
        <button className={tab === 'train' ? '' : 'sec'} onClick={() => setTab('train')}>Entreno</button>
        <button className={tab === 'morning' ? '' : 'sec'} onClick={() => setTab('morning')}>Mañana (HRV)</button>
      </nav>
      <div hidden={tab !== 'morning'}><Morning sensor={sensor.current} connected={connected} /></div>
      <div hidden={tab !== 'train'}>
      <section className="card">
        <div className="big">{hr ?? '--'}</div>
        <div className="mut">{state}</div>
      </section>
      <section className="card grid">
        <div><b>{fmtDur(dur)}</b><span>duración</span></div>
        <div><b>{rrN}</b><span>latidos RR</span></div>
        <div><b>{rmssd === null ? '--' : rmssd.toFixed(0)}</b><span>RMSSD ms</span></div>
        <div><b>{art === null ? '--' : art.toFixed(0)}</b><span>artefactos %</span></div>
      </section>
      <div className="row">
        <button onClick={connect} disabled={connected}>{connected ? 'Banda conectada' : 'Conectar banda'}</button>
        <button className={isRec ? 'stop' : 'sec'} onClick={toggleRec} disabled={!connected}>{isRec ? '■ Detener y guardar' : '● Grabar'}</button>
      </div>
      <div className="row">
        <select value={sport} onChange={(e) => setSport(e.target.value as Sport)} disabled={isRec}>
          <option value="training">Entrenamiento</option>
          <option value="running">Correr</option>
          <option value="cycling">Ciclismo</option>
          <option value="generic">Genérico</option>
        </select>
      </div>
      {msg && <p className="mut">{msg}</p>}
      {pending && (
        <section className="card">
          <p>Hay una grabación sin guardar de una sesión anterior ({pending.hr.length} muestras).</p>
          <div className="row"><button className="sec" onClick={recover}>Recuperar</button><button className="sec" onClick={discard}>Descartar</button></div>
        </section>
      )}
      <h2>Sesiones</h2>
      {sessions.length === 0 && <p className="mut">Aún no hay sesiones.</p>}
      {sessions.map((s) => (
        <section className="card" key={s.id}>
          <b>{new Date(s.startMs).toLocaleString()}</b>
          <div className="mut">{fmtDur(s.durSec)} · FC {s.avgHr} media / {s.maxHr} máx · {s.rrCount} RR{s.rmssd !== null ? ` · RMSSD ${s.rmssd.toFixed(0)} ms` : ''}</div>
          <div className="row">
            <button className="sec" onClick={() => shareSession(s).catch((e) => setMsg(String(e)))}>Compartir .fit</button>
            <button className="sec" onClick={async () => { await deleteSession(s); setSessions(listSessions()); }}>Borrar</button>
          </div>
        </section>
      ))}
      </div>
    </main>
  );
}
