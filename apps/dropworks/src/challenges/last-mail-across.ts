import type { BoardStroke } from '../drawing/ink.ts';
import { FIXED_STEP } from './challenge-world.ts';
import { PostalCrossing, VAN_HALF_LENGTH } from './postal-crossing.ts';

const ROAD_HEIGHT = 3.4;
const FAR_BANK = 10.1;

export class LastMailAcross extends PostalCrossing {
    constructor(strokes: readonly BoardStroke[]) {
        super(strokes, 5.9, ROAD_HEIGHT, FAR_BANK, ROAD_HEIGHT);
    }

    step(): void {
        if (this.result) {
            return;
        }
        this.world.step(FIXED_STEP);
        this.elapsed += FIXED_STEP;
        const at = this.van.getPosition();
        // The mail rides inside the van. Any route that clears the ravine delivers it.
        if (at.x >= FAR_BANK + VAN_HALF_LENGTH && at.y >= ROAD_HEIGHT) {
            this.result = 'delivered';
        }
        else if (at.y < 0.75 || this.elapsed >= 18) {
            this.result = 'stranded';
        }
    }
}
