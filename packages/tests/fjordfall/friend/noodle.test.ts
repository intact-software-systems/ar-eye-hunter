import { expect, it } from 'vitest';

import { ClayBody } from '../../../../apps/fjordfall/creature/clay.ts';
import { awake, wake } from '../../../../apps/fjordfall/creature/play/eyes.ts';
import { Sketchbook } from '../../../../apps/fjordfall/creature/sketchbook.ts';
import { noodle } from '../../../../apps/fjordfall/friend/noodle.ts';

it('rounds both ends of a straight stroke into a tapered friend that wakes and reloads', () => {
    const raw = [{ x: -1, y: 0 }, { x: 1, y: 0 }];
    const outline = noodle(raw);
    expect(raw).toEqual([{ x: -1, y: 0 }, { x: 1, y: 0 }]);
    expect.assert(outline);
    const shell = new ClayBody(outline, 1);
    expect(shell.surface(-1.05, 0)).toBeGreaterThan(0);
    expect(shell.surface(1.05, 0)).toBeGreaterThan(0);
    expect(shell.surface(-.8, 0)).toBeGreaterThan(shell.surface(.8, 0)!);

    const book = new Sketchbook();
    const friend = wake({ ...book.current, raw: [...outline, outline[0]], outline }, shell);
    expect.assert(typeof friend !== 'string');
    book.commit(friend);
    expect(awake(Sketchbook.fromRecord(book.toRecord()).current)).toBe(true);
    shell.geometry.dispose();
});

it('follows the off-centre bend despite repeated and unevenly spaced pen samples', () => {
    const outline = noodle([
        { x: -1, y: 0 },
        { x: -.99, y: .02 },
        { x: -.99, y: .02 },
        { x: -.5, y: 1 },
        { x: 1, y: 0 }
    ]);
    expect.assert(outline);
    const shell = new ClayBody(outline, 1);
    expect(shell.surface(-.5, .85)).toBeGreaterThan(0);
    expect(shell.surface(.5, .85)).toBeUndefined();
    expect(shell.surface(0, 0)).toBeUndefined();
    shell.geometry.dispose();
});

it('leaves taps, loops and crossing scribbles alone', () => {
    const start = { x: 0, y: 0 };
    const end = { x: 2, y: 2 };
    expect(noodle([start])).toBeUndefined();
    expect(noodle([start, { x: .02, y: .02 }])).toBeUndefined();
    expect(noodle([start, end, { x: 1.95, y: 1.95 }])).toBeUndefined();
    expect(noodle([start, end, { x: 0, y: 2 }, start])).toBeUndefined();
    expect(noodle([start, end, { x: 0, y: 2 }, { x: 2, y: 0 }])).toBeUndefined();
});
