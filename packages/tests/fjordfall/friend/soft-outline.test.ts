import { expect, it } from 'vitest';

import { softOutline } from '../../../../apps/fjordfall/friend/soft-outline.ts';

const sketch = [
    { x: 0, y: 0 },
    { x: .06, y: 0 },
    { x: .16, y: 0 },
    { x: 2, y: 0 },
    { x: 2, y: 1.4 },
    { x: .8, y: 1 },
    { x: 0, y: 2 }
];

it('closes a generous gap while keeping the drawn notch and uneven peaks', () => {
    const raw = [...sketch, { x: 0, y: .66 }];
    const original = structuredClone(raw);
    const outline = softOutline(raw, .12);
    expect(raw).toEqual(original);
    for (const peak of sketch.slice(4)) {
        expect(outline?.some(({ x, y }) => Math.hypot(x - peak.x, y - peak.y) < .08)).toBe(true);
    }
    expect(outline?.some(({ x, y }) => Math.abs(x) < .08 && Math.abs(y - .33) < .08)).toBe(true);
});

it('snips a short crossing tail even when the pen starts slowly', () => {
    const raw = [...sketch, { x: .28, y: .1 }, { x: .28, y: -.1 }, { x: .36, y: -.2 }];
    const outline = softOutline(raw, .12);
    expect(outline?.every(({ y }) => y >= 0)).toBe(true);
    expect(outline?.some(({ x, y }) => Math.hypot(x - .28, y) < .08)).toBe(true);
});

it('leaves lines, unfinished arcs and overlapping scribbles open', () => {
    expect(softOutline(sketch.slice(0, 4), .12)).toBeUndefined();
    expect(softOutline(sketch, .12)).toBeUndefined();
    expect(softOutline([...sketch, { x: 1.4, y: -.2 }, { x: 0, y: -.1 }], .12)).toBeUndefined();
    expect(softOutline([sketch[0], sketch[4], sketch[6], sketch[3], sketch[0]], .12)).toBeUndefined();
});

it('keeps a missing side open even when the sketch fits within touch tolerance', () => {
    const open = [{ x: 0, y: 0 }, { x: .22, y: 0 }, { x: .22, y: .22 }, { x: 0, y: .22 }];
    expect(softOutline(open, .24)).toBeUndefined();
});
