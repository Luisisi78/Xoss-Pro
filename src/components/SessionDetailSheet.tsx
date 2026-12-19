import { useEffect, useState } from 'react';
import type { SessionExportPayload } from '../core/analytics.ts';
import { loadProfile, loadSessionPayload, shareSessionExport, type SessionMeta } from '../storage.ts';
import { fullHrv } from '../core/hrv.ts';
import { DfaChart, HrLiveChart, PoincareChart, SpectrumChart, ZoneBars } from './Charts.tsx';
import { computeZonesAndTrimp, zoneBounds } from '../core/analytics.ts';
import { IconClose, IconShare } from './Icons.tsx';

const fmtDur = (s: number) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const num = (v: number | null | undefined, d = 0) => (v == null ? '—' : v.toFixed(d));

export default function SessionDetailSheet({ session, onClose, onToast }: {
  session: SessionMeta | null; onClose: () => void; onToast: (m: string) => void;
}) {
  const [payload, setPayload] = useState<SessionExportPayload | null>(null);
  useEffect(() => {
    setPayload(null);
    if (session) loadSessionPayload(session).then(setPayload).catch(() => setPayload(null));
  }, [session]);
  if (!session) return null;
  const profile = loadProfile();
  const full = payload ? fullHrv(payload.rr.map((x) => x.ms), session.contactLossCount ?? 0) : null;
  const zones = payload ? computeZonesAndTrimp(payload.hr, profile).zones : null;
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
          <div><b>{num(session.rmssd)}</b><span>RMSSD ms</span></div>
          <div><b>{num(session.trimpBanister, 1)}</b><span>TRIMP Banister</span></div>
          <div><b>{num(session.trimpEdwards, 1)}</b><span>TRIMP Edwards</span></div>
          <div><b>{num(session.dfaAlpha1, 2)}</b><span>DFA α1</span></div>
          <div><b>{num(session.edrRpm, 1)}</b><span>resp. rpm</span></div>
          <div><b>{num(session.driftPct, 1)}</b><span>deriva %</span></div>
          <div><b>{num(session.hrr60)}</b><span>HRR 60 s</span></div>
          <div><b>{num(session.tauSec)}</b><span>τ HRR s</span></div>
        </div>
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
