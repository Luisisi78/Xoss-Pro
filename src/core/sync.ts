import type { HrSample } from './recorder.ts';

function toMap(s: HrSample[]): Map<number, number> {
  const m = new Map<number, number>();
  for (const x of s) m.set(Math.round(x.t / 1000), x.hr);
  return m;
}

/**
 * Desfase (s) que hay que SUMAR a los tiempos de `b` para alinearla con `a`
 * (p. ej. a = reloj, b = banda XOSS iniciada antes). Correlación de Pearson por segundo.
 */
export function findOffset(a: HrSample[], b: HrSample[], maxLagSec = 900): { lag: number; r: number; n: number } {
  const A = toMap(a), B = toMap(b);
  let best = { lag: 0, r: -2, n: 0 };
  for (let lag = -maxLagSec; lag <= maxLagSec; lag++) {
    const xs: number[] = [], ys: number[] = [];
    for (const [t, v] of A) {
      const y = B.get(t - lag);
      if (y !== undefined) { xs.push(v); ys.push(y); }
    }
    if (xs.length < 60) continue;
    const mx = xs.reduce((p, c) => p + c, 0) / xs.length;
    const my = ys.reduce((p, c) => p + c, 0) / ys.length;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = xs[i] - mx, dy = ys[i] - my;
      sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
    }
    const r = sxy / Math.sqrt(sxx * syy || 1);
    if (r > best.r) best = { lag, r, n: xs.length };
  }
  return best;
}
