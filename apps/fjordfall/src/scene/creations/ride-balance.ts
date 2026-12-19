import { Object3D, Quaternion, Vector3 } from 'three';

import { step } from '../../play/participant.ts';
import type { SoloFrame } from '../../play/solo-play.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

// Sample the same accepted path with different rhythms. A positive rise lifts
// the body off its suspension. The contact points belong to the travel frame.
const rhythms = {
    Light: { pace: 0, rise: 0, sway: 0, lean: .027 },
    Heavy: { pace: 5, rise: -.014, sway: .016, lean: .013 },
    Gentle: { pace: 3, rise: .016, sway: .035, lean: .009 },
    Bouncy: { pace: 9, rise: .1, sway: .03, lean: .02 },
    Sneaky: { pace: 4, rise: -.025, sway: .07, lean: .006 },
    Silly: { pace: 7, rise: .065, sway: .17, lean: .027 },
    Graceful: { pace: 2.5, rise: .045, sway: .08, lean: .015 }
} satisfies Record<NonNullable<WorldObject['rideFeel']>, { pace: number; rise: number; sway: number; lean: number; }>;

export class RideBalance {
    private readonly drift = new Vector3();
    private readonly position = new Vector3();
    private readonly velocity = new Vector3();
    private readonly lean = new Quaternion();
    private readonly sway = new Quaternion();
    private lastTick = -1;
    private strength = 0;
    private readonly rhythm;
    rise = 0;

    constructor(feel: NonNullable<WorldObject['rideFeel']>) {
        this.rhythm = rhythms[feel];
    }

    reset() {
        this.lastTick = -1;
        this.drift.setScalar(0);
        this.lean.identity();
        this.rise = 0;
        this.strength = 0;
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
            this.strength += (Math.min(1, this.velocity.length() / 2) - this.strength) * (1 - Math.exp(-elapsed * 11));
            this.accelerate(yaw, elapsed);
            const beat = Math.sin(tick * step * this.rhythm.pace);
            this.rise = this.rhythm.rise * beat ** 2 * this.strength;
            this.sway.setFromAxisAngle(Object3D.DEFAULT_UP, this.rhythm.sway * beat * this.strength);
            this.lean.multiply(this.sway);
        }
        this.lastTick = tick;
        this.position.set(x, 0, z);
        return this.lean;
    }

    // Trailing velocity points back on launch, forwards on braking and outwards through a corner.
    private accelerate(yaw: number, elapsed: number) {
        this.drift.lerp(this.velocity, 1 - Math.exp(-elapsed * (this.rhythm === rhythms.Light ? 10 : 5)));
        const { x: dx, z: dz } = this.velocity.sub(this.drift);
        const speed = Math.hypot(dx, dz);
        if (speed < .01) {
            this.lean.identity();
            return;
        }
        const angle = Math.min(.12, speed * this.rhythm.lean);
        const axis = this.velocity.set(-dz, 0, dx).normalize();
        axis.applyAxisAngle(Object3D.DEFAULT_UP, -yaw);
        this.lean.setFromAxisAngle(axis, angle);
    }
}
