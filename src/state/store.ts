/**
 * Starea aplicației (zustand). Tablourile mari (imagini, măști, doză) sunt ținute ca referințe;
 * modificările lor în loc sunt semnalate prin contoare de versiune.
 */
import { create } from 'zustand';
import type { HeadModel, Prescription, Shot, ShotOutput } from '../core/dose';
import { type Constraint, DEFAULT_CALIBRATION_DOSE_RATE_GY_MIN, DEFAULT_CONSTRAINTS } from '../core/physics';
import type { Grid, Vec3, Volume } from '../core/volume';
import type { Axis } from '../core/masks';

export type StructureKind = 'tinta' | 'oar' | 'referinta' | 'altele';
export interface Structure {
  id: string;
  name: string;
  color: string;
  kind: StructureKind;
  visible: boolean;
  mask: Uint8Array;
  /** numele din tabelul de constrângeri cu care se asociază (pentru OAR) */
  constraintName?: string;
}

export interface Rigid { t: Vec3; r: Vec3 } // translație (mm), rotație (grade) în jurul centrului volumului

export interface ImageSeries {
  id: string;
  name: string;
  modality: string;
  volume: Volume;
  /** transformarea rigidă secundar → primar (doar pentru seriile fuzionate) */
  reg: Rigid;
  regQuality?: { nmiBefore: number; nmiAfter: number };
}

export type Tool =
  | 'cursor' | 'pan' | 'fereastra' | 'distanta' | 'unghi' | 'roi'
  | 'pensula' | 'guma' | 'poligon' | 'prag' | 'shot' | 'muta-shot' | 'punct' | 'profil' | 'fiducial';

export interface Measurement {
  id: string;
  kind: 'distanta' | 'unghi' | 'roi' | 'profil';
  axis: Axis;
  slice: number;
  pts: Vec3[]; // mm pacient
}

export interface DoseResult {
  grid: Grid;
  rel: Float32Array;
  max: number;
  maxIndex: number;
  outputs: ShotOutput[];
  /** id-urile shot-urilor pentru care a fost calculată (pentru asocierea timpilor) */
  shotIds: string[];
  ms: number;
}

export interface Calibration { date: string; doseRateGyMin: number; treatmentDate: string }

export interface StereoDef {
  mode: 'cadru' | 'masca';
  /** centrul cadrului (Leksell 100,100,100) în mm pacient */
  center: Vec3;
  defined: boolean;
  /** centrul real (ascuns) al cadrului virtual – ce trebuie regăsit de student */
  trueCenter?: Vec3;
  showFrame?: boolean;
  /** arată efectul dozimetric al erorii de poziționare necorectate (mod mască) */
  showErrorEffect?: boolean;
  /** eroarea medie de potrivire a fiducialelor (mm) */
  fitErrorMm?: number;
  /** modul fără cadru: corecția de poziție simulată (mm, grade) */
  maskShift?: Rigid;
  maskCorrected?: boolean;
}

export interface IsoLevel { pct: number; color: string; visible: boolean }

export interface PlanSnapshot {
  name: string;
  shots: Shot[];
  rx: Prescription;
  savedAt: string;
  metrics?: Record<string, number>;
}

export type Approval = 'schita' | 'verificat' | 'aprobat' | 'trimis';

export interface AppState {
  series: ImageSeries[];
  primaryId: string | null;
  overlayId: string | null;
  blend: number;
  caseInfo: { titlu: string; sursa?: string; licenta?: string };
  structures: Structure[];
  activeStructureId: string | null;
  structVersion: number;
  cursor: Vec3;
  wl: { center: number; width: number };
  zoom: number;
  tool: Tool;
  brushMm: number;
  threshold: { lo: number; hi: number };
  measurements: Measurement[];
  shots: Shot[];
  selectedShotId: string | null;
  newShot: { collimator: 4 | 8 | 16; gammaDeg: number };
  rx: Prescription;
  head: HeadModel;
  headInfo: string;
  calibration: Calibration;
  doseRes: number;
  dose: DoseResult | null;
  doseBusy: boolean;
  isoLevels: IsoLevel[];
  showDoseWash: boolean;
  autoBlock: boolean;
  constraints: Constraint[];
  stereo: StereoDef;
  snapshots: PlanSnapshot[];
  approval: Approval;
  panel: string;
  message: string;
  probe: { p: Vec3 } | null;
  recenter: number;
  fusionMode: 'blend' | 'sah';
  fiducials: Vec3[];
  set: (p: Partial<AppState>) => void;
  bumpStruct: () => void;
}

const today = new Date().toISOString().slice(0, 10);

export const DEFAULT_ISO: IsoLevel[] = [
  { pct: 90, color: '#ff5d5d', visible: true },
  { pct: 70, color: '#ff9f43', visible: true },
  { pct: 50, color: '#ffe14d', visible: true },
  { pct: 25, color: '#4dd2a5', visible: true },
  { pct: 10, color: '#59a8ff', visible: false },
];

export const useApp = create<AppState>((set) => ({
  series: [],
  primaryId: null,
  overlayId: null,
  blend: 0.5,
  caseInfo: { titlu: 'Niciun caz încărcat' },
  structures: [],
  activeStructureId: null,
  structVersion: 0,
  cursor: [0, 0, 0],
  wl: { center: 500, width: 1000 },
  zoom: 1,
  tool: 'cursor',
  brushMm: 3,
  threshold: { lo: 0, hi: 0 },
  measurements: [],
  shots: [],
  selectedShotId: null,
  newShot: { collimator: 8, gammaDeg: 90 },
  rx: { doseGy: 12, isodosePct: 50, fractions: 1 },
  head: { kind: 'none' },
  headInfo: 'nedefinit (se presupune adâncimea de calibrare, 80 mm)',
  calibration: { date: '2025-01-01', doseRateGyMin: DEFAULT_CALIBRATION_DOSE_RATE_GY_MIN, treatmentDate: today },
  doseRes: 1,
  dose: null,
  doseBusy: false,
  isoLevels: DEFAULT_ISO,
  showDoseWash: false,
  autoBlock: false,
  constraints: DEFAULT_CONSTRAINTS,
  stereo: { mode: 'cadru', center: [0, 0, 0], defined: false },
  snapshots: [],
  approval: 'schita',
  panel: 'imagini',
  message: '',
  probe: null,
  recenter: 0,
  fusionMode: 'blend',
  fiducials: [],
  set: (p) => set(p),
  bumpStruct: () => set((s) => ({ structVersion: s.structVersion + 1 })),
}));

export function primarySeries(s: AppState = useApp.getState()): ImageSeries | null {
  return s.series.find((x) => x.id === s.primaryId) ?? null;
}

let counter = 0;
export function uid(prefix: string): string {
  counter++;
  return `${prefix}${Date.now().toString(36)}${counter}`;
}

/** Coordonate stereotactice (convenție tip Leksell: X spre stânga pacientului, Y anterior, Z inferior;
 *  centrul cadrului = 100,100,100). p este în mm pacient (R, A, S). */
export function toStereo(p: Vec3, st: StereoDef): Vec3 {
  return [100 - (p[0] - st.center[0]), 100 + (p[1] - st.center[1]), 100 - (p[2] - st.center[2])];
}
export function fromStereo(q: Vec3, st: StereoDef): Vec3 {
  return [st.center[0] - (q[0] - 100), st.center[1] + (q[1] - 100), st.center[2] - (q[2] - 100)];
}

export const STRUCT_COLORS = ['#ff4d6d', '#3ddc97', '#4cc9f0', '#f9c74f', '#b388ff', '#ff9e6d', '#80ed99', '#f15bb5', '#9bf6ff'];
