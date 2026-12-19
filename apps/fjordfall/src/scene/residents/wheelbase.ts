import * as THREE from 'three';

import type { ResidentParts } from './resident-parts.ts';

export class Wheelbase {
    private readonly wheels = new Map<THREE.Group, number>();

    constructor(parts: ResidentParts, chassis: THREE.Group) {
        for (const side of [-1, 1]) {
            for (const axle of [-.21, .21]) {
                const hub = parts.joint(chassis, [side * .36, .175, axle], 'Hub');
                hub.rotation.y = side * Math.PI / 2;
                const wheel = parts.joint(hub, [0, 0, 0], 'Wheel');
                wheel.scale.setScalar(.35);
                const tyre = parts.piece(wheel, { shape: 'drum', at: [0, 0, 0], size: [1, .32, 1], color: 0xe54d3d });
                tyre.rotation.x = Math.PI / 2;
                parts.mount('wheels', wheel, tyre);
                this.wheels.set(wheel, side);
            }
        }
    }

    roll(metres: number) {
        for (const [wheel, side] of this.wheels) {
            wheel.rotation.z = side * metres / .175;
        }
    }
}
