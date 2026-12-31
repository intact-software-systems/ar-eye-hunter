import { expect, it } from 'vitest';
import { profile } from '../../../../apps/fjordfall/magic-pencil/sketch/profile.ts';
import { Sketchbook } from '../../../../apps/fjordfall/magic-pencil/sketch/sketchbook.ts';
import { anchor, cubeSide, guidedProfile } from '../../../../apps/fjordfall/magic-pencil/sketch/snap.ts';

const square = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

it('starts freehand and remembers the choice independently of drawing history', () => {
    const book = new Sketchbook();
    expect(book.snap).toBe(false);
    book.snap = true;
    book.add(square);
    book.undo();
    const restored = new Sketchbook();
    restored.restore(JSON.parse(JSON.stringify(book.record)));
    expect(restored.snap).toBe(true);
    restored.restore({ pages: book.record.pages, index: 0 });
    expect(restored.snap).toBe(false);
});

it('prefers a nearby corner to a grid point and leaves distant marks alone', () => {
    expect(anchor({ x: .02, y: 1.06 }, [{ points: square, depth: .5 }], 90).target).toEqual({ x: 0, y: 1 });
    expect(anchor({ x: .42, y: .22 }, [], 90).target).toEqual({ x: .43, y: .215 });
    expect(anchor({ x: .1, y: .1 }, [], 90).target).toEqual({ x: .1, y: .1 });
});

it('only catches a pull close to the side length of a square', () => {
    expect(cubeSide(square, 1.05)).toBeCloseTo(1);
    expect(cubeSide(square, 1.4)).toBeUndefined();
    expect(cubeSide(square.map((p) => ({ ...p, x: p.x * 2 })), 1)).toBeUndefined();
    expect(cubeSide([{ x: .5, y: 0 }, square[1], { x: 1.5, y: .866 }, { x: 1, y: .866 }], .5)).toBeUndefined();
});

it('holds an existing endpoint while levelling a stroke despite nearby grid points', () => {
    const line = guidedProfile([{ x: .02, y: 1.03 }, { x: .5, y: 1.045 }, { x: 1.6, y: 1.06 }], [{ points: square, depth: .5 }], 90)!;
    expect(line).toHaveLength(4);
    expect((line[0].y + line[3].y) / 2).toBeCloseTo(1);
    expect((line[1].y + line[2].y) / 2).toBeCloseTo(1);
});

it('preserves a diagonal even when just one coordinate is near the grid', () => {
    const [a, b, c, d] = guidedProfile([{ x: 0, y: 0 }, { x: 1, y: .96 }], [], 90)!;
    expect(b.x + c.x - a.x - d.x).toBeCloseTo(b.y + c.y - a.y - d.y);
});

it('keeps a freehand sea creature with eight curved arms through snapping, 3D and offline restore', () => {
    const book = new Sketchbook();
    const head = Array.from({ length: 49 }, (_, i) => {
        const angle = i * Math.PI / 24;
        return { x: .82 * Math.cos(angle), y: .6 + .7 * Math.sin(angle) + .07 * Math.sin(4 * angle) };
    });
    expect(book.add(profile(head)!)).toBe(true);
    for (let i = 0; i < 8; i++) {
        const spread = (i - 3.5) / 3.5;
        const arm = Array.from({ length: 41 }, (_, j) => {
            const t = j / 40;
            return { x: spread * (.59 + .95 * t) + .13 * Math.sin(2 * Math.PI * t), y: .28 - 1.65 * t };
        });
        const outline = profile(arm)!;
        expect(outline.length).toBeGreaterThan(12);
        expect(book.add(outline)).toBe(true);
    }
    const parts = structuredClone(book.page.parts);
    book.snap = true;
    book.toggle3D();
    book.snap = false;
    const reopened = new Sketchbook();
    expect(reopened.restore(JSON.parse(JSON.stringify(book.record)))).toBe(true);
    expect(reopened.page.parts).toEqual(parts);
    expect(reopened.page.parts).toHaveLength(9);
});
