import * as THREE from 'three';

import { fitDrawing } from '../../controls/explorer/wearable.ts';
import {
    axleDistance,
    halfAxle,
    type CartPose
} from '../../play/physics/cart.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { LandscapeBlocks } from '../landscape/landscape-blocks.ts';
import { stampDrawing } from '../stamp-drawing.ts';

function makeWheel(x: number) {
    const tire = new THREE.Mesh(
        new THREE.CylinderGeometry(.25, .25, .19, 12),
        new THREE.MeshLambertMaterial({ color: 0x203243 })
    );
    tire.geometry.rotateZ(Math.PI / 2);
    tire.position.set(x, 0, axleDistance);
    const hub = new LandscapeBlocks();
    hub.add([0, 0, 0], [.22, .12, .25], 0xffda60);
    tire.add(hub.createMesh(null));
    const bands = new LandscapeBlocks();
    bands.add([0, .5, 0], [.06, 1, .06], 0x496075);
    for (let i = 0; i < 5; i++) {
        bands.add([0, (i + .5) / 5, 0], [.16, .1, .16], 0xffcd33);
    }
    const spring = bands.createMesh(null);
    spring.position.copy(tire.position);
    return { tire, spring };
}

export class CartTrailer {
    readonly root = new THREE.Group();
    private readonly pivot = new THREE.Group();
    private readonly bed = new THREE.Group();
    private readonly hitch = new THREE.Group();
    private readonly load = new THREE.Group();
    private readonly wheels = [makeWheel(-halfAxle), makeWheel(halfAxle)];
    private width = 0;
    private height = 0;
    constructor(item: WorldObject) {
        this.root.scale.setScalar(1 / (item.scale ?? 1));
        this.root.rotation.y = item.forward * Math.PI / 2;
        this.root.add(this.pivot);
        this.pivot.add(this.bed, this.hitch);
        this.hitch.name = 'Trailer hitch';
        const beam = new LandscapeBlocks();
        beam.add([0, 0, .5], [.13, .13, 1], 0xf18b38);
        beam.add([0, 0, 0], [.23, .22, .22], 0x475368);
        this.hitch.add(beam.createMesh(null));
        const planks = new LandscapeBlocks();
        planks.add([0, -.08, 0], [1.55, .16, 1.12], 0xa56242);
        for (const side of [-1, 1]) {
            planks.add([side * .735, .075, 0], [.085, .15, 1.14], 0xffcd33);
            planks.add([side * .52, -.075, .57], [.21, .11, .05], 0xe94b42);
        }
        this.bed.add(planks.createMesh(null), this.load);
        this.load.name = 'Cart load';
        const art = fitDrawing(item);
        if (art) {
            const blocks = new LandscapeBlocks();
            const step = .95 / Math.max(art.width, art.height);
            this.width = art.width * step;
            this.height = art.height * step;
            stampDrawing(blocks, art, { step, depth: .28, z: 0, facing: 1 });
            this.load.add(blocks.createMesh(null));
        }
        for (const { tire, spring } of this.wheels) {
            this.pivot.add(tire, spring);
        }
    }
    pose(cart: CartPose, reduced: boolean) {
        this.pivot.position.z = cart.arm;
        this.hitch.position.y = cart.hitchHeight;
        this.pivot.rotation.y = cart.yaw;
        const height = Math.max(cart.left, cart.right) + .82;
        this.bed.position.set(0, height, axleDistance);
        this.bed.rotation.z = cart.roll;
        const rise = height - .08 - this.hitch.position.y;
        this.hitch.rotation.x = -Math.atan2(rise, axleDistance);
        this.hitch.scale.z = Math.hypot(rise, axleDistance);
        this.load.rotation.z = cart.tilt * Math.PI / 2;
        this.load.position.y = (cart.tipped ? this.width : this.height) / 2;
        for (const { tire, spring } of this.wheels) {
            const ground = tire.position.x < 0 ? cart.left : cart.right;
            tire.position.y = spring.position.y = ground + .25;
            tire.rotation.x = reduced ? 0 : cart.rotation;
            spring.scale.y = height + tire.position.x * Math.tan(cart.roll) - spring.position.y - .08;
        }
    }
}
