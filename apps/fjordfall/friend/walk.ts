import type { Creature } from '../creature/sketchbook.ts';

export interface Spot {
    readonly x: number;
    readonly z: number;
}

export type Gait = 'bounce' | 'waddle' | 'scurry';

interface Stride {
    readonly from: Spot;
    readonly to: Spot;
    readonly distance: number;
    readonly gap: number;
}

const walkingRadius = 4.25;
const friendSpeed = { bounce: 3.2, waddle: 2.8, scurry: 3.8 };

export class Walk {
    explorer: Spot = { x: -1.15, z: 0.65 };
    friend: Spot = { x: 0.85, z: 0 };
    destination: Spot = this.explorer;

    go(to: Spot): void {
        const radius = Math.hypot(to.x, to.z);
        const scale = radius > walkingRadius ? walkingRadius / radius : 1;
        this.destination = { x: to.x * scale, z: to.z * scale };
    }

    step(seconds: number, gait: Gait | undefined): void {
        if (seconds <= 0) {
            return;
        }
        this.explorer = computeStep({ from: this.explorer, to: this.destination, distance: 2.6 * seconds, gap: 0 });
        if (gait !== undefined) {
            this.friend = computeStep({
                from: this.friend,
                to: this.explorer,
                distance: friendSpeed[gait] * seconds,
                gap: 1
            });
        }
    }
}

export function gaitFor(body: Creature): Gait {
    const heights = body.outline.map((point) => point.y);
    const bottom = Math.min(...heights);
    const lowerQuarter = bottom + (Math.max(...heights) - bottom) / 4;
    let legs = 0;
    for (const part of body.parts) {
        const root = part.points[0];
        if (part.points.some((point) => point.y <= lowerQuarter && root.y - point.y > part.radius)) {
            legs++;
        }
    }
    if (legs === 0) {
        return 'bounce';
    }
    return legs <= 2 ? 'waddle' : 'scurry';
}

function computeStep({ from, to, distance, gap }: Stride): Spot {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const separation = Math.hypot(dx, dz);
    if (separation <= gap) {
        return from;
    }
    if (gap === 0 && separation <= distance) {
        return to;
    }

    const fraction = Math.min(distance, separation - gap) / separation;
    return { x: from.x + dx * fraction, z: from.z + dz * fraction };
}
