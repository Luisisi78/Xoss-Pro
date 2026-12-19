import { useEffect, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import type { DfaPoint, FreqMetrics, PoincareMetrics } from '../core/hrv.ts';
import type { ZoneSummary } from '../core/analytics.ts';
import type { HrSample, LapMark } from '../core/recorder.ts';

function setupCanvas(canvas: HTMLCanvasElement, height: number): CanvasRenderingContext2D | null {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(120, Math.round(rect.width || 300));
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return ctx;
}
function cssVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}
const ZONE_COLORS = ['#64748b', '#38bdf8', '#34d399', '#fbbf24', '#ff5a79'];

export function HrLiveChart({ samples, laps = [], bounds, height = 96 }: {
  samples: HrSample[]; laps?: LapMark[]; bounds: Array<[number, number]>; height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number; sample: HrSample } | null>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas) return;
    const ctx = setupCanvas(canvas, height); if (!ctx) return;
    const w = canvas.getBoundingClientRect().width;
    const lo = Math.min(50, ...bounds.map((b) => b[0]));
    const hi = Math.max(190, ...samples.map((s) => s.hr));
    const y = (v: number) => height - 4 - ((v - lo) / (hi - lo)) * (height - 10);
    bounds.forEach(([a, b], i) => {
      ctx.fillStyle = ZONE_COLORS[i] + '22';
      ctx.fillRect(0, y(Math.min(b, hi)), w, y(a) - y(Math.min(b, hi)));
    });
    if (samples.length < 2) return;
    const t0 = samples[0].t, t1 = Math.max(samples[samples.length - 1].t, t0 + 1000);
    const x = (t: number) => ((t - t0) / (t1 - t0)) * (w - 4) + 2;
    ctx.strokeStyle = cssVar('--acc', '#ff5a79'); ctx.lineWidth = 2; ctx.beginPath();
    samples.forEach((s, i) => { if (i === 0) ctx.moveTo(x(s.t), y(s.hr)); else ctx.lineTo(x(s.t), y(s.hr)); });
    ctx.stroke();
    ctx.strokeStyle = cssVar('--mut', '#8b93a7'); ctx.lineWidth = 1;
    for (const lap of laps) { ctx.beginPath(); ctx.moveTo(x(lap.t), 0); ctx.lineTo(x(lap.t), height); ctx.stroke(); }
  }, [samples, laps, bounds, height]);
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!samples.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const t0 = samples[0].t, t1 = Math.max(samples[samples.length - 1].t, t0 + 1000);
    const t = t0 + Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * (t1 - t0);
    let nearest = samples[0];
    for (const sample of samples) if (Math.abs(sample.t - t) < Math.abs(nearest.t - t)) nearest = sample;
    setHover({ x: Math.max(0, Math.min(rect.width - 100, e.clientX - rect.left)), y: Math.max(0, e.clientY - rect.top), sample: nearest });
  };
  return <div className="interactive-chart" onPointerLeave={() => setHover(null)}>
    <canvas ref={ref} onPointerMove={move} style={{ width: '100%', height, touchAction: 'pan-y' }} role="img" aria-label="Gráfica interactiva de frecuencia cardíaca; toca un punto para ver sus datos" />
    {hover && <div className="chart-tooltip" style={{ left: hover.x, top: Math.max(0, Math.min(height - 58, hover.y - 48)) }}><b>{hover.sample.hr} ppm</b><span>{new Date(hover.sample.t).toLocaleTimeString()}</span><span>{((hover.sample.t - (samples[0]?.t ?? hover.sample.t)) / 1000).toFixed(0)} s</span></div>}
  </div>;
}

export function ZoneBars({ zones }: { zones: ZoneSummary[] }) {
  return (
    <div>
      {zones.map((z, i) => (
        <div key={z.zone} className="zone-row">
          <span style={{ color: ZONE_COLORS[i] }}>{z.name}</span>
          <div className="zone-track"><div style={{ width: `${Math.min(100, z.pct)}%`, background: ZONE_COLORS[i] }} /></div>
          <span className="mut">{Math.floor(z.sec / 60)}:{String(z.sec % 60).padStart(2, '0')} · {z.pct.toFixed(0)}%</span>
        </div>
      ))}
    </div>
  );
}

export function PoincareChart({ data, height = 160 }: { data: PoincareMetrics; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number; point: { x: number; y: number } } | null>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas) return;
    const ctx = setupCanvas(canvas, height); if (!ctx) return;
    const w = canvas.getBoundingClientRect().width;
    const vals = data.points.flatMap((p) => [p.x, p.y]);
    const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const X = (v: number) => ((v - lo) / span) * (w - 16) + 8;
    const Y = (v: number) => height - 8 - ((v - lo) / span) * (height - 16);
    ctx.strokeStyle = cssVar('--line', 'rgba(255,255,255,.1)');
    ctx.beginPath(); ctx.moveTo(X(lo), Y(lo)); ctx.lineTo(X(hi), Y(hi)); ctx.stroke();
    ctx.fillStyle = cssVar('--acc', '#ff5a79');
    for (const p of data.points) { ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), 1.8, 0, Math.PI * 2); ctx.fill(); }
  }, [data, height]);
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect(); if (!data.points.length) return;
    const vals = data.points.flatMap((p) => [p.x, p.y]); const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
    const v = lo + ((e.clientX - rect.left - 8) / Math.max(1, rect.width - 16)) * span;
    const point = data.points.reduce((a, b) => Math.abs(b.x - v) < Math.abs(a.x - v) ? b : a);
    setHover({ x: Math.max(0, Math.min(rect.width - 110, e.clientX - rect.left)), y: Math.max(0, e.clientY - rect.top), point });
  };
  return <div className="interactive-chart" onPointerLeave={() => setHover(null)}><canvas ref={ref} onPointerMove={move} style={{ width: '100%', height, touchAction: 'pan-y' }} role="img" aria-label="Gráfica Poincaré interactiva; toca para consultar intervalos RR" />{hover && <div className="chart-tooltip" style={{ left: hover.x, top: Math.max(0, Math.min(height - 58, hover.y - 48)) }}><b>RRn: {hover.point.x.toFixed(0)} ms</b><span>RRn+1: {hover.point.y.toFixed(0)} ms</span><span>Δ: {(hover.point.y - hover.point.x).toFixed(0)} ms</span></div>}</div>;
}

export function TrendChart({ values, swcLow, swcHigh, height = 70 }: {
  values: number[]; swcLow?: number | null; swcHigh?: number | null; height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas || values.length < 2) return;
    const ctx = setupCanvas(canvas, height); if (!ctx) return;
    const w = canvas.getBoundingClientRect().width;
    const all = [...values, ...(swcLow != null ? [swcLow] : []), ...(swcHigh != null ? [swcHigh] : [])];
    const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
    const X = (i: number) => (i / (values.length - 1)) * (w - 12) + 6;
    const Y = (v: number) => height - 6 - ((v - lo) / span) * (height - 12);
    if (swcLow != null && swcHigh != null) {
      ctx.fillStyle = 'rgba(52,211,153,.15)';
      ctx.fillRect(0, Y(swcHigh), w, Y(swcLow) - Y(swcHigh));
    }
    ctx.strokeStyle = cssVar('--acc', '#ff5a79'); ctx.lineWidth = 2; ctx.beginPath();
    values.forEach((v, i) => { if (i === 0) ctx.moveTo(X(i), Y(v)); else ctx.lineTo(X(i), Y(v)); });
    ctx.stroke();
    const avg7 = values.map((_, i) => {
      const win = values.slice(Math.max(0, i - 6), i + 1);
      return win.reduce((a, b) => a + b, 0) / win.length;
    });
    ctx.strokeStyle = cssVar('--info', '#38bdf8'); ctx.lineWidth = 1.5; ctx.beginPath();
    avg7.forEach((v, i) => { if (i === 0) ctx.moveTo(X(i), Y(v)); else ctx.lineTo(X(i), Y(v)); });
    ctx.stroke();
  }, [values, swcLow, swcHigh, height]);
  return <canvas ref={ref} style={{ width: '100%', height }} role="img" aria-label="Tendencia ln RMSSD" />;
}

export function SpectrumChart({ freq, height = 110 }: { freq: FreqMetrics; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; point: { f: number; p: number } } | null>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas) return;
    const ctx = setupCanvas(canvas, height); if (!ctx) return;
    const w = canvas.getBoundingClientRect().width;
    const pts = freq.spectrum.filter((s) => s.f <= 0.45);
    const max = Math.max(...pts.map((s) => s.p), 1e-9);
    const X = (f: number) => (f / 0.45) * (w - 8) + 4;
    const Y = (p: number) => height - 14 - (p / max) * (height - 24);
    ctx.fillStyle = 'rgba(56,189,248,.18)'; ctx.fillRect(X(0.04), 0, X(0.15) - X(0.04), height - 14);
    ctx.fillStyle = 'rgba(52,211,153,.18)'; ctx.fillRect(X(0.15), 0, X(0.4) - X(0.15), height - 14);
    ctx.strokeStyle = cssVar('--acc', '#ff5a79'); ctx.lineWidth = 2; ctx.beginPath();
    pts.forEach((s, i) => { if (i === 0) ctx.moveTo(X(s.f), Y(s.p)); else ctx.lineTo(X(s.f), Y(s.p)); });
    ctx.stroke();
    ctx.fillStyle = cssVar('--mut', '#8b93a7'); ctx.font = '10px system-ui';
    ctx.fillText('LF', X(0.08), height - 3); ctx.fillText('HF', X(0.25), height - 3);
    ctx.fillText(`EDR ${freq.edrRpm.toFixed(1)} rpm`, X(freq.edrHz) - 24, 10);
  }, [freq, height]);
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect(); const f = Math.max(0, Math.min(.45, ((e.clientX - rect.left - 4) / Math.max(1, rect.width - 8)) * .45));
    const pts = freq.spectrum.filter((p) => p.f <= .45); if (!pts.length) return;
    const point = pts.reduce((a, b) => Math.abs(a.f - f) < Math.abs(b.f - f) ? a : b);
    setHover({ x: Math.max(0, Math.min(rect.width - 100, e.clientX - rect.left)), point });
  };
  return <div className="interactive-chart" onPointerLeave={() => setHover(null)}><canvas ref={ref} onPointerMove={move} style={{ width: '100%', height, touchAction: 'pan-y' }} role="img" aria-label="Espectro Lomb-Scargle interactivo" />{hover && <div className="chart-tooltip" style={{ left: hover.x, top: 2 }}><b>{hover.point.f.toFixed(3)} Hz</b><span>Potencia: {hover.point.p.toFixed(4)}</span><span>{(hover.point.f * 60).toFixed(1)} rpm</span></div>}</div>;
}

export function DfaChart({ points, alpha1, height = 110 }: { points: DfaPoint[]; alpha1: number; height?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; point: DfaPoint } | null>(null);
  useEffect(() => {
    const canvas = ref.current; if (!canvas || points.length < 2) return;
    const ctx = setupCanvas(canvas, height); if (!ctx) return;
    const w = canvas.getBoundingClientRect().width;
    const xs = points.map((p) => Math.log(p.n)), ys = points.map((p) => Math.log(p.f || 1e-9));
    const xlo = Math.min(...xs), xhi = Math.max(...xs), ylo = Math.min(...ys), yhi = Math.max(...ys);
    const X = (v: number) => ((v - xlo) / (xhi - xlo || 1)) * (w - 20) + 10;
    const Y = (v: number) => height - 16 - ((v - ylo) / (yhi - ylo || 1)) * (height - 28);
    ctx.strokeStyle = cssVar('--acc', '#ff5a79'); ctx.lineWidth = 2; ctx.beginPath();
    xs.forEach((x, i) => { if (i === 0) ctx.moveTo(X(x), Y(ys[i])); else ctx.lineTo(X(x), Y(ys[i])); });
    ctx.stroke();
    ctx.fillStyle = cssVar('--fg', '#f3f5f8');
    xs.forEach((x, i) => { ctx.beginPath(); ctx.arc(X(x), Y(ys[i]), 2.5, 0, Math.PI * 2); ctx.fill(); });
    ctx.fillStyle = cssVar('--mut', '#8b93a7'); ctx.font = '11px system-ui';
    ctx.fillText(`α1 = ${alpha1.toFixed(2)}  (VT1≈0.75 · VT2≈0.50)`, 10, 12);
  }, [points, alpha1, height]);
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect(); if (!points.length) return;
    const i = Math.max(0, Math.min(points.length - 1, Math.round(((e.clientX - rect.left) / rect.width) * (points.length - 1))));
    setHover({ x: Math.max(0, Math.min(rect.width - 105, e.clientX - rect.left)), point: points[i] });
  };
  return <div className="interactive-chart" onPointerLeave={() => setHover(null)}><canvas ref={ref} onPointerMove={move} style={{ width: '100%', height, touchAction: 'pan-y' }} role="img" aria-label="DFA alfa 1 interactivo" />{hover && <div className="chart-tooltip" style={{ left: hover.x, top: 2 }}><b>Escala: {hover.point.n} RR</b><span>F(n): {hover.point.f.toFixed(2)}</span><span>α1 global: {alpha1.toFixed(2)}</span></div>}</div>;
}

export function RscChart({ samples, metric = 'speed', height = 120 }: {
  samples: Array<{ t: number; speedMps: number; cadenceSpm: number; strideLengthM: number | null }>;
  metric?: 'speed' | 'cadence' | 'stride'; height?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [hover, setHover] = useState<{ x: number; y: number; sample: typeof samples[number] } | null>(null);
  const values = samples.map((s) => metric === 'speed' ? s.speedMps : metric === 'cadence' ? s.cadenceSpm : (s.strideLengthM ?? 0));
  useEffect(() => {
    const canvas = ref.current; if (!canvas || samples.length < 2) return;
    const ctx = setupCanvas(canvas, height); if (!ctx) return;
    const w = canvas.getBoundingClientRect().width, lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
    const X = (t: number) => ((t - samples[0].t) / Math.max(1, samples[samples.length - 1].t - samples[0].t)) * (w - 12) + 6;
    const Y = (v: number) => height - 8 - ((v - lo) / span) * (height - 18);
    ctx.strokeStyle = cssVar('--acc', '#ff5a79'); ctx.lineWidth = 2; ctx.beginPath();
    samples.forEach((s, i) => { const v = values[i]; if (i === 0) ctx.moveTo(X(s.t), Y(v)); else ctx.lineTo(X(s.t), Y(v)); }); ctx.stroke();
  }, [samples, metric, height]);
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!samples.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const t = samples[0].t + Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * (samples[samples.length - 1].t - samples[0].t);
    const sample = samples.reduce((a, b) => Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a);
    setHover({ x: Math.max(0, Math.min(rect.width - 115, e.clientX - rect.left)), y: Math.max(0, e.clientY - rect.top), sample });
  };
  const value = (s: typeof samples[number]) => metric === 'speed' ? `${(s.speedMps * 3.6).toFixed(2)} km/h` : metric === 'cadence' ? `${s.cadenceSpm.toFixed(0)} spm` : s.strideLengthM == null ? 'Sin dato' : `${s.strideLengthM.toFixed(2)} m`;
  return <div className="interactive-chart" onPointerLeave={() => setHover(null)}><canvas ref={ref} onPointerMove={move} style={{ width: '100%', height, touchAction: 'pan-y' }} role="img" aria-label="Gráfica interactiva de dinámica de carrera" />{hover && <div className="chart-tooltip" style={{ left: hover.x, top: Math.max(0, Math.min(height - 58, hover.y - 48)) }}><b>{value(hover.sample)}</b><span>{new Date(hover.sample.t).toLocaleTimeString()}</span><span>{((hover.sample.t - samples[0].t) / 1000).toFixed(0)} s</span></div>}</div>;
}
