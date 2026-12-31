// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { Journey } from '../../../../../apps/fjordfall/living-clay/journey.ts';
import { Voyage } from '../../../../../apps/fjordfall/living-clay/voyage.ts';

vi.mock('../../../../../apps/fjordfall/living-clay/lagoon.ts', () => ({
    Lagoon: class {
        readonly pet = { show() {} };
        resize() {}
        render() {}
    }
}));

it('points to the crossing you already made without offering duplicates', () => {
    document.body.innerHTML =
        '<main><h1></h1><canvas></canvas><svg><polyline/><circle/></svg><button id="help"></button><div id="actions"></div><div id="choices"></div><div id="cue"></div></main>';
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
