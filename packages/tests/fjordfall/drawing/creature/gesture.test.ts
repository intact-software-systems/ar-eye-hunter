import { expect, test, vi } from 'vitest';
import { Gestures } from '../../../../../apps/fjordfall/creature/gesture.ts';

test('a second finger replaces tentative drawing with orbit and zoom until both fingers lift', () => {
    const changes: string[] = [];
    const gestures = new Gestures({
        begin: () => ({ move: () => changes.push('mark'), end: () => changes.push('commit') }),
        cancel: () => changes.push('discard'),
        turn: (x, y, zoom) => changes.push([x, y, zoom].join(','))
    });
    gestures.down(1, { x: 0, y: 0 }, false);
    gestures.move(1, { x: 10, y: 0 });
    gestures.down(2, { x: 30, y: 0 }, false);
    gestures.move(2, { x: 50, y: 0 });
    gestures.up(2, { x: 50, y: 0 });
    gestures.move(1, { x: 45, y: 0 });
    gestures.up(1, { x: 50, y: 0 });
    expect(changes).toEqual(['mark', 'discard', '10,0,2']);
});

test('only a deliberate stationary press begins a clay pull', () => {
    vi.useFakeTimers();
    try {
        const changes: string[] = [];
        const point = { x: 10, y: 10 };
        const end = { x: 50, y: 10 };
        const gestures = new Gestures({
            begin: () => ({
                move: () => changes.push('draw'),
                end: () => changes.push('finish'),
                hold: () => {
                    changes.push('hold');
                    return { move: () => changes.push('shape'), end: () => changes.push('keep') };
                }
            }),
            cancel: () => changes.push('cancel'),
            turn: () => {}
        });
        gestures.down(1, point, false);
        gestures.move(1, end);
        vi.advanceTimersByTime(600);
        gestures.up(1, end);
        gestures.down(1, point, false);
        gestures.cancel();
        gestures.down(1, point, false);
        gestures.down(2, end, false);
        vi.advanceTimersByTime(600);
        gestures.up(2, end);
        gestures.up(1, point);
        gestures.down(3, point, false);
        vi.advanceTimersByTime(600);
        gestures.up(3, end);
        expect(changes).toEqual(['draw', 'finish', 'cancel', 'cancel', 'hold', 'shape', 'keep']);
    }
    finally {
        vi.useRealTimers();
    }
});
