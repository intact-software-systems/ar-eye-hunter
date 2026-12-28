import { shellApproach } from '../../../terrain/shell-bank.ts';
import type { GroundPoint } from '../../../world/fjord-world.ts';

interface Movement extends GroundPoint {
    readonly tick: number;
    readonly dx: number;
    readonly dz: number;
}

// Keep each pulse at its point of origin. Replacing it every frame would stop it reaching the reeds.
export class ShoreMotion {
    private readonly tracks = new Map<string, GroundPoint & { tick: number; }>();
    private pulse?: Movement;
    wake?: Movement;
    scatter?: Movement;

    advance(tick: number) {
        if (this.wake && (tick < this.wake.tick || tick - this.wake.tick > 600)) {
            this.wake = undefined;
        }
        if (this.scatter && (tick < this.scatter.tick || tick - this.scatter.tick > 36)) {
            this.scatter = undefined;
        }
        if (this.pulse && (tick < this.pulse.tick || tick - this.pulse.tick > 90)) {
            this.pulse = undefined;
        }
    }

    observe({ id, x, z }: GroundPoint & { id: string; }, tick: number, kind: 'Roll' | 'Swim') {
        this.advance(tick);
        const previous = this.tracks.get(id);
        this.tracks.set(id, { x, z, tick });
        if (!previous || previous.tick >= tick || tick - previous.tick > 30) {
            return;
        }
        const dx = x - previous.x, dz = z - previous.z;
        const { minX, maxX, minZ, maxZ } = shellApproach;
        const distance = Math.hypot(dx, dz);
        if (distance < .002 || distance > .35 * (tick - previous.tick)) {
            return;
        }
        const movement = { x, z, tick, dx: dx / distance, dz: dz / distance };
        if (kind === 'Roll') {
            if (Math.abs(x) < 5 && z >= 14 && z < 18 && !this.scatter) {
                this.scatter = movement;
            }
        }
        else if (x >= minX && x < maxX && z >= minZ && z < maxZ) {
            this.wake = movement;
            if (z <= 24 && !this.pulse) {
                this.pulse = movement;
            }
        }
    }

    ripple(tick: number) {
        const pulse = this.pulse;
        if (!pulse) {
            return;
        }
        const radius = (tick - pulse.tick) / 8;
        if (radius > 0 && radius <= 6) {
            return { x: pulse.x, z: pulse.z, radius };
        }
    }

    bend(x: number, tick: number) {
        if (!this.pulse) {
            return 0;
        }
        const distance = Math.hypot(x - this.pulse.x, 18 - this.pulse.z);
        const age = tick - this.pulse.tick - distance * 8;
        if (distance > 6 || age < 0 || age >= 42) {
            return 0;
        }
        return Math.sin(age * Math.PI / 21) * (1 - age / 42) * (1 - distance / 7);
    }
}
