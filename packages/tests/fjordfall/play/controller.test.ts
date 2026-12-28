import { expect, it } from 'vitest';

import { PlayerInput } from '../../../../apps/fjordfall/src/controls/input/player-input.ts';

function pad(axes = [0, 0, 0, 0], pressed: number[] = []) {
    return {
        index: 0,
        connected: true,
        mapping: 'standard' as const,
        axes,
        buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: pressed.includes(index), value: Number(pressed.includes(index)) }))
    };
}

it('filters drift and combines look, movement and lift with independent touch and keyboard input', () => {
    const input = new PlayerInput();
    input.controller.update(pad(), 0);
    input.stick(-.5, .5);
    input.press('KeyW');
    input.look(10, -10);
    input.controller.update(pad([1, -1, .12, -1], [5]), .05);
    expect(input.sample(false, 1)).toMatchObject({ move: 1, strafe: .5, turn: 0, lift: 1, lookX: .04, lookY: -.14 });
    input.controller.update(undefined, .05);
    expect(input.sample(false, 1)).toMatchObject({ move: 1, strafe: -.5, lift: 0, lookY: 0 });
});

it('steers and uses analog pedals while driving and only fires on a fresh press', () => {
    const input = new PlayerInput();
    const held = pad([-1, -1, 0, 0], [0, 1, 2, 3]);
    held.buttons[7].value = .75;
    held.buttons[6].value = .25;
    input.controller.update(pad(), 0);
    input.controller.update(held, .02);
    expect(input.sample(true, 1)).toMatchObject({ move: .5, turn: -1, strafe: 0, camera: true, lights: true, honk: true, interact: true });
    input.controller.update(held, .02);
    expect(input.sample(true, 1)).toMatchObject({ camera: false, lights: false, honk: false, interact: false });
    input.controller.update(pad(), .02);
    input.controller.update(held, .02);
    expect(input.sample(false, 1)).toMatchObject({ move: 1, strafe: -1, interact: true });
});

it('requires neutral after attach, focus loss, replacement or freeze', () => {
    const input = new PlayerInput();
    const held = pad([0, -1, 0, 0], [0]);
    for (
        const clear of [() => input.clear(), () => {
            input.changeSpeed(0);
            input.changeSpeed(1);
        }, () => input.controller.update({ ...pad(), index: 2 }, 0)]
    ) {
        input.controller.update(held, .02);
        expect(input.sample(false, 1)).toMatchObject({ move: 0, interact: false });
        input.controller.update(pad(), 0);
        input.controller.update(held, .02);
        expect(input.sample(false, 1)).toMatchObject({ move: 1, interact: true });
        clear();
    }
    input.controller.update(held, .02);
    expect(input.sample(false, 1)).toMatchObject({ move: 0, interact: false });
});

it('bounds camera deltas and ignores malformed axes and missing buttons', () => {
    const input = new PlayerInput();
    input.controller.update(pad(), 0);
    input.controller.update({ ...pad([NaN, Infinity, 2, -2]), buttons: [] }, 30);
    expect(input.sample(false, 1)).toMatchObject({ move: 0, strafe: 0, lookX: .2, lookY: -.2, interact: false });
});

it('lets go of each pedal source independently, including two fingers and a physical key', () => {
    const input = new PlayerInput();
    input.press('KeyW');
    input.press('KeyW', 1);
    input.release('KeyW', 1);
    expect(input.sample(true, 1).move).toBe(1);
    input.press('KeyW', 1);
    input.press('KeyW', 2);
    input.release('KeyW');
    input.release('KeyW', 2);
    expect(input.sample(true, 1).move).toBe(1);
    input.clear();
    expect(input.sample(true, 1).move).toBe(0);
});

it('keeps a completed Drive tap for one frame across rotation while releasing held controls', () => {
    const input = new PlayerInput();
    input.press('KeyE', 1);
    input.release('KeyE', 1);
    input.press('KeyW', 2);
    input.press('KeyC');
    input.look(80, 40);
    input.stick(.4, .8);
    input.clear('held');
    expect(input.sample(false, 1)).toMatchObject({
        interact: true,
        camera: false,
        move: 0,
        strafe: 0,
        lookX: 0,
        lookY: 0
    });
    expect(input.sample(true, 1).interact).toBe(false);
});

it.each(['KeyD', 'KeyC', 'KeyE', 'KeyT'])('remembers %s intent once even when focus loss clears the tap', (code) => {
    const input = new PlayerInput();
    input.press(code);
    input.release(code);
    input.clear();
    expect(input.takeTravel()).toBe(false);
    expect(input.sample(false, 1)).toMatchObject({ strafe: 0, camera: false, interact: false });
    expect(input.takeControl()).toBe(true);
    expect(input.takeControl()).toBe(false);
});

it('leaves the view alone when opening the map without a gameplay key', () => {
    const input = new PlayerInput();
    input.press('KeyM');
    input.clear();
    expect(input.takeControl()).toBe(false);
});

it('drives diagonally with a thumb free to interact and gives pedals priority', () => {
    const input = new PlayerInput();
    input.stick(.9, .25);
    expect(input.sample(true, 1)).toMatchObject({ turn: .9, move: 0 });
    input.stick(.5, -.8);
    expect(input.sample(true, 1).move).toBe(0);
    input.stick(.5, .8);
    input.press('KeyE', 2);
    expect(input.sample(true, 1)).toMatchObject({ turn: .5, move: .8, interact: true });
    input.press('KeyS', 2);
    expect(input.sample(true, 1).move).toBe(-1);
    input.release('KeyS', 2);
    input.press('KeyW');
    expect(input.sample(true, 1).move).toBe(1);
    input.release('KeyW');
    input.controller.update(pad(), 0);
    const braking = pad();
    braking.buttons[6].value = .5;
    input.controller.update(braking, .02);
    expect(input.sample(true, 1).move).toBe(-.5);
    input.clear();
    expect(input.sample(true, 1)).toMatchObject({ turn: 0, move: 0, interact: false });
});

it('keeps equal pedals neutral over touch throttle until release or controller reset', () => {
    const input = new PlayerInput();
    input.controller.update(pad(), 0);
    input.stick(.5, .8);
    const balanced = pad(undefined, [6, 7]);
    input.controller.update(balanced, .02);
    expect(input.sample(true, 1)).toMatchObject({ turn: .5, move: 0 });
    input.controller.update(pad(), .02);
    expect(input.sample(true, 1).move).toBe(.8);

    balanced.buttons[6].value = .3;
    balanced.buttons[7].value = .3;
    input.controller.update(balanced, .02);
    expect(input.sample(true, 1).move).toBe(0);
    input.controller.clear();
    expect(input.sample(true, 1).move).toBe(.8);
});
