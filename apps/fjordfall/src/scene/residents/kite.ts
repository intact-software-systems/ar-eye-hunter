import * as THREE from 'three';

import type { ResidentParts, ResidentPose } from './resident-parts.ts';
import { Wheelbase } from './wheelbase.ts';

export class Kite {
    private readonly cart;
    private readonly wings: THREE.Group[] = [];
    private readonly wheels;

    constructor(parts: ResidentParts) {
        const cart = this.cart = parts.joint(parts.root, [0, 0, -.28], 'Cart');
        this.wheels = new Wheelbase(parts, cart);
        parts.piece(cart, { shape: 'block', at: [0, .51, 0], size: [.7, .58, .69], color: 0x26578b });
        parts.piece(cart, { shape: 'block', at: [0, .29, 0], size: [.78, .11, .79], color: 0xffaa35 });
        parts.piece(cart, { shape: 'round', at: [0, .75, 0], size: [.77, .32, .8], color: 0xf45345 });
        parts.piece(cart, { shape: 'block', at: [0, .77, 0], size: [.81, .08, .81], color: 0xf45345 });
        parts.face.root.position.set(0, .55, .35);
        cart.add(parts.face.root);
        const letter = parts.joint(cart, [0, 1, 0], 'Envelope');
        letter.rotation.z = -.15;
        parts.piece(letter, { shape: 'block', at: [0, 0, 0], size: [.53, .34, .075], color: 0xfff5d8 });
        for (const side of [-1, 1]) {
            parts.piece(letter, { shape: 'block', at: [.124 * side, .07, .04], size: [.31, .03, .01], color: 0xe08245 })
                .rotation.z = side * .56;
            const shoulder = parts.joint(cart, [.34 * side, .64, 0], 'Shoulder');
            shoulder.scale.x = side;
            const wing = parts.joint(shoulder, [0, 0, 0], 'Wing');
            wing.scale.setScalar(.62);
            const feather = parts.piece(wing, { shape: 'fold', at: [0, .5, 0], size: [.72, 1, .15], color: 0x41e3d1 });
            parts.mount('wings', wing, feather);
            this.wings.push(wing);
        }
        parts.piece(letter, { shape: 'round', at: [0, -.025, .05], size: [.12, .12, .05], color: 0xf45345 });
    }

    pose({ tick, crossingMetres }: ResidentPose) {
        const runway = Math.max(0, Math.min(tick, 220 - tick));
        const roll = THREE.MathUtils.smoothstep(runway, 0, 39);
        const spread = THREE.MathUtils.smoothstep(runway, 34, 64);
        const lift = THREE.MathUtils.smoothstep(runway, 56, 95);
        const flutter = Math.sin(tick * .17);
        this.cart.position.z = crossingMetres === undefined ? -.28 + .55 * roll : 0;
        this.cart.position.y = (.49 - .065 * flutter) * lift;
        this.cart.rotation.x = -.18 * lift;
        this.wheels.roll(crossingMetres ?? .55 * roll);
        for (const wing of this.wings) {
            wing.rotation.set(-.91 * (1 - spread), 0, -.22 - 1.06 * spread + .35 * lift * flutter);
        }
    }
}
