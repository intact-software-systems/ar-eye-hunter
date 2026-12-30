import { expect, it } from 'vitest';

import { ClayBody } from '../../../../../apps/fjordfall/creature/clay.ts';
import { knead } from '../../../../../apps/fjordfall/creature/play/knead.ts';
import { Sketchbook, type Creature } from '../../../../../apps/fjordfall/creature/sketchbook.ts';

const outline = Array.from({ length: 64 }, (_, i) => {
    const angle = Math.PI * i / 32;
    return { x: Math.cos(angle), y: Math.sin(angle) };
});
const body: Creature = { raw: [...outline, outline[0]], outline, colour: '#ffc376', fullness: 1.7, parts: [] };
const contact = { x: .9, y: 0, z: .56 };
const pull = { x: .35, y: 0, z: .2 };

it('stretches and dents the near rim smoothly while keeping the opposite side and pencil drawing intact', () => {
    const before = structuredClone(body);
    const stretched = knead(body, contact, pull);
    const dented = knead(body, contact, { x: -.35, y: 0, z: 0 });
    expect(stretched.outline[0].x).toBeGreaterThan(1.25);
    expect(dented.outline[0].x).toBeLessThan(.75);
    const nearbyShift = stretched.outline[5].x - before.outline[5].x;
    expect(nearbyShift).toBeGreaterThan(0);
    expect(nearbyShift).toBeLessThan(stretched.outline[0].x - 1);
    expect(stretched.outline[32]).toEqual(before.outline[32]);
    expect(stretched).toEqual({ ...before, outline: stretched.outline });
    expect(body).toEqual(before);
});

it('moves dots, eyes and rear limbs with the shell as one reversible edit', () => {
    const original: Creature = {
        ...body,
        parts: [
            { id: 'dot', colour: '#fff325', radius: .09, points: [{ x: .85, y: .1, z: .4 }] },
            { id: 'eye-right-9b123abc-9abc-4c83-88eb-2c13e0123456', colour: '#30364d', radius: .1, points: [{ x: .4, y: .1, z: .72 }] },
            { id: 'tail', colour: '#ffbb00', radius: .18, points: [{ x: .8, y: -.1, z: -.45 }, { x: 1.3, y: .15, z: -.65 }] }
        ]
    };
    const before = structuredClone(original);
    const book = new Sketchbook();
    book.commit(original);
    const next = knead(original, contact, pull);
    book.commit(next);
    const reopened = Sketchbook.fromRecord(structuredClone(book.toRecord()));
    expect(reopened.current).toEqual(next);
    reopened.undo();
    expect(reopened.current).toEqual(before);
    reopened.redo();
    const shell = new ClayBody(reopened.current.outline, 1);
    expect(next.parts).toHaveLength(3);
    for (const [i, part] of next.parts.entries()) {
        const previous = before.parts[i];
        expect(part).toEqual({ ...previous, points: part.points });
        const root = part.points[0];
        expect(root.x).toBeGreaterThan(previous.points[0].x);
        expect(root.y).toBe(previous.points[0].y);
        expect(Math.sign(root.z)).toBe(i === 2 ? -1 : 1);
        expect(Math.abs(root.z)).toBeCloseTo(shell.surface(root.x, root.y)!, 6);
    }
    const [root, tip] = next.parts[2].points;
    expect(tip.x - root.x).toBeCloseTo(.5);
    expect(tip.y - root.y).toBeCloseTo(.25);
    expect(tip.z - root.z).toBeCloseTo(-.2);
    shell.geometry.dispose();
});

it('keeps the same page for a stationary, depth-only, non-finite or out-of-reach gesture', () => {
    for (const delta of [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: .3 }, { x: NaN, y: .2, z: 0 }]) {
        expect(knead(body, contact, delta)).toBe(body);
    }
    expect(knead(body, { x: 0, y: 0, z: 1 }, pull)).toBe(body);
});

it('bounds a long inward drag before the near rim can fold back across the body', () => {
    const squeezed = knead(body, contact, { x: -20, y: 0, z: 0 });
    expect(squeezed.outline[0].x).toBeGreaterThan(0);
    expect(squeezed.outline[0].x).toBeLessThan(.75);
});

it('leaves crossed and disconnected outlines alone', () => {
    const crossed = [outline[0], outline[32], outline[16], outline[48]];
    const split = [
        [-2, -1],
        [-.5, -1],
        [-.5, .001],
        [.5, .001],
        [.5, -1],
        [2, -1],
        [2, 1],
        [.5, 1],
        [.5, .003],
        [-.5, .003],
        [-.5, 1],
        [-2, 1]
    ].map(([x, y]) => ({ x, y }));
    const invalid = { ...body, outline: crossed };
    expect(knead(invalid, contact, pull)).toBe(invalid);
    const narrow = { ...body, outline: split };
    expect(knead(narrow, { x: 1.9, y: 0, z: .1 }, pull)).toBe(narrow);
});

it('refuses an edit when a part would leave the surface or exceed the saved coordinate range', () => {
    const part = { id: 'tail', colour: '#44cc88', radius: .1 };
    const detached = { ...body, parts: [{ ...part, points: [{ x: 1.4, y: 0, z: .1 }] }] };
    expect(knead(detached, contact, pull)).toBe(detached);
    const full = { ...body, parts: [{ ...part, points: [{ x: .8, y: 0, z: .45 }, { x: 1024, y: 0, z: 0 }] }] };
    expect(knead(full, contact, pull)).toBe(full);
});

it('keeps the far rim still even on a fingertip-sized sketch', () => {
    const tiny = { ...body, outline: outline.map((p) => ({ x: p.x * .15, y: p.y * .15 })) };
    const result = knead(tiny, { x: .135, y: 0, z: .04 }, pull);
    expect(result.outline[0].x).toBeGreaterThan(.16);
    expect(result.outline[32]).toEqual(tiny.outline[32]);
});
