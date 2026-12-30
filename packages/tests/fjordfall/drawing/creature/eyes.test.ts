import {
    assert,
    expect,
    it
} from 'vitest';
import { makeSmile } from '../../../../../apps/fjordfall/creature/play/face.ts';

import { ClayBody } from '../../../../../apps/fjordfall/creature/clay.ts';
import { inflate } from '../../../../../apps/fjordfall/creature/drawing.ts';
import {
    awake,
    isEye,
    wake
} from '../../../../../apps/fjordfall/creature/play/eyes.ts';
import { Sketchbook, type Limb } from '../../../../../apps/fjordfall/creature/sketchbook.ts';

const circle = Array.from({ length: 65 }, (_, i) => ({
    x: 1.35 * Math.cos(i * Math.PI / 32),
    y: 1.35 * Math.sin(i * Math.PI / 32)
}));
const blob = inflate(circle, '#ef795d', .05);
const shell = new ClayBody(blob.outline, 1);
const dot: Limb = { id: 'dot', colour: '#30364d', radius: .115, points: [{ x: 0, y: -.6, z: .9 }] };

it('adds two Ink eyes to the front in one undoable edit that survives reopening', () => {
    const body = { ...blob, fullness: 2, parts: [dot] };
    const book = new Sketchbook();
    book.commit(body);
    const next = wake(body, shell);
    assert(typeof next !== 'string');
    book.commit(next);

    const saved = Sketchbook.fromRecord(JSON.parse(JSON.stringify(book.toRecord())));
    expect(saved.current.parts).toHaveLength(3);
    const [original, left, right] = saved.current.parts;
    expect(original).toEqual(dot);
    expect(isEye(original)).toBe(false);
    expect(left.id).toMatch(/^eye-left-[a-f0-9-]{36}$/);
    expect(right.id).toMatch(/^eye-right-[a-f0-9-]{36}$/);
    expect(left.points[0].x).toBeCloseTo(-.46, 1);
    expect(right.points[0].x).toBeCloseTo(.46, 1);
    for (const eye of [left, right]) {
        expect(isEye(eye)).toBe(true);
        expect(eye.colour).toBe('#30364d');
        expect(eye.radius).toBeGreaterThanOrEqual(.205);
        expect(eye.radius).toBeLessThanOrEqual(.23);
        expect(eye.points).toHaveLength(1);
        const { x, y, z } = eye.points[0];
        expect(y).toBeCloseTo(.14, 1);
        expect(z).toBeGreaterThan(0);
        expect(z).toBeCloseTo(shell.surface(x, y)!);
    }
    expect(awake(saved.current)).toBe(true);
    saved.undo();
    expect(saved.current.parts).toEqual([dot]);
    expect(awake(saved.current)).toBe(false);
});

it('refuses a second pair or an edit without space for both eyes', () => {
    const parts = Array.from({ length: 46 }, (_, i) => ({ ...dot, id: String(i) }));
    const next = wake({ ...blob, parts }, shell);
    assert(typeof next !== 'string');
    expect(next.parts).toHaveLength(48);
    const pair = next.parts.slice(-2);
    expect(wake({ ...blob, parts: pair }, shell)).toEqual(expect.any(String));
    expect(wake({ ...blob, parts: [...parts, dot] }, shell)).toEqual(expect.any(String));
    expect(wake(new Sketchbook().current, shell)).toEqual(expect.any(String));
});

it('fits both eyes on a narrow off-centre strip of a concave drawing', () => {
    const body = inflate(
        [
            { x: 2, y: 0 },
            { x: 5, y: 0 },
            { x: 5, y: .35 },
            { x: 2.7, y: .35 },
            { x: 2.7, y: 3 },
            { x: 2, y: 3 },
            { x: 2, y: 0 }
        ],
        '#ef795d',
        .05
    );
    const clay = new ClayBody(body.outline, 1);
    const next = wake(body, clay);
    assert(typeof next !== 'string');
    const [left, right] = next.parts;
    expect(right.points[0].x - left.points[0].x).toBeGreaterThan(left.radius + right.radius);
    for (const eye of next.parts) {
        const { x, y, z } = eye.points[0];
        expect(z).toBeGreaterThan(0);
        expect(z).toBeCloseTo(clay.surface(x, y)!);
    }
});

it('avoids the middle of a stroke crossing the face when free space exists', () => {
    const stripe = { ...dot, points: [{ x: -1, y: .14, z: 1 }, { x: 1, y: .14, z: 1 }] };
    const next = wake({ ...blob, parts: [stripe] }, shell);
    assert(typeof next !== 'string');
    for (const eye of next.parts.slice(1)) {
        expect(Math.abs(eye.points[0].y - .14)).toBeGreaterThan(stripe.radius + eye.radius);
    }
});

it('still wakes a fully decorated face without discarding any marks', () => {
    const parts = [-1, -.5, 0, .5, 1].map((y) => ({
        ...dot,
        id: String(y),
        radius: .35,
        points: [{ x: -1.35, y, z: 1 }, { x: 1.35, y, z: 1 }]
    }));
    const next = wake({ ...blob, parts }, shell);
    assert(typeof next !== 'string');
    expect(next.parts.slice(0, 5)).toEqual(parts);
    expect(next.parts).toHaveLength(7);
});

it('keeps a broad drawing within the sketchbook radius limit', () => {
    const body = inflate(circle.map(({ x, y }) => ({ x: x * 6, y: y * 6 })), '#ef795d', .05);
    const next = wake(body, new ClayBody(body.outline, 1));
    assert(typeof next !== 'string');
    expect(next.parts[0].radius).toBe(1);
});

it('keeps the smile on the snout instead of drawing a stripe along its side', () => {
    const snout = new ClayBody(blob.outline, 1, [{
        from: { x: .09, y: -.32, z: .7 },
        to: { x: .09, y: -.32, z: 1.72 },
        radius: .35,
        cut: false
    }]);
    const friend = wake(blob, snout);
    assert(typeof friend !== 'string');
    const smile = makeSmile(snout, friend.parts)!;
    smile.geometry.computeBoundingBox();
    const bounds = smile.geometry.boundingBox!;
    expect(bounds.max.z - bounds.min.z).toBeLessThan(.2);
    expect(bounds.max.z).toBeGreaterThan(1.95);
});
