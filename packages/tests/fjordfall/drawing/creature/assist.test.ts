import { expect, it } from 'vitest';

import {
    assistedOutline,
    outlineGap,
    steadyStroke
} from '../../../../../apps/fjordfall/creature/play/assist.ts';

const dented = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 2 },
    { x: 1, y: 1 },
    { x: 0, y: 2 }
];

it('bridges a small gap relative to the body while retaining its dent and the original sketch', () => {
    const sketch = [...dented, { x: 0, y: .24 }];
    const original = structuredClone(sketch);
    const outline = assistedOutline(sketch, .08);
    expect(outline?.some(({ x, y }) => Math.hypot(x - 1, y - 1) < .1)).toBe(true);
    expect(sketch).toEqual(original);
});

it('trims a short overshoot through the starting edge even with several pen samples past it', () => {
    const sketch = [dented[0], ...dented, { x: .07, y: -.02 }, { x: .08, y: -.08 }];
    const outline = assistedOutline(sketch, .15);
    expect(outline?.every(({ y }) => y >= 0)).toBe(true);
});

it('leaves long gaps, internal crossings and deep overlaps editable', () => {
    expect(assistedOutline(dented, .15)).toBeUndefined();
    expect(assistedOutline([dented[0], dented[2], dented[1], dented[4], dented[0]], .15)).toBeUndefined();
    expect(assistedOutline([...dented, { x: 1, y: -.02 }, { x: .01, y: -.04 }], .15)).toBeUndefined();
});

it('softens small ripples on the rim', () => {
    const rim = Array.from({ length: 41 }, (_, i) => ({ x: i / 20, y: i % 2 ? .03 : -.03 }));
    const outline = assistedOutline([...rim, ...dented.slice(2), rim[0]], .15);
    const middle = outline?.filter(({ x, y }) => x > .4 && x < 1.6 && y < .2);
    expect(middle?.length).toBeGreaterThan(0);
    expect(middle?.every(({ y }) => Math.abs(y) < .027)).toBe(true);
});

it('steadies a freehand curl in its drawing plane with fixed anchor and tip', () => {
    const curl = [0, .1, .2, .3, .4, .4, .3, .2].map((x, i) => {
        const y = [0, .02, -.02, .02, 0, .1, .2, .2][i];
        return { x, y, z: x + y };
    });
    const original = structuredClone(curl);
    const smooth = steadyStroke(curl);
    expect(curl).toEqual(original);
    expect(smooth[0]).toEqual(curl[0]);
    expect(smooth.at(-1)).toEqual(curl.at(-1));
    expect(Math.abs(smooth[2].y)).toBeLessThan(.02);
    for (const [i, point] of smooth.entries()) {
        expect(point.z).toBeCloseTo(point.x + point.y, 10);
        expect(Math.hypot(point.x - curl[i].x, point.y - curl[i].y, point.z - curl[i].z)).toBeLessThan(.04);
    }
});

it('preserves sparse gestures and unevenly sampled straight strokes exactly', () => {
    const line = [0, .1, .3, .4, 1].map((x) => ({ x, y: -x, z: 0 }));
    expect(steadyStroke(line)).toEqual(line);
    const corner = [line[0], { x: 1, y: 0, z: 0 }, line[4]];
    expect(steadyStroke(corner)).toEqual(corner);
});

it('offers a join for the same modest opening the silhouette accepts', () => {
    const sketch = [{ x: 0, y: 0 }, { x: 2.64, y: 0 }, { x: 2.64, y: 2.88 }, { x: 0, y: 2.88 }, { x: 0, y: .39 }];
    expect(outlineGap(sketch, .24)).toBeGreaterThanOrEqual(.39);
    expect(assistedOutline(sketch, .24)).toBeDefined();
});
