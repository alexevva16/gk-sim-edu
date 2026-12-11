/**
 * Vizualizare pe o secțiune (axial / coronal / sagital): imagine, fuziune, contururi, izodoze,
 * shot-uri, măsurători și instrumentele de interacțiune.
 */
import { useEffect, useRef, useState } from 'react';
import { maxDoseGy } from '../core/dose';
import { isolineSegments } from '../core/isolines';
import { type Axis, fillPolygon, getSlice, paintDisc, planeAxes, thresholdDisc } from '../core/masks';
import { REFERENCE_PROFILES } from '../core/physics';
import { resampleOverlaySlice } from '../core/registration';
import { frameMarks } from '../core/stereo';
import type { Vec3 } from '../core/volume';
import { doseGyAt, intensityAt, setShots } from '../state/engine';
import { type Measurement, primarySeries, toStereo, uid, useApp } from '../state/store';
import { pushUndoSlice } from '../state/undo';

const AXIS_NAME = ['Sagital', 'Coronal', 'Axial'];
// literele de orientare: [stânga ecranului, dreapta, sus, jos]
const ORIENT: Record<number, string[]> = { 2: ['D', 'S', 'A', 'P'], 1: ['D', 'S', 'Sup', 'Inf'], 0: ['A', 'P', 'Sup', 'Inf'] };

const imgCache = new Map<string, HTMLCanvasElement>();
function cached(key: string, make: () => HTMLCanvasElement): HTMLCanvasElement {
  let c = imgCache.get(key);
  if (!c) {
    if (imgCache.size > 24) imgCache.delete(imgCache.keys().next().value as string);
    c = make();
    imgCache.set(key, c);
  }
  return c;
}

function shotRadiusMm(sectors: number[]): number {
  const c = Math.max(...sectors) as 4 | 8 | 16;
  return c ? REFERENCE_PROFILES[c].fwhmXY / 2 : 2;
}

export function SliceView({ axis }: { axis: Axis }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const st = useApp();
  const prim = primarySeries(st);
  const [size, setSize] = useState({ w: 300, h: 300 });
  const centerRef = useRef<[number, number] | null>(null);
  const drag = useRef<{ mode: string; x: number; y: number; p0?: Vec3; shotId?: string; moved?: boolean } | null>(null);
  const [poly, setPoly] = useState<Vec3[]>([]);
  const [hover, setHover] = useState<Vec3 | null>(null);
  const [tmp, setTmp] = useState<Vec3[] | null>(null);
  const [au, av] = planeAxes(axis);

  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // recentrare pe cursor la cerere (încărcare caz, „mergi la shot”)
  useEffect(() => {
    centerRef.current = [st.cursor[au], st.cursor[av]];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st.recenter, st.primaryId]);

  const vol = prim?.volume;
  const ext = vol ? [(vol.dims[au] - 1) * vol.spacing[au], (vol.dims[av] - 1) * vol.spacing[av]] : [1, 1];
  const scale = st.zoom * Math.min(size.w / ext[0], size.h / ext[1]) * 0.96;
  const cen = centerRef.current ?? [ext[0] / 2, ext[1] / 2];
  const toScreen = (u: number, v: number): [number, number] => [size.w / 2 - (u - cen[0]) * scale, size.h / 2 - (v - cen[1]) * scale];
  const toMm = (x: number, y: number): Vec3 => {
    const p: Vec3 = [0, 0, 0];
    p[axis] = st.cursor[axis];
    p[au] = cen[0] - (x - size.w / 2) / scale;
    p[av] = cen[1] - (y - size.h / 2) / scale;
    return p;
  };
  const sliceIdx = vol ? Math.min(vol.dims[axis] - 1, Math.max(0, Math.round(st.cursor[axis] / vol.spacing[axis]))) : 0;

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = size.w * dpr;
    cv.height = size.h * dpr;
    const ctx = cv.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#05080c';
    ctx.fillRect(0, 0, size.w, size.h);
    if (!vol || !prim) return;
    const nu = vol.dims[au], nv = vol.dims[av], su = vol.spacing[au], sv = vol.spacing[av];
    const lo = st.wl.center - st.wl.width / 2, wInv = 255 / st.wl.width;
    const gray = (data: Float32Array | null, slice: Float32Array | null, alphaNaN: boolean) => {
      const c = document.createElement('canvas');
      c.width = nu; c.height = nv;
      const id = new ImageData(nu, nv);
      const px = id.data;
      const s: Vec3 = [0, 0, 0];
      s[axis] = sliceIdx;
      const stride = [1, vol.dims[0], vol.dims[0] * vol.dims[1]];
      const base = sliceIdx * stride[axis];
      for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) {
        const val = slice ? slice[u + nu * v] : data![base + u * stride[au] + v * stride[av]];
        const o = 4 * (u + nu * v);
        if (alphaNaN && Number.isNaN(val)) { px[o + 3] = 0; continue; }
        const g = Math.max(0, Math.min(255, (val - lo) * wInv));
        px[o] = px[o + 1] = px[o + 2] = g;
        px[o + 3] = 255;
      }
      c.getContext('2d')!.putImageData(id, 0, 0);
      return c;
    };
    const drawVoxelCanvas = (c: HTMLCanvasElement, alpha = 1) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.imageSmoothingEnabled = true;
      ctx.setTransform(-su * scale * dpr, 0, 0, -sv * scale * dpr, (size.w / 2 + (0.5 * su + cen[0]) * scale) * dpr, (size.h / 2 + (0.5 * sv + cen[1]) * scale) * dpr);
      ctx.drawImage(c, 0, 0);
      ctx.restore();
    };
    drawVoxelCanvas(cached(`${prim.id}|${axis}|${sliceIdx}|${st.wl.center}|${st.wl.width}`, () => gray(vol.data, null, false)));

    // fuziune
    const ov = st.series.find((x) => x.id === st.overlayId);
    if (ov && ov.id !== prim.id) {
      const key = `ov${ov.id}|${axis}|${sliceIdx}|${JSON.stringify(ov.reg)}`;
      const c = cached(key, () => {
        const sl = resampleOverlaySlice(vol, ov.volume, ov.reg, axis, sliceIdx);
        // fereastră proprie pentru seria secundară (percentile aproximative)
        let mn = Infinity, mx = -Infinity;
        for (let q = 0; q < sl.length; q += 3) if (!Number.isNaN(sl[q])) { if (sl[q] < mn) mn = sl[q]; if (sl[q] > mx) mx = sl[q]; }
        const cc = document.createElement('canvas');
        cc.width = nu; cc.height = nv;
        const id = new ImageData(nu, nv);
        for (let q = 0; q < sl.length; q++) {
          if (Number.isNaN(sl[q])) continue;
          const g = (255 * (sl[q] - mn)) / (mx - mn || 1);
          id.data[4 * q] = g; id.data[4 * q + 1] = g * 0.75; id.data[4 * q + 2] = g * 0.3; id.data[4 * q + 3] = 255;
        }
        cc.getContext('2d')!.putImageData(id, 0, 0);
        return cc;
      });
      if (st.fusionMode === 'blend') drawVoxelCanvas(c, st.blend);
      else {
        // tablă de șah: decupează pătrate de 40 px
        ctx.save();
        ctx.beginPath();
        const sq = 48;
        for (let y = 0; y < size.h; y += sq) for (let x = (Math.floor(y / sq) % 2) * sq; x < size.w; x += 2 * sq) ctx.rect(x, y, sq, sq);
        ctx.clip();
        drawVoxelCanvas(c, 1);
        ctx.restore();
      }
    }

    const line = (segs: Float32Array, map: (a: number, b: number) => [number, number], color: string, width: number, dash?: number[]) => {
      ctx.beginPath();
      for (let q = 0; q < segs.length; q += 4) {
        const [x0, y0] = map(segs[q], segs[q + 1]);
        const [x1, y1] = map(segs[q + 2], segs[q + 3]);
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.setLineDash(dash ?? []);
      ctx.stroke();
      ctx.setLineDash([]);
    };

    // doza: spălare de culoare + izodoze
    const dose = st.dose;
    if (dose && dose.max > 0) {
      const g = dose.grid;
      const w = (st.cursor[axis] - g.origin[axis]) / g.spacing[axis];
      if (w >= 0 && w <= g.dims[axis] - 1) {
        const gu = g.dims[au], gv = g.dims[av];
        const k0 = Math.min(g.dims[axis] - 2, Math.floor(w)), f = w - k0;
        const stride = [1, g.dims[0], g.dims[0] * g.dims[1]];
        const field = new Float32Array(gu * gv);
        for (let v = 0; v < gv; v++) for (let u = 0; u < gu; u++) {
          const o = k0 * stride[axis] + u * stride[au] + v * stride[av];
          field[u + gu * v] = (dose.rel[o] * (1 - f) + dose.rel[o + stride[axis]] * f) / dose.max;
        }
        const map = (a: number, b: number) => toScreen(g.origin[au] + a * g.spacing[au], g.origin[av] + b * g.spacing[av]);
        if (st.showDoseWash) {
          const c = document.createElement('canvas');
          c.width = gu; c.height = gv;
          const id = new ImageData(gu, gv);
          for (let q = 0; q < field.length; q++) {
            const t = field[q];
            if (t < 0.08) continue;
            // albastru → verde → galben → roșu
            const h = (1 - Math.min(1, t)) * 240;
            const [r, gg, b] = hsl(h);
            id.data[4 * q] = r; id.data[4 * q + 1] = gg; id.data[4 * q + 2] = b; id.data[4 * q + 3] = 90;
          }
          c.getContext('2d')!.putImageData(id, 0, 0);
          ctx.save();
          ctx.setTransform(-g.spacing[au] * scale * dpr, 0, 0, -g.spacing[av] * scale * dpr,
            (size.w / 2 + (0.5 * g.spacing[au] + cen[0] - g.origin[au]) * scale) * dpr, (size.h / 2 + (0.5 * g.spacing[av] + cen[1] - g.origin[av]) * scale) * dpr);
          ctx.drawImage(c, 0, 0);
          ctx.restore();
        }
        for (const lv of st.isoLevels) {
          if (!lv.visible) continue;
          const isRx = Math.abs(lv.pct - st.rx.isodosePct) < 0.01;
          line(isolineSegments(field, gu, gv, lv.pct / 100), map, lv.color, isRx ? 2.4 : 1.2);
        }
        if (!st.isoLevels.some((l) => l.visible && Math.abs(l.pct - st.rx.isodosePct) < 0.01)) {
          line(isolineSegments(field, gu, gv, st.rx.isodosePct / 100), map, '#ffe14d', 2.4);
        }
      }
    }

    // structuri
    for (const s of st.structures) {
      if (!s.visible) continue;
      const sl = getSlice(s.mask, vol.dims, axis, sliceIdx);
      let any = false;
      for (let q = 0; q < sl.length; q++) if (sl[q]) { any = true; break; }
      if (!any) continue;
      const segs = isolineSegments(sl, nu, nv, 0.5);
      line(segs, (a, b) => toScreen(a * su, b * sv), s.color, s.id === st.activeStructureId ? 2.2 : 1.4, s.kind === 'referinta' ? [5, 3] : undefined);
    }

    // shot-uri
    st.shots.forEach((sh, n) => {
      const dz = Math.abs(sh.pos[axis] - st.cursor[axis]);
      const R = shotRadiusMm(sh.sectors);
      if (dz > R + 0.5) return;
      const [x, y] = toScreen(sh.pos[au], sh.pos[av]);
      const r = Math.sqrt(Math.max(0.3, R * R - dz * dz)) * scale;
      const sel = sh.id === st.selectedShotId;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, 2 * Math.PI);
      ctx.strokeStyle = sel ? '#ffffff' : '#7fd8ff';
      ctx.lineWidth = sel ? 2 : 1;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x - 4, y); ctx.lineTo(x + 4, y); ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4);
      ctx.stroke();
      ctx.fillStyle = sel ? '#ffffff' : '#7fd8ff';
      ctx.font = '11px system-ui';
      ctx.fillText(String(n + 1), x + 5, y - 5);
    });

    // fiduciale (definirea stereotactică)
    st.fiducials.forEach((p, n) => {
      if (Math.abs(p[axis] - st.cursor[axis]) > vol.spacing[axis]) return;
      const [x, y] = toScreen(p[au], p[av]);
      ctx.strokeStyle = '#ff7bf0';
      ctx.strokeRect(x - 4, y - 4, 8, 8);
      ctx.fillStyle = '#ff7bf0';
      ctx.fillText(`F${n + 1}`, x + 6, y + 3);
    });

    // cutia de fiduciale virtuală (mod cu cadru)
    if (axis === 2 && st.stereo.mode === 'cadru' && st.stereo.showFrame && st.stereo.trueCenter) {
      const marks = frameMarks(st.stereo.trueCenter, sliceIdx * vol.spacing[2]);
      ctx.fillStyle = '#ffffff';
      for (const m of marks ?? []) {
        const [x, y] = toScreen(m[0], m[1]);
        ctx.beginPath(); ctx.arc(x, y, Math.max(2.5, 1.2 * scale), 0, 2 * Math.PI); ctx.fill();
      }
      if (!marks) { ctx.fillStyle = '#ffb703'; ctx.fillText('Secțiune în afara cutiei de fiduciale', 8, 32); }
    }

    // măsurători
    const drawMeas = (m: Pick<Measurement, 'kind' | 'pts'>, color: string) => {
      const P = m.pts.map((p) => toScreen(p[au], p[av]));
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.3; ctx.font = '11px system-ui';
      if (m.kind === 'roi' && P.length === 2) {
        const cx = (P[0][0] + P[1][0]) / 2, cy = (P[0][1] + P[1][1]) / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.abs(P[1][0] - P[0][0]) / 2, Math.abs(P[1][1] - P[0][1]) / 2, 0, 0, 2 * Math.PI);
        ctx.stroke();
        ctx.fillText(roiStats(m.pts, axis), Math.max(P[0][0], P[1][0]) + 4, cy);
        return;
      }
      ctx.beginPath();
      P.forEach(([x, y], q) => (q ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      P.forEach(([x, y]) => ctx.fillRect(x - 2, y - 2, 4, 4));
      if ((m.kind === 'distanta' || m.kind === 'profil') && P.length === 2) {
        const d = Math.hypot(m.pts[1][0] - m.pts[0][0], m.pts[1][1] - m.pts[0][1], m.pts[1][2] - m.pts[0][2]);
        ctx.fillText(`${d.toFixed(1)} mm${m.kind === 'profil' ? ' (profil)' : ''}`, P[1][0] + 5, P[1][1] - 5);
      }
      if (m.kind === 'unghi' && P.length === 3) {
        const a = [m.pts[0][au] - m.pts[1][au], m.pts[0][av] - m.pts[1][av]], b = [m.pts[2][au] - m.pts[1][au], m.pts[2][av] - m.pts[1][av]];
        const ang = (Math.acos((a[0] * b[0] + a[1] * b[1]) / (Math.hypot(a[0], a[1]) * Math.hypot(b[0], b[1]) || 1)) * 180) / Math.PI;
        ctx.fillText(`${ang.toFixed(1)}°`, P[1][0] + 6, P[1][1] - 6);
      }
    };
    for (const m of st.measurements) if (m.axis === axis && m.slice === sliceIdx) drawMeas(m, '#9ef01a');
    if (tmp) drawMeas({ kind: tmpKind(st.tool), pts: tmp }, '#d9ff8a');
    if (poly.length) {
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      poly.forEach((p, q) => { const [x, y] = toScreen(p[au], p[av]); if (q) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
      if (hover) { const [x, y] = toScreen(hover[au], hover[av]); ctx.lineTo(x, y); }
      ctx.stroke();
    }

    // reticul
    const [cx, cy] = toScreen(st.cursor[au], st.cursor[av]);
    ctx.strokeStyle = 'rgba(120,220,255,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, cy); ctx.lineTo(cx - 8, cy); ctx.moveTo(cx + 8, cy); ctx.lineTo(size.w, cy);
    ctx.moveTo(cx, 0); ctx.lineTo(cx, cy - 8); ctx.moveTo(cx, cy + 8); ctx.lineTo(cx, size.h);
    ctx.stroke();

    // pensulă
    if (hover && (st.tool === 'pensula' || st.tool === 'guma' || st.tool === 'prag')) {
      const [x, y] = toScreen(hover[au], hover[av]);
      ctx.strokeStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x, y, st.brushMm * scale, 0, 2 * Math.PI);
      ctx.stroke();
    }

    // etichete
    ctx.fillStyle = '#8fb6c9';
    ctx.font = '12px system-ui';
    const o = ORIENT[axis];
    ctx.fillText(o[0], 6, size.h / 2); ctx.fillText(o[1], size.w - 22, size.h / 2);
    ctx.fillText(o[2], size.w / 2 - 6, 14); ctx.fillText(o[3], size.w / 2 - 6, size.h - 6);
    const sc = toStereo(st.cursor, st.stereo);
    ctx.fillStyle = 'rgba(5,8,12,0.65)';
    ctx.fillRect(3, 3, 205, 18);
    ctx.fillStyle = '#d7ecf5';
    ctx.fillText(`${AXIS_NAME[axis]}  ${sliceIdx + 1}/${vol.dims[axis]}   ${'XYZ'[axis]} = ${sc[axis].toFixed(1)}`, 8, 16);
  });

  // ------------------------------------------------------------ interacțiune
  const local = (e: React.PointerEvent | React.WheelEvent): [number, number] => {
    const r = ref.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const activeStruct = st.structures.find((s) => s.id === st.activeStructureId);

  const paint = (p: Vec3) => {
    if (!vol || !activeStruct) return;
    const cu = p[au] / vol.spacing[au], cv = p[av] / vol.spacing[av];
    if (st.tool === 'prag') thresholdDisc(activeStruct.mask, vol.data, vol.dims, vol.spacing, axis, sliceIdx, cu, cv, st.brushMm, st.threshold.lo, st.threshold.hi);
    else paintDisc(activeStruct.mask, vol.dims, vol.spacing, axis, sliceIdx, cu, cv, st.brushMm, st.tool === 'pensula' ? 1 : 0);
    st.bumpStruct();
  };

  const onDown = (e: React.PointerEvent) => {
    if (!vol) return;
    (e.target as Element).setPointerCapture(e.pointerId);
    const [x, y] = local(e);
    const p = toMm(x, y);
    if (e.button === 1 || e.button === 2 || st.tool === 'pan') { drag.current = { mode: 'pan', x, y }; return; }
    switch (st.tool) {
      case 'fereastra': drag.current = { mode: 'wl', x, y }; break;
      case 'cursor': st.set({ cursor: p }); drag.current = { mode: 'cursor', x, y }; break;
      case 'punct': st.set({ probe: { p }, cursor: p }); break;
      case 'pensula': case 'guma': case 'prag':
        if (!activeStruct) { st.set({ message: 'Alegeți sau creați mai întâi o structură în panoul „Conturare”.' }); break; }
        pushUndoSlice(activeStruct.id, activeStruct.mask, vol.dims, axis, sliceIdx);
        paint(p);
        drag.current = { mode: 'paint', x, y };
        break;
      case 'poligon':
        if (!activeStruct) { st.set({ message: 'Alegeți sau creați mai întâi o structură în panoul „Conturare”.' }); break; }
        setPoly([...poly, p]);
        break;
      case 'distanta': case 'roi': case 'profil':
        drag.current = { mode: 'meas', x, y, p0: p };
        setTmp([p, p]);
        break;
      case 'unghi': {
        const pts = [...(tmp ?? []), p];
        if (pts.length === 3) {
          st.set({ measurements: [...st.measurements, { id: uid('m'), kind: 'unghi', axis, slice: sliceIdx, pts }] });
          setTmp(null);
        } else setTmp(pts);
        break;
      }
      case 'fiducial': st.set({ fiducials: [...st.fiducials, p] }); break;
      case 'shot': case 'muta-shot': {
        const hit = st.shots.find((s) => Math.abs(s.pos[axis] - p[axis]) <= shotRadiusMm(s.sectors) && Math.hypot(s.pos[au] - p[au], s.pos[av] - p[av]) <= Math.max(2, shotRadiusMm(s.sectors) * 0.6));
        if (hit) {
          st.set({ selectedShotId: hit.id });
          drag.current = { mode: 'shot', x, y, shotId: hit.id, p0: [p[0] - hit.pos[0], p[1] - hit.pos[1], p[2] - hit.pos[2]] };
        } else if (st.tool === 'shot') {
          const id = uid('shot');
          setShots([...st.shots, { id, pos: p, sectors: Array(8).fill(st.newShot.collimator), weight: 1, gammaDeg: st.newShot.gammaDeg }], id);
        }
        break;
      }
    }
  };

  const onMove = (e: React.PointerEvent) => {
    if (!vol) return;
    const [x, y] = local(e);
    const p = toMm(x, y);
    setHover(p);
    const d = drag.current;
    if (!d) return;
    if (d.mode === 'pan') {
      centerRef.current = [cen[0] + (x - d.x) / scale, cen[1] + (y - d.y) / scale];
      d.x = x; d.y = y;
      setHover([...p] as Vec3);
    } else if (d.mode === 'wl') {
      const k = st.wl.width / 300;
      st.set({ wl: { center: st.wl.center + (y - d.y) * k, width: Math.max(1e-3, st.wl.width + (x - d.x) * k * 2) } });
      d.x = x; d.y = y;
    } else if (d.mode === 'cursor') st.set({ cursor: p });
    else if (d.mode === 'paint') paint(p);
    else if (d.mode === 'meas' && d.p0) setTmp([d.p0, p]);
    else if (d.mode === 'shot' && d.shotId && d.p0) {
      const np: Vec3 = [p[0] - d.p0[0], p[1] - d.p0[1], p[2] - d.p0[2]];
      np[axis] = st.shots.find((s) => s.id === d.shotId)!.pos[axis];
      setShots(st.shots.map((s) => (s.id === d.shotId ? { ...s, pos: np } : s)));
    }
  };

  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.mode === 'meas' && tmp && tmp.length === 2) {
      const len = Math.hypot(tmp[1][0] - tmp[0][0], tmp[1][1] - tmp[0][1], tmp[1][2] - tmp[0][2]);
      if (len > 0.5) {
        const kind = tmpKind(st.tool);
        const others = kind === 'profil' ? st.measurements.filter((m) => m.kind !== 'profil') : st.measurements;
        st.set({ measurements: [...others, { id: uid('m'), kind, axis, slice: sliceIdx, pts: tmp }] });
      }
      setTmp(null);
    }
  };

  const closePoly = () => {
    if (vol && activeStruct && poly.length >= 3) {
      pushUndoSlice(activeStruct.id, activeStruct.mask, vol.dims, axis, sliceIdx);
      fillPolygon(activeStruct.mask, vol.dims, axis, sliceIdx, poly.map((p) => [p[au] / vol.spacing[au], p[av] / vol.spacing[av]]), 1);
      st.bumpStruct();
    }
    setPoly([]);
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!vol) return;
    if (e.ctrlKey || e.shiftKey) {
      st.set({ zoom: Math.min(12, Math.max(0.5, st.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))) });
      return;
    }
    const c: Vec3 = [...st.cursor];
    const max = (vol.dims[axis] - 1) * vol.spacing[axis];
    c[axis] = Math.min(max, Math.max(0, (sliceIdx + (e.deltaY > 0 ? -1 : 1)) * vol.spacing[axis]));
    st.set({ cursor: c });
  };

  const info = hover && vol ? `I=${intensityAt(hover).toFixed(0)}${st.dose ? `  D=${doseGyAt(hover).toFixed(2)} Gy` : ''}` : '';
  return (
    <div className="slice-view" data-axis={axis}>
      <canvas
        ref={ref}
        style={{ width: size.w, height: size.h, cursor: st.tool === 'pan' ? 'grab' : 'crosshair' }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerLeave={() => setHover(null)}
        onDoubleClick={closePoly} onWheel={onWheel} onContextMenu={(e) => e.preventDefault()}
      />
      <div className="slice-info">{info}{st.dose && st.dose.max > 0 ? `   Dmax ${maxDoseGy(st.rx).toFixed(1)} Gy` : ''}</div>
    </div>
  );
}

function tmpKind(tool: string): Measurement['kind'] {
  return tool === 'roi' ? 'roi' : tool === 'profil' ? 'profil' : tool === 'unghi' ? 'unghi' : 'distanta';
}

function hsl(h: number): [number, number, number] {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (0.5 - 0.5 * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/** Statistici pentru un ROI eliptic: arie, intensitate medie ± DS și doză medie. */
function roiStats(pts: Vec3[], axis: Axis): string {
  const prim = primarySeries();
  if (!prim) return '';
  const [au, av] = planeAxes(axis);
  const v = prim.volume;
  const cu = (pts[0][au] + pts[1][au]) / 2, cv = (pts[0][av] + pts[1][av]) / 2;
  const ru = Math.abs(pts[1][au] - pts[0][au]) / 2, rv = Math.abs(pts[1][av] - pts[0][av]) / 2;
  if (ru < 0.2 || rv < 0.2) return '';
  let n = 0, sum = 0, sum2 = 0, dsum = 0;
  const p: Vec3 = [...pts[0]];
  for (let y = cv - rv; y <= cv + rv; y += v.spacing[av]) for (let x = cu - ru; x <= cu + ru; x += v.spacing[au]) {
    if (((x - cu) / ru) ** 2 + ((y - cv) / rv) ** 2 > 1) continue;
    p[au] = x; p[av] = y;
    const val = intensityAt(p);
    n++; sum += val; sum2 += val * val; dsum += doseGyAt(p);
  }
  if (!n) return '';
  const mean = sum / n, sd = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  const hasDose = !!useApp.getState().dose;
  return `${(Math.PI * ru * rv).toFixed(0)} mm²  I=${mean.toFixed(0)}±${sd.toFixed(0)}${hasDose ? `  D̄=${(dsum / n).toFixed(2)} Gy` : ''}`;
}
