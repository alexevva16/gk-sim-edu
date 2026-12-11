/**
 * Modul educațional: tutorial ghidat, exerciții cu scor, glosar și limitările simulatorului.
 */
import { useState } from 'react';
import { dice } from '../../core/indices';
import { GLOSSARY } from '../../edu/glossary';
import { cachedVolumeCc, planTimes, runOptimizer, setShots } from '../../state/engine';
import { evaluatePlan } from '../../state/metrics';
import { saveSnapshot } from '../../state/snapshots';
import { type AppState, useApp } from '../../state/store';
import { buildOptimizeRequest } from './OptimizePanel';

interface Step { titlu: string; text: string; panel: string; done: (s: AppState) => boolean }
const TUTORIAL: Step[] = [
  { titlu: 'Explorați imaginile', panel: 'imagini', text: 'Cazul demonstrativ (schwannom vestibular, RMN T1 cu contrast) este deja încărcat. Derulați secțiunile cu rotița, măriți cu Ctrl + rotița și mutați reticulul cu un clic. Tumora este masa captantă din unghiul ponto-cerebelos.', done: (s) => !!s.primaryId },
  { titlu: 'Definiți sistemul stereotactic', panel: 'stereotaxie', text: 'În panoul „Stereotaxie” afișați cutia de fiduciale și apăsați „Detectare automată” (sau marcați manual cele 6 puncte). Verificați că eroarea de potrivire este sub 0,5 mm.', done: (s) => s.stereo.defined || (s.stereo.mode === 'masca' && !!s.stereo.maskCorrected) },
  { titlu: 'Conturați ținta', panel: 'conturare', text: 'Creați structura „GTV” și conturați tumora cu pensula pe câteva secțiuni axiale, apoi folosiți „Interpolează între secțiuni”. Comparați cu segmentarea de referință prin coeficientul Dice (≥ 0,8 este un rezultat bun).', done: (s) => s.structures.some((x) => x.kind === 'tinta' && cachedVolumeCc(x.mask) > 0) },
  { titlu: 'Plasați primul shot', panel: 'plan', text: 'În „Shot-uri” alegeți colimatorul de 8 mm, apăsați „Plasează shot” și faceți clic în centrul tumorii. Izodoza galbenă îngroșată (50%) este izodoza de prescripție.', done: (s) => s.shots.length >= 1 },
  { titlu: 'Completați acoperirea', panel: 'plan', text: 'Adăugați shot-uri (de regulă 4 mm în zonele înguste, spre conductul auditiv intern) până când izodoza de 50% urmărește conturul tumorii. Trageți shot-urile cu mausul și ajustați ponderile.', done: (s) => s.shots.length >= 3 },
  { titlu: 'Evaluați planul', panel: 'evaluare', text: 'În „Evaluare” urmăriți acoperirea (≥ 95%), selectivitatea, indicele Paddick, indicele de gradient, DVH-ul și tabelul de constrângeri (cohleea!).', done: (s) => { const e = evaluatePlan(s); return !!e?.indices && e.indices.coverage >= 0.95; } },
  { titlu: 'Protejați cohleea', panel: 'plan', text: 'Dacă doza medie la cohlee depășește 4,2 Gy, blocați sectoarele îndreptate spre cohlee la shot-urile apropiate (roata de sectoare sau „Blocare automată”) și observați cum se modifică izodozele și timpul.', done: (s) => { const e = evaluatePlan(s); return !!e && e.constraints.length > 0 && e.constraints.every((c) => c.ok !== false) && !!e.indices; } },
  { titlu: 'Comparați cu optimizarea', panel: 'optimizare', text: 'Salvați planul ca versiune, apoi rulați „Generează un plan nou” în „Optimizare” și comparați cele două versiuni în „Evaluare”.', done: (s) => s.snapshots.length >= 1 },
  { titlu: 'Simulați și raportați', panel: 'simulare', text: 'Rulați animația tratamentului, parcurgeți pașii de aprobare și exportați raportul PDF din „Raport”.', done: (s) => s.approval !== 'schita' },
];

interface Exercise { id: string; titlu: string; obiectiv: string; score: (s: AppState) => { total: number; items: { label: string; pts: number; max: number; detail: string }[] } }
let diceMemo: { a: Uint8Array; b: Uint8Array; ver: number; d: number } | null = null;
function memoDice(a: Uint8Array, b: Uint8Array, ver: number): number {
  if (!diceMemo || diceMemo.a !== a || diceMemo.b !== b || diceMemo.ver !== ver) diceMemo = { a, b, ver, d: dice(a, b) };
  return diceMemo.d;
}
const lin = (v: number, lo: number, hi: number) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));

const EXERCISES: Exercise[] = [
  {
    id: 'acoperire', titlu: '1. Plan conformat pentru schwannom vestibular',
    obiectiv: 'Acoperiți tumora cu izodoza de 50% (12 Gy) la ≥ 95%, cu doza medie la cohlee sub pragul din tabel (4,2 Gy) și cu un indice de gradient cât mai mic.',
    score: (s) => {
      const e = evaluatePlan(s), ix = e?.indices;
      const coh = e?.constraints.filter((c) => c.c.structura === 'Cohlee' && c.c.tip === 'mean').sort((a, b) => b.value - a.value)[0];
      const t = planTimes();
      const items = [
        { label: 'Acoperire ≥ 95%', max: 35, pts: ix ? 35 * lin(ix.coverage, 0.8, 0.95) : 0, detail: ix ? `${(ix.coverage * 100).toFixed(1)}%` : 'fără doză' },
        { label: 'Selectivitate ≥ 80%', max: 20, pts: ix ? 20 * lin(ix.selectivity, 0.5, 0.8) : 0, detail: ix ? `${(ix.selectivity * 100).toFixed(1)}%` : '—' },
        { label: 'Indice de gradient ≤ 3', max: 15, pts: ix ? 15 * (1 - lin(ix.gradientIndex, 3, 4)) : 0, detail: ix ? ix.gradientIndex.toFixed(2) : '—' },
        { label: 'Doza medie la cohlee ≤ 4,2 Gy', max: 20, pts: coh && s.dose ? 20 * (1 - lin(coh.value, 4.2, 8)) : 0, detail: coh && s.dose ? `${coh.value.toFixed(2)} Gy` : 'cohlee neevaluată' },
        { label: 'Timp pe fracțiune ≤ 60 min', max: 10, pts: t.valid ? 10 * (1 - lin(t.total, 60, 120)) : 0, detail: t.valid ? `${t.total.toFixed(0)} min` : '—' },
      ];
      return { total: items.reduce((a, b) => a + b.pts, 0), items };
    },
  },
  {
    id: 'conturare', titlu: '2. Conturarea tumorii',
    obiectiv: 'Conturați tumora într-o structură de tip „țintă” (GTV) și obțineți un coeficient Dice ≥ 0,85 față de segmentarea de referință a neurochirurgului.',
    score: (s) => {
      const mine = s.structures.find((x) => x.kind === 'tinta');
      const ref = s.structures.find((x) => x.kind === 'referinta' && /tumor/i.test(x.name));
      const d = mine && ref ? memoDice(mine.mask, ref.mask, s.structVersion) : 0;
      const items = [{ label: 'Coeficient Dice ≥ 0,85', max: 100, pts: 100 * lin(d, 0.4, 0.85), detail: mine && ref ? d.toFixed(3) : 'lipsește GTV sau referința' }];
      return { total: items[0].pts, items };
    },
  },
  {
    id: 'eficienta', titlu: '3. Plan eficient',
    obiectiv: 'Obțineți un indice Paddick ≥ 0,75 cu cel mult 6 shot-uri și acoperire ≥ 95%. Încercați shot-uri compozite (sectoare cu colimatoare diferite).',
    score: (s) => {
      const ix = evaluatePlan(s)?.indices;
      const items = [
        { label: 'Indice Paddick ≥ 0,75', max: 50, pts: ix ? 50 * lin(ix.paddickCI, 0.4, 0.75) : 0, detail: ix ? ix.paddickCI.toFixed(3) : '—' },
        { label: 'Acoperire ≥ 95%', max: 30, pts: ix ? 30 * lin(ix.coverage, 0.8, 0.95) : 0, detail: ix ? `${(ix.coverage * 100).toFixed(1)}%` : '—' },
        { label: 'Cel mult 6 shot-uri', max: 20, pts: s.shots.length && s.shots.length <= 6 ? 20 : s.shots.length ? Math.max(0, 20 - 5 * (s.shots.length - 6)) : 0, detail: `${s.shots.length} shot-uri` },
      ];
      return { total: items.reduce((a, b) => a + b.pts, 0), items };
    },
  },
];

const LIMITS: string[] = [
  'Modelul de doză este de tip TMR pentru apă omogenă: nu ține cont de os, aer sau alte heterogenități și ignoră zona de build-up. Un sistem clinic oferă și un algoritm de convoluție bazat pe CT.',
  'Profilul fasciculului individual și unghiurile inelelor de surse NU sunt datele producătorului (care nu sunt publice). Sunt parametri ajustați numeric astfel încât un shot complet să reproducă lățimile la semi-înălțime și penumbrele publicate; în afara acestor mărimi (cozile de doză mică, shot-urile compozite) abaterile pot fi mai mari.',
  'Atenuarea până la focar se aplică pe sector (media celor 24 de fascicule), nu fascicul cu fascicul, iar nucleul de doză este trunchiat la 30–50 mm de focar (în funcție de colimator); dozele foarte mici de la distanță sunt subestimate.',
  'Conturul capului este extras prin prag din RMN; dacă imaginea nu acoperă tot capul, adâncimile sunt subestimate, iar timpii de iradiere rezultă ușor mai scurți.',
  'Geometria sectoarelor (poziția lor față de pacient) și efectul unghiului gamma sunt aproximate; verificarea coliziunilor se limitează la cursa mecanică publicată, fără geometria reală a capacului colimatorului.',
  'Definirea stereotactică folosește o cutie de fiduciale virtuală, cu geometrie proprie; nu modelează distorsiunile RMN și nici erorile reale de fixare a cadrului.',
  'Modul fără cadru simulează doar o deplasare rigidă aleatorie și corecția ei ideală; nu există CBCT real, iar întreruperile din cauza mișcării sunt generate aleator.',
  'Înregistrarea automată a imaginilor este un algoritm simplu de informație mutuală cu căutare pe coordonate; poate eșua pentru imagini cu acoperire parțială și trebuie mereu verificată vizual.',
  'Optimizatorul este o euristică didactică (împachetare de sfere + căutare locală), nu optimizatorul unui sistem clinic; nu garantează optimul și nu creează singur shot-uri compozite.',
  'Timpii nu includ deplasările mesei și ale sectoarelor și nici doza de tranzit; rata de doză de calibrare este o valoare tipică din literatură, editabilă.',
  'Fracționarea folosește modelul liniar-pătratic simplu (BED), fără repopulare, reparare incompletă sau efecte ale duratei ședinței.',
  'Constrângerile pentru organele la risc sunt valori orientative din literatură (TG-101, HyTEC, QUANTEC); nu înlocuiesc protocoalele instituționale și judecata clinică.',
  'Indicii sunt calculați pe grile discrete (1 mm implicit); pentru structuri foarte mici (cohlee, ținte sub 0,1 cm³) erorile de discretizare sunt semnificative.',
  'Aplicația nu este validată, certificată sau destinată uzului clinic și nu poate exporta planuri către un aparat de tratament.',
];

export function EduPanel() {
  const st = useApp();
  const [tab, setTab] = useState<'tutorial' | 'exercitii' | 'glosar' | 'limitari'>('tutorial');
  const [ex, setEx] = useState(EXERCISES[0].id);
  const [busy, setBusy] = useState(false);
  const firstTodo = TUTORIAL.findIndex((s) => !s.done(st));
  const exercise = EXERCISES.find((e) => e.id === ex)!;
  const sc = exercise.score(st);

  const referencePlan = async () => {
    const req = buildOptimizeRequest({ weights: { coverage: 1, selectivity: 1, gradient: 0.5, time: 0.3, oar: 1 }, maxShots: 12, collimators: [4, 8, 16], refine: false, autoBlock: 1, sweeps: 6 });
    if (typeof req === 'string') { st.set({ message: req }); return; }
    setBusy(true);
    if (st.shots.length) saveSnapshot('Planul meu');
    const res = await runOptimizer(req);
    setShots(res.shots, null);
    setBusy(false);
    // așteaptă recalcularea dozei, apoi salvează versiunea de referință
    const wait = () => {
      const s = useApp.getState();
      if (s.doseBusy || !s.dose || s.dose.shotIds.length !== res.shots.length) { setTimeout(wait, 200); return; }
      saveSnapshot('Plan de referință (optimizator)');
      s.set({ message: 'Planul de referință a fost generat și salvat ca versiune. Comparați-l cu planul dvs. în „Evaluare” sau restaurați „Planul meu”.' });
    };
    setTimeout(wait, 400);
  };

  return (
    <div className="panel">
      <h3>Mod educațional</h3>
      <div className="row">
        {([['tutorial', 'Tutorial'], ['exercitii', 'Exerciții'], ['glosar', 'Glosar'], ['limitari', 'Limitările simulatorului']] as const).map(([id, l]) => (
          <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{l}</button>
        ))}
      </div>

      {tab === 'tutorial' && (
        <>
          <div className="hint">Primul plan, pas cu pas. Pașii se bifează automat când sunt îndepliniți.</div>
          {TUTORIAL.map((s, n) => {
            const done = s.done(st);
            return (
              <fieldset key={n} style={n === firstTodo ? { borderColor: 'var(--amber)' } : undefined}>
                <legend>{done ? '✔' : n === firstTodo ? '➤' : '○'} Pasul {n + 1}: {s.titlu}</legend>
                <div>{s.text}</div>
                <div className="row"><button onClick={() => st.set({ panel: s.panel })}>Deschide panoul</button>{done && <span className="ok">îndeplinit</span>}</div>
              </fieldset>
            );
          })}
        </>
      )}

      {tab === 'exercitii' && (
        <>
          <label>Exercițiu
            <select value={ex} onChange={(e) => setEx(e.target.value)}>{EXERCISES.map((e) => <option key={e.id} value={e.id}>{e.titlu}</option>)}</select>
          </label>
          <fieldset>
            <legend>Obiectiv</legend>
            <div>{exercise.obiectiv}</div>
          </fieldset>
          <fieldset>
            <legend>Scor: {sc.total.toFixed(0)} / 100</legend>
            <div className="bar"><i style={{ width: `${sc.total}%`, background: sc.total >= 80 ? 'var(--green)' : sc.total >= 50 ? 'var(--amber)' : 'var(--red)' }} /></div>
            <table className="grid-table">
              <thead><tr><th>Criteriu</th><th>Valoarea dvs.</th><th>Puncte</th></tr></thead>
              <tbody>{sc.items.map((i) => <tr key={i.label}><td>{i.label}</td><td>{i.detail}</td><td className={i.pts >= i.max * 0.99 ? 'ok' : ''}>{i.pts.toFixed(0)} / {i.max}</td></tr>)}</tbody>
            </table>
            <div className="hint">Scorul se actualizează în timp real pe măsură ce modificați planul.</div>
          </fieldset>
          {ex !== 'conturare' && (
            <fieldset>
              <legend>Plan de referință</legend>
              <div className="hint">Generează un plan cu optimizatorul (setări standard) și îl salvează ca versiune, pentru comparație cu planul dvs. Planul dvs. curent este salvat mai întâi ca „Planul meu”.</div>
              <button disabled={busy} onClick={() => void referencePlan()}>{busy ? 'Se calculează…' : 'Arată planul de referință'}</button>
            </fieldset>
          )}
          {ex === 'conturare' && <div className="hint">Indiciu: ascundeți structura de referință (panoul „Conturare”) cât timp desenați, apoi afișați-o pentru comparație.</div>}
        </>
      )}

      {tab === 'glosar' && Object.values(GLOSSARY).sort((a, b) => a.termen.localeCompare(b.termen, 'ro')).map((g) => (
        <div key={g.termen}><b style={{ color: 'var(--teal)' }}>{g.termen}</b><div>{g.text}</div></div>
      ))}

      {tab === 'limitari' && (
        <>
          <div className="disclaimer-big" style={{ fontSize: 13 }}>Simulator educațional – nu este dispozitiv medical. Nu se folosește pentru planificarea tratamentelor reale.</div>
          <div>Diferențe față de un sistem clinic de planificare:</div>
          <ul className="plain">{LIMITS.map((l, n) => <li key={n}>{l}</li>)}</ul>
          <div className="hint">Sursele tuturor parametrilor fizici și ale constrângerilor sunt listate în fișierul README al proiectului.</div>
        </>
      )}
    </div>
  );
}
