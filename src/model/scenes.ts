import { newId, type MakeId } from './cards';
import type { Scene, Size, View } from './types';
import { clampZoom } from './view';

// Named camera scenes on a board (Wave 2 #01): board-space center (x, y) + zoom so saved views
// stay centered across desktop, laptop, and phone viewports and with side panels open.

export const MAX_SCENES = 20;
export const MAX_SCENE_NAME = 60;

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isSafeId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && !(v in Object.prototype);
const round1 = (n: number) => Math.round(n * 10) / 10;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function cleanSceneName(name: string, fallback = 'Scene'): string {
  const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, MAX_SCENE_NAME);
  return trimmed || fallback;
}

/** Captures the current viewport center in board coordinates plus zoom as a named scene. */
export function captureScene(view: Pick<View, 'panX' | 'panY' | 'zoom'>, viewport: Size, name: string, makeId: MakeId = newId): Scene {
  const zoom = round3(clampZoom(view.zoom));
  const cx = viewport.width > 0 ? viewport.width / 2 : 0;
  const cy = viewport.height > 0 ? viewport.height / 2 : 0;
  return {
    id: makeId('s'),
    name: cleanSceneName(name),
    x: round1((cx - view.panX) / zoom),
    y: round1((cy - view.panY) / zoom),
    zoom,
  };
}

/** Converts a saved board-space scene back into panX / panY / zoom centered in `viewport`. */
export function sceneView(scene: Scene, viewport: Size): { panX: number; panY: number; zoom: number } {
  const zoom = clampZoom(scene.zoom);
  const cx = viewport.width > 0 ? viewport.width / 2 : 0;
  const cy = viewport.height > 0 ? viewport.height / 2 : 0;
  return {
    panX: Math.round(cx - scene.x * zoom),
    panY: Math.round(cy - scene.y * zoom),
    zoom,
  };
}

/** Validates untrusted scene lists: drops bad entries/ids, clamps zoom, dedupes ids, caps at MAX_SCENES. */
export function sanitizeScenes(v: unknown, transformName?: (s: string) => string): Scene[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out: Scene[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (out.length >= MAX_SCENES) break;
    if (!isObject(raw) || !isSafeId(raw.id) || seen.has(raw.id)) continue;
    if (typeof raw.x !== 'number' || !Number.isFinite(raw.x)) continue;
    if (typeof raw.y !== 'number' || !Number.isFinite(raw.y)) continue;
    if (typeof raw.zoom !== 'number' || !Number.isFinite(raw.zoom)) continue;
    const rawName = typeof raw.name === 'string' ? raw.name : '';
    const name = cleanSceneName(transformName ? transformName(rawName) : rawName);
    seen.add(raw.id);
    out.push({ id: raw.id, name, x: raw.x, y: raw.y, zoom: clampZoom(raw.zoom) });
  }
  return out.length ? out : undefined;
}

/** Next or previous scene index with wrap-around (-1 when there are no scenes). */
export function stepSceneIndex(count: number, current: number, dir: -1 | 1): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return dir > 0 ? 0 : count - 1;
  return (current + dir + count) % count;
}
