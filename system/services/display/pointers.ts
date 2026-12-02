import { findExecutable, run, useFakes } from '../../env';
import { isX11Session } from '../../x11';

/**
 * Absolute pointing devices and screen rotation. A mouse moves relative to the picture, so it
 * follows a rotation by itself. An absolute device (a touchscreen, a pen tablet, a virtual
 * machine's pointer) reports a place on the glass, and X maps it straight onto the screen: it
 * has to be turned with the picture ("Coordinate Transformation Matrix"), and turned back when
 * the rotation is undone, or clicks land somewhere else than the pointer.
 */

export type Rotation = 0 | 90 | 180 | 270;

const PROP = 'Coordinate Transformation Matrix';
/** Row by row. 90 is xrandr's "left", 270 its "right". */
export const MATRICES: Record<Rotation, number[]> = {
  0: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  90: [0, -1, 1, 1, 0, 0, 0, 0, 1],
  180: [-1, 0, 1, 0, -1, 1, 0, 0, 1],
  270: [0, 1, 0, -1, 0, 1, 0, 0, 1],
};

/** The ids of the real pointers that report absolute positions, from `xinput list --long`. */
export function absolutePointers(text: string): string[] {
  const out: string[] = [];
  // one block per device: its title line, then its classes, indented
  const blocks = text.split(/\n(?=[^\t\n].*\bid=\d+\s+\[)/);
  for (const block of blocks) {
    const head = /^(.*?)\bid=(\d+)\s+\[slave\s+pointer/.exec(block);
    if (!head || /XTEST|Virtual core/i.test(head[1]!)) continue;
    // the first two valuators are x and y
    const x = /Detail for Valuator 0:[\s\S]*?Mode: (\w+)/.exec(block)?.[1];
    if (x === 'absolute') out.push(head[2]!);
  }
  return out;
}

/** The matrix in `xinput list-props` output, or null. */
export function matrixOf(props: string): number[] | null {
  const m = /Coordinate Transformation Matrix \(\d+\):\s*(.+)/.exec(props);
  const v = m?.[1]!.split(',').map(Number);
  return v?.length === 9 && v.every(Number.isFinite) ? v : null;
}

const same = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]!) < 0.001);

/**
 * What a device's matrix should become, or null to leave it alone. When the screen isn't
 * rotated only a leftover rotation is undone: a calibration of the user's own is kept.
 */
export function wantedMatrix(current: number[], rotation: Rotation): number[] | null {
  const want = MATRICES[rotation];
  if (same(current, want)) return null;
  if (rotation === 0 && !([90, 180, 270] as const).some((r) => same(current, MATRICES[r]))) return null;
  return want;
}

let screenRotation: Rotation = 0;
let queue: Promise<void> = Promise.resolve();

async function apply(): Promise<void> {
  if (useFakes || !isX11Session() || !findExecutable('xinput')) return;
  const rotation = screenRotation;
  for (const id of absolutePointers((await run('xinput', ['list', '--long'], 5000)) ?? '')) {
    const current = matrixOf((await run('xinput', ['list-props', id], 4000)) ?? '');
    const want = current && wantedMatrix(current, rotation);
    if (!want) continue;
    console.log(`[input] pointer ${id}: turned for a screen rotation of ${rotation}°`);
    await run('xinput', ['set-prop', id, PROP, ...want.map(String)], 3000);
  }
}

/** Turns the absolute pointers again (a device was plugged in). */
export function reapplyPointerRotation(): Promise<void> {
  queue = queue.then(apply).catch((e) => console.error('[input] cannot turn the pointer:', e));
  return queue;
}

/**
 * The screens' arrangement now. With one screen in use the pointers follow its rotation; with
 * several there is no telling which one a device belongs to, so none is turned.
 */
export function syncPointerRotation(outputs: { enabled: boolean; rotation: Rotation }[]): Promise<void> {
  const on = outputs.filter((o) => o.enabled);
  screenRotation = on.length === 1 ? on[0]!.rotation : 0;
  return reapplyPointerRotation();
}
