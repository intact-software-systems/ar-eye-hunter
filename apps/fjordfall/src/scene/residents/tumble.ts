import * as THREE from 'three';

import type { ResidentParts, ResidentPose } from './resident-parts.ts';

export class Tumble {
    private readonly ledge;
    private readonly body;
    private readonly head;
    private readonly legs: THREE.Group[] = [];

    constructor(parts: ResidentParts) {
        const ledge = this.ledge = parts.joint(parts.root, [.41, 0, 0], 'Ledge');
        parts.piece(ledge, { shape: 'block', at: [0, .12, 0], size: [.9, .24, 1], color: 0x586473 });
        parts.piece(ledge, { shape: 'block', at: [0, .25, 0], size: [.95, .08, 1.03], color: 0x9cbe60 });
        const body = this.body = parts.joint(parts.root, [-.41, .49, 0], 'Goat');
        parts.piece(body, { shape: 'stone', at: [0, 0, -.06], size: [.66, .61, .91], color: 0x889db8 });
        parts.piece(body, { shape: 'stone', at: [0, .19, -.48], size: [.18, .29, .16], color: 0xffe9c2 }).rotation.x =
            -.55;
        for (const x of [-.19, .19]) {
            for (const z of [-.25, .19]) {
                const leg = parts.joint(body, [x, -.1, z], 'Leg');
                parts.piece(leg, { shape: 'stone', at: [0, -.15, 0], size: [.2, .34, .2], color: 0xc7d5db });
                parts.piece(leg, { shape: 'drum', at: [0, -.31, 0], size: [.21, .16, .21], color: 0x344255 });
                this.legs.push(leg);
            }
        }
        this.head = this.createHead(parts);
    }

    private createHead(parts: ResidentParts) {
        const head = parts.joint(this.body, [0, .4, .22], 'Head');
        parts.piece(head, { shape: 'stone', at: [0, 0, 0], size: [.78, .69, .62], color: 0xb5cadc });
        for (const side of [-1, 1]) {
            const ear = parts.joint(head, [side * .25, .1, 0], 'Ear');
            ear.scale.x = side;
            parts.piece(ear, { shape: 'stone', at: [.16, 0, 0], size: [.34, .17, .13], color: 0xffaa91 }).rotation.z =
                .4;
            parts.piece(ear, { shape: 'stone', at: [0, .24, -.06], size: [.17, .42, .17], color: 0xffbd47 }).rotation
                .z = -.4;
            parts.piece(ear, { shape: 'stone', at: [.06, .39, -.16], size: [.14, .28, .14], color: 0xf28928 }).rotation
                .x = -1;
        }
        parts.piece(head, { shape: 'fold', at: [0, -.34, .22], size: [.21, .38, .23], color: 0xffefd1 });
        parts.piece(head, { shape: 'round', at: [0, -.18, .27], size: [.4, .22, .26], color: 0xffe9c2 });
        parts.piece(head, { shape: 'stone', at: [0, -.13, .395], size: [.14, .085, .065], color: 0x344255 });
        parts.face.root.position.set(0, .05, .29);
        head.add(parts.face.root);
        return head;
    }

    pose({ tick, crossingMetres }: ResidentPose) {
        this.ledge.visible = crossingMetres === undefined;
        if (crossingMetres !== undefined) {
            this.body.position.set(0, .49, 0);
            this.head.rotation.set(0, 0, 0);
            for (const leg of this.legs) {
                leg.rotation.x = Math.sign(leg.position.x * leg.position.z) * .48 * Math.sin(crossingMetres * 9);
            }
            return;
        }
        const stride = Math.max(0, Math.min(tick, 210 - tick));
        const jump = THREE.MathUtils.clamp((stride - 22) / 40, 0, 1);
        const arc = 4 * jump * (1 - jump);
        const crouch = THREE.MathUtils.smoothstep(stride, 0, 17) - THREE.MathUtils.smoothstep(stride, 18, 24);
        const land = Math.sin(Math.PI * THREE.MathUtils.smoothstep(stride, 62, 78));
        const bend = 1.22 * crouch + .85 * arc + .74 * land;
        for (const leg of this.legs) {
            leg.rotation.x = -Math.sign(leg.position.z) * bend;
        }
        const tuck = .39 * (1 - Math.cos(bend)) - .105 * Math.sin(bend);
        this.body.position.set(-.41 + .82 * jump, .49 + .29 * jump + .64 * arc - tuck, 0);
        this.head.rotation.z = .09 * Math.sin(stride / 41) - .29 * arc;
        this.head.rotation.x = .28 * crouch + .2 * land;
    }
}
