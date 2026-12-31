// @vitest-environment happy-dom
import {
    afterEach,
    beforeEach,
    expect,
    it,
    vi
} from 'vitest';

import { Journey } from '../../../../../apps/fjordfall/living-clay/journey.ts';
import { Voyage } from '../../../../../apps/fjordfall/living-clay/voyage.ts';

vi.mock('../../../../../apps/fjordfall/living-clay/lagoon.ts', () => ({
    Lagoon: class {
        readonly canvas = document.querySelector('canvas')!;
        readonly reduced = { matches: false };
        settle() {}
        readonly pet = { show() {} };
        resize() {}
        render() {}
    }
}));

beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML =
        '<main><h1></h1><canvas></canvas><svg><polyline/><circle/></svg><button id="help"></button><div id="actions"></div><div id="choices"></div><div id="cue"></div></main>';
});

afterEach(() => {
    vi.useRealTimers();
});

it('points to the crossing you already made without offering duplicates', () => {
    const trip = new Voyage();
    const game = new Journey({ trip, awake: false }, () => {});
    game.blob();
    game.apply(game.friend!.wings());
    game.show('play');
    game.help.click();
    expect(game.hint.textContent).toContain('Fly across');
    expect(game.choices.hidden).toBe(true);
    game.build('bridge');
    game.help.click();
    expect(game.hint.textContent).toContain('Walk across');
    expect(game.choices.hidden).toBe(true);
});

function choose(label: string) {
    document.querySelector<HTMLButtonElement>('button[title="' + label + '"]')!.click();
}

function crossedSketch() {
    const game = new Journey({ trip: new Voyage(), awake: false }, () => {});
    game.show('draw');
    game.draw([{ x: 0, y: 0 }, { x: 120, y: -120 }, { x: 100, y: 0 }, { x: 0, y: -80 }, { x: 0, y: 0 }]);
    document.querySelector('polyline')!.setAttribute('points', '0,0 120,120 100,0 0,80 0,0');
    return game;
}

it('closing help leaves the crossed sketch and its repair available', () => {
    const game = crossedSketch();
    const cue = game.hint.textContent;
    game.help.click();
    game.help.click();
    expect(game.choices.hidden).toBe(true);
    expect(document.querySelector('polyline')!.getAttribute('points')).toBe('0,0 120,120 100,0 0,80 0,0');
    expect(game.hint.textContent).toBe(cue);
    choose('Try outer shape');
    expect(game.view.mode).toBe('shape');
});

it('keeps the sketch beside the sample until repair and stops the sample on return', () => {
    const game = crossedSketch();
    game.help.click();
    choose('Show a loop');
    vi.advanceTimersByTime(200);
    expect(document.querySelector('polyline')!.getAttribute('points')).toBe('0,0 120,120 100,0 0,80 0,0');
    expect(document.querySelectorAll('polyline[points]')).toHaveLength(2);
    choose('Try outer shape');
    choose('Back to sketch');
    vi.advanceTimersByTime(1500);
    expect(document.querySelectorAll('polyline[points]')).toHaveLength(1);
    expect(document.querySelector('polyline')!.getAttribute('points')).toBe('0,0 120,120 100,0 0,80 0,0');
});

it('stops a demonstration on contact even when lifted before the first frame', () => {
    const game = crossedSketch();
    game.help.click();
    choose('Show a loop');
    game.view.canvas.dispatchEvent(new PointerEvent('pointerdown'));
    game.view.canvas.dispatchEvent(new PointerEvent('pointerup'));
    vi.advanceTimersByTime(1500);
    expect(document.querySelector('polyline')!.getAttribute('points')).toBe('0,0 120,120 100,0 0,80 0,0');
    expect(document.querySelectorAll('polyline[points]')).toHaveLength(1);
});

it.each([
    ['Grow an ear', 'pull'],
    ['Bend', 'bend'],
    ['Press', 'press'],
    ['Paint a spot', 'paint']
])('offers %s on a tall narrow hand-drawn loop', (label, kind) => {
    const game = new Journey({ trip: new Voyage(), awake: false }, () => {});
    game.draw(Array.from({ length: 49 }, (_, i) => ({ x: 16 * Math.cos(i * Math.PI / 24), y: 100 * Math.sin(i * Math.PI / 24) })));
    expect(game.view.mode).toBe('shape');
    game.help.click();
    choose(label);
    expect(game.suggestion[0]?.kind).toBe(kind);
    expect(game.friend!.record.edits).toHaveLength(0);
    game.actions.querySelector<HTMLButtonElement>('button.primary')!.click();
    expect(game.friend!.record.edits[0][0].kind).toBe(kind);
});

it('keeps the same sketch repairable through repeated keyboard dismissals', async () => {
    const { TouchInput } = await import('../../../../../apps/fjordfall/living-clay/touch-input.ts');
    const game = crossedSketch();
    new TouchInput(game);
    for (
        const shortcut of [
            { key: 'Escape', sample: false },
            { key: 'Escape', sample: true },
            { key: 'z', ctrlKey: true, sample: false },
            { key: 'z', metaKey: true, sample: true }
        ]
    ) {
        game.help.click();
        if (shortcut.sample) {
            choose('Show a loop');
            vi.advanceTimersByTime(200);
        }
        document.dispatchEvent(new KeyboardEvent('keydown', shortcut));
        vi.advanceTimersByTime(1500);
        expect(game.choices.hidden).toBe(true);
        expect(document.querySelectorAll('polyline[points]')).toHaveLength(1);
        expect(document.querySelector('polyline')!.getAttribute('points')).toBe('0,0 120,120 100,0 0,80 0,0');
    }
    choose('Try outer shape');
    expect(game.view.mode).toBe('shape');
});
