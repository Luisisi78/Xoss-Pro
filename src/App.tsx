import { useEffect, useMemo, useRef, useState } from 'react';
import { HrSensor, emptyMeta, type BleMeta } from './ble.ts';
import Morning from './Morning.tsx';
import { Recorder, summarize, type HrSample } from './core/recorder.ts';
import { fullHrv } from './core/hrv.ts';
import { parseHeartRateMeasurement, type HrPacket } from './core/hr.ts';
import { computeZonesAndTrimp, zoneBounds, summarizeTrainingLoad, type AthleteProfile } from './core/analytics.ts';
import { DemoGenerator } from './core/demo.ts';
import type { Sport } from './core/fit.ts';
import {
  clearAllData, clearSnapshot, deleteSession, listSessions, loadProfile, loadSnapshot,
  loadTheme, saveProfile, saveSession, saveSnapshot, saveTheme, type SessionMeta
} from './storage.ts';
import { HrLiveChart, ZoneBars, PoincareChart, SpectrumChart } from './components/Charts.tsx';
import { startBackgroundRecording, stopBackgroundRecording } from './nativeBackground.ts';
import DiagnosticsSheet from './components/DiagnosticsSheet.tsx';
import SettingsSheet from './components/SettingsSheet.tsx';
import SessionDetailSheet from './components/SessionDetailSheet.tsx';
import MetricLabel from './components/MetricLabel.tsx';
import BackupCard from './components/BackupCard.tsx';
import IntervalsCard from './components/IntervalsCard.tsx';
import { clearIcuSent } from './intervals.ts';
import MemorySyncSheet from './components/MemorySyncSheet.tsx';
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
  const [tab, setTab] = useState<'home' | 'train' | 'history' | 'lab' | 'profile'>('home');
  const [showMorning, setShowMorning] = useState(false);
  const [showMemoryGuide, setShowMemoryGuide] = useState(false);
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
  const trainingLoad = useMemo(() => summarizeTrainingLoad(sessions), [sessions]);
  const zoneIdx = hr === null ? -1 : bounds.findIndex(([lo, hi]) => hr >= lo && hr < hi);

  async function connect() {
    try { await sensor.current.connect(); } catch (e) { setToast('Error BLE: ' + String(e)); setState('Error'); }
  }
  function toggleDemo() {
    const s = sensor.current;
    if (s.demo) { s.stopDemo(); setConnected(false); }
    else { s.startDemo('train'); setConnected(true); }
    setShowSettings(false);
  }
  async function toggleRec() {
    if (!recording.current) {
      rec.current = new Recorder();
      previewHr.current = [];
      recording.current = true; t0.current = Date.now(); setIsRec(true); setDur(0);
      const backgroundReady = await startBackgroundRecording();
      if (!backgroundReady) setToast('Grabación iniciada. Android puede limitarla en segundo plano; revisa permisos y batería.');
    } else {
      recording.current = false; setIsRec(false);
      await stopBackgroundRecording();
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

  const navItems = [
    { id: 'home', icon: '⌂', label: 'Inicio' },
    { id: 'train', icon: '◉', label: 'Entreno' },
    { id: 'history', icon: '▤', label: 'Historial' },
    { id: 'lab', icon: '⌁', label: 'Laboratorio' },
    { id: 'profile', icon: '◌', label: 'Perfil' }
  ] as const;
  const latest = sessions[0];
  const liveHr = hr ?? '--';
  const liveRmssd = live.full?.rmssd;
  const dfa = live.full?.dfa?.valid ? live.full.dfa.alpha1 : null;

  return (
    <main className="app-shell">
      <header className="topbar app-header">
        <div className="brand-lockup">
          <div className="brand-mark">X</div>
          <div><h1>XOSS <span>PRO</span></h1><p>SPORT SCIENCE PLATFORM</p></div>
        </div>
        <div className="actions">
          <span className={`connection-chip ${connected ? 'is-connected' : ''}`}><i />{connected ? 'CONECTADO' : 'SIN CONEXIÓN'}</span>
          {meta.battery !== null && <span className="pill"><IconBattery size={14} />{meta.battery}%</span>}
          <button className="icon-btn" onClick={() => setShowDiag(true)} aria-label="Diagnóstico BLE"><IconCpu /></button>
          <button className="icon-btn" onClick={() => setShowSettings(true)} aria-label="Ajustes"><IconSettings /></button>
        </div>
      </header>

      <div className="page-heading">
        <div><span className="eyebrow">{tab === 'home' ? 'CENTRO DE RENDIMIENTO' : tab === 'train' ? 'SESIÓN EN VIVO' : tab === 'history' ? 'REGISTRO DE ACTIVIDAD' : tab === 'lab' ? 'ANÁLISIS AVANZADO' : 'CONFIGURACIÓN PERSONAL'}</span>
        <h2>{tab === 'home' ? 'Resumen' : tab === 'train' ? 'Entrenamiento' : tab === 'history' ? 'Historial' : tab === 'lab' ? 'Laboratorio' : 'Tu perfil'}</h2></div>
        {isRec && <span className="recording-badge"><i /> GRABANDO · {fmtDur(dur)}</span>}
      </div>

      {tab === 'home' && <div className="page-content">
        <section className="hero-card">
          <div className="hero-top"><div><span className="eyebrow">FRECUENCIA CARDÍACA ACTUAL</span><div className="hero-number">{liveHr}<small> ppm</small></div></div><div className="hero-status"><span className={`status-orb ${connected ? 'active' : ''}`} /><span>{connected ? 'Sensor conectado' : 'Conecta tu banda'}</span>{lastPacket?.contact === false && <small>Revisa el contacto</small>}</div></div>
          <HrLiveChart samples={isRec ? rec.current.hr : previewHr.current} laps={live.laps} bounds={bounds} height={118} />
          <div className="hero-foot"><span>SEÑAL EN TIEMPO REAL</span><button className="text-action" onClick={() => setTab('train')}>Abrir entrenamiento →</button></div>
        </section>
        <div className="section-heading"><div><span className="eyebrow">MÉTRICAS CLAVE</span><h3>Estado fisiológico</h3></div><span className="live-caption">● ACTUALIZADO EN VIVO</span></div>
        <section className="metric-grid">
          <div className="metric-card metric-feature"><span className="metric-kicker">VARIABILIDAD</span><b>{liveRmssd != null ? liveRmssd.toFixed(0) : '—'}<small> ms</small></b><MetricLabel label="RMSSD" info="Variabilidad de corto plazo calculada a partir de diferencias sucesivas entre intervalos RR. Durante ejercicio no debe interpretarse como HRV matutina." /></div>
          <div className="metric-card"><span className="metric-kicker">COMPLEJIDAD</span><b>{dfa != null ? dfa.toFixed(2) : '—'}</b><MetricLabel label="DFA α1" info="Exponente fractal de corto plazo. Su interpretación durante ejercicio requiere señal suficiente y protocolo consistente." /></div>
          <div className="metric-card"><span className="metric-kicker">CARGA INTERNA</span><b>{live.zt.trimpBanister.toFixed(1)}</b><MetricLabel label="TRIMP Banister" info="Carga acumulada estimada con duración e intensidad de frecuencia cardíaca." /></div>
          <div className="metric-card"><span className="metric-kicker">RESPIRACIÓN</span><b>{live.full?.freq ? live.full.freq.edrRpm.toFixed(1) : '—'}<small> rpm</small></b><MetricLabel label="EDR" info="Frecuencia respiratoria estimada a partir de la modulación de RR; no es una medición directa." /></div>
        </section>
        <section className="panel-card">
          <div className="section-heading compact"><div><span className="eyebrow">CARGA DE ENTRENAMIENTO</span><h3>Últimos 28 días</h3></div><button className="text-action" onClick={() => setTab('history')}>Ver historial →</button></div>
          <div className="load-grid"><div><b>{trainingLoad.trimp7.toFixed(0)}</b><span>TRIMP · 7 días</span></div><div><b>{trainingLoad.trimp28.toFixed(0)}</b><span>TRIMP · 28 días</span></div><div><b>{trainingLoad.acuteChronicRatio != null ? trainingLoad.acuteChronicRatio.toFixed(2) : '—'}</b><span>Aguda / crónica</span></div></div>
          <p className="micro-note">Indicadores descriptivos; no representan por sí solos riesgo de lesión ni preparación.</p>
        </section>
        <section className="quick-actions">
          <button className="primary-action" onClick={connect} disabled={connected}><IconHeart />{connected ? 'Banda conectada' : 'Conectar XOSS'}</button>
          <button className="secondary-action" onClick={() => setTab('train')}>Ir a entrenar <span>↗</span></button>
        </section>
        {latest && <section className="panel-card last-session"><div className="section-heading compact"><div><span className="eyebrow">ACTIVIDAD RECIENTE</span><h3>Última sesión</h3></div><button className="text-action" onClick={() => setTab('history')}>Todas →</button></div><b>{new Date(latest.startMs).toLocaleDateString()} · {fmtDur(latest.durSec)}</b><p className="mut">FC media {latest.avgHr} ppm · máxima {latest.maxHr} ppm · RMSSD {latest.rmssd?.toFixed(0) ?? '—'} ms</p></section>}
      </div>}

      {tab === 'train' && <div className="page-content">
        <section className="training-live-card">
          <div className="live-card-head"><div><span className="eyebrow">MONITOR EN TIEMPO REAL</span><div className="live-bpm">{liveHr}<small> ppm</small></div></div><div className={`signal-state ${connected ? 'good' : ''}`}><i />{state}</div></div>
          <HrLiveChart samples={isRec ? rec.current.hr : previewHr.current} laps={live.laps} bounds={bounds} height={170} />
          <div className="chart-legend"><span><i /> Frecuencia cardíaca</span><span>{zoneIdx >= 0 ? ZONE_META[zoneIdx].name : '—'} · Zona actual</span></div>
        </section>
        <section className="metric-grid compact-grid">
          <div className="metric-card"><span className="metric-kicker">DURACIÓN</span><b>{fmtDur(dur)}</b></div>
          <div className="metric-card"><span className="metric-kicker">INTERVALOS RR</span><b>{live.rrN}</b></div>
          <div className="metric-card"><span className="metric-kicker">RMSSD</span><b>{liveRmssd != null ? liveRmssd.toFixed(1) : '—'}<small> ms</small></b></div>
          <div className="metric-card"><span className="metric-kicker">ENERGÍA</span><b>{rec.current.energyKj != null ? rec.current.energyKj.toFixed(1) : '—'}<small> kJ</small></b></div>
        </section>
        <section className="panel-card device-memory-card">
          <div className="section-heading compact"><div><span className="eyebrow">MEMORIA INTERNA DEL SENSOR</span><h3>Entrenar sin teléfono</h3></div><span className="memory-capacity">48 H</span></div>
          <p className="mut">Descarga los entrenamientos que la banda guardó sin teléfono. XOSS Pro intenta leer el índice FIT y transferir cada archivo por Bluetooth.</p>
          <button className="secondary-action" onClick={() => setShowMemoryGuide(true)}>Conectar y descargar archivos FIT <span>↗</span></button>
          <p className="micro-note">No borra archivos del sensor. Los entrenamientos ya importados se omiten automáticamente.</p>
        </section>
        <section className="panel-card">
          <div className="section-heading compact"><div><span className="eyebrow">CONTROL DE SESIÓN</span><h3>{isRec ? 'Grabación activa' : 'Preparado para entrenar'}</h3></div><span className={`recording-badge ${isRec ? '' : 'muted-badge'}`}>{isRec ? '● REC' : 'EN ESPERA'}</span></div>
          <label className="select-label">TIPO DE ACTIVIDAD<select value={sport} onChange={(e) => setSport(e.target.value as Sport)} disabled={isRec}>{(Object.keys(SPORT_NAME) as Sport[]).map((k) => <option key={k} value={k}>{SPORT_NAME[k]}</option>)}</select></label>
          <div className="control-row"><button className="primary-action" onClick={connected ? toggleRec : connect} disabled={isRec ? false : false}>{isRec ? '■ Detener y guardar' : connected ? '● Iniciar grabación' : '♡ Conectar banda'}</button>{isRec && <><button className="secondary-action" onClick={() => addLap('lap')}><IconFlag /> Lap</button><button className="secondary-action" onClick={() => addLap('rest')}>HRR</button></>}</div>
          {!connected && <p className="micro-note">Conecta la banda XOSS antes de iniciar la grabación.</p>}
          {isRec && <p className="background-running-note">● Servicio Android activo: la grabación puede continuar con la pantalla apagada. No fuerces el cierre de XOSS Pro.</p>}
        </section>
        {isRec && <section className="panel-card"><div className="section-heading compact"><h3>Distribución por zonas</h3></div><ZoneBars zones={live.zt.zones} /></section>}
        {pending && <section className="panel-card"><b>Grabación recuperable</b><p className="mut">{pending.hr.length} muestras pendientes.</p><div className="row"><button className="secondary-action" onClick={recover}>Recuperar sesión</button><button className="secondary-action" onClick={() => { clearSnapshot(); setPending(null); }}>Descartar</button></div></section>}
      </div>}

      {tab === 'history' && <div className="page-content">
        <section className="history-summary"><div><span className="eyebrow">VOLUMEN DE REGISTRO</span><b>{sessions.length}</b><span>sesiones guardadas</span></div><div><span className="eyebrow">CARGA 28 DÍAS</span><b>{trainingLoad.trimp28.toFixed(0)}</b><span>TRIMP acumulado</span></div></section>
        <div className="section-heading"><div><span className="eyebrow">TODAS TUS ACTIVIDADES</span><h3>Sesiones</h3></div><span className="live-caption">{sessions.length} REGISTROS</span></div>
        {sessions.length === 0 && <div className="empty-state"><span>◷</span><b>Aún no hay sesiones</b><p>Cuando guardes un entrenamiento aparecerá aquí.</p><button className="secondary-action" onClick={() => setTab('train')}>Comenzar entrenamiento</button></div>}
        {sessions.map((s) => <section className="session-card" key={s.id}><div className="session-card-top"><div><span className="eyebrow">{s.isDemo ? 'SESIÓN DE DEMOSTRACIÓN' : SPORT_NAME[s.sport]}</span><b>{new Date(s.startMs).toLocaleDateString(undefined,{day:'2-digit',month:'short',year:'numeric'})}</b><span className="mut">{new Date(s.startMs).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})} · {fmtDur(s.durSec)}</span></div><span className="session-pulse">♥</span></div><div className="session-stats"><div><b>{s.avgHr}</b><span>FC media</span></div><div><b>{s.maxHr}</b><span>FC máxima</span></div><div><b>{s.rmssd?.toFixed(0) ?? '—'}</b><span>RMSSD ms</span></div><div><b>{s.trimpBanister?.toFixed(0) ?? '—'}</b><span>TRIMP</span></div></div><div className="session-actions"><button className="secondary-action" onClick={() => setDetail(s)}>Analizar sesión ↗</button><button className="icon-btn danger-icon" onClick={async () => { await deleteSession(s); setSessions(listSessions()); }} aria-label="Borrar sesión"><IconTrash /></button></div></section>)}
      </div>}

      {tab === 'lab' && <div className="page-content">
        <section className="lab-intro"><span className="eyebrow">SPORT SCIENCE · HRV</span><h3>De los latidos a la fisiología.</h3><p>Indicadores derivados de los intervalos RR recibidos por tu banda. La calidad y duración de la señal determinan qué métricas son interpretables.</p></section>
        <div className="section-heading"><div><span className="eyebrow">ANÁLISIS DE LA SEÑAL ACTUAL</span><h3>Variabilidad cardíaca</h3></div><span className="live-caption">{live.rrN} RR</span></div>
        <section className="metric-grid">
          <div className="metric-card"><span className="metric-kicker">RMSSD</span><b>{liveRmssd != null ? liveRmssd.toFixed(1) : '—'}<small> ms</small></b><MetricLabel label="Actividad parasimpática" info="RMSSD resume variaciones sucesivas de RR. Durante ejercicio cambia con intensidad y movimiento; para readiness usa mediciones matutinas estandarizadas." /></div>
          <div className="metric-card"><span className="metric-kicker">SDNN</span><b>{live.full ? live.full.sdnn.toFixed(1) : '—'}<small> ms</small></b><MetricLabel label="Variabilidad global" info="Desviación estándar de los intervalos RR limpios. Depende mucho de la duración del registro." /></div>
          <div className="metric-card"><span className="metric-kicker">Poincaré SD1</span><b>{live.full?.poincare ? live.full.poincare.sd1.toFixed(1) : '—'}</b><MetricLabel label="Variabilidad corta" info="Dispersión perpendicular a la línea de identidad en el diagrama Poincaré." /></div>
          <div className="metric-card"><span className="metric-kicker">Poincaré SD2</span><b>{live.full?.poincare ? live.full.poincare.sd2.toFixed(1) : '—'}</b><MetricLabel label="Variabilidad larga" info="Dispersión a lo largo de la línea de identidad del diagrama Poincaré." /></div>
          <div className="metric-card"><span className="metric-kicker">DFA α1</span><b>{dfa != null ? dfa.toFixed(2) : '—'}</b><MetricLabel label="Correlación fractal" info="La interpretación de DFA α1 durante ejercicio requiere suficientes intervalos RR limpios y un protocolo controlado." /></div>
          <div className="metric-card"><span className="metric-kicker">ARTEFACTOS</span><b>{live.full ? live.full.sqi.artifactPct.toFixed(1) : '—'}<small> %</small></b><MetricLabel label="Calidad RR" info="Porcentaje de intervalos descartados por el filtro de calidad. Una señal con artefactos puede invalidar análisis avanzados." /></div>
        </section>
        {live.full?.poincare && <section className="panel-card"><div className="section-heading compact"><h3>Diagrama Poincaré</h3><span className="live-caption">RRn · RRn+1</span></div><div className="chart-frame"><PoincareChart data={live.full.poincare} height={210} /></div></section>}
        {live.full?.freq && <section className="panel-card"><div className="section-heading compact"><h3>Espectro de frecuencia</h3><span className="live-caption">LF / HF</span></div><div className="chart-frame"><SpectrumChart freq={live.full.freq} height={170} /></div><div className="load-grid"><div><b>{live.full.freq.lfHfRatio.toFixed(2)}</b><span>LF/HF</span></div><div><b>{live.full.freq.edrRpm.toFixed(1)}</b><span>EDR rpm</span></div></div></section>}
        {!live.full && <div className="empty-state"><span>⌁</span><b>Esperando señal RR suficiente</b><p>Conecta la banda y registra una sesión de al menos unos minutos para habilitar los análisis avanzados. Algunas métricas requieren series más largas y limpias.</p></div>}
        <section className="panel-card"><div className="section-heading compact"><div><span className="eyebrow">MEDICIÓN ESTANDARIZADA</span><h3>HRV matutina</h3></div></div><p className="mut">Realiza una lectura en reposo para construir tu línea base personal y comparar tendencias de recuperación.</p><button className="secondary-action" onClick={() => setShowMorning((v) => !v)}>{showMorning ? 'Ocultar lectura' : 'Abrir lectura matutina'} ↓</button>{showMorning && <Morning sensor={sensor.current} connected={connected} isDemo={sensor.current.demo} histVersion={histVersion} onToast={setToast} />}</section>
      </div>}

      {tab === 'profile' && <div className="page-content">
        <section className="profile-hero"><div className="profile-avatar">XP</div><div><span className="eyebrow">PERFIL DEL ATLETA</span><h3>Configuración fisiológica</h3><p>Personaliza tus zonas y cálculos de carga.</p></div></section>
        <section className="panel-card profile-summary"><div><span>FC máxima</span><b>{profile.hrMax} ppm</b></div><div><span>FC reposo</span><b>{profile.hrRest} ppm</b></div><div><span>Método de zonas</span><b>{profile.zoneMethod === 'karvonen' ? 'Karvonen' : '% FC máxima'}</b></div><div><span>Umbrales</span><b>{profile.vt1Hr ?? '—'} / {profile.vt2Hr ?? '—'} ppm</b></div></section>
        <section className="panel-card"><div className="section-heading compact"><div><span className="eyebrow">PERSONALIZACIÓN</span><h3>Perfil y preferencias</h3></div></div><p className="mut">Configura FC máxima, FC en reposo, edad, peso, estatura, sexo, VT1, VT2 y tema visual.</p><button className="primary-action" onClick={() => setShowSettings(true)}><IconSettings /> Editar perfil fisiológico</button></section>
        <section className="panel-card"><div className="section-heading compact"><div><span className="eyebrow">SENSOR BLUETOOTH</span><h3>Diagnóstico XOSS</h3></div></div><p className="mut">Consulta servicios BLE, batería, firmware y características notificadas por la banda.</p><button className="secondary-action" onClick={() => setShowDiag(true)}><IconCpu /> Diagnóstico del sensor</button></section>
        <BackupCard onImported={() => { setSessions(listSessions()); setProfile(loadProfile()); setHistVersion((v) => v + 1); }} />
        <IntervalsCard />
        <section className="panel-card"><span className="eyebrow">ACERCA DE</span><h3>XOSS Pro</h3><p className="micro-note">Plataforma personal de registro y análisis fisiológico. Las métricas son herramientas descriptivas y no sustituyen pruebas clínicas o fisiológicas supervisadas.</p></section>
      </div>}

      <nav className="bottom-nav" aria-label="Navegación principal">
        {navItems.map((item) => <button key={item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}><span className="nav-glyph">{item.icon}</span><span>{item.label}</span></button>)}
      </nav>

      <MemorySyncSheet open={showMemoryGuide} onClose={() => setShowMemoryGuide(false)}
        canSync={!isRec}
        onPrepare={async () => { if (connected) { await sensor.current.disconnect(); setConnected(false); setState('Desconectado · lista para sincronizar'); } }}
        onImported={() => { setSessions(listSessions()); setHistVersion((v) => v + 1); }} />
      <DiagnosticsSheet open={showDiag} onClose={() => setShowDiag(false)} connected={connected}
        sensorName={sensor.current.name} meta={meta} lastPacket={lastPacket} />
      <SettingsSheet open={showSettings} onClose={() => setShowSettings(false)}
        profile={profile} onProfileChange={(p) => { setProfile(p); saveProfile(p); }}
        theme={theme} onThemeChange={setTheme}
        isDemo={sensor.current.demo} onToggleDemo={toggleDemo}
        onLoadSampleData={loadSampleData}
        onClearAll={() => { clearAllData(); clearIcuSent(); setSessions([]); setHistVersion((v) => v + 1); setShowSettings(false); setToast('Datos borrados.'); }} />
      <SessionDetailSheet session={detail} onClose={() => setDetail(null)} onToast={setToast} />
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}
