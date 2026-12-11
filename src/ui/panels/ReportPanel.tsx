/** Rapoarte: export PDF, salvare/încărcare plan (JSON), export structuri/doză NIfTI. */
import { useRef, useState } from 'react';
import { applyPlan, downloadBlob, serializePlan } from '../../io/planFile';
import { writeNifti } from '../../io/nifti';
import { buildReport } from '../../io/report';
import { DISCLAIMER } from '../../disclaimer';
import { primarySeries, useApp } from '../../state/store';

export function ReportPanel() {
  const st = useApp();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const pdf = async () => {
    setBusy(true);
    try {
      const doc = await buildReport();
      doc.save(`gk-sim-edu_raport_${stamp()}.pdf`);
      st.set({ message: `Raport PDF generat (${doc.getNumberOfPages()} pagini).` });
    } catch (e) { st.set({ message: `Raportul nu a putut fi generat: ${(e as Error).message}` }); }
    setBusy(false);
  };
  const load = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try { st.set({ message: applyPlan(JSON.parse(await f.text())) }); } catch (err) { st.set({ message: `Planul nu a putut fi încărcat: ${(err as Error).message}` }); }
  };
  const exportStructs = () => {
    const prim = primarySeries(st);
    if (!prim) return;
    const lab = new Uint8Array(prim.volume.data.length);
    st.structures.forEach((s, n) => { for (let q = 0; q < lab.length; q++) if (s.mask[q]) lab[q] = n + 1; });
    downloadBlob(writeNifti(prim.volume.dims, prim.volume.spacing, prim.volume.affine, lab), `gk-sim-edu_structuri_${stamp()}.nii`, 'application/octet-stream');
    st.set({ message: `Structuri exportate ca NIfTI (etichete: ${st.structures.map((s, n) => `${n + 1} = ${s.name}`).join(', ')}).` });
  };
  return (
    <div className="panel">
      <h3>Rapoarte și fișiere</h3>
      <fieldset>
        <legend>Raport PDF</legend>
        <div className="hint">Conține: datele cazului (anonimizate), structuri, shot-uri și parametrii lor, prescripție, timpi, DVH, indici de calitate, constrângeri și avertismentul educațional pe fiecare pagină.</div>
        <button className="primary" disabled={busy} onClick={() => void pdf()}>{busy ? 'Se generează…' : 'Exportă raportul PDF'}</button>
      </fieldset>
      <fieldset>
        <legend>Plan (fișier JSON local)</legend>
        <div className="row">
          <button onClick={() => { downloadBlob(JSON.stringify(serializePlan()), `gk-sim-edu_plan_${stamp()}.json`, 'application/json'); st.set({ message: 'Plan salvat ca fișier JSON.' }); }}>Salvează planul…</button>
          <button onClick={() => fileRef.current?.click()}>Încarcă un plan…</button>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={load} />
        </div>
        <div className="hint">Fișierul conține shot-urile, prescripția, calibrarea, structurile conturate, constrângerile și versiunile salvate. Imaginile nu sunt incluse: încărcați mai întâi același caz.</div>
      </fieldset>
      <fieldset>
        <legend>Export structuri</legend>
        <button disabled={!st.structures.length} onClick={exportStructs}>Exportă structurile ca NIfTI (etichete)</button>
      </fieldset>
      <div className="hint">{DISCLAIMER}</div>
    </div>
  );
}
