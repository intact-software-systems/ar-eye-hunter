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
    const original = structuredClone(book.page.parts);
    const wall = book.pull(0, 1.6);
    expect(book.page.parts).toEqual(original);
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

it('erases one solid part at a time and restores the page, life and depth after reopening', () => {
    const outing = new Outing();
    const book = outing.sketchbook;
    book.add(box);
    book.add(roof);
    book.toggle3D();
    book.wake();
    book.replace(1, book.pull(1, 1.25));
    const house = book.page;
    expect(book.erase(0)).toBe(true);
    expect(book.page.parts).toEqual([house.parts[1]]);
    expect(book.page.solid && book.page.alive).toBe(true);
    expect(book.erase(0)).toBe(true);
    expect(book.page).toEqual({ parts: [], solid: false, alive: false });
    book.undo();

    const reopened = Outing.restore(JSON.parse(JSON.stringify(outing.record)))!.sketchbook;
    expect(reopened.canUndo).toBe(true);
    expect(reopened.canRedo).toBe(true);
    reopened.undo();
    expect(reopened.page).toEqual(house);
    reopened.redo();
    expect(reopened.page.parts).toEqual([house.parts[1]]);
    reopened.redo();
    expect(reopened.page).toEqual({ parts: [], solid: false, alive: false });
    expect(reopened.canRedo).toBe(false);
});

it('keeps redo on each page until a successful new edit on that page', () => {
    const book = new Sketchbook();
    book.add(box);
    book.add(roof);
    book.undo();
    book.next();
    book.add(roof);
    book.undo();
    const loaded = new Sketchbook();
    expect(loaded.restore(book.record)).toBe(true);
    loaded.previous();
    expect(loaded.erase(-1)).toBe(false);
    expect(loaded.erase(.5)).toBe(false);
    expect(loaded.erase(2)).toBe(false);
    expect(loaded.add([])).toBe(false);
    expect(loaded.canRedo).toBe(true);
    loaded.add(box);
    expect(loaded.canRedo).toBe(false);
    loaded.next();
    expect(loaded.canRedo).toBe(true);
    loaded.redo();
    expect(loaded.page.parts[0].points).toEqual(roof);
    book.redo();
    expect(book.page.parts[0].points).toEqual(roof);
});

it('keeps colours stable when erasing on a page saved before history and colours', () => {
    const book = new Sketchbook();
    const parts = [box, roof, box].map((points) => ({ points, depth: .5 }));
    expect(book.restore({ pages: [{ parts, solid: false, alive: false }], index: 0 })).toBe(true);
    expect(book.canUndo).toBe(false);
    expect(book.canRedo).toBe(false);
    book.erase(0);
    book.replace(0, book.pull(0, .7));
    book.add(roof);
    expect(book.page.parts.map((part) => part.colorIndex)).toEqual([1, 2, 3]);
});

it('reopens with the five nearest edits in either direction without shortening live history', () => {
    const book = new Sketchbook();
    book.add(box);
    for (let i = 1; i <= 14; i++) {
        book.replace(0, book.pull(0, i / 10));
    }
    for (let i = 0; i < 7; i++) {
        book.undo();
    }

    for (const direction of ['undo', 'redo'] as const) {
        const loaded = new Sketchbook();
        expect(loaded.restore(book.record)).toBe(true);
        for (let step = 1; step <= 6; step++) {
            loaded[direction]();
        }
        expect(loaded.page.parts[0].depth).toBeCloseTo(direction === 'undo' ? .2 : 1.2);
    }
    for (let step = 0; step < 7; step++) {
        book.redo();
    }
    expect(book.page.parts[0].depth).toBeCloseTo(1.4);
});

it('rejects malformed saved history and invalid colours without replacing existing work', () => {
    const book = new Sketchbook();
    book.add(box);
    book.add(roof);
    book.undo();
    const saved = structuredClone(book.record);
    const entry = saved.history![0];
    expect(book.restore({ ...saved, history: [] })).toBe(false);
    expect(book.restore({ ...saved, history: new Array(1) })).toBe(false);
    expect(book.restore({ ...saved, history: [{ ...entry, undo: Array(6).fill(book.page) }] })).toBe(false);
    entry.redo[0].parts[1] = { ...entry.redo[0].parts[1], depth: 0 };
    expect(book.restore(saved)).toBe(false);
    for (const colorIndex of [-1, .5, 6]) {
        const invalid = structuredClone(book.record);
        invalid.pages[0].parts[0] = { ...invalid.pages[0].parts[0], colorIndex };
        expect(book.restore(invalid)).toBe(false);
    }
    book.redo();
    expect(book.page.parts[1].points).toEqual(roof);
});
