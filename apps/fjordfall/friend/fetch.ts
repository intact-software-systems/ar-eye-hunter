import type { Gait, Spot, Walk } from './walk.ts';

export class Fetch {
    private readonly start: Spot;
    private readonly target: Spot;
    private elapsed = 0;
    ball: Spot;
    height = 1;
    carrying = false;
    done = false;

    constructor(start: Spot) {
        this.start = this.ball = start;
        this.target = { x: start.x > 0 ? -3 : 3, z: start.z > 0 ? -1.6 : 1.6 };
    }

    step(seconds: number, walk: Walk, gait: Gait) {
        this.elapsed += seconds;
        if (this.carrying) {
            walk.step(seconds, gait);
            this.ball = walk.friend;
            this.height = 1.75;
            this.done = walk.together;
            return;
        }
        walk.step(seconds, undefined);
        const t = Math.min(1, this.elapsed / .75);
        this.ball = { x: this.start.x * (1 - t) + this.target.x * t, z: this.start.z * (1 - t) + this.target.z * t };
        this.height = .23 + .77 * (1 - t) + 1.7 * Math.sin(t * Math.PI);
        const dx = this.target.x - walk.friend.x;
        const dz = this.target.z - walk.friend.z;
        const gap = Math.hypot(dx, dz);
        const fraction = Math.min(1, seconds * 4 / Math.max(.001, gap));
        walk.friend = { x: walk.friend.x + dx * fraction, z: walk.friend.z + dz * fraction };
        this.carrying = t === 1 && gap < .3;
    }
}
