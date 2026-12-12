import {
    describe,
    expect,
    it
} from 'vitest';

import { BreakfastShift } from '../../../../apps/dropworks/src/challenges/breakfast-shift.ts';
import { toWorldMotion } from '../../../../apps/dropworks/src/challenges/challenge-world.ts';
import type {
    BodyPose,
    ChallengeWorld
} from '../../../../apps/dropworks/src/challenges/challenge-world.ts';
import { DrawbridgePhysics } from '../../../../apps/dropworks/src/challenges/drawbridge-physics.ts';
import { LastFerryAcross } from '../../../../apps/dropworks/src/challenges/last-ferry-across.ts';
import { LastMailAcross } from '../../../../apps/dropworks/src/challenges/last-mail-across.ts';
import { MarbleMidway } from '../../../../apps/dropworks/src/challenges/marble-midway.ts';
import { NightTrain } from '../../../../apps/dropworks/src/challenges/night-train.ts';
import { PotteryShop } from '../../../../apps/dropworks/src/challenges/pottery-shop.ts';
import type { BoardStroke } from '../../../../apps/dropworks/src/drawing/ink.ts';

type Line = readonly (readonly [x: number, y: number])[];

function play<T extends ChallengeWorld>(World: new(strokes: readonly BoardStroke[]) => T, lines: readonly Line[]): T {
    const strokes = lines.map((line) => ({ style: 'paint' as const, points: line.map(([x, y]) => ({ x, y })) }));
    const game = new World(strokes);
    for (let step = 0; step < 2400 && !game.result; step++) {
        game.step();
    }
    return game;
}

/** Reads a prop the way the renderer and the room motion see it. */
function readPose(world: ChallengeWorld, name: string): BodyPose {
    return toWorldMotion(world).props[name];
}

describe('Dropworks fixed challenges', () => {
    it('a lowered bridge blocks the tug, a weight on its short arm lets it berth', () => {
        expect(play(DrawbridgePhysics, []).result).toBe('blocked');
        expect(play(DrawbridgePhysics, [[[2.6, 5.4], [3.3, 5.8], [3.4, 5.35], [2.7, 5.35]]]).result).toBe('berthed');
    });

    it('the postal van falls into the washout unless its wheels can carry it across', () => {
        expect(play(LastMailAcross, []).result).toBe('stranded');
        expect(play(LastMailAcross, [[[5, 3.7], [11, 3.7]]]).result).toBe('delivered');
        expect(play(LastMailAcross, [[[5, 3.7], [7.8, 4.3], [11, 3.7]]]).result).toBe('delivered');
    });

    it('the ferry leaves the van behind without a ramp, and carries a van launched within the ink allowance', () => {
        expect(play(LastFerryAcross, []).result).toBe('missed');
        expect(play(LastFerryAcross, [[[4, 5], [13.5, 3]]]).result).toBe('ink-limit');
        expect(play(LastFerryAcross, [[[3.9, 4.95], [7, 2.6]]]).result).toBe('delivered');
    });

    it('both marbles need a continuous route across the gap to reach the finish cup', () => {
        expect(play(MarbleMidway, []).result).toBe('derailed');
        expect(play(MarbleMidway, [[[4.65, 4.65], [8.85, 4.02]]]).result).toBe('finished');
    });

    it('train braking dislodges an unsecured case and a drawn hook holds it on the rack', () => {
        expect(play(NightTrain, []).result).toBe('fallen');
        expect(play(NightTrain, [[[9.9, 5.15], [9.88, 6.3], [9.15, 6.35], [9.12, 4.1]]]).result).toBe('secured');
    });

    it('a cracking impact releases the yolk, which needs a resting place inside the pan', () => {
        expect(play(BreakfastShift, []).result).toBe('spilled');
        const game = play(BreakfastShift, [[[3.65, 5], [4.05, 4.87], [7.7, 3.51], [10.3, 2.54]]]);
        expect(game.result).toBe('served');
        const [, , , eggActive] = readPose(game, 'egg');
        const [yolkX, , , yolkActive] = readPose(game, 'yolk');
        expect(eggActive).toBe(false);
        expect(yolkActive).toBe(true);
        expect(yolkX).toBeGreaterThan(9.7);
    });

    it('the open shutter needs a push, and closure requires a safely standing vase', () => {
        const untouched = play(PotteryShop, []);
        expect(untouched.result).toBe('unprotected');
        // Without a push the propped shutter stays open, well short of hanging closed.
        expect(readPose(untouched, 'shutter')[2]).toBeGreaterThan(-1.4);
        const close: Line = [[9.2, 6.7], [9.7, 6.9], [9.7, 6.58], [9.2, 6.7]];
        expect(play(PotteryShop, [close]).result).toBe('sheltered');
        const collision: Line = [[9.4, 4.2], [10.4, 5.7], [10.4, 6.7], [9.4, 4.2]];
        const toppled = play(PotteryShop, [close, collision]);
        const [, , shutterAngle] = readPose(toppled, 'shutter');
        const [, , vaseAngle] = readPose(toppled, 'vase');
        // A latched shutter hangs closed, close to straight down from its hinge.
        expect(shutterAngle).toBeLessThan(-1.4);
        expect(Math.cos(vaseAngle)).toBeLessThan(0.97);
        expect(toppled.result).toBe('unprotected');
    });
});
