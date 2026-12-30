import 'fake-indexeddb/auto';
import {
    expect,
    it,
    vi
} from 'vitest';

import { rallar } from '@shared-web/browser/rallar.ts';

import {
    openBook,
    Sketchbook,
    type Creature
} from '../../../../../apps/fjordfall/creature/sketchbook.ts';

const outline = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
const body: Creature = {
    raw: [...outline, { x: 0.01, y: 0 }],
    outline,
    colour: '#ffc376',
    fullness: 1,
    parts: []
};

it('undoes a closed stroke to clean paper and replaces redo on a new stroke', () => {
    const book = new Sketchbook();
    book.commit(body);
    book.undo();
    expect(book.current.raw).toEqual([]);
    expect(book.canUndo).toBe(false);
    expect(book.canRedo).toBe(true);
    book.redo();
    expect(book.current).toEqual(body);
    book.undo();
    book.commit({ ...body, outline: [], raw: outline });
    expect(book.canRedo).toBe(false);
    expect(book.current.raw).toEqual(outline);
});

const finish: Creature = {
    ...body,
    fullness: 1.7,
    parts: [{ id: 'eye', colour: '#443322', radius: 0.07, points: [{ x: 0.2, y: 0.3, z: 0.173 }] }]
};

it('recovers the complete finish after editing the original, branching and reopening', () => {
    const book = new Sketchbook();
    book.commit(body);
    book.commit(finish);
    book.restoreOriginal();
    expect(book.original).toBe(true);
    expect(book.current).toEqual({ ...body, outline: [] });
    book.commit({ ...body, colour: '#abcedf' });
    book.undo();
    book.commit({ ...body, colour: '#aabbcc' });
    const reopened = Sketchbook.fromRecord(structuredClone(book.toRecord()));
    expect(reopened.hasFinish).toBe(true);
    reopened.restoreFinish();
    expect(reopened.current).toEqual(finish);
    expect(reopened.hasFinish).toBe(false);
    reopened.undo();
    expect(reopened.current.colour).toBe('#aabbcc');
    expect(reopened.hasFinish).toBe(true);
    reopened.redo();
    expect(reopened.current).toEqual(finish);
});

it('bounds undo history without dropping the saved finish', () => {
    const book = new Sketchbook();
    book.commit(finish);
    book.restoreOriginal();
    for (let i = 0; i < 120; i++) {
        book.commit({ ...body, fullness: 0.5 + i / 100 });
    }
    for (let i = 0; i < 100; i++) {
        book.undo();
    }
    expect(book.canUndo).toBe(false);
    book.restoreFinish();
    expect(book.current).toEqual(finish);
});

it('refuses unreadable history, including malformed points outside the current page', () => {
    const book = new Sketchbook();
    book.commit(finish);
    book.restoreOriginal();
    const record = book.toRecord();
    const invalid = { ...finish, parts: [{ ...finish.parts[0], points: [{ x: 1, y: 2, z: NaN }] }] };
    expect(() => Sketchbook.fromRecord({ ...record, cursor: -1 })).toThrow();
    expect(() => Sketchbook.fromRecord({ ...record, version: 2 })).toThrow();
    expect(() => Sketchbook.fromRecord({ ...record, pages: [{ ...record.pages[0], drawing: invalid }, ...record.pages] })).toThrow();
    expect(() => Sketchbook.fromRecord({ ...record, pages: [...record.pages, { drawing: body, finish: invalid }] })).toThrow();
});

it('refuses to open without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    try {
        await expect(openBook()).rejects.toThrow();
    }
    finally {
        vi.unstubAllGlobals();
    }
});

it('writes through to local storage and keeps the previous draft on a rejected save', async () => {
    const { book, save } = await openBook();
    book.commit(finish);
    book.restoreOriginal();
    await save();
    book.commit({ ...body, fullness: Infinity });
    await expect(save()).rejects.toThrow();
    await rallar.data.closeScope('app');
    const { book: restored } = await openBook();
    expect(restored.original).toBe(true);
    restored.restoreFinish();
    expect(restored.current).toEqual(finish);
});

it('starts fresh after history fills without losing a finish or trapping a new line in outline editing', () => {
    const book = new Sketchbook();
    book.commit(finish);
    book.restoreOriginal();
    for (let i = 0; i < 42; i++) {
        book.commit(body);
    }
    book.newPaper();
    expect(book.current.raw).toEqual([]);
    expect(book.original).toBe(false);
    book.undo();
    expect(book.current).toEqual(body);
    book.redo();
    book.commit({ ...body, outline: [], raw: [{ x: 1, y: 1 }, { x: 2, y: 2 }] });
    const reopened = Sketchbook.fromRecord(structuredClone(book.toRecord()));
    expect(reopened.original).toBe(false);
    reopened.restoreFinish();
    expect(reopened.current).toEqual(finish);
});

it('restores local limb thickness and rejects incomplete or unbounded samples', () => {
    const book = new Sketchbook();
    const widths = Array.from({ length: 9 }, (_, i) => .1 + i * .04);
    const limb = { ...finish.parts[0], points: [...finish.parts[0].points, { x: 1, y: 1, z: .173 }], widths };
    book.commit({ ...body, parts: [limb] });
    const saved = book.toRecord();
    expect(Sketchbook.fromRecord(saved).current.parts[0]).toEqual(limb);
    for (const invalid of [[], widths.slice(1), [...widths, 1], widths.map(() => NaN), widths.map(() => 2)]) {
        const broken = new Sketchbook();
        broken.commit({ ...body, parts: [{ ...limb, widths: invalid }] });
        expect(() => Sketchbook.fromRecord(broken.toRecord())).toThrow();
    }
});

it('preserves solid edits in the finish only and rejects invalid sculpting data', () => {
    const book = new Sketchbook();
    const from = { x: .25, y: .25, z: .3 };
    const stroke = { from, to: { ...from, z: .6 }, radius: .1, cut: false };
    const solid = { ...body, strokes: [stroke] };
    book.commit(solid);
    book.restoreOriginal();
    expect(book.current.strokes).toBeUndefined();
    const reopened = Sketchbook.fromRecord(book.toRecord());
    reopened.restoreFinish();
    expect(reopened.current).toEqual(solid);
    for (const bad of [{ radius: -1 }, { to: { ...from, z: Infinity } }, { cut: 'yes' }]) {
        const record = book.toRecord();
        const page = record.pages[1];
        const invalid = { ...page, drawing: { ...body, strokes: [{ ...stroke, ...bad }] } };
        expect(() => Sketchbook.fromRecord({ ...record, pages: [invalid], cursor: 0 })).toThrow();
    }
});
