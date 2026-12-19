export interface HrvMetrics {
  n: number;
  artifactPct: number;
  meanRR: number;
  avnnHR: number;
  sdnn: number;
  rmssd: number;
  pnn50: number;
}

/**
 * Filtro de artefactos: fuera de rango fisiológico (300–2000 ms) o desviado >20 % de la mediana
 * de sus 5 latidos vecinos. La mediana local evita que un valor atípico "contamine" a los siguientes.
 */
export function cleanRR(ms: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < ms.length; i++) {
    const x = ms[i];
    if (x < 300 || x > 2000) continue;
    const w = ms.slice(Math.max(0, i - 2), Math.min(ms.length, i + 3)).sort((a, b) => a - b);
    const med = w.length % 2 ? w[(w.length - 1) / 2] : (w[w.length / 2 - 1] + w[w.length / 2]) / 2;
    if (Math.abs(x - med) / med > 0.2) continue;
    out.push(x);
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
