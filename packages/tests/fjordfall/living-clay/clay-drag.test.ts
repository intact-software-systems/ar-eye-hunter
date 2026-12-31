import { expect, it } from 'vitest';
import { ClayDrag } from '../../../../apps/fjordfall/living-clay/clay-drag.ts';

const root = { x: 0, y: 1, z: 0 };
const tip = { x: 0, y: 1.65, z: 0 };
const bent = { ...tip, x: .3 };

it('previews from the grab point and commits only the last shape once', () => {
    const drag = new ClayDrag();
    drag.begin('pull', root);
    expect(drag.move({ ...tip, x: -.5 })).toBe(true);
    expect(drag.move(tip)).toBe(true);
    expect(drag.sample(tip)).toBeGreaterThan(0);
    expect(drag.sample({ ...tip, x: -.5 })).toBeLessThan(0);
    expect(drag.release()).toBe(true);
    expect(drag.release()).toBe(false);
    expect(drag.undo()).toBe(true);
    expect(drag.sample(tip)).toBeLessThan(0);
    expect(drag.undo()).toBe(false);
});

it('drops an interrupted bend and ignores late motion while preserving earlier undo', () => {
    const drag = new ClayDrag();
    drag.begin('pull', root);
    drag.move(tip);
    drag.release();
    drag.begin('bend', tip);
    expect(drag.move(bent)).toBe(true);
    expect(drag.sample(bent)).toBeGreaterThan(0);
    drag.cancel();
    expect(drag.sample(bent)).toBeLessThan(0);
    expect(drag.move(bent)).toBe(false);
    expect(drag.release()).toBe(false);
    expect(drag.sample(tip)).toBeGreaterThan(0);
    expect(drag.undo()).toBe(true);
    expect(drag.sample(tip)).toBeLessThan(0);
});
