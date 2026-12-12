import { Vec2 } from 'planck';
import type { Body } from 'planck';

import type { BoardStroke } from '../drawing/ink.ts';
import { FIXED_STEP } from './challenge-world.ts';
import { PostalCrossing, VAN_HALF_LENGTH } from './postal-crossing.ts';
import { createBlockFixture, createCutoutFixture } from './prop-fixtures.ts';

const FAR_BANK = 13;
const DECK_HEIGHT = 2.35;
const HALF_DECK = 1.85;
export const FERRY_INK_LIMIT = 7;

export function ferryInkUsed(strokes: readonly BoardStroke[]): number {
    let length = 0;
    for (const { points } of strokes) {
        for (let index = 1; index < points.length; index++) {
            length += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y);
        }
    }
    return length;
}

export class LastFerryAcross extends PostalCrossing {
    private readonly ferry: Body;
    private readonly overBudget: boolean;

    constructor(strokes: readonly BoardStroke[]) {
        super(strokes, 4.4, 4.6, FAR_BANK, DECK_HEIGHT);
        this.overBudget = ferryInkUsed(strokes) > FERRY_INK_LIMIT;
        this.ferry = this.createProp({ name: 'ferry', type: 'kinematic', x: 8.3, y: DECK_HEIGHT });
        createCutoutFixture(this.ferry, {
            points: [[-HALF_DECK, -0.12], [-1.45, -0.62], [1.35, -0.62], [HALF_DECK, -0.12]],
            color: '#296d70', density: 0
        });
        createBlockFixture(this.ferry, {
            x: 0, y: -0.08, width: HALF_DECK * 2, height: 0.16, color: '#d9aa71', density: 0, friction: 0.9
        });
    }

    step(): void {
        if (this.result) {
            return;
        }
        if (this.overBudget) {
            this.result = 'ink-limit';
            return;
        }
        const distanceToDock = FAR_BANK - HALF_DECK - this.ferry.getPosition().x;
        this.ferry.setLinearVelocity(Vec2(Math.max(0, Math.min(0.65, distanceToDock / FIXED_STEP)), 0));
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        const at = this.van.getPosition();
        const ashore = at.x >= FAR_BANK + VAN_HALF_LENGTH && at.y >= DECK_HEIGHT;
        const aboardAtDock = distanceToDock <= 0.001 &&
            Math.abs(at.x - this.ferry.getPosition().x) <= HALF_DECK - VAN_HALF_LENGTH &&
            at.y >= DECK_HEIGHT && at.y <= DECK_HEIGHT + 1 &&
            Math.abs(this.van.getLinearVelocity().y) < 0.15;
        if (ashore || aboardAtDock) {
            this.result = 'delivered';
        }
        else if (at.y < 0.85 || this.elapsed >= 20) {
            this.result = 'missed';
        }
    }
}
