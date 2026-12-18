import * as THREE from 'three';

import { gateLift } from '../../play/physics/play-space.ts';
import type { Pulley } from '../../play/physics/pulley.ts';

function wheel(radius: number) {
    const drum = new THREE.Mesh(
        new THREE.CylinderGeometry(radius, radius, radius, 12).rotateX(Math.PI / 2),
        new THREE.MeshLambertMaterial({ color: 0x25384c })
    );
    drum.add(
        new THREE.Mesh(
            new THREE.BoxGeometry(radius * 1.6, radius * .4, radius * 1.1),
            new THREE.MeshLambertMaterial({ color: 0xf5ba31 })
        )
    );
    return drum;
}

function cord() {
    return new THREE.Mesh(new THREE.BoxGeometry(.075, 1, .075), new THREE.MeshLambertMaterial());
}

function stretch(line: ReturnType<typeof cord>, from: number[], to: number[]) {
    const x = to[0] - from[0], y = to[1] - from[1];
    line.position.set(from[0] + x / 2, from[1] + y / 2, 0);
    line.rotation.z = -Math.atan2(x, y);
    line.scale.y = Math.hypot(x, y);
}

export class MountedPulley {
    readonly root = new THREE.Group();
    private readonly spool = wheel(.105);
    private readonly sheave = wheel(.18);
    private readonly rope = [cord(), cord(), cord()];

    constructor(scale: number) {
        this.root.name = 'Pulley';
        this.root.scale.setScalar(1 / scale);
        this.root.add(this.spool, this.sheave, ...this.rope);
    }

    update({ x, z, mount, top, raised, slack }: NonNullable<Pulley['pose']>, reduced: boolean) {
        const span = Math.hypot(x, z);
        const high = top + gateLift - raised + .4;
        this.root.rotation.y = -Math.atan2(z, x);
        this.spool.position.set(0, mount + .1, 0);
        this.sheave.position.set(span - .18, high, 0);
        this.sheave.rotation.z = reduced ? 0 : raised / .18;
        this.spool.rotation.z = reduced ? 0 : raised / .105;
        for (const line of this.rope) {
            line.material.color.setHex(slack ? 0xd9a255 : 0x58ffbd);
        }
        const bend = [slack ? -.42 : (span - .36) / 2, (mount + .1 + high) / 2];
        stretch(this.rope[0], [0, mount + .1], bend);
        stretch(this.rope[1], bend, [span - .36, high]);
        stretch(this.rope[2], [span, high], [span, top]);
    }
}
