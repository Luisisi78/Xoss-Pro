import { useEffect, useRef, useState } from 'react';
import type { HrSensor } from './ble.ts';
import { Recorder } from './core/recorder.ts';
import { parseHeartRateMeasurement } from './core/hr.ts';
import { analyzeMorning, analyzeOrthostatic, readiness, type OrthostaticResult, type Readiness, type ReadinessStatus } from './core/morning.ts';
import { TrendChart } from './components/Charts.tsx';
import { deleteMorning, listMorning, saveMorning, shareMorningRr, validLn, type MorningRecord } from './storage.ts';
import { uploadMorningToIcu, wasSent } from './intervals.ts';

const STAB = 60;
type Phase = 'idle' | 'stab' | 'meas';

const LABEL: Record<ReadinessStatus, string> = { 'sin-base': 'Construyendo base', normal: 'Dentro de tu rango', baja: 'Por debajo de tu rango', alta: 'Por encima de tu rango' };
const ADVICE: Record<ReadinessStatus, string> = {
  'sin-base': 'Necesitas al menos 5 lecturas válidas para tener tu línea base. Mide cada mañana en las mismas condiciones.',
  normal: 'Estás en tu rango habitual. No hay señal para cambiar el plan.',
  baja: 'HRV por debajo de lo habitual. Un día aislado dice poco; si se repite 2–3 días, considera bajar la carga o descansar.',
  alta: 'HRV por encima de lo habitual. Suele ser buena señal; si va con cansancio raro o FC en reposo alta, revisa la tendencia.'
};

function beepCue(freq = 880, durMs = 350) {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); ctx.close().catch(() => {}); }, durMs);
  } catch { /* audio bloqueado o no disponible */ }
}

export default function Morning({ sensor, connected, isDemo, histVersion, onToast }: {
  sensor: HrSensor; connected: boolean; isDemo: boolean; histVersion: number; onToast: (m: string) => void;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [left, setLeft] = useState(0);
  const [live, setLive] = useState<number | null>(null);
  const [measureSec, setMeasureSec] = useState(180);
  const [last, setLast] = useState<{ rec: MorningRecord; rd: Readiness } | null>(null);
  const [hist, setHist] = useState<MorningRecord[]>(listMorning());
  const [mode, setMode] = useState<'hrv' | 'ortho'>('hrv');
  const [ortho, setOrtho] = useState<OrthostaticResult | null>(null);
  useEffect(() => { setHist(listMorning()); }, [histVersion]);
  const [msg, setMsg] = useState('');
  const phaseRef = useRef<Phase>('idle');
  const rec = useRef(new Recorder());
  const t0 = useRef(0);
  const wake = useRef<WakeLockSentinel | null>(null);

  useEffect(() => sensor.subscribe((dv) => {
    const p = parseHeartRateMeasurement(dv);
    if (phaseRef.current !== 'idle') rec.current.addPacket(dv, Date.now());
    setLive(p.hr > 0 && p.contact !== false ? p.hr : null);
  }), [sensor]);

  async function finish(ms: number) {
    phaseRef.current = 'idle'; setPhase('idle');
    try { await wake.current?.release(); } catch { /* nada */ }
    if (mode === 'ortho') {
      const o = analyzeOrthostatic(rec.current, t0.current, STAB, 120, 120);
      setOrtho(o);
      setMsg(o.valid ? '' : 'Test no válido: ' + o.reason);
      onToast(o.valid ? `ΔFC ${o.deltaHr.toFixed(0)} ppm · 30:15 ${o.ratio3015?.toFixed(2)}` : 'Test ortostático no válido');
      return;
    }
    const res = analyzeMorning(rec.current, t0.current, STAB, ms);
    const rd = res.valid ? readiness(validLn(), res.lnRmssd) : readiness([], 0);
    const status: ReadinessStatus = res.valid ? rd.status : 'sin-base';
    try {
      const saved = await saveMorning(res, status, rd.z, isDemo);
      setLast({ rec: saved, rd }); setHist(listMorning());
      setMsg(res.valid ? '' : 'Lectura no válida: ' + res.reason + '. No cuenta para tu línea base.');
    } catch (e) { setMsg('No se pudo guardar: ' + String(e)); }
  }

  const active = phase !== 'idle';
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => {
      const el = (Date.now() - t0.current) / 1000;
      const totalSec = mode === 'ortho' ? STAB + 240 : STAB + measureSec;
      if (el >= totalSec) { clearInterval(id); void finish(measureSec); return; }
      if (mode === 'ortho' && el >= STAB + 120 && el < STAB + 121) beepCue();
      if (el < STAB) { phaseRef.current = 'stab'; setPhase('stab'); setLeft(Math.ceil(STAB - el)); }
      else { phaseRef.current = 'meas'; setPhase('meas'); setLeft(Math.ceil(totalSec - el)); }
    }, 500);
    return () => clearInterval(id);
  }, [active, measureSec, mode]);

  async function sendToIcu(h: MorningRecord) {
    const day = new Date(h.startMs).toLocaleDateString();
    if (!window.confirm(`Se escribirán HRV y FC en reposo del ${day} en intervals.icu. Si ya hay datos de ese día (p. ej. de un reloj), se reemplazan. ¿Continuar?`)) return;
    try { await uploadMorningToIcu(h); onToast('HRV enviada a intervals.icu.'); }
    catch (e) { onToast((e as Error).message); }
  }

  async function start() {
    rec.current = new Recorder(); t0.current = Date.now(); setLast(null); setMsg('');
    phaseRef.current = 'stab'; setPhase('stab'); setLeft(STAB);
    try { wake.current = (await navigator.wakeLock?.request('screen')) ?? null; } catch { /* sin wake lock */ }
  }
  function cancel() { phaseRef.current = 'idle'; setPhase('idle'); wake.current?.release().catch(() => {}); setMsg('Lectura cancelada.'); }

  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const spark = hist.filter((h) => h.valid).slice(0, 30).reverse();

  return (
    <>
      <section className="card">
        <div className="big">{live ?? '--'}</div>
        <div className="mut">
          {phase === 'stab' && `Estabilizando… no te muevas (${mmss(left)})`}
          {phase === 'meas' && `Midiendo… respira normal (${mmss(left)})`}
          {phase === 'idle' && (connected ? 'Listo: acuéstate boca arriba, relajado, y pulsa iniciar' : 'Conecta la banda en la pestaña Entreno')}
        </div>
      </section>
      <div className="row">
        {phase === 'idle'
          ? <button onClick={start} disabled={!connected}>Iniciar lectura</button>
          : <button className="stop" onClick={cancel}>Cancelar</button>}
        <select value={mode} onChange={(e) => setMode(e.target.value as 'hrv' | 'ortho')} disabled={phase !== 'idle'} aria-label="Tipo de lectura">
          <option value="hrv">HRV matutina</option><option value="ortho">Test ortostático</option>
        </select>
        {mode === 'hrv' && (
          <select value={measureSec} onChange={(e) => setMeasureSec(Number(e.target.value))} disabled={phase !== 'idle'} aria-label="Duración">
            <option value={120}>2 min</option><option value={180}>3 min</option><option value={300}>5 min</option>
          </select>
        )}
      </div>
      {mode === 'ortho' && <p className="mut">Ortostático: 60 s preparación + 2 min tumbado + aviso sonoro + 2 min de pie. ΔFC e índice 30:15.{isDemo ? ' (demo)' : ''}</p>}
      {ortho && ortho.valid && (
        <section className="card">
          <b>Test ortostático</b>
          <div className="grid" style={{ marginTop: 8 }}>
            <div><b>{ortho.lyingHr.toFixed(0)}</b><span>FC tumbado</span></div>
            <div><b>{ortho.standingHr.toFixed(0)}</b><span>FC de pie</span></div>
            <div><b>+{ortho.deltaHr.toFixed(0)}</b><span>ΔFC ppm</span></div>
            <div><b>{ortho.ratio3015?.toFixed(2)}</b><span>índice 30:15</span></div>
          </div>
        </section>
      )}
      <p className="mut">Protocolo: {STAB} s de estabilización (se descartan) + medición. Misma hora, misma postura y banda húmeda cada mañana.</p>
      {msg && <p className="mut">{msg}</p>}
      {last && last.rec.valid && (
        <section className="card">
          <b>{LABEL[last.rec.status]}</b>
          <div className="grid" style={{ marginTop: 8 }}>
            <div><b>{last.rec.rmssd.toFixed(0)}</b><span>RMSSD ms</span></div>
            <div><b>{last.rec.lnRmssd.toFixed(2)}</b><span>ln RMSSD</span></div>
            <div><b>{last.rec.meanHr.toFixed(0)}</b><span>FC reposo</span></div>
            <div><b>{last.rec.artifactPct.toFixed(1)}</b><span>artefactos %</span></div>
          </div>
          <p className="mut">{ADVICE[last.rec.status]}{last.rd.nBase > 0 && last.rd.nBase < 5 ? ` (${last.rd.nBase}/5 lecturas)` : ''}</p>
          {last.rd.z7 !== null && <p className="mut">Promedio de 7 días: {last.rd.z7 >= 0 ? '+' : ''}{last.rd.z7.toFixed(2)} DE respecto a tu base.</p>}
        </section>
      )}
      {spark.length > 1 && (
        <section className="card">
          <div className="mut">ln RMSSD, últimas {spark.length} lecturas válidas (banda SWC ±0.5 DE, línea azul = media 7d)</div>
          <TrendChart values={spark.map((x) => x.lnRmssd)}
            swcLow={readiness(validLn().slice(0, -1), spark[spark.length - 1].lnRmssd).swcLow}
            swcHigh={readiness(validLn().slice(0, -1), spark[spark.length - 1].lnRmssd).swcHigh} />
        </section>
      )}
      <h2>Historial</h2>
      {hist.length === 0 && <p className="mut">Aún no hay lecturas.</p>}
      {hist.slice(0, 14).map((h) => (
        <section className="card" key={h.id}>
          <b>{new Date(h.startMs).toLocaleDateString()}</b>
          <div className="mut">{h.valid ? `RMSSD ${h.rmssd.toFixed(0)} ms · FC ${h.meanHr.toFixed(0)} · ${LABEL[h.status]}` : `No válida: ${h.reason ?? ''}`}</div>
          <div className="row">
            <button className="sec" onClick={() => shareMorningRr(h).catch((e) => setMsg(String(e)))}>RR para Kubios</button>
            {h.valid && !h.isDemo && <button className="sec" onClick={() => sendToIcu(h)}>{wasSent(`morning-${h.id}`) ? 'Reenviar a intervals.icu' : 'Enviar a intervals.icu'}</button>}
            <button className="sec" onClick={async () => { await deleteMorning(h); setHist(listMorning()); }}>Borrar</button>
          </div>
        </section>
      ))}
    </>
  );
}
