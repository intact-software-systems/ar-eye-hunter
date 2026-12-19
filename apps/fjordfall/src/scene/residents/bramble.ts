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
        this.apple = this.createAppleCart(parts);
        this.arm = parts.piece(beetle, { shape: 'drum', at: [0, 0, 0], size: [.073, 1, .073], color: 0xea9226 });
        parts.piece(beetle, { shape: 'round', at: [0, .35, .47], size: [.19, .19, .2], color: 0xffcb37 });
        this.scoop = parts.piece(parts.root, { shape: 'drum', at: [0, 0, 0], size: [.29, .06, .28], color: 0xffcb37 });
    }

    private createAppleCart(parts: ResidentParts) {
        const apple = parts.joint(parts.root, [-.68, .36, .64], 'Apple');
        const chassis = parts.joint(apple, [0, -.36, 0], 'Cart');
        chassis.scale.setScalar(.56);
        new Wheelbase(parts, chassis);
        parts.piece(chassis, { shape: 'block', at: [0, .28, 0], size: [.75, .15, .8], color: 0xad6530 });
        parts.piece(apple, { shape: 'round', at: [0, 0, 0], size: [.35, .32, .33], color: 0xf73739 });
        parts.piece(apple, { shape: 'drum', at: [0, .18, 0], size: [.035, .12, .035], color: 0x82492a }).rotation.z =
            .18;
        parts.piece(apple, { shape: 'round', at: [.07, .19, 0], size: [.18, .076, .1], color: 0x6dd233 }).rotation.z =
            .36;
        return apple;
    }

    pose({ tick, crossingMetres }: ResidentPose) {
        this.apple.visible = this.scoop.visible = this.arm.visible = crossingMetres === undefined;
        if (crossingMetres !== undefined) {
            this.beetle.position.z = 0;
            this.wheels.roll(crossingMetres);
            return;
        }
        const carry = Math.min(tick, 220 - tick);
        const reach = THREE.MathUtils.smoothstep(carry, 8, 88);
        const lift = 4 * reach * (1 - reach);
        this.apple.position.set(-.68 + 1.36 * reach, .36 + .94 * lift, .64);
        this.scoop.position.set(this.apple.position.x, this.apple.position.y - .27, .64);
        this.beetle.position.z = .09 * lift;
        this.wheels.roll(this.beetle.position.z);
        const { x, y } = this.scoop.position;
        const z = this.scoop.position.z - this.beetle.position.z;
        this.arm.position.set(x / 2, (y + .35) / 2, (z + .47) / 2);
        this.arm.scale.y = Math.hypot(x, y - .35, z - .47);
        this.arm.rotation.set(Math.atan2(z - .47, y - .35), 0, -Math.atan2(x, Math.hypot(y - .35, z - .47)));
    }
}
