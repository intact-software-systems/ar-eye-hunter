import { expect, it } from 'vitest';

import { ClayBody } from '../../../../apps/fjordfall/creature/clay.ts';
import type { Creature, Limb } from '../../../../apps/fjordfall/creature/sketchbook.ts';
import { fitStripes, isStripe, skinStroke } from '../../../../apps/fjordfall/friend/skin-stroke.ts';

const outline = [{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }];
const body: Creature = { raw: outline, outline, colour: '#ef795d', fullness: 1.7, parts: [] };
const shell = new ClayBody(outline, 1);
const start = { x: -.8, y: -.2, z: shell.surface(-.8, -.2)! };
const bend = { x: 0, y: .1, z: start.z };
const end = { x: .75, y: -.2, z: start.z };
const stroke: Limb = { id: 'stripe', colour: '#ffe876', radius: .32, points: [start, bend, end] };

it('keeps a contrasting zigzag thin and flush with a full belly between sparse pointer samples', () => {
    const original = structuredClone(stroke);
    const stripe = skinStroke(body, shell, stroke);
    expect(stroke).toEqual(original);
    expect(stripe.radius).toBeLessThan(.09);
    expect(stripe.colour).toBe('#ffe876');
    for (const { x, y } of original.points) {
        expect(stripe.points).toContainEqual(expect.objectContaining({ x, y }));
    }
    const lift = stripe.points[0].z * (body.fullness - 1);
    for (const [i, { x, y, z }] of stripe.points.entries()) {
        expect(z + lift).toBeCloseTo(shell.surface(x, y)! * body.fullness, 2);
        if (i) {
            const previous = stripe.points[i - 1];
            expect(Math.hypot(x - previous.x, y - previous.y)).toBeLessThan(.2);
        }
    }
});

it('keeps protrusions, body-coloured strokes, rear attachments and dots intact', () => {
    for (
        const part of [
            { ...stroke, points: [start, { ...bend, y: 1.2 }, end] },
            { ...stroke, colour: '#EF795D' },
            { ...stroke, points: stroke.points.map((p) => ({ ...p, z: -p.z })) },
            { ...stroke, points: [start] }
        ]
    ) {
        expect(skinStroke(body, shell, part)).toEqual(part);
    }
});

it('leaves sculpted bodies with possible overhangs alone', () => {
    const sculpted = { ...body, strokes: [{ from: start, to: end, radius: .1, cut: true }] };
    expect(skinStroke(sculpted, shell, stroke)).toEqual(stroke);
});

it('recognises a saved stripe and excludes dots, shaped limbs and ordinary strokes', () => {
    const stripe = structuredClone(skinStroke(body, shell, stroke));
    expect(isStripe(stripe)).toBe(true);
    expect(isStripe({ ...stripe, points: [start] })).toBe(false);
    expect(isStripe({ ...stripe, widths: Array(9).fill(.1) })).toBe(false);
    expect(isStripe(stroke)).toBe(false);
});

it('keeps paint flush as the belly grows and shrinks without moving limbs', () => {
    const stripe = skinStroke(body, shell, stroke);
    for (const fullness of [.4, 2.1]) {
        const next = fitStripes({ ...body, fullness, parts: [stripe, stroke] }, body.fullness);
        expect(next.parts[1]).toBe(stroke);
        for (const { x, y, z } of next.parts[0].points) {
            expect(z + start.z * (fullness - 1)).toBeCloseTo(shell.surface(x, y)! * fullness, 2);
        }
    }
});
