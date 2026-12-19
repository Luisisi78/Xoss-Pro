export interface HrvMetrics {
  n: number;
  artifactPct: number;
  meanRR: number;
  avnnHR: number;
  sdnn: number;
  rmssd: number;
  pnn50: number;
}

/** Filtro simple de artefactos: rango fisiológico y salto >20 % respecto al RR válido previo. */
export function cleanRR(ms: number[]): number[] {
  const out: number[] = [];
  let prev: number | null = null;
  for (const x of ms) {
    if (x < 300 || x > 2000) continue;
    if (prev !== null && Math.abs(x - prev) / prev > 0.2) continue;
    out.push(x);
    prev = x;
  }
  return out;
}

export function hrvMetrics(ms: number[]): HrvMetrics | null {
  const rr = cleanRR(ms);
  if (rr.length < 3) return null;
  const mean = rr.reduce((a, b) => a + b, 0) / rr.length;
  const sdnn = Math.sqrt(rr.reduce((a, b) => a + (b - mean) ** 2, 0) / (rr.length - 1));
  const d: number[] = [];
  for (let i = 1; i < rr.length; i++) d.push(rr[i] - rr[i - 1]);
  const rmssd = Math.sqrt(d.reduce((a, b) => a + b * b, 0) / d.length);
  const pnn50 = (100 * d.filter((x) => Math.abs(x) > 50).length) / d.length;
  return { n: rr.length, artifactPct: 100 * (1 - rr.length / ms.length), meanRR: mean, avnnHR: 60000 / mean, sdnn, rmssd, pnn50 };
}
