import {
    assert,
    expect,
    it
} from 'vitest';

import type { Point } from '../../../../apps/fjordfall/creature/clay.ts';
import { profile } from '../../../../apps/fjordfall/magic-pencil/sketch/profile.ts';

function polygon(points: Point[]): Point[] {
    const shape = profile(points, true);
    assert.isDefined(shape);
    expect(shape.length).toBeLessThanOrEqual(96);
    expect(shape[0]).not.toEqual(shape.at(-1));
    let area = 0;
    for (const [i, p] of shape.entries()) {
        const next = shape[(i + 1) % shape.length];
        area += p.x * next.y - p.y * next.x;
    }
    expect(area).toBeGreaterThan(0);
    return shape;
}

it('closes a shaky triangle even when the pen starts partway along its base', () => {
    const triangle = polygon([{ x: 0, y: 0 }, { x: -1, y: 0 }, { x: -.49, y: .66 }, { x: 0, y: 1.3 }, { x: .5, y: .64 }, { x: 1, y: 0 }, { x: .09, y: .02 }]);
    expect(triangle).toHaveLength(3);
    expect(triangle).toContainEqual({ x: 0, y: 1.3 });
});

it('squares a tilted box without rotating it back to horizontal', () => {
    const box = polygon([{ x: -.6, y: -.8 }, { x: .18, y: -.38 }, { x: 1, y: .02 }, { x: .64, y: .79 }, { x: -.14, y: .42 }, { x: -1, y: 0 }, {
        x: -.58,
        y: -.78
    }]);
    expect(box).toHaveLength(4);
    for (const [i, a] of box.entries()) {
        const b = box[(i + 1) % 4];
        const c = box[(i + 2) % 4];
        expect((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)).toBeCloseTo(0, 6);
        expect(Math.abs(a.x - b.x)).toBeGreaterThan(.3);
        expect(Math.abs(a.y - b.y)).toBeGreaterThan(.3);
    }
});

it('rounds a wobbly off-centre loop without shifting the drawing', () => {
    const stroke = Array.from({ length: 210 }, (_, i) => {
        const angle = i * .03;
        const radius = .8 + .03 * Math.sin(13 * angle);
        return { x: .5 + radius * Math.cos(angle), y: -.2 + radius * Math.sin(angle) };
    });
    const circle = polygon(stroke);
    expect(circle.length).toBeGreaterThan(16);
    const radii = circle.map((p) => Math.hypot(p.x - .5, p.y + .2));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(.02);
    expect(radii[0]).toBeCloseTo(.8, 1);
});

it('preserves a sloping trapezoid and the notch between pointed ears', () => {
    const roof = polygon([{ x: -1, y: 0 }, { x: 1, y: 0 }, { x: .65, y: 1 }, { x: -.65, y: 1 }, { x: -1, y: 0 }]);
    expect(roof).toContainEqual({ x: .65, y: 1 });
    const ears = polygon([{ x: -1, y: -.6 }, { x: -.9, y: .98 }, { x: 0, y: .4 }, { x: .9, y: 1 }, { x: 1, y: -.6 }, { x: -1, y: -.6 }]);
    expect(ears).toContainEqual({ x: 0, y: .4 });
});

it('gives a single curved tail a wider root and a narrow tip', () => {
    const tail = polygon([{ x: 0, y: 0 }, { x: .5, y: 0 }, { x: .9, y: .3 }, { x: 1, y: .68 }, { x: 1, y: 1 }]);
    const root = tail.filter((p) => p.x < .1).map((p) => p.y);
    const tip = tail.filter((p) => p.y > .9).map((p) => p.x);
    const width = Math.max(...tip) - Math.min(...tip);
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThan(Math.max(...root) - Math.min(...root));
    expect(Math.max(...root)).toBeLessThan(.15);
});

it('ignores taps, malformed input, retraced lines and crossed scribbles', () => {
    expect(profile([{ x: 0, y: 0 }, { x: 0, y: .012 }])).toBeUndefined();
    expect(profile([{ x: 0, y: 0 }, { x: NaN, y: 1 }])).toBeUndefined();
    expect(profile([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 0 }])).toBeUndefined();
    expect(profile([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: 0 }])).toBeUndefined();
});

it('keeps the first corner when the final stroke runs a little past it', () => {
    const square = polygon([{ x: -1, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 1 }, { x: -1, y: 1 }, { x: -1, y: -1.12 }]);
    expect(square).toHaveLength(4);
});

it('keeps the tapered edge of a leg inside the sketchbook page', () => {
    const leg = polygon([{ x: 1.99, y: 0 }, { x: 1.99, y: -1 }]);
    expect(Math.max(...leg.map((point) => point.x))).toBeLessThanOrEqual(2);
});

it('keeps the hand-drawn bend until snapping straightens a nearly horizontal stroke', () => {
    const stroke = [{ x: -1, y: 0 }, { x: -.45, y: .08 }, { x: .2, y: -.02 }, { x: 1, y: .07 }];
    const drawn = profile(stroke, false);
    assert.isDefined(drawn);
    expect(drawn.length).toBeGreaterThan(4);
    expect(profile(stroke)).toEqual(drawn);
    const line = polygon(stroke);
    expect(line).toHaveLength(4);
    expect(line[0].x).toBeCloseTo(line[3].x);
    expect(line[1].x).toBeCloseTo(line[2].x);
    expect(line[0].y + line[3].y).toBeCloseTo(line[1].y + line[2].y);
});

it('aligns near verticals and diagonals but keeps a deliberate shallow slope', () => {
    for (const [x, y, angle] of [[.06, 1, Math.PI / 2], [-1, .96, 3 * Math.PI / 4], [1, .3, Math.atan(.3)]]) {
        const [a, b, c, d] = polygon([{ x: 0, y: 0 }, { x, y }]);
        expect(Math.atan2(b.y + c.y - a.y - d.y, b.x + c.x - a.x - d.x)).toBeCloseTo(angle, 6);
    }
});

it('evens an almost-square and levels its sides only when requested', () => {
    const stroke = [{ x: 0, y: 0 }, { x: 1.09, y: .05 }, { x: 1.05, y: 1.05 }, { x: -.04, y: 1 }, { x: 0, y: 0 }];
    const drawn = profile(stroke, false);
    expect(drawn).toContainEqual({ x: 1.09, y: .05 });
    const square = polygon(stroke);
    const xs = square.map((p) => p.x);
    const ys = square.map((p) => p.y);
    expect(new Set(xs).size).toBe(2);
    expect(new Set(ys).size).toBe(2);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(Math.max(...ys) - Math.min(...ys), 6);
});

it('corrects an uneven circle while retaining the original ripples in freehand mode', () => {
    const stroke = Array.from({ length: 81 }, (_, index) => {
        const angle = index * Math.PI / 40;
        const radius = 1 + .065 * Math.sin(angle * 4) + .055 * Math.sin(angle * 8);
        return { x: radius * Math.cos(angle), y: radius * Math.sin(angle) };
    });
    const drawn = profile(stroke, false);
    assert.isDefined(drawn);
    expect(Math.max(...drawn.map((p) => Math.hypot(p.x, p.y)))).toBeGreaterThan(1.09);
    const radii = polygon(stroke).map((p) => Math.hypot(p.x, p.y));
    expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(.01);
});
