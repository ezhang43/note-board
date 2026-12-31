import { describe, expect, it } from 'vitest';
import { MAX_SCENES, captureScene, sanitizeScenes, sceneView, stepSceneIndex } from './scenes';
import { createView } from './view';

describe('camera scenes model', () => {
  it('captures board-space center and restores it centered on a different viewport size', () => {
    const view = { ...createView(), panX: -200, panY: -100, zoom: 1.25 };
    const desktop = { width: 1200, height: 800 };
    // Board center on desktop: ((600 - (-200)) / 1.25, (400 - (-100)) / 1.25) = (640, 400).
    const scene = captureScene(view, desktop, 'Sprint board', () => 's_1');
    expect(scene).toEqual({ id: 's_1', name: 'Sprint board', x: 640, y: 400, zoom: 1.25 });

    // Jumping to that scene on a smaller laptop viewport keeps (640, 400) dead-center.
    const laptop = { width: 800, height: 600 };
    const next = sceneView(scene, laptop);
    expect(next.zoom).toBe(1.25);
    expect((laptop.width / 2 - next.panX) / next.zoom).toBeCloseTo(640, 0);
    expect((laptop.height / 2 - next.panY) / next.zoom).toBeCloseTo(400, 0);
  });

  it('sanitizes untrusted scene lists: drops bad entries, clamps zoom, dedupes ids, and caps at MAX_SCENES', () => {
    const raw = [
      { id: 's1', name: 'Overview', x: 100, y: 200, zoom: 10 }, // zoom clamped
      { id: 's1', name: 'Duplicate id', x: 0, y: 0, zoom: 1 }, // deduped
      { id: '__proto__', name: 'Evil', x: 0, y: 0, zoom: 1 }, // bad id dropped
      { id: 's2', name: 'Bad coords', x: Number.NaN, y: 0, zoom: 1 }, // non-finite dropped
      { id: 's3', name: '   ', x: -50, y: 25, zoom: 0.01 }, // blank name gets fallback, zoom clamped
    ];
    const clean = sanitizeScenes(raw)!;
    expect(clean.map((s) => s.id)).toEqual(['s1', 's3']);
    expect(clean[0].zoom).toBe(2.5);
    expect(clean[1].zoom).toBe(0.3);
    expect(clean[1].name).toBe('Scene');

    const many = Array.from({ length: MAX_SCENES + 5 }, (_, i) => ({
      id: `sc_${i}`,
      name: `View ${i + 1}`,
      x: i * 10,
      y: 0,
      zoom: 1,
    }));
    expect(sanitizeScenes(many)).toHaveLength(MAX_SCENES);
    expect(sanitizeScenes([])).toBeUndefined();
    expect(sanitizeScenes('bad')).toBeUndefined();
  });

  it('steps forward and backward with wrap-around', () => {
    expect(stepSceneIndex(3, -1, 1)).toBe(0);
    expect(stepSceneIndex(3, -1, -1)).toBe(2);
    expect(stepSceneIndex(3, 2, 1)).toBe(0);
    expect(stepSceneIndex(3, 0, -1)).toBe(2);
    expect(stepSceneIndex(0, 0, 1)).toBe(-1);
  });
});
