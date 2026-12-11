/**
 * Raport PDF (jsPDF, font DejaVu Sans pentru diacritice).
 */
import { jsPDF } from 'jspdf';
import { maxDoseGy } from '../core/dose';
import { APP_NAME, DISCLAIMER } from '../disclaimer';
import { currentDoseRate, fmtMin, planTimes } from '../state/engine';
import { evaluatePlan } from '../state/metrics';
import { toStereo, useApp } from '../state/store';
import { describeSectors } from '../ui/panels/PlanPanel';

async function fontBase64(url: string): Promise<string> {
  const buf = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let s = '';
  for (let q = 0; q < buf.length; q += 0x8000) s += String.fromCharCode(...buf.subarray(q, q + 0x8000));
  return btoa(s);
}

export async function buildReport(): Promise<jsPDF> {
  const st = useApp.getState();
  const ev = evaluatePlan(st);
  const t = planTimes();
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  doc.addFileToVFS('DejaVuSans.ttf', await fontBase64('fonts/DejaVuSans.ttf'));
  doc.addFont('DejaVuSans.ttf', 'DejaVu', 'normal');
  doc.addFileToVFS('DejaVuSans-Bold.ttf', await fontBase64('fonts/DejaVuSans-Bold.ttf'));
  doc.addFont('DejaVuSans-Bold.ttf', 'DejaVu', 'bold');
  const W = 210, M = 14;
  let y = 0;
  const header = () => {
    doc.setFillColor(255, 183, 3);
    doc.rect(0, 0, W, 11, 'F');
    doc.setFont('DejaVu', 'bold'); doc.setFontSize(8.5); doc.setTextColor(30, 20, 0);
    doc.text(DISCLAIMER, W / 2, 7, { align: 'center' });
    doc.setTextColor(0, 0, 0);
    y = 20;
  };
  const need = (h: number) => { if (y + h > 282) { doc.addPage(); header(); } };
  const h1 = (s: string) => { need(12); doc.setFont('DejaVu', 'bold'); doc.setFontSize(12); doc.setTextColor(10, 110, 100); doc.text(s, M, y); doc.setTextColor(0, 0, 0); y += 6; };
  const line = (s: string, size = 9) => {
    doc.setFont('DejaVu', 'normal'); doc.setFontSize(size);
    for (const part of doc.splitTextToSize(s, W - 2 * M) as string[]) { need(5); doc.text(part, M, y); y += 4.4; }
  };
  const table = (cols: { title: string; w: number }[], rows: string[][]) => {
    need(8);
    doc.setFont('DejaVu', 'bold'); doc.setFontSize(8);
    let x = M;
    doc.setFillColor(228, 240, 240); doc.rect(M, y - 3.6, W - 2 * M, 5, 'F');
    for (const c of cols) { doc.text(c.title, x + 1, y); x += c.w; }
    y += 5;
    doc.setFont('DejaVu', 'normal');
    for (const r of rows) {
      need(5);
      x = M;
      r.forEach((cell, q) => { doc.text(String(doc.splitTextToSize(cell, cols[q].w - 2)[0] ?? ''), x + 1, y); x += cols[q].w; });
      doc.setDrawColor(225); doc.line(M, y + 1.2, W - M, y + 1.2);
      y += 4.6;
    }
    y += 2;
  };

  header();
  doc.setFont('DejaVu', 'bold'); doc.setFontSize(16);
  doc.text(`${APP_NAME} – raport de plan (exercițiu didactic)`, M, y); y += 8;
  line(`Generat la ${new Date().toLocaleString('ro-RO')}. Stare plan: ${{ schita: 'schiță', verificat: 'verificat', aprobat: 'aprobat (simulare)', trimis: 'trimis la tratament (fictiv)' }[st.approval]}.`);
  y += 2;

  h1('1. Datele cazului (anonimizate)');
  line(`Caz: ${st.caseInfo.titlu}`);
  if (st.caseInfo.sursa) line(`Sursa imaginilor: ${st.caseInfo.sursa}. Licență: ${st.caseInfo.licenta ?? '—'}.`);
  line(`Serii: ${st.series.map((s) => `${s.modality} „${s.name}” (${s.volume.dims.join('×')}, ${s.volume.spacing.map((v) => v.toFixed(2)).join('×')} mm)`).join('; ')}.`);
  line(`Definire stereotactică: ${st.stereo.mode === 'cadru' ? `cu cadru (${st.stereo.defined ? `definit, eroare de potrivire ${st.stereo.fitErrorMm?.toFixed(2)} mm` : 'nedefinit – centrul imaginii'})` : `fără cadru, mască (${st.stereo.maskCorrected ? 'poziție corectată' : 'necorectat'})`}. Conturul capului: ${st.headInfo}.`);
  y += 2;

  h1('2. Prescripție și fracționare');
  line(`Doză de prescripție: ${st.rx.doseGy.toFixed(2)} Gy la izodoza de ${st.rx.isodosePct}% (${st.rx.fractions} × ${(st.rx.doseGy / st.rx.fractions).toFixed(2)} Gy). Doză maximă: ${maxDoseGy(st.rx).toFixed(2)} Gy.`);
  line(`Calibrare: ${st.calibration.doseRateGyMin.toFixed(3)} Gy/min la ${st.calibration.date}; rata de doză la data tratamentului (${st.calibration.treatmentDate}): ${currentDoseRate().toFixed(3)} Gy/min.`);
  line(`Timp de iradiere pe fracțiune: ${t.valid ? fmtMin(t.total) : '—'} min; total: ${t.valid ? fmtMin(t.total * st.rx.fractions) : '—'} min. Grila de doză: ${st.doseRes} mm.`);
  y += 2;

  h1('3. Structuri');
  table([{ title: 'Structură', w: 62 }, { title: 'Tip', w: 30 }, { title: 'Volum (cm³)', w: 26 }, { title: 'Min (Gy)', w: 21 }, { title: 'Medie (Gy)', w: 22 }, { title: 'Max (Gy)', w: 21 }],
    (ev?.structs ?? []).map((s) => [s.name, { tinta: 'țintă', oar: 'organ la risc', referinta: 'referință', altele: 'altele' }[s.kind], s.volumeCc.toFixed(3), s.dvh?.minGy.toFixed(2) ?? '—', s.dvh?.meanGy.toFixed(2) ?? '—', s.dvh?.maxGy.toFixed(2) ?? '—']));

  h1('4. Shot-uri');
  table([{ title: '#', w: 8 }, { title: 'X', w: 17 }, { title: 'Y', w: 17 }, { title: 'Z', w: 17 }, { title: 'Sectoare 1–8 (mm; ✕ = blocat)', w: 66 }, { title: 'γ', w: 12 }, { title: 'Pondere', w: 18 }, { title: 'Timp/fx', w: 27 }],
    st.shots.map((s, n) => {
      const q = toStereo(s.pos, st.stereo);
      return [String(n + 1), q[0].toFixed(1), q[1].toFixed(1), q[2].toFixed(1), new Set(s.sectors).size === 1 ? describeSectors(s.sectors) : s.sectors.map((c) => c || '✕').join(' · '), `${s.gammaDeg}°`, s.weight.toFixed(2), t.valid ? `${fmtMin(t.perShot[n])} min` : '—'];
    }));

  h1('5. Indici de calitate');
  if (ev?.indices) {
    const ix = ev.indices;
    table([{ title: 'Indice', w: 90 }, { title: 'Valoare', w: 40 }, { title: 'Reper', w: 52 }], [
      ['Volumul țintei', `${ev.targetVolumeCc.toFixed(3)} cm³`, ''],
      ['Acoperire (TV_PIV / TV)', `${(ix.coverage * 100).toFixed(1)} %`, '≥ 95 %'],
      ['Selectivitate (TV_PIV / PIV)', `${(ix.selectivity * 100).toFixed(1)} %`, 'cât mai mare'],
      ['Indice de conformitate Paddick', ix.paddickCI.toFixed(3), 'ideal 1'],
      ['Indice de gradient', ix.gradientIndex.toFixed(2), '≤ 3'],
      ['Indice de conformitate RTOG (PIV / TV)', ix.rtogCI.toFixed(2), 'ideal 1'],
      ['Volumul izodozei de prescripție (PIV)', `${ix.pivCc.toFixed(3)} cm³`, ''],
      [`V${ev.v12ThresholdGy} Gy (țesut, inclusiv ținta)`, `${ev.v12Cc.toFixed(2)} cm³`, ''],
    ]);
  } else line('Nu există o țintă sau o doză calculată.');

  h1('6. Constrângeri pentru organele la risc');
  table([{ title: 'Structură', w: 50 }, { title: 'Mărime', w: 30 }, { title: 'Valoare', w: 28 }, { title: 'Limită', w: 28 }, { title: 'Rezultat', w: 46 }],
    (ev?.constraints ?? []).map((c) => [c.structName, c.label, `${c.value.toFixed(2)} ${c.unit}`, c.limit != null ? `≤ ${c.limit} ${c.unit}` : 'n/a', c.ok === null ? '—' : c.ok ? 'respectată' : 'DEPĂȘITĂ']));

  // DVH desenat vectorial
  if (ev && st.dose) {
    need(80);
    h1('7. Histograme doză-volum');
    const x0 = M + 12, y0 = y, w = 150, h = 58, xmax = ev.dmaxGy * 1.02;
    doc.setDrawColor(150); doc.setLineWidth(0.2); doc.rect(x0, y0, w, h);
    doc.setFont('DejaVu', 'normal'); doc.setFontSize(7);
    for (let f = 0; f <= 4; f++) { doc.text(String(100 - f * 25), x0 - 2, y0 + (h * f) / 4 + 1, { align: 'right' }); }
    const stepGy = [1, 2, 5, 10, 20].find((s) => xmax / s <= 8) ?? 50;
    for (let d = 0; d <= xmax; d += stepGy) doc.text(String(d), x0 + (d / xmax) * w, y0 + h + 3.5, { align: 'center' });
    doc.text('Doză (Gy)', x0 + w / 2, y0 + h + 7.5, { align: 'center' });
    doc.text('Volum (%)', x0 - 9, y0 + h / 2, { angle: 90, align: 'center' });
    doc.setLineWidth(0.45);
    let ly = y0 + 3;
    for (const s of ev.structs) {
      if (!s.dvh || s.volumeCc <= 0) continue;
      const rgb = [1, 3, 5].map((q) => parseInt(s.color.slice(q, q + 2), 16));
      doc.setDrawColor(rgb[0] * 0.8, rgb[1] * 0.8, rgb[2] * 0.8);
      for (let q = 1; q < s.dvh.doseGy.length; q++) {
        doc.line(x0 + (s.dvh.doseGy[q - 1] / xmax) * w, y0 + (1 - s.dvh.volumeFrac[q - 1]) * h, x0 + (s.dvh.doseGy[q] / xmax) * w, y0 + (1 - s.dvh.volumeFrac[q]) * h);
      }
      doc.line(x0 + w + 3, ly, x0 + w + 8, ly);
      doc.text(s.name.slice(0, 18), x0 + w + 9, ly + 1);
      ly += 4;
    }
    doc.setDrawColor(200, 160, 0); doc.setLineDashPattern([1, 1], 0);
    doc.line(x0 + (ev.rxGy / xmax) * w, y0, x0 + (ev.rxGy / xmax) * w, y0 + h);
    doc.setLineDashPattern([], 0);
    y = y0 + h + 12;
  }

  // captură a vederii axiale
  const cv = document.querySelector<HTMLCanvasElement>('.slice-view[data-axis="2"] canvas');
  if (cv && cv.width > 10) {
    const hImg = Math.min(95, (cv.height / cv.width) * 120);
    need(hImg + 12);
    h1('8. Vedere axială cu izodoze');
    doc.addImage(cv.toDataURL('image/jpeg', 0.85), 'JPEG', M, y, 120, hImg);
    y += hImg + 5;
  }

  h1('Limitări');
  line('Raport generat de un simulator educațional. Modelul de doză este simplificat (mediu omogen, parametri de fascicul ajustați pe date publicate), iar valorile nu sunt validate clinic. Vezi secțiunea „Limitările simulatorului” din aplicație și README.', 8);
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    doc.setFont('DejaVu', 'normal'); doc.setFontSize(7.5); doc.setTextColor(110);
    doc.text(`${APP_NAME} · ${DISCLAIMER} · pagina ${p}/${pages}`, W / 2, 292, { align: 'center' });
  }
  return doc;
}
