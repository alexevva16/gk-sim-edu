/**
 * Randare 3D cu NiiVue: imaginea (subeșantionată), structurile și doza ca straturi suprapuse.
 */
import { Niivue, SLICE_TYPE } from '@niivue/niivue';
import { useEffect, useRef, useState } from 'react';
import { sampleTrilinear, type Vec3 } from '../core/volume';
import { writeNifti } from '../io/nifti';
import { primarySeries, useApp } from '../state/store';

function reducedGrid(dims: Vec3, spacing: Vec3) {
  const f = [Math.max(1, Math.round(1.2 / spacing[0])), Math.max(1, Math.round(1.2 / spacing[1])), Math.max(1, Math.round(1.2 / spacing[2]))];
  const d: Vec3 = [Math.floor(dims[0] / f[0]), Math.floor(dims[1] / f[1]), Math.floor(dims[2] / f[2])];
  const s: Vec3 = [spacing[0] * f[0], spacing[1] * f[1], spacing[2] * f[2]];
  const affine = [s[0], 0, 0, 0, 0, s[1], 0, 0, 0, 0, s[2], 0, 0, 0, 0, 1];
  return { f, d, s, affine };
}

export function View3D() {
  const ref = useRef<HTMLCanvasElement>(null);
  const nvRef = useRef<Niivue | null>(null);
  const loaded = useRef('');
  const [err, setErr] = useState('');
  const primaryId = useApp((s) => s.primaryId);
  const structVersion = useApp((s) => s.structVersion);
  const dose = useApp((s) => s.dose);
  const wl = useApp((s) => s.wl);
  const [show, setShow] = useState({ structuri: true, doza: true });

  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(async () => {
      const st = useApp.getState();
      const prim = primarySeries(st);
      const cv = ref.current;
      if (!prim || !cv) return;
      try {
        if (!nvRef.current) {
          const nv = new Niivue({ backColor: [0.02, 0.03, 0.05, 1], show3Dcrosshair: false, isOrientCube: true, isColorbar: false });
          await nv.attachToCanvas(cv);
          nv.setSliceType(SLICE_TYPE.RENDER);
          nvRef.current = nv;
        }
        const nv = nvRef.current;
        const v = prim.volume;
        const { f, d, affine, s } = reducedGrid(v.dims, v.spacing);
        const n = d[0] * d[1] * d[2];
        const base = new Uint8Array(n), lab = new Uint8Array(n), dz = new Uint8Array(n);
        const lo = wl.center - wl.width / 2;
        const structs = show.structuri ? st.structures.filter((x) => x.visible) : [];
        const ds = show.doza ? st.dose : null;
        let q = 0;
        const p: Vec3 = [0, 0, 0];
        for (let k = 0; k < d[2]; k++) for (let j = 0; j < d[1]; j++) for (let i = 0; i < d[0]; i++, q++) {
          const src = i * f[0] + v.dims[0] * (j * f[1] + v.dims[1] * k * f[2]);
          base[q] = Math.max(0, Math.min(255, ((v.data[src] - lo) / wl.width) * 255));
          for (let m = 0; m < structs.length; m++) if (structs[m].mask[src]) lab[q] = m + 1;
          if (ds && ds.max > 0) {
            p[0] = i * s[0]; p[1] = j * s[1]; p[2] = k * s[2];
            const r = sampleTrilinear(ds.rel, ds.grid, p) / ds.max;
            if (r >= st.rx.isodosePct / 100) dz[q] = Math.min(255, Math.round(r * 255));
          }
        }
        if (cancelled) return;
        // cele trei straturi rămân încărcate; la o schimbare de doză/structuri se înlocuiesc doar datele (fără reîncărcarea volumului)
        const baseKey = `${prim.id}|${wl.center}|${wl.width}`;
        if (loaded.current !== baseKey || nv.volumes.length !== 3) {
          while (nv.volumes.length) nv.removeVolume(nv.volumes[0]);
          await nv.loadFromArrayBuffer(writeNifti(d, s, affine, base), 'imagine.nii');
          nv.volumes[0].cal_min = 20; nv.volumes[0].cal_max = 255;
          await nv.loadFromArrayBuffer(writeNifti(d, s, affine, lab), 'structuri.nii');
          await nv.loadFromArrayBuffer(writeNifti(d, s, affine, dz), 'doza.nii');
          nv.volumes[1].colormapType = 1; // transparent sub cal_min
          nv.volumes[2].colormapType = 1;
          nv.setColormap(nv.volumes[2].id, 'warm');
          nv.setOpacity(1, 1);
          nv.setOpacity(2, 0.9);
          loaded.current = baseKey;
        } else {
          (nv.volumes[1].img as Uint8Array).set(lab);
          (nv.volumes[2].img as Uint8Array).set(dz);
        }
        nv.volumes[1].cal_min = 0.5; nv.volumes[1].cal_max = Math.max(1.5, structs.length);
        nv.setColormap(nv.volumes[1].id, structs.length > 1 ? 'actc' : 'green');
        nv.volumes[2].cal_min = (st.rx.isodosePct / 100) * 255 - 1; nv.volumes[2].cal_max = 255;
        nv.setClipPlaneColor([0, 0, 0, 0]);
        nv.setClipPlane([0.05, 270, 0]);
        nv.updateGLVolume();
        setErr('');
      } catch (e) {
        setErr(`Randarea 3D nu este disponibilă (${(e as Error).message}). Este necesar WebGL2.`);
      }
    }, 700);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primaryId, structVersion, dose, show, wl.center, wl.width]);

  return (
    <div className="slice-view view3d">
      <canvas ref={ref} />
      <div className="view3d-bar">
        <span>3D</span>
        <label><input type="checkbox" checked={show.structuri} onChange={(e) => setShow({ ...show, structuri: e.target.checked })} /> structuri</label>
        <label><input type="checkbox" checked={show.doza} onChange={(e) => setShow({ ...show, doza: e.target.checked })} /> izodoza de prescripție</label>
      </div>
      {err && <div className="view3d-err">{err}</div>}
    </div>
  );
}
