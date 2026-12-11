/**
 * Import (NIfTI/DICOM), serii, fereastră/nivel și fuziune de imagini (înregistrare rigidă).
 */
import { useRef, useState } from 'react';
import { autoRegister, nmi, samplePoints } from '../../core/registration';
import type { Vec3 } from '../../core/volume';
import { importFiles, loadDemoCase, percentileWL } from '../../state/engine';
import { primarySeries, useApp } from '../../state/store';
import { Term } from '../Term';

export function ImagesPanel() {
  const st = useApp();
  const prim = primarySeries(st);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const [asPrimary, setAsPrimary] = useState(false);
  const [busy, setBusy] = useState(false);
  const ov = st.series.find((s) => s.id === st.overlayId);
  const pick = (primary: boolean, dir: boolean) => { setAsPrimary(primary); (dir ? dirRef : fileRef).current?.click(); };
  const onFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length) await importFiles(files, asPrimary || !prim);
  };
  const setReg = (patch: { t?: Vec3; r?: Vec3 }) => {
    if (!ov) return;
    st.set({ series: st.series.map((s) => (s.id === ov.id ? { ...s, reg: { ...s.reg, ...patch } } : s)) });
  };
  const quality = () => {
    if (!ov || !prim) return;
    const v = nmi(prim.volume, ov.volume, ov.reg, samplePoints(prim.volume));
    st.set({ series: st.series.map((s) => (s.id === ov.id ? { ...s, regQuality: { nmiBefore: s.regQuality?.nmiBefore ?? v, nmiAfter: v } } : s)) });
  };
  const auto = () => {
    if (!ov || !prim) return;
    setBusy(true);
    setTimeout(() => {
      const r = autoRegister(prim.volume, ov.volume, ov.reg);
      st.set({
        series: useApp.getState().series.map((s) => (s.id === ov.id ? { ...s, reg: r.reg, regQuality: { nmiBefore: r.nmiBefore, nmiAfter: r.nmiAfter } } : s)),
        message: `Înregistrare automată: NMI ${r.nmiBefore.toFixed(4)} → ${r.nmiAfter.toFixed(4)} (${r.evaluations} evaluări).`,
      });
      setBusy(false);
    }, 30);
  };

  return (
    <div className="panel">
      <h3>Imagini</h3>
      <input ref={fileRef} type="file" multiple hidden onChange={onFiles} accept=".nii,.gz,.dcm,.ima,application/dicom,*/*" />
      <input ref={dirRef} type="file" multiple hidden onChange={onFiles} {...({ webkitdirectory: '' } as object)} />
      <div className="row">
        <button onClick={() => pick(true, false)}>Deschide caz nou (NIfTI / DICOM)…</button>
        <button onClick={() => pick(true, true)}>Dosar DICOM…</button>
      </div>
      <div className="row">
        <button onClick={() => pick(false, false)} disabled={!prim}>Adaugă serie secundară…</button>
        <button onClick={() => void loadDemoCase()}>Caz demonstrativ</button>
      </div>
      <div className="hint">Fișierele sunt citite local, în browser; nimic nu este trimis pe internet. DICOM: serii multiple, necomprimate.</div>

      <div className="kv">
        <span>Caz</span><b>{st.caseInfo.titlu}</b>
        {st.caseInfo.sursa && (<><span>Sursă</span><b>{st.caseInfo.sursa}</b></>)}
        {st.caseInfo.licenta && (<><span>Licență</span><b>{st.caseInfo.licenta}</b></>)}
      </div>

      <h4>Serii încărcate</h4>
      <table className="grid-table">
        <thead><tr><th>Serie</th><th>Tip</th><th>Dimensiuni</th><th>Voxel (mm)</th><th>Rol</th></tr></thead>
        <tbody>
          {st.series.map((s) => (
            <tr key={s.id} className={s.id === st.overlayId ? 'sel' : ''}>
              <td title={s.name}>{s.name.slice(0, 22)}</td>
              <td>
                <select value={s.modality} onChange={(e) => st.set({ series: st.series.map((x) => (x.id === s.id ? { ...x, modality: e.target.value } : x)) })}>
                  {['RMN T1+C', 'RMN T1', 'RMN T2', 'RMN FLAIR', 'RMN', 'CT'].map((m) => <option key={m}>{m}</option>)}
                </select>
              </td>
              <td>{s.volume.dims.join('×')}</td>
              <td>{s.volume.spacing.map((x) => x.toFixed(2)).join('×')}</td>
              <td>{s.id === st.primaryId ? 'primară' : (
                <button className={s.id === st.overlayId ? 'active' : ''} onClick={() => st.set({ overlayId: s.id === st.overlayId ? null : s.id })}>{s.id === st.overlayId ? 'suprapusă' : 'suprapune'}</button>
              )}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <fieldset>
        <legend>Fereastră / nivel</legend>
        <div className="row">
          <label>Nivel<input type="number" value={Math.round(st.wl.center)} onChange={(e) => st.set({ wl: { ...st.wl, center: Number(e.target.value) } })} /></label>
          <label>Lățime<input type="number" value={Math.round(st.wl.width)} onChange={(e) => st.set({ wl: { ...st.wl, width: Math.max(1, Number(e.target.value)) } })} /></label>
          <button onClick={() => prim && st.set({ wl: percentileWL(prim.volume) })}>Automat</button>
          {prim?.modality === 'CT' && (<>
            <button onClick={() => st.set({ wl: { center: 40, width: 80 } })}>Creier</button>
            <button onClick={() => st.set({ wl: { center: 500, width: 2500 } })}>Os</button>
          </>)}
        </div>
        <div className="hint">Sau unealta „Fereastră” din bara de sus: trageți orizontal/vertical pe imagine.</div>
      </fieldset>

      <fieldset>
        <legend><Term k="fuziune">Fuziune de imagini</Term></legend>
        {!ov && <div className="hint">Adăugați o serie secundară (de ex. RMN T2 sau CT) pentru a o înregistra pe seria primară.</div>}
        {ov && prim && (<>
          <div className="row">
            <label style={{ flex: 1 }}>Suprapunere {Math.round(st.blend * 100)}%
              <input type="range" min="0" max="1" step="0.05" value={st.blend} onChange={(e) => st.set({ blend: Number(e.target.value) })} />
            </label>
            <label>Afișaj
              <select value={st.fusionMode} onChange={(e) => st.set({ fusionMode: e.target.value as 'blend' | 'sah' })}>
                <option value="blend">amestec (blend)</option><option value="sah">tablă de șah</option>
              </select>
            </label>
          </div>
          <div className="row">
            <button className="primary" disabled={busy} onClick={auto}>{busy ? 'Se înregistrează…' : 'Înregistrare rigidă automată'}</button>
            <button onClick={() => setReg({ t: [0, 0, 0], r: [0, 0, 0] })}>Resetează</button>
            <button onClick={quality}>Verifică calitatea</button>
          </div>
          <div className="hint">Ajustare manuală (seria secundară față de cea primară):</div>
          <div className="row">
            {(['D–S', 'P–A', 'I–S'] as const).map((lab, a) => (
              <label key={lab}>Transl. {lab} (mm)
                <input type="number" step="0.5" value={ov.reg.t[a]} onChange={(e) => { const t = [...ov.reg.t] as Vec3; t[a] = Number(e.target.value); setReg({ t }); }} />
              </label>
            ))}
          </div>
          <div className="row">
            {(['X', 'Y', 'Z'] as const).map((lab, a) => (
              <label key={lab}>Rotație {lab} (°)
                <input type="number" step="0.5" value={ov.reg.r[a]} onChange={(e) => { const r = [...ov.reg.r] as Vec3; r[a] = Number(e.target.value); setReg({ r }); }} />
              </label>
            ))}
          </div>
          {ov.regQuality && (
            <div className="kv">
              <span><Term k="nmi">Informație mutuală normalizată</Term></span>
              <b>{ov.regQuality.nmiBefore.toFixed(4)} → {ov.regQuality.nmiAfter.toFixed(4)} {ov.regQuality.nmiAfter >= ov.regQuality.nmiBefore ? <span className="ok">(mai bine sau egal)</span> : <span className="bad">(mai slab)</span>}</b>
            </div>
          )}
          <div className="hint">Verificați vizual: în modul „tablă de șah”, contururile anatomice (ventriculi, craniu) trebuie să se continue de la un pătrat la altul.</div>
        </>)}
      </fieldset>
    </div>
  );
}
