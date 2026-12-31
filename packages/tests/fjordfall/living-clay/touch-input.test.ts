// @vitest-environment happy-dom
import { Vector3 } from 'three';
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
        localDrag(dx: number, dy: number, depth = 0) {
            return new Vector3(dx / 100, -dy / 100, depth);
        }
        render() {}
        hit({ x }: { x: number; }) {
            if (x < 0) {
                return;
            }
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

it.each(['pointerup', 'pointercancel'])('keeps drawing on late %s from an interrupted pointer', (type) => {
    const game = startDrawing();
    game.blob();
    pointer('pointerdown', 0);
    window.dispatchEvent(new Event('blur'));
    pointer('pointerdown', 50, 2);
    pointer('pointermove', 100, 2);
    pointer(type, 0);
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

it('keeps a missed edge sample in a paint stroke and picks up pigment again on return', () => {
    const game = startDrawing();
    game.blob();
    pointer('pointerdown', 80);
    pointer('pointermove', 0);
    pointer('pointermove', -5);
    expect(game.hint.textContent).toMatch(/paint/i);
    pointer('pointerup', 20);
    expect(game.friend!.ink.map((point) => point.x)).toEqual([80 / 4096, 0, 20 / 4096]);
});

it('keeps one spot when a tap slips just past the rim', () => {
    const game = startDrawing();
    game.blob();
    pointer('pointerdown', 0);
    pointer('pointermove', 7);
    pointer('pointerup', -6);
    expect(game.friend!.ink).toHaveLength(1);
});

it('announces a deliberate pull and uses the final position even for a one pixel change', () => {
    const game = startDrawing();
    game.blob();
    pointer('pointerdown', 0);
    pointer('pointermove', -60);
    expect(game.hint.textContent).toMatch(/pull/i);
    expect(game.friend!.canUndo).toBe(false);
    pointer('pointerup', -61);
    expect(game.friend!.record.edits).toMatchObject([[{ kind: 'pull', to: { x: -.61 } }]]);
});

it('previews a press without moving and switches to bending on drag', () => {
    const game = startDrawing();
    game.blob();
    const shown: boolean[] = [];
    game.view.pet.show = (volume) => {
        shown.push(volume !== game.friend!.volume);
    };
    pointer('pointerdown', 0);
    vi.advanceTimersByTime(450);
    expect(game.hint.textContent).toMatch(/press/i);
    expect(shown.at(-1)).toBe(true);
    expect(game.friend!.canUndo).toBe(false);
    pointer('pointermove', 30);
    expect(game.hint.textContent).toMatch(/bend/i);
    pointer('pointerup', 30);
    expect(game.friend!.record.edits).toMatchObject([[{ kind: 'bend' }]]);
});

it('replaces the bend preview with a press when the finger slides back before lift', () => {
    const game = startDrawing();
    game.blob();
    pointer('pointerdown', 0);
    vi.advanceTimersByTime(450);
    pointer('pointermove', 30);
    pointer('pointermove', 8);
    pointer('pointerup', 7);
    expect(game.friend!.record.edits).toMatchObject([[{ kind: 'press' }]]);
});

it.each(['pointercancel', 'pointerdown'])('removes held cues and discards the edit on %s', (type) => {
    const game = startDrawing();
    game.blob();
    const hint = game.hint.textContent;
    pointer('pointerdown', 0);
    vi.advanceTimersByTime(450);
    pointer('pointermove', 30);
    pointer(type, 40, type === 'pointerdown' ? 2 : 1);
    pointer('pointerup', 30);
    pointer('pointerup', 40, 2);
    vi.advanceTimersByTime(500);
    expect(game.friend!.canUndo).toBe(false);
    expect(game.hint.textContent).toBe(hint);
    expect(document.querySelector('circle')!.style.visibility).toBe('hidden');
});

it('leaves a rejected stroke visible until drawing again', () => {
    const game = startDrawing();
    pointer('pointerdown', 10);
    pointer('pointermove', 40);
    pointer('pointerup', 100);
    expect(game.view.mode).toBe('draw');
    const line = document.querySelector('polyline')!;
    expect(line.getAttribute('points')).toBe('10,0 40,0 100,0');
    pointer('pointerdown', 35);
    expect(line.hasAttribute('points')).toBe(false);
});

it.each(['pointerup', 'pointercancel', 'pointerdown'])('drops the previous repair when a retry ends with %s', (type) => {
    const game = startDrawing();
    pointer('pointerdown', 0);
    for (const [clientX, clientY] of [[120, 120], [100, 0], [0, 80]]) {
        game.view.canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, clientX, clientY }));
    }
    pointer('pointerup', 0);
    expect(game.actions.textContent).toContain('Try outer shape');
    pointer('pointerdown', 35);
    pointer(type, 35, type === 'pointerdown' ? 2 : 1);
    expect(game.actions.textContent).not.toContain('Try outer shape');
    expect(game.actions.textContent).toContain('Start with a blob');
});
