import type { PlayObject } from '../../play/play-object.ts';
import type { FjordWorld, GroundPoint } from '../../world/fjord-world.ts';
import { dry, follow } from './rescue-movement.ts';

interface OwlVisit {
    readonly owl: PlayObject | undefined;
    readonly point: GroundPoint;
    readonly y: number;
    readonly near: (goal: GroundPoint, radius: number) => boolean;
}
export class OwlRescue {
    private seenTree = false;
    private rescued = false;
    private carrying = false;
    private readonly world: FjordWorld;
    constructor(world: FjordWorld) {
        this.world = world;
    }
    visit({ owl, point, y, near }: OwlVisit) {
        if (!this.rescued && owl && !owl.broken && !owl.heldBy && !owl.carrier) {
            if (!this.carrying && near(owl.box, 1.45) && Math.abs(y - owl.elevation) < 1) {
                if (dry(this.world, owl.box, owl.elevation)) {
                    this.rescued = true;
                    owl.lit = true;
                    return 'Owl safe on the ground!';
                }
                if (!owl.item.solid) {
                    this.carrying = true;
                    return 'Owl aboard · land on dry ground';
                }
            }
            if (this.carrying) {
                const landed = dry(this.world, point, y);
                follow(owl, point, y + (landed ? .2 : 1.6));
                if (landed) {
                    this.rescued = true;
                    owl.lit = true;
                    return 'Owl safe on the ground!';
                }
            }
            else if (!this.seenTree && near(owl.box, 3.5)) {
                this.seenTree = true;
                return 'A friend is stuck up the tree!';
            }
        }
    }
}
