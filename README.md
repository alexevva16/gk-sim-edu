# GK-Sim Edu

> **Simulator educațional – nu este dispozitiv medical. Nu se folosește pentru planificarea tratamentelor reale.**

GK-Sim Edu este un simulator didactic de planificare pentru radiochirurgie stereotactică de tip Gamma Knife,
gândit pentru studenții la medicină: import de imagini, definire stereotactică, conturare, plasare de shot-uri,
planificare inversă, evaluare (izodoze, DVH, indici), fracționare, simularea tratamentului și rapoarte.

Aplicația rulează integral local, în browser. Nu există server și nicio dată nu este trimisă pe internet
(singura conexiune este descărcarea, la cerere, a cazului demonstrativ de către scriptul `download_case`).
Interfața, numele, sigla și culorile sunt originale; sunt reproduse doar concepte fizice și funcții publice,
nu aspectul sau terminologia de marcă a vreunui produs comercial.

## Instalare și pornire

Cerințe: Node.js ≥ 20 (testat cu Node 22) și un browser cu WebGL2 (pentru vederea 3D).

```bash
npm install && npm run dev
```

Apoi deschideți adresa afișată (implicit <http://localhost:5173>). Aplicația pornește cu un caz de schwannom
vestibular deja încărcat. Dacă dosarul `public/demo` lipsește, descărcați cazul cu:

```bash
npm run download-case
```

Alte comenzi:

| Comandă | Ce face |
|---|---|
| `npm test` | testele automate (doză, indici, DVH, măști, DICOM, NIfTI, înregistrare, optimizare) |
| `npm run build` | verificare TypeScript + build de producție în `dist/` |
| `npm run fit` | reajustează parametrii fasciculului pe profilele publicate (durează ~5 min) |
| `node scripts/download_case.mjs --case N` | descarcă alt caz (N = 1…105) |
| `node e2e/full.mjs`, `node e2e/tools.mjs` | teste cap-coadă în browser (necesită `npm run dev` pornit și `npx playwright install chromium`) |

## Date imagistice și licențe

| Set de date | Folosire | Licență | Verificat |
|---|---|---|---|
| **crossMoDA 2021 – training** (Zenodo, record [4662239](https://zenodo.org/records/4662239)); derivat NIfTI din **Vestibular-Schwannoma-SEG** (The Cancer Imaging Archive) | cazul demonstrativ: RMN T1 cu contrast + segmentarea de referință (tumoră, cohlee) făcută de echipa clinică | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) – permite descărcarea și folosirea în scop educațional, cu atribuire; acces fără cont | 11.12.2026 (metadatele Zenodo; pagina colecției [TCIA](https://www.cancerimagingarchive.net/collection/vestibular-schwannoma-seg/)) |

Atribuire obligatorie (citați aceste lucrări dacă folosiți cazul):

- Shapey J. et al. *Segmentation of Vestibular Schwannoma from MRI: An Open Annotated Dataset and Baseline Algorithm.* Scientific Data 8:286 (2021). <https://doi.org/10.1038/s41597-021-01064-w>
- Shapey J. et al. *Vestibular-Schwannoma-SEG* (v2), The Cancer Imaging Archive (2021). <https://doi.org/10.7937/TCIA.9YTJ-5Q73>
- Dorent R. et al. *CrossMoDA 2021 challenge.* Medical Image Analysis 83:102628 (2023). <https://doi.org/10.1016/j.media.2022.102628>

`scripts/download_case.mjs` nu descarcă arhiva de 6 GB: citește directorul central al arhivei ZIP prin cereri
HTTP „Range” și aduce doar cele două fișiere ale cazului (~39 MB), apoi le convertește în NIfTI-1 compact
(imagine `int16`, segmentare `uint8`) în `public/demo/`. Datele sunt deja anonimizate de autorii setului.
Segmentarea conține ambele cohlee sub aceeași etichetă; aplicația le separă în ipsilaterală și contralaterală.

Alternative verificate, dar nefolosite: colecția TCIA originală (CC BY 4.0, DICOM + RTSTRUCT, prin API-ul NBIA v1);
Medical Segmentation Decathlon Task01_BrainTumour (CC BY-SA 4.0, gliom – indicație atipică pentru Gamma Knife);
Brain-TR-GammaKnife (acces controlat – nepotrivit pentru descărcare automată).

Fonturile DejaVu Sans din `public/fonts/` (pentru diacritice în PDF) au licența din `public/fonts/DejaVu-LICENSE.txt`.

## Arhitectură

```
src/core/      logică pură, fără interfață (testată automat)
  physics.ts     toți parametrii fizici, fiecare cu sursa
  dose.ts        modelul de doză: fascicule → nuclee pe sector → doza planului, timpi
  indices.ts     indici de calitate, DVH, Dice, BED
  optimize.ts    planificarea inversă și blocarea automată a sectoarelor
  masks.ts       unelte de conturare (pensulă, poligon, prag, interpolare, margini, booleene)
  registration.ts  fuziune: transformare rigidă, informație mutuală, înregistrare automată
  stereo.ts      localizatorul în „N” simulat;  head.ts  conturul capului;  isolines.ts  izolinii
src/io/        NIfTI (citire/scriere, reorientare RAS+), DICOM (serii multiple), plan JSON, raport PDF
src/worker/    Web Worker: calculul dozei și optimizarea (interfața nu se blochează)
src/state/     starea aplicației (zustand), controlerul, evaluarea planului
src/ui/        vederile pe secțiuni (canvas), vederea 3D (NiiVue), panourile pe etape
src/edu/       glosarul
scripts/       descărcarea cazului, ajustarea modelului de fascicul
tests/, e2e/   teste unitare (Vitest) și teste cap-coadă în browser (Playwright)
```

Tehnologie: React + TypeScript + Vite; NiiVue pentru randarea 3D; vederile axial/coronal/sagital sunt desenate
pe canvas propriu, pentru control complet asupra izodozelor, contururilor și uneltelor de desen.

## Funcții

1. **Imagini** – import NIfTI și DICOM (serii multiple, necomprimate), fereastră/nivel, zoom, deplasare, măsurători
   (distanță, unghi, ROI), MPR, fuziune cu înregistrare rigidă automată (informație mutuală) și ajustare manuală,
   afișaj blend / tablă de șah, verificarea calității.
2. **Stereotaxie** – mod cu cadru (cutie de fiduciale simulată, marcare manuală sau detectare automată, coordonate
   X/Y/Z pentru orice punct), mod fără cadru (CBCT de poziționare simulat și corecție), conturul craniului
   (din imagine sau din măsurători manuale), verificări geometrice.
3. **Conturare** – ținte și organe la risc; pensulă, gumă, poligon, prag, creștere de regiune 3D, interpolare între
   secțiuni, copiere între secțiuni, margini 3D, operații booleene, anulare; volum și coeficient Dice.
4. **Shot-uri** – adăugare, mutare (cu mausul sau numeric), copiere, ștergere; colimator 4/8/16 mm independent pe
   fiecare din cele 8 sectoare, blocare, shot-uri compozite, ponderi, unghi gamma, blocare automată a sectoarelor;
   prescripție, doză maximă, normalizare.
5. **Optimizare** – planificare inversă cu ponderi pentru acoperire, selectivitate, gradient, timp și constrângeri OAR.
6. **Calculul dozei** – model de tip TMR, grilă 0,5/1/2 mm, dezintegrarea Co-60, timpi pe shot, doză în punct, profil pe linie.
7. **Evaluare** – izodoze configurabile pe cele trei planuri și în 3D, DVH, acoperire, selectivitate, indice Paddick,
   indice de gradient, indice RTOG, V12, doze OAR, tabel de constrângeri configurabil, comparația a două versiuni.
8. **Fracționare** – 1–5 fracțiuni, BED, scheme izoefective, constrângeri pe fracționare.
9. **Simulare** – animația tratamentului (ordine, masă, sectoare, cronometru) și aprobarea simulată.
10. **Raport** – PDF, salvare/încărcare plan JSON, export structuri NIfTI.
11. **Învățare** – tutorial pas cu pas, glosar (tooltip pe termeni), exerciții cu scor și plan de referință, limitări.

## Modelul de doză

Pentru fiecare dintre cele 192 de fascicule, rata de doză relativă într-un punct aflat la distanța axială *a*
(spre sursă) și radială *ρ* față de focar este

```
k_i = OF_inel · exp(−μ0·(d_i − 80 mm)) · exp(μ0·a) · (V_i/(V_i − a))² · P_c(ρ · S_i/(S_i − a))
```

unde *d_i* este adâncimea focarului pe direcția fasciculului (din conturul capului), *V_i* distanța virtuală
sursă–focar, *S_i* distanța sursă–focar, iar *P_c* profilul radial al fasciculului pentru colimatorul *c*.
Este forma algoritmului TMR clasic descrisă de Mamalui-Hunter et al. (2013). Suma este normalizată astfel încât
8 sectoare de 16 mm în centrul unei sfere cu raza de 80 mm dau rata de doză de calibrare.

Pentru viteză, suma celor 24 de fascicule ale unui sector este precalculată ca nucleu 3D per colimator; celelalte
sectoare se obțin prin rotații de 45°, iar atenuarea până la focar se aplică pe sector. Doza planului este
`D(p) = Dmax · Σ_j w_j·k_j(p)/k_j(focar_j) / max`, iar timpul shot-ului *j* rezultă din ponderea lui, rata de doză
la data tratamentului și factorul de output la focar.

### Referințe pentru parametrii fizici

| Parametru | Valoare în cod (`src/core/physics.ts`) | Sursă |
|---|---|---|
| Număr de surse, sectoare, inele | 192 surse Co-60; 8 sectoare × 24; 5 inele | Bhatnagar J. et al., J Med Phys 2009;34(3):141. <https://doi.org/10.4103/0971-6203.54848> |
| Surse pe inel (pe sector) | 6, 4, 5, 4, 5 | Petti P., AAPM „Leksell Gamma Knife Perfexion QA Considerations”. <https://www.aapm.org/meetings/amos2/pdf/42-12073-2170-470.pdf> |
| Factori de output pe inel | 4 mm: 0,812/0,823/0,795/0,726/0,664; 8 mm: 0,934/0,919/0,874/0,782/0,708; 16 mm: 0,961/1,000/0,981/0,914/0,847 | Yuan J. et al., J Appl Clin Med Phys 2016;17(4):190 (date de producător). <https://doi.org/10.1120/jacmp.v17i4.6196> |
| Factori de output globali | 0,814 (4 mm), 0,900 (8 mm), 1,000 (16 mm) – rezultă din valorile pe inel (test automat) | Xu A.Y. et al., J Appl Clin Med Phys 2014;15(5):4844. <https://doi.org/10.1120/jacmp.v15i5.4844> |
| Distanțe sursă–focar pe inel; distanțe virtuale | 374–433 mm; 431–607 mm | Bhatnagar 2009 (interval); Schlesinger D., AAPM Summer School 2014 (tabelul de fascicule, set de date din epoca GammaPlan 8). <https://www.aapm.org/meetings/2014SS/documents/SU05SchlesingerFINALforHandouts.pdf> |
| Atenuare liniară în apă μ0 | 0,00633 mm⁻¹ | Schlesinger D., AAPM 2015 (modelul TMR10). <http://amos3.aapm.org/abstracts/pdf/99-28342-359478-110662-163112814.pdf>; comparabil cu 0,0063 (Zhang et al., JACMP 2000, <https://doi.org/10.1120/jacmp.v1i4.2638>) și 0,0065 mm⁻¹ (Mamalui-Hunter 2013) |
| Forma ecuației fasciculului | vezi mai sus | Mamalui-Hunter M. et al., J Appl Clin Med Phys 2013;14(1):62. <https://doi.org/10.1120/jacmp.v14i1.3949> |
| Geometria de calibrare | centrul sferei cu raza de 80 mm, colimator 16 mm | Xu 2014; Bhatnagar 2009 |
| FWHM și penumbră 80–20% ale unui shot (X/Y/Z) | 4 mm: 6,16/6,16/5,04 și 2,82/2,82/1,52; 8 mm: 11,06/11,06/9,80 și 3,95/3,95/2,29; 16 mm: 21,75/21,75/17,44 și 9,03/9,03/2,55 mm | valorile de referință ale sistemului de planificare, citate în Lin et al., Phys Med Biol 2025;70:235024 (<https://doi.org/10.1088/1361-6560/ae222e>) și Natesan et al., Oncology and Radiotherapy 2024;18(7) |
| Timpul de înjumătățire Co-60 | 5,2711 ani | DDEP, LNE-LNHB/CEA. <http://www.lnhb.fr/nuclides/Co-60_tables.pdf> |
| Rata de doză la calibrare (implicită, editabilă) | 3,433 Gy/min | Natesan et al. 2024 (Icon, măsurat); specificație de acceptanță ≥ 3,000 Gy/min și 3,633 Gy/min măsurat pe Perfexion în Bhatnagar 2009 |
| Unghiuri gamma | 70°, 90°, 110° | Bhatnagar 2009 |
| Cursa mecanică X/Y/Z | 160/180/220 mm | Bhatnagar 2009 |
| Prag de mișcare (mod mască) | 1,5 mm (folosit clinic) | Li et al., Phys Imaging Radiat Oncol 2023. <https://doi.org/10.1016/j.phro.2023.100415> |

### Aproximări educaționale (valori care NU provin din date publicate)

- **Profilul fasciculului individual și latitudinile inelelor de surse.** Sunt publicate doar în surse inaccesibile
  public (Cho et al., Med Phys 2010, Tabelul 1; cartea albă a producătorului pentru TMR10), deci nu au fost copiate.
  În schimb, profilul este modelat ca un „top-hat” convoluat cu o gaussiană, iar inelele sunt distribuite uniform în
  latitudine; cei patru parametri per colimator sunt ajustați numeric (`npm run fit`) astfel încât un shot complet
  să reproducă FWHM și penumbrele publicate. Abateri după ajustare: ≤ 0,05 mm la toate cele 12 mărimi (testele
  acceptă ≤ 0,3 mm; toleranța de acceptanță clinică pentru FWHM este ±1 mm, Bhatnagar 2009).
- Poziția azimutală a surselor în sector (distribuție uniformă), orientarea sectoarelor față de pacient și sensul
  rotației pentru unghiul gamma.
- Cutia de fiduciale virtuală (geometrie proprie) și centrarea cursei mecanice pe (100, 100, 100).
- Duratele din animație pentru mișcarea mesei și a sectoarelor (ilustrative).
- α/β = 10 Gy pentru tumorile cu răspuns rapid (valoare convențională de manual, fără sursă primară verificată).

### Indici, constrângeri și radiobiologie

| Element | Definiție / valoare | Sursă |
|---|---|---|
| Indice de conformitate Paddick | TV_PIV² / (TV × PIV) | Paddick I., J Neurosurg 2000;93 Suppl 3:219–22. <https://pubmed.ncbi.nlm.nih.gov/11143252/> |
| Indice de gradient | V(50% din prescripție) / PIV | Paddick I., Lippitz B., J Neurosurg 2006;105 Suppl:194–201. <https://doi.org/10.3171/sup.2006.105.7.194> |
| Indice de conformitate RTOG | PIV / TV | Shaw E. et al., IJROBP 1993;27(5):1231–9. <https://doi.org/10.1016/0360-3016(93)90548-a> |
| Trunchi cerebral, doză maximă | 15 / 23,1 / 31 Gy (1/3/5 fx) | AAPM TG-101: Benedict S.H. et al., Med Phys 2010;37(8):4078. <https://doi.org/10.1118/1.3438081> (valori citite dintr-o sursă secundară; există un erratum din 2023) |
| Căi optice, doză maximă | 10 / 20 / 25 Gy | HyTEC: Milano M.T. et al., IJROBP 2021;110(1):87–99. <https://doi.org/10.1016/j.ijrobp.2018.01.053> |
| Cohlee, doză medie | ≤ 4,2 Gy (1 fx) | Kano H. et al., J Neurosurg 2009;111(4):863–73. <https://doi.org/10.3171/2008.12.JNS08611> |
| Cohlee, doză maximă | 9 / 17,1 / 25 Gy | AAPM TG-101 (sursă secundară) |
| V12 Gy (țesut, incl. ținta) | ≤ 10 cm³ (~15% risc de radionecroză simptomatică); V20 (3 fx) / V24 (5 fx) < 20 cm³ | HyTEC: Milano M.T. et al., IJROBP 2021;110(1):68–86. <https://doi.org/10.1016/j.ijrobp.2020.08.013> |
| Prescripție tipică schwannom vestibular | 12–13 Gy la margine | Kano 2009 |
| BED | n·d·(1 + d/(α/β)) | Fowler J.F., Br J Radiol 1989;62:679–94. <https://doi.org/10.1259/0007-1285-62-740-679> |
| α/β schwannom vestibular | 2,4 Gy | Vernimmen F., Slabbert J., Int J Radiat Biol 2010;86(6):486–98. <https://doi.org/10.3109/09553001003667982> |
| α/β țesut nervos tardiv | 2,47 Gy | Millar W.T. et al., Phys Med 2015;31(6):627–33. <https://doi.org/10.1016/j.ejmp.2015.04.008> |

Limitele pentru 2 și 4 fracțiuni sunt interpolate liniar între valorile publicate. Tabelul de constrângeri este
editabil din interfață; nu există valori implicite pentru cristalin și hipofiză, pentru că nu am găsit o sursă
verificabilă pentru o singură fracțiune.

## Limitările modelului de doză și ale simulatorului

- Mediu omogen (apă): fără corecții de heterogenitate, fără build-up; un sistem clinic are și algoritm de convoluție.
- Parametrii fasciculului sunt ajustați, nu măsurați; în afara FWHM/penumbrei (cozile de doză mică, shot-urile
  compozite, unghiurile gamma 70°/110°) abaterile față de un sistem clinic nu sunt cuantificate.
- Atenuarea până la focar este mediată pe sector; nucleul este trunchiat la 30–50 mm de focar.
- Conturul capului vine dintr-un prag pe RMN; cazul demonstrativ nu include vertexul, deci unele adâncimi sunt
  subestimate (timpi ușor mai scurți).
- Doza este 0 în afara grilei de doză (ținta ± 30 mm); structurile aflate mai departe apar cu doză 0.
- Indicii sunt calculați pe grile discrete (1 mm implicit); pentru structuri foarte mici erorile sunt semnificative.
- Verificarea coliziunilor se limitează la cursa mecanică publicată; geometria capacului colimatorului nu este publică.
- Cadrul stereotactic, CBCT-ul și monitorizarea mișcării sunt simulate; înregistrarea automată a imaginilor este
  un algoritm simplu care trebuie verificat vizual; importul DICOM nu acceptă imagini comprimate.
- Optimizatorul este o euristică didactică și nu creează singur shot-uri compozite.
- Timpii nu includ mișcările mesei/sectoarelor și nici doza de tranzit.
- Fracționarea folosește modelul liniar-pătratic simplu.
- Aplicația nu este validată sau certificată și nu poate exporta planuri către un aparat de tratament.

## Teste automate

`npm test` rulează, între altele, cazuri cu rezultat cunoscut:

- un singur shot în fantomul sferic omogen (rază 80 mm): rata la focar = factorul de output (1,000 / 0,900 / 0,814);
  FWHM și penumbră pe X, Y, Z față de valorile publicate; nucleul precalculat față de sumarea directă a fasciculelor;
- atenuarea: focar cu 20 mm mai superficial → output × exp(μ0·20 mm); blocarea a 4 sectoare din 8 → output / 2;
- timpi: 12 Gy la 50% cu 3 Gy/min → 8 min pentru un shot de 16 mm; dublare după un timp de înjumătățire;
- indici: exemplu numeric (TV 10, PIV 12, TV_PIV 9 → acoperire 0,9; selectivitate 0,75; Paddick 0,675; RTOG 1,2),
  țintă identică cu izodoza de prescripție → toți indicii 1; izodoză care ratează ținta → Paddick 0;
- DVH pe doză uniformă și pe rampă liniară; BED și doze izoefective; volum de sferă, Dice, margini 3D, interpolare;
- DICOM sintetic (ordonarea secțiunilor, LPS → RAS), NIfTI (reorientare), localizatorul stereotactic,
  înregistrarea rigidă (regăsirea unei translații cunoscute), optimizatorul (acoperire ≥ 95% pe o țintă sintetică).
