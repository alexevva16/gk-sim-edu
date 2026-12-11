/** Versiuni ale planului pentru comparație (plan manual vs optimizat, sau două versiuni). */
import { fmtMin, planTimes } from './engine';
import { evaluatePlan } from './metrics';
import { type PlanSnapshot, useApp } from './store';

export function currentMetrics(): Record<string, number> {
  const ev = evaluatePlan();
  const t = planTimes();
  const m: Record<string, number> = { 'Număr de shot-uri': useApp.getState().shots.length };
  if (ev?.indices) {
    m['Acoperire (%)'] = ev.indices.coverage * 100;
    m['Selectivitate (%)'] = ev.indices.selectivity * 100;
    m['Indice Paddick'] = ev.indices.paddickCI;
    m['Indice de gradient'] = ev.indices.gradientIndex;
    m['Indice RTOG'] = ev.indices.rtogCI;
  }
  if (ev) m[`V${ev.v12ThresholdGy} Gy (cm³)`] = ev.v12Cc;
  if (t.valid) m['Timp / fracțiune (min)'] = t.total;
  for (const c of ev?.constraints ?? []) if (c.unit === 'Gy') m[`${c.structName} – ${c.label.toLowerCase()} (Gy)`] = c.value;
  return m;
}

export function saveSnapshot(name: string): void {
  const st = useApp.getState();
  const snap: PlanSnapshot = {
    name, savedAt: new Date().toLocaleTimeString('ro-RO'),
    shots: st.shots.map((s) => ({ ...s, pos: [...s.pos], sectors: s.sectors.slice() })),
    rx: { ...st.rx }, metrics: currentMetrics(),
  };
  st.set({ snapshots: [...st.snapshots, snap], message: `Versiunea „${name}” a fost salvată pentru comparație.` });
}

export { fmtMin };
