import { useEffect, useMemo, useRef, useState } from 'react';
import { HrSensor, emptyMeta, type BleMeta } from './ble.ts';
import Morning from './Morning.tsx';
import { Recorder, summarize, type HrSample } from './core/recorder.ts';
import { fullHrv } from './core/hrv.ts';
import { parseHeartRateMeasurement, type HrPacket } from './core/hr.ts';
import { computeZonesAndTrimp, zoneBounds, type AthleteProfile } from './core/analytics.ts';
import { DemoGenerator } from './core/demo.ts';
import type { Sport } from './core/fit.ts';
import {
  clearAllData, clearSnapshot, deleteSession, listSessions, loadProfile, loadSnapshot,
  loadTheme, saveProfile, saveSession, saveSnapshot, saveTheme, type SessionMeta
} from './storage.ts';
import { HrLiveChart, ZoneBars } from './components/Charts.tsx';
import DiagnosticsSheet from './components/DiagnosticsSheet.tsx';
import SettingsSheet from './components/SettingsSheet.tsx';
import SessionDetailSheet from './components/SessionDetailSheet.tsx';
import MetricLabel from './components/MetricLabel.tsx';
import { IconBattery, IconCpu, IconFlag, IconHeart, IconSettings, IconShare, IconTrash } from './components/Icons.tsx';

const fmtDur = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
};
const ZONE_META = [
  { name: 'Z1', color: '#64748b' }, { name: 'Z2', color: '#38bdf8' }, { name: 'Z3', color: '#34d399' },
  { name: 'Z4', color: '#fbbf24' }, { name: 'Z5', color: '#ff5a79' }
];
const SPORT_NAME: Record<Sport, string> = {
  training: 'Entrenamiento', running: 'Correr', cycling: 'Ciclismo', generic: 'Genérico'
};

export default function App() {
  const sensor = useRef(new HrSensor());
  const rec = useRef(new Recorder());
  const previewHr = useRef<HrSample[]>([]);
  const recording = useRef(false);
  const t0 = useRef(0);
  const wake = useRef<WakeLockSentinel | null>(null);

  const [state, setState] = useState('Sin conexión');
  const [connected, setConnected] = useState(false);
  const [meta, setMeta] = useState<BleMeta>(emptyMeta());
  const [lastPacket, setLastPacket] = useState<HrPacket | null>(null);
  const [hr, setHr] = useState<number | null>(null);
  const [isRec, setIsRec] = useState(false);
  const [dur, setDur] = useState(0);
  const [tick, setTick] = useState(0);
  const [sport, setSport] = useState<Sport>('training');
  const [sessions, setSessions] = useState<SessionMeta[]>(listSessions());
  const [pending, setPending] = useState<Recorder | null>(loadSnapshot());
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState<'train' | 'morning'>('train');
  const [profile, setProfile] = useState<AthleteProfile>(loadProfile());
  const [theme, setTheme] = useState<'dark' | 'light'>(loadTheme());
  const [showDiag, setShowDiag] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [detail, setDetail] = useState<SessionMeta | null>(null);
  const [histVersion, setHistVersion] = useState(0);

  useEffect(() => { document.documentElement.dataset.theme = theme; saveTheme(theme); }, [theme]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(''), 4500);
    return () => clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    const s = sensor.current;
    s.onState = (x) => { setState(x); setConnected(x.startsWith('Conectado') || x === 'Reconectando…'); };
    s.onMeta = setMeta;
    s.onRsc = (p) => { if (recording.current) rec.current.addRsc(p, Date.now()); };
    const unsub = s.subscribe((dv) => {
      const now = Date.now();
      const p = parseHeartRateMeasurement(dv);
      setLastPacket(p);
      if (recording.current) rec.current.addPacket(dv, now, profile);
      if (p.hr > 0 && p.contact !== false) {
        setHr(p.hr);
        previewHr.current = [...previewHr.current.slice(-600), { t: now, hr: p.hr }];
      } else setHr(null);
    });
    const tickId = setInterval(() => {
      if (recording.current) setDur(Math.floor((Date.now() - t0.current) / 1000));
      setTick((x) => x + 1);
    }, 1000);
    const snap = setInterval(() => { if (recording.current && rec.current.hr.length) saveSnapshot(rec.current); }, 10000);
    return () => { unsub(); clearInterval(tickId); clearInterval(snap); };
  }, []);

  const live = useMemo(() => {
    void tick;
    const r = rec.current;
    const full = r.rr.length > 30 ? fullHrv(r.rr.slice(-300).map((x) => x.ms), r.contactLoss) : null;
    const zt = computeZonesAndTrimp(r.hr, profile);
    return { full, zt, rrN: r.rr.length, laps: [...r.laps] };
  }, [tick, profile]);
  const bounds = useMemo(() => zoneBounds(profile), [profile]);
  const zoneIdx = hr === null ? -1 : bounds.findIndex(([lo, hi]) => hr >= lo && hr < hi);

  async function connect() {
    try { await sensor.current.connect(); } catch (e) { setToast('Error BLE: ' + String(e)); setState('Error'); }
  }
  function toggleDemo() {
    const s = sensor.current;
    if (s.demo) { s.stopDemo(); setConnected(false); }
    else { s.startDemo(tab === 'morning' ? 'morning' : 'train'); setConnected(true); }
    setShowSettings(false);
  }
  async function toggleRec() {
    if (!recording.current) {
      rec.current = new Recorder();
      previewHr.current = [];
      recording.current = true; t0.current = Date.now(); setIsRec(true); setDur(0);
      try { wake.current = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* sin wake lock */ }
    } else {
      recording.current = false; setIsRec(false);
      try { await wake.current?.release(); } catch { /* nada */ }
      const r = rec.current;
      if (r.hr.length < 5) { setToast('Grabación demasiado corta, descartada.'); return; }
      try {
        await saveSession(r, sport, { deviceName: sensor.current.name, deviceFirmware: meta.deviceInfo.firmware, isDemo: sensor.current.demo });
        setSessions(listSessions());
        const s = summarize(r, profile);
        setToast(`Guardada: ${fmtDur(s.durSec)}, FC media ${s.avgHr}, TRIMP ${s.trimpBanister.toFixed(1)}.`);
      } catch (e) { setToast('No se pudo guardar: ' + String(e)); saveSnapshot(r); setPending(r); }
    }
  }
  function addLap(kind: 'lap' | 'rest') {
    if (!recording.current) return;
    rec.current.addLap(Date.now(), kind);
    setToast(kind === 'rest' ? 'Descanso marcado: midiendo HRR…' : 'Lap marcado');
    setTick((x) => x + 1);
  }
  async function recover() {
    if (!pending) return;
    try { await saveSession(pending, sport); setSessions(listSessions()); setPending(null); setToast('Sesión recuperada y guardada.'); }
    catch (e) { setToast('No se pudo guardar: ' + String(e)); }
  }
  async function loadSampleData() {
    const gen = new DemoGenerator('train');
    const r = new Recorder();
    const start = Date.now() - 1800_000;
    for (let s = 0; s < 1800; s++) {
      r.addPacket(gen.nextPacket(), start + s * 1000);
      if (s === 900) r.addLap(start + s * 1000, 'rest', 'Descanso 1');
    }
    try {
      await saveSession(r, 'training', { deviceName: 'Demo', isDemo: true });
      setSessions(listSessions()); setShowSettings(false); setToast('Sesión de ejemplo creada.');
    } catch (e) { setToast(String(e)); }
  }

  return (
    <main>
      <div className="topbar">
        <h1><IconHeart className={hr ? 'pulse' : ''} /> XOSS Recorder</h1>
        <div className="actions">
          {meta.battery !== null && <span className="pill"><IconBattery size={15} /> {meta.battery}%</span>}
          <button className="icon-btn" onClick={() => setShowDiag(true)} aria-label="Diagnóstico BLE"><IconCpu /></button>
          <button className="icon-btn" onClick={() => setShowSettings(true)} aria-label="Ajustes"><IconSettings /></button>
        </div>
      </div>
      <nav className="tabs">
        <button className={tab === 'train' ? '' : 'sec'} onClick={() => setTab('train')}>Entreno</button>
        <button className={tab === 'morning' ? '' : 'sec'} onClick={() => setTab('morning')}>Mañana (HRV)</button>
      </nav>
      <div hidden={tab !== 'morning'}>
        <Morning sensor={sensor.current} connected={connected} isDemo={sensor.current.demo} histVersion={histVersion} onToast={setToast} />
      </div>
      <div hidden={tab !== 'train'}>
        <section className="card">
          <div className="big">{hr ?? '--'}<small> ppm{zoneIdx >= 0 ? ` · ${ZONE_META[zoneIdx].name}` : ''}</small></div>
          <div className="mut"><span className={`dot ${connected ? 'on' : ''}`} /> {state}
            {lastPacket?.contact === false && ' · sin contacto con la piel'}
            {meta.rsc && ` · ${meta.rsc.cadenceSpm} spm`}
          </div>
          <HrLiveChart samples={isRec ? rec.current.hr : previewHr.current} laps={live.laps} bounds={bounds} />
        </section>
        <section className="card grid">
          <div><b>{fmtDur(dur)}</b><MetricLabel label="duración" info="Tiempo transcurrido desde el inicio de la grabación. No equivale necesariamente al tiempo en movimiento." /></div>
          <div><b>{live.rrN}</b><MetricLabel label="latidos RR" info="Número de intervalos entre latidos recibidos por Bluetooth. Es la serie usada para calcular HRV." /></div>
          <div><b>{live.full ? live.full.rmssd.toFixed(0) : '--'}</b><MetricLabel label="RMSSD ms" info="Variabilidad de corto plazo derivada de diferencias sucesivas RR. En reposo, una tendencia personal estable suele ser más útil que comparar con otras personas." /></div>
          <div><b>{live.full?.dfa?.valid ? live.full.dfa.alpha1.toFixed(2) : '--'}</b><MetricLabel label="DFA α1" info="Exponente de correlación fractal de corto plazo. En ejercicio se ha explorado como indicador de transición fisiológica; valores 0.75 y 0.50 son referencias aproximadas, no umbrales diagnósticos." /></div>
          <div><b>{live.zt.trimpBanister.toFixed(1)}</b><MetricLabel label="TRIMP" info="Carga interna acumulada a partir de duración e intensidad de FC. Banister pondera exponencialmente la reserva cardíaca." /></div>
          <div><b>{live.full?.freq ? live.full.freq.edrRpm.toFixed(0) : '--'}</b><MetricLabel label="resp. rpm" info="Frecuencia respiratoria estimada mediante EDR a partir de la modulación de los intervalos RR. Puede ser imprecisa durante movimiento o señal ruidosa." /></div>
          <div><b>{live.full ? live.full.sqi.artifactPct.toFixed(0) : '--'}</b><MetricLabel label="artefactos %" info="Porcentaje de intervalos RR descartados por valores improbables o irregularidades. Un porcentaje alto reduce la confianza en métricas HRV." /></div>
          <div><b>{rec.current.energyKj != null ? rec.current.energyKj.toFixed(1) : '--'}</b><MetricLabel label={`energía kJ ${rec.current.energySource === 'estimated' ? '· estimada' : rec.current.energySource === 'sensor' ? '· banda' : ''}`} info="Energía acumulada. Si la banda envía el campo BLE Energy Expended, se muestra la lectura del sensor; si no, se usa una estimación basada en FC, edad, peso y sexo. La estimación no es calorimetría." /></div>
        </section>
        {isRec && <section className="card"><ZoneBars zones={live.zt.zones} /></section>}
        <div className="row">
          <button onClick={connect} disabled={connected}>{connected ? 'Banda conectada' : 'Conectar banda'}</button>
          <button className={isRec ? 'stop' : 'sec'} onClick={toggleRec} disabled={!connected}>{isRec ? '■ Detener y guardar' : '● Grabar'}</button>
          {isRec && <button className="sec" onClick={() => addLap('lap')}><IconFlag /> Lap</button>}
          {isRec && <button className="sec" onClick={() => addLap('rest')}><IconFlag /> Descanso/HRR</button>}
        </div>
        <div className="row">
          <select value={sport} onChange={(e) => setSport(e.target.value as Sport)} disabled={isRec} aria-label="Deporte">
            {(Object.keys(SPORT_NAME) as Sport[]).map((k) => <option key={k} value={k}>{SPORT_NAME[k]}</option>)}
          </select>
        </div>
        {pending && (
          <section className="card">
            <p>Hay una grabación sin guardar de una sesión anterior ({pending.hr.length} muestras).</p>
            <div className="row">
              <button className="sec" onClick={recover}>Recuperar</button>
              <button className="sec" onClick={() => { clearSnapshot(); setPending(null); }}>Descartar</button>
            </div>
          </section>
        )}
        <h2>Sesiones</h2>
        {sessions.length === 0 && <p className="mut">Aún no hay sesiones.</p>}
        {sessions.map((s) => (
          <section className="card" key={s.id}>
            <b>{new Date(s.startMs).toLocaleString()}</b>
            <div className="mut">
              {fmtDur(s.durSec)} · FC {s.avgHr}/{s.maxHr} · {s.rrCount} RR
              {s.rmssd != null ? ` · RMSSD ${s.rmssd.toFixed(0)} ms` : ''}
              {s.trimpBanister != null ? ` · TRIMP ${s.trimpBanister.toFixed(0)}` : ''}
              {s.isDemo ? ' · demo' : ''}
            </div>
            <div className="row">
              <button className="sec" onClick={() => setDetail(s)}>Detalle</button>
              <button className="sec" onClick={() => setDetail(s)}><IconShare /> Exportar</button>
              <button className="sec" onClick={async () => { await deleteSession(s); setSessions(listSessions()); }}><IconTrash /> Borrar</button>
            </div>
          </section>
        ))}
      </div>
      <DiagnosticsSheet open={showDiag} onClose={() => setShowDiag(false)} connected={connected}
        sensorName={sensor.current.name} meta={meta} lastPacket={lastPacket} />
      <SettingsSheet open={showSettings} onClose={() => setShowSettings(false)}
        profile={profile} onProfileChange={(p) => { setProfile(p); saveProfile(p); }}
        theme={theme} onThemeChange={setTheme}
        isDemo={sensor.current.demo} onToggleDemo={toggleDemo}
        onLoadSampleData={loadSampleData}
        onClearAll={() => { clearAllData(); setSessions([]); setHistVersion((v) => v + 1); setShowSettings(false); setToast('Datos borrados.'); }} />
      <SessionDetailSheet session={detail} onClose={() => setDetail(null)} onToast={setToast} />
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
