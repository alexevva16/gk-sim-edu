/**
 * Fracționare: o ședință sau tratament hipofracționat; BED și doze izoefective.
 */
import { useState } from 'react';
import { maxDoseGy } from '../../core/dose';
import { bed, isoeffectiveTotalDose } from '../../core/indices';
import { ALPHA_BETA } from '../../core/physics';
import { fmtMin, planTimes } from '../../state/engine';
import { evaluatePlan } from '../../state/metrics';
import { useApp } from '../../state/store';
import { Term } from '../Term';

export function FractionPanel() {
  const st = useApp();
  const [ab, setAb] = useState(ALPHA_BETA.schwannom);
  const [single, setSingle] = useState(12);
  const ev = evaluatePlan(st);
  const t = planTimes();
  const n = st.rx.fractions, d = st.rx.doseGy / n;
  const setRx = (fractions: number, doseGy: number) => st.set({ rx: { ...st.rx, fractions, doseGy: +doseGy.toFixed(2) }, approval: 'schita' });

  return (
    <div className="panel">
      <h3><Term k="fractionare">Fracționare</Term></h3>
      <div className="row">
        <button className={n === 1 ? 'active' : ''} onClick={() => setRx(1, st.rx.doseGy)}>O singură ședință</button>
        <button className={n > 1 ? 'active' : ''} onClick={() => n === 1 && setRx(3, st.rx.doseGy)}>Hipofracționat</button>
      </div>
      <div className="row">
        <label>Număr de fracțiuni<input type="number" min="1" max="5" value={n} onChange={(e) => { const k = Math.min(5, Math.max(1, Math.round(Number(e.target.value)) || 1)); setRx(k, d * k); }} /></label>
        <label>Doză pe fracțiune (Gy)<input type="number" min="0.5" step="0.5" value={+d.toFixed(2)} onChange={(e) => setRx(n, (Number(e.target.value) || 0.5) * n)} /></label>
      </div>
      <div className="kv">
        <span>Doză totală de prescripție</span><b>{st.rx.doseGy.toFixed(2)} Gy ({n} × {d.toFixed(2)} Gy) la izodoza de {st.rx.isodosePct}%</b>
        <span>Doză maximă totală</span><b>{maxDoseGy(st.rx).toFixed(2)} Gy ({(maxDoseGy(st.rx) / n).toFixed(2)} Gy / fracțiune)</b>
        <span>Timp de iradiere / fracțiune</span><b>{t.valid ? `${fmtMin(t.total)} min` : '—'}</b>
        <span>Timp total (toate fracțiunile)</span><b>{t.valid ? `${fmtMin(t.total * n)} min` : '—'}</b>
      </div>

      <fieldset>
        <legend><Term k="bed">Doza biologic efectivă (BED)</Term></legend>
        <label>α/β pentru țintă (Gy)
          <select value={ab} onChange={(e) => setAb(Number(e.target.value))}>
            <option value={ALPHA_BETA.schwannom}>2,4 – schwannom vestibular (Vernimmen și Slabbert, 2010)</option>
            <option value={ALPHA_BETA.tumoraRapida}>10 – tumori cu răspuns rapid, ex. metastaze (valoare convențională)</option>
          </select>
        </label>
        <div className="kv">
          <span>BED la marginea țintei</span><b>{bed(n, d, ab).toFixed(1)} Gy<sub>{ab}</sub></b>
          <span>BED țesut nervos tardiv (α/β = {ALPHA_BETA.snc})</span><b>{bed(n, d, ALPHA_BETA.snc).toFixed(1)} Gy<sub>{ALPHA_BETA.snc}</sub></b>
          <span>Echivalent într-o singură ședință</span><b>{(((-1 + Math.sqrt(1 + (4 * bed(n, d, ab)) / ab)) * ab) / 2).toFixed(2)} Gy</b>
        </div>
      </fieldset>

      <fieldset>
        <legend>Conversie: doză unică → schemă fracționată izoefectivă</legend>
        <div className="row">
          <label>Doză unică de referință (Gy)<input type="number" step="0.5" value={single} onChange={(e) => setSingle(Number(e.target.value) || 1)} /></label>
        </div>
        <table className="grid-table">
          <thead><tr><th>Fracțiuni</th><th>Doză totală</th><th>Pe fracțiune</th><th></th></tr></thead>
          <tbody>
            {[1, 2, 3, 4, 5].map((k) => {
              const D = isoeffectiveTotalDose(single, k, ab);
              return <tr key={k}><td>{k}</td><td>{D.toFixed(2)} Gy</td><td>{(D / k).toFixed(2)} Gy</td><td><button onClick={() => setRx(k, D)}>Aplică</button></td></tr>;
            })}
          </tbody>
        </table>
        <div className="hint">Model liniar-pătratic, fără corecții pentru repopulare sau reparare incompletă. Pentru doze mari pe fracțiune modelul este doar orientativ.</div>
      </fieldset>

      <fieldset>
        <legend>Ce se recalculează la schimbarea fracționării</legend>
        <ul className="plain hint">
          <li>Forma distribuției de doză și indicii de conformitate rămân aceiași (depind de geometria shot-urilor).</li>
          <li>Constrângerile organelor la risc se schimbă în valorile pentru {n} {n === 1 ? 'fracțiune' : 'fracțiuni'} (valori publicate pentru 1, 3 și 5; 2 și 4 sunt interpolate).</li>
          <li>Volumul de referință pentru radionecroză devine V{ev?.v12ThresholdGy ?? 12} Gy: {ev ? ev.v12Cc.toFixed(2) : '—'} cm³.</li>
          <li>Timpul pe fracțiune scade proporțional cu doza pe fracțiune.</li>
        </ul>
        {ev && ev.constraints.length > 0 && (
          <table className="grid-table">
            <tbody>
              {ev.constraints.map((c, q) => (
                <tr key={q}><td>{c.structName}</td><td>{c.label}</td><td className={c.ok === null ? '' : c.ok ? 'ok' : 'bad'}>{st.dose ? `${c.value.toFixed(2)} ${c.unit}` : '—'}</td><td>{c.limit != null ? `≤ ${c.limit} ${c.unit}` : 'n/a'}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </fieldset>
    </div>
  );
}
