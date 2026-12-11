/**
 * Definirea stereotactică cu cadru – principiul localizatorului în „N” (Brown, 1979), simulat.
 *
 * APROXIMARE EDUCAȚIONALĂ: imaginile publice folosite nu conțin un cadru stereotactic, așa că
 * simulatorul suprapune o cutie de fiduciale virtuală cu geometrie proprie (nu cea a unui produs
 * comercial): două plăci laterale la ±PLATE_X mm de centrul cadrului, fiecare cu două tije
 * verticale (la y = ±ROD_Y) și una diagonală. Pe o secțiune axială, poziția urmei diagonalei
 * între cele două verticale codifică înălțimea Z a secțiunii.
 */
import type { Vec3 } from './volume';

export const PLATE_X = 90; // mm
export const ROD_Y = 60; // mm
export const Z_SPAN = 120; // diagonala acoperă Z stereotactic 40…160

/** Cele 6 urme ale fiducialelor pe secțiunea axială de la z (mm pacient); null dacă secțiunea e în afara cutiei. */
export function frameMarks(center: Vec3, zPatient: number): Vec3[] | null {
  const Z = 100 - (zPatient - center[2]); // Z stereotactic al secțiunii
  const f = (Z - (100 - Z_SPAN / 2)) / Z_SPAN;
  if (f < 0 || f > 1) return null;
  const out: Vec3[] = [];
  for (const sx of [-1, 1]) {
    const x = center[0] + sx * PLATE_X;
    out.push([x, center[1] - ROD_Y, zPatient]);
    out.push([x, center[1] - ROD_Y + 2 * ROD_Y * f, zPatient]); // diagonala: posterior (Z mic) → anterior (Z mare)
    out.push([x, center[1] + ROD_Y, zPatient]);
  }
  return out;
}

/** Din 6 puncte marcate pe o secțiune axială calculează centrul cadrului și eroarea de potrivire. */
export function solveFrame(pts: Vec3[]): { center: Vec3; errorMm: number } | null {
  if (pts.length !== 6) return null;
  const sorted = [...pts].sort((a, b) => a[0] - b[0]);
  const plates = [sorted.slice(0, 3), sorted.slice(3)].map((g) => g.sort((a, b) => a[1] - b[1]));
  const cx = (mean(plates[0].map((p) => p[0])) + mean(plates[1].map((p) => p[0]))) / 2;
  const cy = mean(plates.flatMap((g) => [g[0][1], g[2][1]]));
  const fs = plates.map((g) => (g[1][1] - g[0][1]) / (g[2][1] - g[0][1] || 1));
  const f = mean(fs);
  const Z = 100 - Z_SPAN / 2 + Z_SPAN * f;
  const zSlice = mean(pts.map((p) => p[2]));
  const cz = zSlice + (Z - 100);
  // reziduuri față de geometria nominală
  const res = [
    Math.abs(mean(plates[1].map((p) => p[0])) - mean(plates[0].map((p) => p[0])) - 2 * PLATE_X),
    ...plates.map((g) => Math.abs(g[2][1] - g[0][1] - 2 * ROD_Y)),
    Math.abs(fs[0] - fs[1]) * Z_SPAN,
    ...plates.map((g) => Math.max(...g.map((p) => Math.abs(p[0] - mean(g.map((q) => q[0])))))),
  ];
  return { center: [cx, cy, cz], errorMm: mean(res) };
}

function mean(a: number[]): number {
  return a.reduce((s, x) => s + x, 0) / a.length;
}
