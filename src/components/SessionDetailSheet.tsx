import { useEffect, useState } from 'react';
import type { SessionExportPayload } from '../core/analytics.ts';
import { loadProfile, loadSessionPayload, shareSessionExport, type SessionMeta } from '../storage.ts';
import { fullHrv } from '../core/hrv.ts';
import { DfaChart, HrLiveChart, PoincareChart, SpectrumChart, ZoneBars, RscChart } from './Charts.tsx';
import { computeZonesAndTrimp, zoneBounds, summarizeRunningDynamics, computeHrSpeedDecoupling } from '../core/analytics.ts';
import { IconClose, IconShare } from './Icons.tsx';
import MetricLabel from './MetricLabel.tsx';
import { uploadSessionToIcu, wasSent } from '../intervals.ts';

const fmtDur = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const num = (v: number | null | undefined, d = 0) => (v == null ? '—' : v.toFixed(d));

export default function SessionDetailSheet({ session, onClose, onToast }: {
  session: SessionMeta | null; onClose: () => void; onToast: (m: string) => void;
}) {
  const [payload, setPayload] = useState<SessionExportPayload | null>(null);
  const [rscMetric, setRscMetric] = useState<'speed' | 'cadence' | 'stride'>('speed');
  useEffect(() => {
    setPayload(null);
    if (session) loadSessionPayload(session).then(setPayload).catch(() => setPayload(null));
  }, [session]);
  const [uploading, setUploading] = useState(false);
  if (!session) return null;
  const sent = wasSent(session.id);
  const upload = async () => {
    setUploading(true);
    try {
      const sport = { training: 'Entrenamiento', running: 'Carrera', cycling: 'Ciclismo', generic: 'Actividad' }[session.sport];
      await uploadSessionToIcu(session, `${sport} (XOSS Pro)`);
      onToast('Sesión subida a intervals.icu.');
    } catch (e) { onToast((e as Error).message); }
    setUploading(false);
  };
  const profile = loadProfile();
  const full = payload ? fullHrv(payload.rr.map((x) => x.ms), session.contactLossCount ?? 0) : null;
  const zones = payload ? computeZonesAndTrimp(payload.hr, profile).zones : null;
  const dynamics = payload ? summarizeRunningDynamics(payload.rsc ?? []) : null;
  const decoupling = payload ? computeHrSpeedDecoupling(payload.hr, payload.rsc ?? []) : null;
  const share = (kind: 'fit' | 'csv' | 'rr' | 'kubios' | 'json') =>
    shareSessionExport(session, kind).catch((e) => onToast(String(e)));
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet sheet-tall" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Detalle de sesión">
        <div className="sheet-head">
          <div>
            <h3>{new Date(session.startMs).toLocaleString()}</h3>
            <p className="mut">{fmtDur(session.durSec)} · FC {session.avgHr} media / {session.maxHr} máx · {session.rrCount} RR{session.isDemo ? ' · demo' : ''}</p>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Cerrar"><IconClose /></button>
        </div>
        <div className="grid">
          <div><b>{num(session.rmssd)}</b><MetricLabel label="RMSSD ms" info="Variabilidad de corto plazo calculada a partir de diferencias sucesivas entre intervalos RR." /></div>
          <div><b>{num(session.trimpBanister, 1)}</b><MetricLabel label="TRIMP Banister" info="Carga interna por FC, duración y ponderación exponencial de la reserva cardíaca." /></div>
          <div><b>{num(session.trimpEdwards, 1)}</b><MetricLabel label="TRIMP Edwards" info="Carga calculada sumando minutos en cada zona multiplicados por el nivel de zona." /></div>
          <div><b>{num(session.dfaAlpha1, 2)}</b><MetricLabel label="DFA α1" info="Exponente de correlación fractal de corto plazo; los valores de referencia no son umbrales diagnósticos." /></div>
          <div><b>{num(session.edrRpm, 1)}</b><MetricLabel label="resp. rpm" info="Frecuencia respiratoria estimada por EDR a partir de la variación de los RR." /></div>
          <div><b>{num(session.driftPct, 1)}</b><MetricLabel label="deriva %" info="Cambio porcentual de FC media entre la primera y segunda mitad de la sesión, tras descartar el inicio." /></div>
          <div><b>{num(session.hrr60)}</b><MetricLabel label="HRR 60 s" info="Descenso de FC durante los primeros 60 segundos tras marcar un descanso." /></div>
          <div><b>{num(session.tauSec)}</b><MetricLabel label="τ HRR s" info="Constante de tiempo estimada del descenso de FC; depende de la calidad y duración de la recuperación." /></div>
        </div>

        {session.energyKj != null && <p className="mut">Energía: {session.energyKj.toFixed(1)} kJ · {session.energySource === 'sensor' ? 'lectura transmitida por la banda' : session.energySource === 'estimated' ? 'estimación basada en FC y perfil' : 'origen no identificado en esta sesión'}.</p>}
        {full && <section className="card">
          <h4>Calidad de señal RR / HRV</h4>
          <div className="insight-grid">
            <div className="insight"><b>{full.n}</b><span>RR limpios usados</span></div>
            <div className="insight"><b>{full.artifactPct.toFixed(1)}%</b><span>RR descartados</span></div>
            <div className="insight"><b>{full.sdnn.toFixed(1)} ms</b><span>SDNN</span></div>
            <div className="insight"><b>{full.pnn50.toFixed(1)}%</b><span>pNN50</span></div>
          </div>
          <p className="mut">Para comparar HRV, prioriza lecturas matutinas estandarizadas. Durante el ejercicio, movimiento e intensidad alteran estas métricas.</p>
        </section>}
        {dynamics && dynamics.samples > 0 && <section className="card">
          <h4>Dinámica de carrera · BLE RSC</h4>
          <div className="insight-grid">
            <div className="insight"><b>{dynamics.avgSpeedMps != null ? (dynamics.avgSpeedMps * 3.6).toFixed(2) : '—'}</b><span>Velocidad media km/h</span></div>
            <div className="insight"><b>{dynamics.avgPaceSecKm != null ? `${Math.floor(dynamics.avgPaceSecKm / 60)}:${String(Math.round(dynamics.avgPaceSecKm % 60)).padStart(2, '0')}` : '—'}</b><span>Ritmo medio min/km</span></div>
            <div className="insight"><b>{dynamics.avgCadenceSpm?.toFixed(0) ?? '—'}</b><span>Cadencia media spm</span></div>
            <div className="insight"><b>{dynamics.avgStrideLengthM?.toFixed(2) ?? '—'}</b><span>Longitud de zancada m</span></div>
            <div className="insight"><b>{dynamics.distanceM != null ? `${(dynamics.distanceM / 1000).toFixed(2)} km` : '—'}</b><span>Distancia {dynamics.distanceSource === 'sensor' ? 'sensor' : dynamics.distanceSource === 'integrated' ? 'integrada' : ''}</span></div>
            <div className="insight"><b>{dynamics.maxCadenceSpm?.toFixed(0) ?? '—'}</b><span>Cadencia máxima spm</span></div>
          </div>
          <div className="row"><button className={rscMetric === 'speed' ? '' : 'sec'} onClick={() => setRscMetric('speed')}>Velocidad</button><button className={rscMetric === 'cadence' ? '' : 'sec'} onClick={() => setRscMetric('cadence')}>Cadencia</button><button className={rscMetric === 'stride' ? '' : 'sec'} onClick={() => setRscMetric('stride')}>Zancada</button></div>
          <RscChart samples={payload!.rsc ?? []} metric={rscMetric} />
          {decoupling != null && <p className="mut">Desacoplamiento FC/velocidad entre mitades: {decoupling.toFixed(1)}%. Interpretar solo en tramos continuos y comparables; cuestas, paradas y cambios de ritmo lo distorsionan.</p>}
        </section>}
        {payload && zones && (
          <>
            <h4>Frecuencia cardíaca</h4>
            <HrLiveChart samples={payload.hr} laps={payload.laps} bounds={zoneBounds(profile)} height={120} />
            <h4>Zonas</h4>
            <ZoneBars zones={zones} />
          </>
        )}
        {full?.poincare && (<><h4>Poincaré SD1 {full.poincare.sd1.toFixed(0)} · SD2 {full.poincare.sd2.toFixed(0)}</h4><PoincareChart data={full.poincare} /></>)}
        {full?.freq && (<><h4>Espectro LF/HF {full.freq.lfHfRatio.toFixed(2)}</h4><SpectrumChart freq={full.freq} /></>)}
        {full?.dfa?.valid && (<><h4>DFA α1</h4><DfaChart points={full.dfa.points} alpha1={full.dfa.alpha1} /></>)}
        {!payload && <p className="mut">Sin datos crudos guardados (sesión anterior a v0.2): solo resumen y .fit.</p>}
        {payload && (payload.rsc?.length ?? 0) === 0 && <p className="mut">La banda no transmitió Running Speed & Cadence en esta sesión. La XOSS X2 Pro puede exponer solo FC/RR y batería; no se inventan datos de ritmo, cadencia ni zancada.</p>}
        {!session.isDemo && <>
          <h4>intervals.icu</h4>
          <div className="row"><button onClick={upload} disabled={uploading}>{uploading ? 'Subiendo…' : sent ? 'Volver a subir' : 'Subir a intervals.icu'}</button>{sent && <span className="mut">Ya subida</span>}</div>
        </>}
        <h4>Exportar</h4>
        <div className="row">
          <button className="sec" onClick={() => share('fit')}><IconShare /> .fit</button>
          <button className="sec" onClick={() => share('csv')}><IconShare /> .csv científico</button>
          <button className="sec" onClick={() => share('rr')}><IconShare /> RR + UTC</button>
          <button className="sec" onClick={() => share('kubios')}><IconShare /> Kubios .txt</button>
          <button className="sec" onClick={() => share('json')}><IconShare /> .json</button>
        </div>
      </div>
    </div>
  );
}
