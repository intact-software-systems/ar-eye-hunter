import * as THREE from 'three';

import type { ResidentParts, ResidentPose } from './resident-parts.ts';

export class Glim {
    private readonly body;
    private readonly snow;
    private readonly bulb;

    constructor(parts: ResidentParts) {
        const body = this.body = parts.joint(parts.root, [0, .55, 0], 'Fleece');
        this.bulb = parts.piece(body, { shape: 'round', at: [0, 0, 0], size: [.94, .92, .86], color: 0xffbb43 });
        this.bulb.name = 'Lantern';
        for (const side of [-1, 1]) {
            parts.piece(body, {
                shape: 'round',
                at: [side * .21, -.425, .045],
                size: [.33, .25, .41],
                color: 0x514068
            });
            parts.piece(body, { shape: 'round', at: [side * .45, -.07, 0], size: [.24, .36, .23], color: 0xe85268 })
                .rotation.z = .54 * side;
            parts.piece(body, {
                shape: 'round',
                at: [side * .25, -.092, .37],
                size: [.125, .066, .04],
                color: 0xff7760
            });
        }
        parts.face.root.position.set(0, .058, .405);
        body.add(parts.face.root);
        parts.piece(body, { shape: 'drum', at: [0, -.295, 0], size: [.9, .15, .8], color: 0xe85268 });
        parts.piece(body, { shape: 'round', at: [-.37, -.39, .25], size: [.19, .36, .13], color: 0xe85268 }).rotation
            .z = -.44;
        parts.piece(body, { shape: 'round', at: [0, .37, 0], size: [.94, .52, .88], color: 0x5e58ad });
        parts.piece(body, { shape: 'ring', at: [0, .66, 0], size: [.47, .46, .45], color: 0x514068 });
        this.snow = parts.joint(body, [0, 0, 0], 'Snow');
        for (let i = 0; i < 10; i++) {
            const angle = i * Math.PI / 5;
            const x = Math.cos(angle), z = Math.sin(angle);
            parts.piece(body, { shape: 'round', at: [.42 * x, .32, .38 * z], size: [.33, .25, .3], color: 0xffebcb });
            parts.piece(this.snow, { shape: 'stone', at: [0, 0, 0], size: [1, 1, 1], color: 0xe7fcff });
        }
    }

    pose({ tick, elapsed, night }: ResidentPose) {
        const near = Number.isFinite(elapsed);
        const shake = Math.sin(tick * .51) * Math.sin(Math.PI * Math.min(1, tick / 45));
        this.body.rotation.z = .34 * shake;
        const glow = THREE.MathUtils.smoothstep(tick, 12, 45) - THREE.MathUtils.smoothstep(tick, 120, 170);
        this.bulb.material.emissive.setHex(0xff9127).multiplyScalar(night || near ? 1 : .6 * glow);
        this.snow.visible = tick < 67 || tick > 190;
        const cover = THREE.MathUtils.smoothstep(tick, 190, 240);
        for (const [i, flake] of this.snow.children.entries()) {
            const fall = tick > 190 ? 0 : THREE.MathUtils.clamp((tick - 9 - i * 2) / 40, 0, 1);
            const angle = i * Math.PI / 5;
            const radius = .32 + .51 * fall;
            flake.position.set(
                radius * Math.cos(angle),
                .56 + 1.4 * fall - 2.45 * fall * fall,
                radius * Math.sin(angle)
            );
            flake.scale.set(.26, .19, .23).multiplyScalar(
                tick > 190 ? cover : 1 - THREE.MathUtils.smoothstep(fall, .65, 1)
            );
        }
    }
}
