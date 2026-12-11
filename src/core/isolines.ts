/**
 * Marching squares: segmente de izolinie pentru un câmp scalar 2D.
 * Întoarce segmente [x0,y0,x1,y1,...] în coordonate de celulă (fracționare).
 */
export function isolineSegments(field: Float32Array | Uint8Array, nu: number, nv: number, level: number): Float32Array {
  const out: number[] = [];
  const lerp = (a: number, b: number) => (Math.abs(b - a) < 1e-12 ? 0.5 : (level - a) / (b - a));
  for (let v = 0; v < nv - 1; v++) {
    for (let u = 0; u < nu - 1; u++) {
      const a = field[u + nu * v], b = field[u + 1 + nu * v];
      const c = field[u + 1 + nu * (v + 1)], d = field[u + nu * (v + 1)];
      const code = (a >= level ? 1 : 0) | (b >= level ? 2 : 0) | (c >= level ? 4 : 0) | (d >= level ? 8 : 0);
      if (code === 0 || code === 15) continue;
      // punctele de pe laturi: sus (a-b), dreapta (b-c), jos (d-c), stânga (a-d)
      const T: [number, number] = [u + lerp(a, b), v];
      const R: [number, number] = [u + 1, v + lerp(b, c)];
      const B: [number, number] = [u + lerp(d, c), v + 1];
      const L: [number, number] = [u, v + lerp(a, d)];
      const seg = (p: [number, number], q: [number, number]) => out.push(p[0], p[1], q[0], q[1]);
      switch (code) {
        case 1: case 14: seg(L, T); break;
        case 2: case 13: seg(T, R); break;
        case 3: case 12: seg(L, R); break;
        case 4: case 11: seg(R, B); break;
        case 6: case 9: seg(T, B); break;
        case 7: case 8: seg(L, B); break;
        case 5: seg(L, T); seg(R, B); break;
        case 10: seg(T, R); seg(L, B); break;
      }
    }
  }
  return new Float32Array(out);
}
