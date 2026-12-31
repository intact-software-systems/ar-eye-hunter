import { expect, it } from 'vitest';
import { Outing } from '../../../../apps/fjordfall/magic-pencil/outing.ts';
import { Sketchbook } from '../../../../apps/fjordfall/magic-pencil/sketch/sketchbook.ts';
const box = [{ x: -.8, y: -.5 }, { x: .8, y: -.5 }, { x: .8, y: .5 }, { x: -.8, y: .5 }];
const roof = [{ x: -1, y: .5 }, { x: 1, y: .5 }, { x: 0, y: 1.3 }];
it('keeps walls and roof flat until requested and changes just the chosen depth', () => {
    const book = new Sketchbook();
    book.add(box);
    book.add(roof);
    expect(book.page.solid).toBe(false);
    book.toggle3D();
    const original = book.page.parts;
    const wall = book.pull(0, 1.6);
    expect(book.page.parts).toBe(original);
    book.replace(0, wall);
    expect(book.page.parts[0].depth).toBeCloseTo(1.6);
    expect(book.page.parts[1]).toEqual(original[1]);
    book.undo();
    expect(book.page.parts).toEqual(original);
});
it('keeps an animal separate from a house across reload and supports returning to 2D', () => {
    const outing = new Outing();
    const book = outing.sketchbook;
    book.add(box);
    book.toggle3D();
    book.next();
    book.add(roof);
    book.add(box);
    book.toggle3D();
    book.wake();
    const saved = JSON.parse(JSON.stringify(outing.record));
    const loaded = Outing.restore(saved)!.sketchbook;
    expect(loaded.page.alive).toBe(true);
    loaded.toggle3D();
    loaded.add(roof);
    loaded.toggle3D();
    expect(loaded.page.parts).toHaveLength(3);
    loaded.previous();
    expect(loaded.page.alive).toBe(false);
    expect(loaded.page.parts).toHaveLength(1);
    saved.book.pages[0].parts[0].depth = -3;
    expect(Outing.restore(saved)).toBeUndefined();
    delete saved.book;
    expect(Outing.restore(saved)!.sketchbook.page.parts).toHaveLength(0);
});
it('deforms an ear without moving the opposite edge, preview is reversible', () => {
    const book = new Sketchbook();
    book.add(roof);
    book.toggle3D();
    const ear = book.reshape(0, { x: 0, y: 1.3 }, { x: .4, y: .3 });
    expect(ear.points[2].x).toBeCloseTo(.4);
    expect(ear.points[0]).toEqual(roof[0]);
    expect(book.page.parts[0].points).toEqual(roof);
});
it('keeps roof faces upright when a corner crosses the floor', () => {
    const book = new Sketchbook();
    book.add(roof);
    for (const dy of [-.8, -1.2]) {
        const bad = book.reshape(0, roof[2], { x: 0, y: dy });
        expect(book.fits(bad)).toBe(false);
        book.replace(0, bad);
        expect(book.page.parts[0].points).toEqual(roof);
        const saved = structuredClone(book.record);
        saved.pages[0].parts[0] = bad;
        expect(book.restore(saved)).toBe(false);
    }
});
