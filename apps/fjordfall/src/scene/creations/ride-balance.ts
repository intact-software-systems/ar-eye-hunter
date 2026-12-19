import { Object3D, Quaternion, Vector3 } from 'three';
import { step } from '../../play/participant.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

// Compare accepted movement with the body's trailing velocity. The difference
// points back on launch, forwards on braking and outwards through a corner.
export class RideBalance {
    private readonly drift = new Vector3();
    private readonly position = new Vector3();
    private readonly velocity = new Vector3();
    private readonly lean = new Quaternion();
    private lastTick = -1;

    private readonly feel: NonNullable<WorldObject['rideFeel']>;
    constructor(feel: NonNullable<WorldObject['rideFeel']>) {
        this.feel = feel;
    }

    reset() {
        this.lastTick = -1;
        this.drift.setScalar(0);
        this.lean.identity();
    }

    sample({ x, z, yaw }: SoloFrame['poses'][number], tick: number) {
        const elapsed = (tick - this.lastTick) * step;
        if (elapsed === 0) {
            return this.lean;
        }
        this.velocity.set(x, 0, z).sub(this.position);
        if (this.lastTick < 0 || elapsed < 0 || elapsed > .3 || this.velocity.length() > elapsed * 20) {
            this.reset();
        }
        else {
            this.velocity.divideScalar(elapsed);
            const light = this.feel === 'Light';
            this.drift.lerp(this.velocity, 1 - Math.exp(-elapsed * (light ? 10 : 5)));
            const { x: dx, z: dz } = this.velocity.sub(this.drift);
            const speed = Math.hypot(dx, dz);
            if (speed < .01) {
                this.lean.identity();
            }
            else {
                const angle = Math.min(.12, speed * (light ? .027 : .013));
                const axis = this.velocity.set(-dz, 0, dx).normalize();
                axis.applyAxisAngle(Object3D.DEFAULT_UP, -yaw);
                this.lean.setFromAxisAngle(axis, angle);
            }
        }
        this.lastTick = tick;
        this.position.set(x, 0, z);
        return this.lean;
    }
}
