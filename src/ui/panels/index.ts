import type { ComponentType } from 'react';
import { ContourPanel } from './ContourPanel';
import { EduPanel } from './EduPanel';
import { EvalPanel } from './EvalPanel';
import { FractionPanel } from './FractionPanel';
import { ImagesPanel } from './ImagesPanel';
import { OptimizePanel } from './OptimizePanel';
import { PlanPanel } from './PlanPanel';
import { ReportPanel } from './ReportPanel';
import { SimPanel } from './SimPanel';
import { StereoPanel } from './StereoPanel';

export const PANELS: { id: string; label: string; component: ComponentType }[] = [
  { id: 'imagini', label: 'Imagini', component: ImagesPanel },
  { id: 'stereotaxie', label: 'Stereotaxie', component: StereoPanel },
  { id: 'conturare', label: 'Conturare', component: ContourPanel },
  { id: 'plan', label: 'Shot-uri', component: PlanPanel },
  { id: 'optimizare', label: 'Optimizare', component: OptimizePanel },
  { id: 'evaluare', label: 'Evaluare', component: EvalPanel },
  { id: 'fractionare', label: 'Fracționare', component: FractionPanel },
  { id: 'simulare', label: 'Simulare', component: SimPanel },
  { id: 'raport', label: 'Raport', component: ReportPanel },
  { id: 'invatare', label: 'Învățare', component: EduPanel },
];
