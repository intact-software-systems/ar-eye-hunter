import { expect, it } from 'vitest';
import { PlayerInput } from '../../../../apps/fjordfall/src/controls/input/player-input.ts';

it('local time controls only scale solo elapsed time and discard input across a freeze', () => {
    const input = new PlayerInput();
    expect(input.soloElapsed(.08)).toBe(.08);
    input.changeSpeed(.25);
    expect(input.soloElapsed(.08)).toBe(.02);
    input.changeSpeed(0);
    input.press('KeyE');
    input.press('KeyW');
    input.look(50, 0);
    expect(input.soloElapsed(.08)).toBe(0);
    input.changeSpeed(1);
    expect(input.soloElapsed(.08)).toBe(.08);
    expect(input.sample(false, 1)).toMatchObject({ move: 0, interact: false, lookX: 0 });
});
