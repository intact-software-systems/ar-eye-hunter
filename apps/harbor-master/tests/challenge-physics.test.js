import assert from 'node:assert/strict';
import { test } from 'vitest';

import { BreakfastShift } from '../src/breakfast-shift.js';
import { NightTrain } from '../src/night-train.js';
import { PotteryShop } from '../src/pottery-shop.js';

function play(World, lines) {
    const strokes = lines.map(line => ({ points: line.map(([x, y]) => ({ x, y })) }));
    const game = new World(strokes);
    for (let step = 0; step < 2400 && !game.result; step++) {
        game.step();
    }
    return game;
}

test('train braking dislodges an unsecured case and a drawn hook holds it on the rack', () => {
    assert.equal(play(NightTrain, []).result, 'fallen');
    assert.equal(play(NightTrain, [[[9.9,5.15],[9.88,6.3],[9.15,6.35],[9.12,4.1]]]).result, 'secured');
});

test('a cracking impact releases the yolk, which needs a resting place inside the pan', () => {
    assert.equal(play(BreakfastShift, []).result, 'spilled');
    const game = play(BreakfastShift, [[[3.65,5],[4.05,4.87],[7.7,3.51],[10.3,2.54]]]);
    assert.equal(game.result, 'served');
    assert.equal(game.egg.isActive(), false);
    assert.ok(game.yolk.getPosition().x > 9.7);
});

test('the open shutter needs a push, and closure requires a safely standing vase', () => {
    assert.equal(play(PotteryShop, []).result, 'unprotected');
    const close = [[9.2,6.7],[9.7,6.9],[9.7,6.58],[9.2,6.7]];
    assert.equal(play(PotteryShop, [close]).result, 'sheltered');
    const collision = [[9.4,4.2],[10.4,5.7],[10.4,6.7],[9.4,4.2]];
    const toppled = play(PotteryShop, [close, collision]);
    assert.ok(toppled.latched);
    assert.ok(Math.cos(toppled.vase.getAngle()) < 0.97);
    assert.equal(toppled.result, 'unprotected');
});
