import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import { ChallengeWorld, FIXED_STEP } from './challenge-world.ts';
import { createBlockFixture, createCutoutFixture, createPegFixture } from './prop-fixtures.ts';

export class MarbleMidway extends ChallengeWorld {
    private readonly marbles: readonly Body[];
    private timeInCup = 0;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes);
        const track = this.createProp({ name: 'coaster-track', type: 'static', x: 0, y: 0 });
        // A steep first drop, a missing span, then a valley and a rising launch lip.
        for (const section of [
            [[0.45, 7.4], [2, 6.85], [3.2, 5.2], [4.1, 4.58], [4.8, 4.35]],
            [[8.65, 3.75], [9.6, 2.85], [10.3, 2.5], [11, 2.43], [11.7, 2.58], [12.3, 2.86]]
        ]) {
            for (let i = 1; i < section.length; i++) {
                const [left, top] = section[i - 1];
                const [right, end] = section[i];
                createCutoutFixture(track, {
                    points: [[left, top - 0.18], [right, end - 0.18], [right, end], [left, top]],
                    color: '#387171', density: 0
                });
            }
        }
        for (const [x, y] of [[5.05, 4.03], [8.38, 3.53]]) {
            createPegFixture(track, { x, y, radius: 0.16, color: '#d4a145', density: 0 });
        }
        const cup = this.createProp({ name: 'finish-cup', type: 'static', x: 14, y: 1 });
        createBlockFixture(cup, { x: 0, y: 0, width: 3.2, height: 0.24, density: 0, friction: 0.8, color: '#ad5446' });
        for (const [x, height] of [[-1.54, 0.75], [1.54, 3.35]]) {
            createBlockFixture(cup, { x, y: height / 2, width: 0.16, height, density: 0, friction: 0.8, color: '#ad5446' });
        }
        const marbles: Body[] = [];
        for (const [name, x, y, color] of [
            ['amber-marble', 1, 7.56, '#f5ac38'], ['blue-marble', 1.85, 7.27, '#328db1']
        ] as const) {
            const marble = this.createProp({ name, type: 'dynamic', x, y });
            createPegFixture(marble, { x: 0, y: 0, radius: 0.23, density: 1, color });
            marbles.push(marble);
        }
        this.marbles = marbles;
    }

    step(): void {
        if (this.result) {
            return;
        }
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        const inCup = this.marbles.every((marble) => {
            const at = marble.getPosition();
            return at.x > 12.6 && at.x < 15.4 && at.y > 1.1 && at.y < 1.85;
        });
        this.timeInCup = inCup ? this.timeInCup + FIXED_STEP : 0;
        if (this.timeInCup >= 0.5) {
            this.result = 'finished';
        }
        else if (this.elapsed >= 16 || this.marbles.some((marble) => marble.getPosition().y < 0.5)) {
            this.result = 'derailed';
        }
    }
}
