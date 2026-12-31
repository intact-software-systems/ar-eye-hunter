import { expect, it } from 'vitest';
import { Outing } from '../../../../apps/fjordfall/magic-pencil/outing.ts';
const loop = Array.from({ length: 41 }, (_, i) => ({ x: Math.cos(i * Math.PI / 20) * 2, z: Math.sin(i * Math.PI / 20) * 2 }));
const sketch = loop.map(({ x, z }) => ({ x, y: z }));
it('locks intention when choosing pencil, sketchbook and boots and preserves the place', () => {
    const game = new Outing();
    expect(game.intent(false)).toBe('walk');
    game.pencil = true;
    expect(game.intent(false)).toBe('island');
    game.book = true;
    expect(game.intent(false)).toBe('draw');
    const before = game.record;
    expect(game.preview(sketch)).toBe(true);
    expect(game.record).toEqual(before);
    game.cancel();
    expect(game.record).toEqual(before);
    game.book = false;
    expect(game.intent(false)).toBe('island');
});
it('keeps land reversible and crosses on foot before drawing a friend', () => {
    const game = new Outing();
    game.pencil = true;
    expect(game.outline(loop)).toBe(true);
    expect(game.record.shore).toBeNull();
    game.keep();
    expect(game.intent(false)).toBe('walk');
    expect(game.travel({ x: 0, z: 0 })).toBe(true);
    game.step(10);
    expect(game.onIsland).toBe(true);
    const position = game.position;
    game.pencil = true;
    expect(game.intent(false)).toBe('draw');
    game.preview(sketch);
    game.keep();
    expect(game.intent(true)).toBe('shape');
    game.wake();
    expect(game.intent(true)).toBe('greet');
    game.book = true;
    expect(game.intent(true)).toBe('shape');
    game.book = false;
    expect(game.intent(true)).toBe('greet');
    expect(game.position).toEqual(position);
    const reopened = Outing.restore(JSON.parse(JSON.stringify(game.record)))!;
    expect(reopened.record).toEqual(game.record);
    expect(reopened.awake).toBe(true);
    reopened.undo();
    expect(reopened.awake).toBe(false);
    reopened.undo();
    expect(reopened.friend).toBeUndefined();
    reopened.undo();
    expect(reopened.onIsland).toBe(false);
    expect(reopened.shore).toBeUndefined();
});
it('rejects invalid saves and prevents moving onto unmade land', () => {
    const game = new Outing();
    expect(game.travel({ x: 0, z: 0 })).toBe(false);
    expect(Outing.restore({ ...game.record, awake: true })).toBeUndefined();
    expect(Outing.restore({ ...game.record, position: { x: NaN, z: 0 } })).toBeUndefined();
});
it('resumes on land through an interrupted walk and never removes the ground while walking', () => {
    const game = new Outing();
    game.outline(loop);
    game.keep();
    const before = game.record;
    game.travel({ x: 0, z: 0 });
    game.step(.25);
    expect(game.record).toEqual(before);
    game.undo();
    expect(game.shore).toBeDefined();
    game.step(10);
    expect(game.onIsland).toBe(true);
});
it('rejects a broken shoreline without throwing', () => {
    expect(Outing.restore(JSON.parse('{"version":1,"wakeAt":-1,"awake":false,"position":{"x":0,"z":0},"shore":[null],"friend":null}'))).toBeUndefined();
});
it('undoing an island made after waking leaves the friend intact, even offline', () => {
    const game = new Outing();
    game.preview(sketch);
    game.keep();
    game.wake();
    const before = game.record;
    game.outline(loop);
    game.keep();
    const restored = Outing.restore(game.record)!;
    restored.undo();
    expect(restored.record).toEqual(before);
});
it('undo keeps working past the in-memory clay history', () => {
    const game = new Outing();
    game.preview(sketch);
    game.keep();
    for (let i = 0; i < 20; i++) {
        expect(game.friend!.commit([{ kind: 'paint', points: [{ x: 0, y: 0, z: .4 }] }])).toBe(true);
    }
    for (let i = 0; i < 20; i++) {
        game.undo();
    }
    expect(game.friend!.record.edits).toHaveLength(0);
});
