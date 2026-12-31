// @vitest-environment happy-dom
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { Journey } from '../../../../apps/fjordfall/living-clay/journey.ts';
import { Voyage } from '../../../../apps/fjordfall/living-clay/voyage.ts';

vi.mock('../../../../apps/fjordfall/living-clay/lagoon.ts', () => ({
    Lagoon: class {
        readonly canvas = document.querySelector('canvas')!;
        readonly pet = { show() {} };
        resize() {}
        render() {}
        hit({ x }: { x: number; }) {
            return { x: x / 4096, y: 0, z: .2 };
        }
    }
}));

document.body.innerHTML = `<main><h1></h1><canvas></canvas><svg><polyline/><line/><circle/></svg>
    <button id="help"></button><div id="actions"></div><div id="choices"></div><div id="cue"></div></main>`;
const { TouchInput } = await import('../../../../apps/fjordfall/living-clay/touch-input.ts');

beforeEach(() => {
    vi.useFakeTimers();
});
afterEach(() => {
    vi.useRealTimers();
});

function startDrawing() {
    document.querySelector('canvas')!.replaceWith(document.createElement('canvas'));
    const game = new Journey({ trip: new Voyage(), awake: false }, () => {});
    new TouchInput(game);
    game.show('draw');
    return game;
}

function pointer(type: string, x: number, pointerId = 1) {
    document.querySelector('canvas')!.dispatchEvent(new PointerEvent(type, { pointerId, clientX: x, clientY: 0 }));
}

it('previews the whole outline across repeated overflows', () => {
    startDrawing();
    pointer('pointerdown', 0);
    for (let x = 2; x <= 4096; x += 2) {
        pointer('pointermove', x);
    }
    const points = document.querySelector('polyline')!.getAttribute('points')!.split(' ').map((point) => parseFloat(point));
    expect(points.length).toBeLessThanOrEqual(512);
    expect(points[0]).toBe(0);
    expect(points.at(-1)).toBe(4096);
    expect(points.every((x, i) => !i || x - points[i - 1] <= 32)).toBe(true);
});

it('commits pigment from first contact to lift across repeated overflows', () => {
    const game = startDrawing();
    game.blob();
    pointer('pointerdown', 0);
    for (let x = 2; x < 2048; x += 2) {
        pointer('pointermove', x);
    }
    pointer('pointerup', 2048);
    const marks = game.friend!.ink.map((point) => point.x);
    expect(marks.length).toBeLessThanOrEqual(256);
    expect(marks.at(-1)).toBe(.5);
    expect(marks[0]).toBe(0);
    expect(marks.every((x, i) => !i || x - marks[i - 1] <= .01)).toBe(true);
});

it('keeps drawing when an interrupted pointer lifts during a new stroke', () => {
    const game = startDrawing();
    game.blob();
    pointer('pointerdown', 0);
    window.dispatchEvent(new Event('blur'));
    pointer('pointerdown', 50, 2);
    pointer('pointermove', 100, 2);
    pointer('pointerup', 0);
    expect(game.friend!.canUndo).toBe(false);
    pointer('pointerup', 2048, 2);
    expect(game.friend!.ink.at(-1)?.x).toBe(.5);
});

it('leaves one pigment mark for a stationary tap', () => {
    const game = startDrawing();
    game.blob();
    pointer('pointerdown', 0);
    pointer('pointerup', 0);
    expect(game.friend!.ink).toHaveLength(1);
});

it('pins the displayed friend while holding and only moves closer on lift', () => {
    const game = startDrawing();
    game.blob();
    game.show('play');
    const settle = vi.fn();
    Object.assign(game.view, { transitioning: true, settle });
    pointer('pointerdown', 20);
    vi.advanceTimersByTime(500);
    expect(settle).not.toHaveBeenCalled();
    expect(game.view.held).toBe(true);
    expect(game.view.mode).toBe('play');
    pointer('pointerup', 20);
    expect(game.view.mode).toBe('shape');
});
