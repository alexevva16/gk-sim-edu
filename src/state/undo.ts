/** Anulare (Ctrl+Z) pentru conturare: instantanee ale secțiunilor modificate. */
import { type Axis, getSlice, setSlice } from '../core/masks';
import type { Vec3 } from '../core/volume';
import { useApp } from './store';

interface Entry { structId: string; axis: Axis; slice: number; data: Uint8Array; whole?: Uint8Array }
const stack: Entry[] = [];

export function pushUndoSlice(structId: string, mask: Uint8Array, dims: Vec3, axis: Axis, slice: number): void {
  stack.push({ structId, axis, slice, data: getSlice(mask, dims, axis, slice) });
  if (stack.length > 60) stack.shift();
}
export function pushUndoWhole(structId: string, mask: Uint8Array): void {
  stack.push({ structId, axis: 2, slice: 0, data: new Uint8Array(0), whole: mask.slice() });
  if (stack.length > 60) stack.shift();
}
export function undo(dims: Vec3): boolean {
  const e = stack.pop();
  if (!e) return false;
  const st = useApp.getState();
  const s = st.structures.find((x) => x.id === e.structId);
  if (!s) return false;
  if (e.whole) s.mask.set(e.whole);
  else setSlice(s.mask, dims, e.axis, e.slice, e.data);
  st.bumpStruct();
  return true;
}
