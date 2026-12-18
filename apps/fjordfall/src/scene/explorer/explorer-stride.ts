import type { Point } from '../../play/visibility.ts';

// Use actual displacement so a blocked stick or an idle ride never walks in place.
export class ExplorerStride {
    private previous?: Point;
    private time = 0;
    private movingUntil = 0;
    private climbingUntil = 0;
    private running = false;
    private metres = 0;

    sample(point: Point, seconds: number, airborne: boolean) {
        const before = this.previous;
        const elapsed = seconds - this.time;
        if (!before || elapsed < 0 || elapsed > .25) {
            this.movingUntil = this.climbingUntil = 0;
        }
        else if (elapsed > 0) {
            const distance = Math.hypot(point.x - before.x, point.z - before.z);
            const speed = distance / elapsed;
            if (speed > 7) {
                this.movingUntil = this.climbingUntil = 0;
            }
            else if (speed > .01) {
                this.movingUntil = seconds + .08;
                this.running = speed > 3;
                if (!airborne) {
                    this.metres += distance;
                    if (point.y > before.y + .2) {
                        this.climbingUntil = seconds + .26;
                    }
                }
            }
        }
        this.previous = point;
        this.time = seconds;
        const moving = seconds < this.movingUntil;
        return {
            moving,
            metres: this.metres,
            running: moving && this.running,
            climbing: !airborne && seconds < this.climbingUntil
        };
    }
}
