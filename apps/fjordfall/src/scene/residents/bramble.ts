import * as THREE from 'three';

import type { ResidentParts, ResidentPose } from './resident-parts.ts';
import { Wheelbase } from './wheelbase.ts';

export class Bramble {
    private readonly beetle;
    private readonly apple;
    private readonly arm;
    private readonly wheels;
    private readonly scoop;

    constructor(parts: ResidentParts) {
        const beetle = this.beetle = parts.joint(parts.root, [0, 0, 0], 'Beetle');
        this.wheels = new Wheelbase(parts, beetle);
        parts.piece(beetle, { shape: 'round', at: [0, .49, -.09], size: [.91, .77, .88], color: 0x245466 });
        for (const side of [-1, 1]) {
            const shell = parts.joint(beetle, [0, 0, 0], 'Shell');
            shell.scale.x = side;
            parts.piece(shell, { shape: 'round', at: [.21, .64, -.11], size: [.49, .69, .86], color: 0x57bc7b });
            parts.piece(shell, { shape: 'round', at: [.38, .85, -.1], size: [.11, .14, .16], color: 0x245466 });
            parts.piece(shell, { shape: 'drum', at: [.25, .91, .21], size: [.043, .44, .043], color: 0x245466 })
                .rotation.z = -.5;
            parts.piece(shell, { shape: 'round', at: [.35, 1.1, .21], size: [.14, .14, .14], color: 0xffbf35 });
        }
        parts.piece(beetle, { shape: 'round', at: [0, .65, .24], size: [.77, .57, .5], color: 0x245466 });
        parts.face.root.position.set(0, .67, .45);
        beetle.add(parts.face.root);
        this.apple = this.createHarvest(parts);
        this.arm = parts.piece(beetle, { shape: 'drum', at: [0, 0, 0], size: [.073, 1, .073], color: 0xea9226 });
        parts.piece(beetle, { shape: 'round', at: [0, .35, .47], size: [.19, .19, .2], color: 0xffcb37 });
        this.scoop = parts.piece(parts.root, { shape: 'drum', at: [0, 0, 0], size: [.29, .06, .28], color: 0xffcb37 });
    }

    private createHarvest(parts: ResidentParts) {
        const basket = parts.joint(parts.root, [.7, .23, .6], 'Basket');
        parts.piece(basket, { shape: 'drum', at: [0, -.1, 0], size: [.45, .26, .45], color: 0xad6530 });
        for (const y of [-.16, .04]) {
            parts.piece(basket, { shape: 'drum', at: [0, y, 0], size: [.49, .06, .49], color: 0xffbb52 });
        }
        const apple = parts.joint(parts.root, [-.7, .21, .6], 'Apple');
        parts.piece(apple, { shape: 'round', at: [0, 0, 0], size: [.35, .32, .33], color: 0xf73739 });
        parts.piece(apple, { shape: 'drum', at: [0, .18, 0], size: [.035, .12, .035], color: 0x82492a }).rotation.z =
            .18;
        parts.piece(apple, { shape: 'round', at: [.07, .19, 0], size: [.18, .076, .1], color: 0x6dd233 }).rotation.z =
            .36;
        return apple;
    }

    pose({ tick, elapsed }: ResidentPose) {
        const near = Number.isFinite(elapsed);
        const reach = near ? THREE.MathUtils.smoothstep(elapsed, 8, 88) : 0;
        const release = near ? THREE.MathUtils.smoothstep(elapsed, 81, 98) : 0;
        const lift = 4 * reach * (1 - reach);
        this.apple.position.set(-.7 + 1.4 * reach, .21 + .55 * reach + 1.08 * lift - .43 * release, .6);
        this.apple.rotation.z = -.47 * lift;
        this.scoop.position.set(this.apple.position.x - .69 * release, this.apple.position.y - .16 + .17 * release, .6);
        this.beetle.position.z = near ? .09 * lift : .045 * Math.sin(tick / 28);
        this.wheels.roll(this.beetle.position.z);
        const { x, y } = this.scoop.position;
        const z = .6 - this.beetle.position.z;
        this.arm.position.set(x / 2, (y + .35) / 2, (z + .47) / 2);
        this.arm.scale.y = Math.hypot(x, y - .35, z - .47);
        this.arm.rotation.set(Math.atan2(z - .47, y - .35), 0, -Math.atan2(x, Math.hypot(y - .35, z - .47)));
    }
}
