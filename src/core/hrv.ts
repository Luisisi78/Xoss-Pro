export interface HrvMetrics { n: number; artifactPct: number; meanRR: number; avnnHR: number; sdnn: number; rmssd: number; pnn50: number }
export interface Sqi { ectopic: number; outOfRange: number; missedOrDouble: number; contactLoss: number; total: number; artifactPct: number }
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

/** Clasifica artefactos RR: fuera de rango, extrasístole (corto+pausa), perdido/doble. */
export function classifyRR(ms: number[], contactLoss = 0): { clean: number[]; sqi: Sqi } {
  const bad = new Set<number>();
  let ectopic = 0, outOfRange = 0, missedOrDouble = 0;
  for (let i = 0; i < ms.length; i++) {
    const x = ms[i];
    if (x < 300 || x > 2000) { bad.add(i); outOfRange++; continue; }
    const w = ms.slice(Math.max(0, i - 5), Math.min(ms.length, i + 6)).filter((v) => v >= 300 && v <= 2000);
    const med = median(w);
    if (x < med * 0.8 && i + 1 < ms.length && ms[i + 1] > med * 1.15 && ms[i + 1] <= 2000) {
      bad.add(i); bad.add(i + 1); ectopic += 2; i++; continue;
    }
    if (Math.abs(x - med) / med > 0.2) { bad.add(i); missedOrDouble++; }
  }
  const clean = ms.filter((_, i) => !bad.has(i));
  const total = ectopic + outOfRange + missedOrDouble + contactLoss;
  return { clean, sqi: { ectopic, outOfRange, missedOrDouble, contactLoss, total, artifactPct: ms.length ? (100 * (ms.length - clean.length)) / ms.length : 0 } };
}
export function cleanRR(ms: number[]): number[] { return classifyRR(ms).clean; }

export function hrvMetrics(ms: number[]): HrvMetrics | null {
  const rr = cleanRR(ms);
  if (rr.length < 3) return null;
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const sdnn = Math.sqrt(rr.reduce((a, b) => a + (b - mean) ** 2, 0) / (rr.length - 1));
  const d = rr.slice(1).map((x, i) => x - rr[i]);
  const rmssd = Math.sqrt(d.reduce((a, b) => a + b * b, 0) / d.length);
  return { n: rr.length, artifactPct: 100 * (1 - rr.length / ms.length), meanRR: mean, avnnHR: 60000 / mean, sdnn, rmssd, pnn50: (100 * d.filter((x) => Math.abs(x) > 50).length) / d.length };
}

export interface PoincareMetrics { sd1: number; sd2: number; ratio: number; points: Array<{ x: number; y: number }> }
export function poincareMetrics(ms: number[]): PoincareMetrics | null {
  const rr = cleanRR(ms);
  if (rr.length < 4) return null;
  const d = rr.slice(1).map((x, i) => x - rr[i]);
  const sdDiff = Math.sqrt(d.reduce((a, b) => a + b * b, 0) / d.length);
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const sdnn = Math.sqrt(rr.reduce((a, b) => a + (b - mean) ** 2, 0) / (rr.length - 1));
  const sd1 = sdDiff / Math.SQRT2;
  const sd2 = Math.sqrt(Math.max(0, 2 * sdnn * sdnn - sd1 * sd1));
  return { sd1, sd2, ratio: sd2 ? sd1 / sd2 : 0, points: rr.slice(1).map((y, i) => ({ x: rr[i], y })) };
}

/** Índice de estrés de Baevsky: AMo / (2·Mo·MxDMn), histograma 50 ms. */
export function baevskySI(ms: number[]): number | null {
  const rr = cleanRR(ms);
  if (rr.length < 20) return null;
  const bins = new Map<number, number>();
  for (const x of rr) { const b = Math.floor(x / 50) * 50; bins.set(b, (bins.get(b) ?? 0) + 1); }
  let mo = 0, amo = 0;
  for (const [b, c] of bins) if (c > amo) { amo = c; mo = b + 25; }
  const range = (Math.max(...rr) - Math.min(...rr)) / 1000;
  if (!range || !mo) return null;
  return (100 * amo / rr.length) / (2 * (mo / 1000) * range);
}

export function sampleEntropy(ms: number[], m = 2, rFactor = 0.2): number | null {
  const rr = cleanRR(ms).slice(-600);
  if (rr.length < 30) return null;
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const sd = Math.sqrt(rr.reduce((a, b) => a + (b - mean) ** 2, 0) / rr.length);
  const r = rFactor * sd;
  const count = (len: number) => {
    let c = 0;
    for (let i = 0; i < rr.length - len; i++) for (let j = i + 1; j < rr.length - len; j++) {
      let ok = true;
      for (let k = 0; k < len; k++) if (Math.abs(rr[i + k] - rr[j + k]) > r) { ok = false; break; }
      if (ok) c++;
    }
    return c;
  };
  const b = count(m), a = count(m + 1);
  return b && a ? -Math.log(a / b) : null;
}

export interface FreqPoint { f: number; p: number }
export interface FreqMetrics {
  vlf: number; lf: number; hf: number; totalPower: number; lfHfRatio: number;
  lfNu: number; hfNu: number; edrHz: number; edrRpm: number; spectrum: FreqPoint[]; isExerciseBand: boolean;
}
/** Lomb-Scargle sobre RR (muestreo irregular): VLF/LF/HF + pico respiratorio EDR en HF. */
export function frequencyDomain(ms: number[]): FreqMetrics | null {
  const rr = cleanRR(ms);
  if (rr.length < 60) return null;
  const t: number[] = []; let acc = 0;
  for (const x of rr) { acc += x / 1000; t.push(acc); }
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const y = rr.map((x) => x - mean);
  const variance = y.reduce((a, b) => a + b * b, 0) / y.length;
  const spectrum: FreqPoint[] = [];
  for (let f = 0.003; f <= 0.5001; f += 0.002) {
    const w = 2 * Math.PI * f;
    let s2 = 0, c2 = 0;
    for (const ti of t) { s2 += Math.sin(2 * w * ti); c2 += Math.cos(2 * w * ti); }
    const tau = Math.atan2(s2, c2) / (2 * w);
    let yc = 0, ys = 0, cc = 0, ss = 0;
    for (let i = 0; i < t.length; i++) {
      const ph = w * (t[i] - tau), c = Math.cos(ph), s = Math.sin(ph);
      yc += y[i] * c; ys += y[i] * s; cc += c * c; ss += s * s;
    }
    const p = 0.5 * ((yc * yc) / (cc || 1) + (ys * ys) / (ss || 1)) / (variance || 1);
    spectrum.push({ f, p });
  }
  const band = (a: number, b: number) => spectrum.filter((s) => s.f >= a && s.f < b).reduce((acc2, s) => acc2 + s.p, 0) * 0.002 * variance * 2;
  const vlf = band(0.003, 0.04), lf = band(0.04, 0.15), hf = band(0.15, 0.4);
  const peak = spectrum.filter((s) => s.f >= 0.15 && s.f <= 0.4).reduce((m, s) => (s.p > m.p ? s : m), { f: 0.25, p: -1 });
  const totalPower = vlf + lf + hf;
  return {
    vlf, lf, hf, totalPower, lfHfRatio: hf ? lf / hf : 0,
    lfNu: lf + hf ? (100 * lf) / (lf + hf) : 0, hfNu: lf + hf ? (100 * hf) / (lf + hf) : 0,
    edrHz: peak.f, edrRpm: peak.f * 60, spectrum, isExerciseBand: mean < 600
  };
}

export interface DfaPoint { n: number; f: number }
export interface DfaAlpha1Result { valid: boolean; alpha1: number; points: DfaPoint[]; reason?: string }
/** DFA α1, escalas n=4..16 latidos. */
export function dfaAlpha1(ms: number[]): DfaAlpha1Result {
  const rr = cleanRR(ms);
  if (rr.length < 120) return { valid: false, alpha1: 0, points: [], reason: 'Serie corta (<120 RR limpios)' };
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const prof: number[] = []; let acc = 0;
  for (const x of rr) { acc += x - mean; prof.push(acc); }
  const points: DfaPoint[] = [];
  for (let n = 4; n <= 16; n++) {
    const boxes = Math.floor(prof.length / n);
    let ss = 0, cnt = 0;
    for (let b = 0; b < boxes; b++) {
      const seg = prof.slice(b * n, (b + 1) * n);
      const mx = (n - 1) / 2, my = seg.reduce((a, x) => a + x, 0) / n;
      let sxy = 0, sxx = 0;
      seg.forEach((v, i) => { sxy += (i - mx) * (v - my); sxx += (i - mx) ** 2; });
      const slope = sxy / (sxx || 1), inter = my - slope * mx;
      seg.forEach((v, i) => { ss += (v - (inter + slope * i)) ** 2; cnt++; });
    }
    points.push({ n, f: Math.sqrt(ss / cnt) });
  }
  const xs = points.map((p) => Math.log(p.n)), ys = points.map((p) => Math.log(p.f || 1e-9));
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  let sxy = 0, sxx = 0;
  xs.forEach((x, i) => { sxy += (x - mx) * (ys[i] - my); sxx += (x - mx) ** 2; });
  return { valid: true, alpha1: sxy / (sxx || 1), points };
}

export interface FullHrvMetrics extends HrvMetrics {
  poincare: PoincareMetrics | null; baevskySi: number | null; sampEn: number | null;
  dfa: DfaAlpha1Result | null; freq: FreqMetrics | null; sqi: Sqi;
}
export function fullHrv(ms: number[], contactLoss = 0): FullHrvMetrics | null {
  const base = hrvMetrics(ms);
  if (!base) return null;
  return { ...base, poincare: poincareMetrics(ms), baevskySi: baevskySI(ms), sampEn: sampleEntropy(ms), dfa: dfaAlpha1(ms), freq: frequencyDomain(ms), sqi: classifyRR(ms, contactLoss).sqi };
}
