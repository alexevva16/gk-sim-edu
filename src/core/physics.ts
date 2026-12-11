/**
 * Parametrii fizici ai modelului de doză GK-Sim Edu.
 *
 * REGULĂ: nicio valoare nu este inventată. Fiecare constantă are sursa publică alături;
 * lista completă cu linkuri este în README („Referințe pentru parametrii fizici”).
 * Valorile care NU au putut fi găsite în surse publice sunt marcate „APROXIMARE EDUCAȚIONALĂ”.
 */

export type Collimator = 4 | 8 | 16;
export const COLLIMATORS: Collimator[] = [4, 8, 16];

/** 192 surse Co-60, 8 sectoare × 24 surse, 5 inele. Bhatnagar et al., J Med Phys 2009;34(3):141. */
export const N_SECTORS = 8;
export const N_SOURCES = 192;
/** Surse pe inel într-un sector (inelele 1–5): 48/32/40/32/40 pe toată unitatea ⇒ 6/4/5/4/5 pe sector.
 *  Petti PL, AAPM „Leksell Gamma Knife Perfexion QA Considerations”. */
export const SOURCES_PER_RING_PER_SECTOR = [6, 4, 5, 4, 5];

/** Factori de output pe inel (date de producător pentru GammaPlan 10 / TMR10),
 *  Yuan et al., J Appl Clin Med Phys 2016;17(4):190. Normalizați la inelul 2 de 16 mm = 1,000. */
export const RING_OUTPUT: Record<Collimator, number[]> = {
  4: [0.812, 0.823, 0.795, 0.726, 0.664],
  8: [0.934, 0.919, 0.874, 0.782, 0.708],
  16: [0.961, 1.0, 0.981, 0.914, 0.847],
};

/** Factori de output globali (16 mm = 1): 0,814 (4 mm) și 0,900 (8 mm) – valorile Elekta pentru
 *  GammaPlan 10, Xu et al., J Appl Clin Med Phys 2014;15(5):4844. Folosiți doar pentru verificare:
 *  rezultă din RING_OUTPUT ponderat cu numărul de surse (test automat). */
export const OUTPUT_FACTOR: Record<Collimator, number> = { 4: 0.814, 8: 0.9, 16: 1.0 };

/** Distanța sursă–focar pe inel (mm), interval 374–433 mm (Bhatnagar 2009); valorile pe inel și
 *  distanțele virtuale sursă–focar provin din tabelul de fascicule Perfexion (set de date mai vechi,
 *  epoca GammaPlan 8) din Schlesinger D, AAPM Summer School 2014, și Petti (AAPM). */
export const RING_SFD: Record<Collimator, number[]> = {
  4: [377, 380, 387, 398, 420],
  8: [374, 382, 394, 408, 433],
  16: [381, 379, 383, 389, 409],
};
export const RING_VIRTUAL_SFD: Record<Collimator, number[]> = {
  4: [521, 546, 533, 595, 607],
  8: [431, 437, 468, 480, 522],
  16: [481, 459, 455, 488, 519],
};

/** Coeficientul de atenuare liniară al fluenței primare în apă, μ0 = 0,00633 mm⁻¹ (algoritmul TMR10;
 *  Schlesinger D, AAPM 2015). Comparabil cu 0,0063 mm⁻¹ (Zhang et al., JACMP 2000) și 0,0065 mm⁻¹
 *  (Mamalui-Hunter et al., JACMP 2013). */
export const MU_WATER_PER_MM = 0.00633;

/** Geometria de calibrare: centrul unei sfere cu raza de 80 mm, colimator de 16 mm
 *  (Xu 2014; Bhatnagar 2009). */
export const CALIBRATION_DEPTH_MM = 80;

/** Timpul de înjumătățire al Co-60: 5,2711(8) ani (DDEP, LNE-LNHB/CEA, Table de Radionucléides). */
export const CO60_HALF_LIFE_YEARS = 5.2711;
export const DAYS_PER_YEAR = 365.2422;

/** Rata de doză la calibrare a unei unități nou încărcate: 3,433 Gy/min măsurat pe Icon
 *  (Natesan et al., Oncology and Radiotherapy 2024); specificația de acceptanță ≥ 3,000 Gy/min și
 *  3,633 Gy/min măsurat pe Perfexion (Bhatnagar 2009). Valoare implicită, editabilă de utilizator. */
export const DEFAULT_CALIBRATION_DOSE_RATE_GY_MIN = 3.433;

/** Unghiuri gamma disponibile: 70° (bărbia sus), 90° (implicit), 110° (bărbia jos); rotația capului
 *  în jurul axei X stânga–dreapta (Bhatnagar 2009; Schlesinger 2015). */
export const GAMMA_ANGLES = [70, 90, 110];

/** Cursa mecanică de tratament X/Y/Z: 160/180/220 mm (Bhatnagar 2009). */
export const TREATMENT_RANGE_MM = [160, 180, 220];

/** Valori de referință ale profilelor unui shot (192 fascicule, centrul sferei de 80 mm):
 *  FWHM și penumbră 80–20% pe X/Y/Z – valorile de referință GammaPlan citate în
 *  Lin et al., Phys Med Biol 2025;70:235024 și Natesan et al. 2024 (Tabelul 2).
 *  Toleranța de acceptanță pentru FWHM este ±1,0 mm (Bhatnagar 2009). */
export const REFERENCE_PROFILES: Record<Collimator, { fwhmXY: number; fwhmZ: number; penXY: number; penZ: number }> = {
  4: { fwhmXY: 6.16, fwhmZ: 5.04, penXY: 2.82, penZ: 1.52 },
  8: { fwhmXY: 11.06, fwhmZ: 9.8, penXY: 3.95, penZ: 2.29 },
  16: { fwhmXY: 21.75, fwhmZ: 17.44, penXY: 9.03, penZ: 2.55 },
};

/**
 * APROXIMARE EDUCAȚIONALĂ – parametrii fasciculului individual.
 *
 * Unghiurile de latitudine ale inelelor și profilul radial al unui singur fascicul sunt publicate
 * doar în surse inaccesibile public (Cho et al., Med Phys 2010, Tabelul 1; cartea albă Elekta TMR10).
 * De aceea NU le copiem, ci le ajustăm numeric: profilul unui fascicul este un „top-hat” de lățime
 * `width` convoluat cu o gaussiană `sigma`, iar inelele 1–5 sunt distribuite uniform în latitudine
 * între `latMin` și `latMax` (grade față de planul transversal). Cei patru parametri per colimator
 * sunt obținuți cu scripts/fit_beam_model.test.ts astfel încât suma celor 192 de fascicule să
 * reproducă REFERENCE_PROFILES. Abaterile rămase sunt verificate de testele automate și
 * listate în README.
 */
export interface BeamFit { width: number; sigma: number; latMin: number; latMax: number }
export const BEAM_FIT: Record<Collimator, BeamFit> = {
  // valori generate de `npm run fit` (vezi scripts/fit_beam_model.test.ts)
  4: { width: 4.579, sigma: 0.786, latMin: 0.01, latMax: 42.69 },
  8: { width: 8.594, sigma: 1.027, latMin: 8.14, latMax: 47.89 },
  16: { width: 16.291, sigma: 1.265, latMin: 0, latMax: 36.08 },
};

/** Constrângeri implicite pentru organele la risc (o ședință și echivalente în 3/5 fracțiuni).
 *  Tabelul este configurabil din interfață. Surse în câmpul `sursa`. */
export interface Constraint {
  structura: string;
  /** 'max' = doza maximă punctuală (Gy), 'mean' = doza medie (Gy), 'vol' = volumul (cm³) peste `dozaGy` */
  tip: 'max' | 'mean' | 'vol';
  /** limita pentru 1, 3 și 5 fracțiuni (Gy, sau cm³ pentru tip 'vol') */
  limita: [number, number | null, number | null];
  /** doar pentru tip 'vol': pragul de doză (Gy) pentru 1, 3, 5 fracțiuni */
  dozaGy?: [number, number | null, number | null];
  sursa: string;
}
export const DEFAULT_CONSTRAINTS: Constraint[] = [
  { structura: 'Trunchi cerebral', tip: 'max', limita: [15, 23.1, 31], sursa: 'AAPM TG-101 (Benedict et al., Med Phys 2010), doză maximă punctuală' },
  { structura: 'Chiasmă optică', tip: 'max', limita: [10, 20, 25], sursa: 'HyTEC (Milano et al., IJROBP 2021): risc < 1% de neuropatie optică' },
  { structura: 'Nerv optic', tip: 'max', limita: [10, 20, 25], sursa: 'HyTEC (Milano et al., IJROBP 2021)' },
  { structura: 'Cohlee', tip: 'mean', limita: [4.2, null, null], sursa: 'Kano et al., J Neurosurg 2009: doză centrală la cohlee < 4,2 Gy → păstrarea mai bună a auzului' },
  { structura: 'Cohlee', tip: 'max', limita: [9, 17.1, 25], sursa: 'AAPM TG-101 (Benedict et al. 2010), doză maximă punctuală' },
  { structura: 'Creier (V12)', tip: 'vol', limita: [10, 20, 20], dozaGy: [12, 20, 24], sursa: 'HyTEC (Milano et al., IJROBP 2021): V12 ≤ 10 cm³ ↔ ~15% radionecroză simptomatică; V20 (3 fx) / V24 (5 fx) < 20 cm³' },
];

/** α/β folosite la fracționare. Schwannom vestibular 2,4 Gy (Vernimmen & Slabbert, Int J Radiat Biol
 *  2010); țesut nervos tardiv 2,47 Gy (Millar et al., Phys Med 2015). Tumori cu răspuns rapid 10 Gy –
 *  valoare convențională de manual (marcată ca atare; fără sursă primară verificată). */
export const ALPHA_BETA = { schwannom: 2.4, snc: 2.47, tumoraRapida: 10 };

export function decayFactor(calibration: Date, treatment: Date): number {
  const days = (treatment.getTime() - calibration.getTime()) / 86400000;
  return Math.pow(0.5, days / (CO60_HALF_LIFE_YEARS * DAYS_PER_YEAR));
}
