/// <reference lib="webworker" />
/**
 * Web Worker: calculul dozei (și, mai târziu, optimizarea) rulează aici, ca interfața să nu se blocheze.
 */
import { buildKernels, computePlanDose, type HeadModel, type KernelSet, type Shot } from '../core/dose';
import type { Grid } from '../core/volume';
import { optimizePlan, type OptimizeRequest } from '../core/optimize';

let kernels: KernelSet | null = null;
let head: HeadModel = { kind: 'none' };

function K(): KernelSet {
  if (!kernels) kernels = buildKernels();
  return kernels;
}

export type WorkerRequest =
  | { type: 'head'; head: HeadModel }
  | { type: 'dose'; id: number; grid: Grid; shots: Shot[] }
  | { type: 'optimize'; id: number; req: OptimizeRequest };

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const m = ev.data;
  if (m.type === 'head') {
    head = m.head;
  } else if (m.type === 'dose') {
    const t0 = performance.now();
    const r = computePlanDose(m.grid, m.shots, head, K());
    (self as unknown as Worker).postMessage(
      { type: 'dose', id: m.id, grid: m.grid, rel: r.rel, max: r.max, maxIndex: r.maxIndex, outputs: r.outputs, shotIds: m.shots.map((s) => s.id), ms: performance.now() - t0 },
      [r.rel.buffer],
    );
  } else if (m.type === 'optimize') {
    const res = optimizePlan(m.req, head, K(), (progress, text) =>
      (self as unknown as Worker).postMessage({ type: 'progress', id: m.id, progress, text }),
    );
    (self as unknown as Worker).postMessage({ type: 'optimize', id: m.id, result: res });
  }
};
