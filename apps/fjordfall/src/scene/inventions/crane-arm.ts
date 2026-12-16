import { BoxGeometry, Group, Mesh, MeshLambertMaterial } from 'three';

import type { Hoist } from '../../play/physics/mobile-crane.ts';

export class CraneArm {
    readonly root = new Group();
    private readonly geometry = new BoxGeometry();
    private readonly metal = new MeshLambertMaterial({ color: 0x233851 });
    private readonly paint = new MeshLambertMaterial({ color: 0xffb522 });
    private readonly mast = new Mesh(this.geometry, this.metal);
    private readonly boom = new Mesh(this.geometry, this.paint);
    private readonly cable = new Mesh(this.geometry, this.metal);
    private readonly clamp = new Mesh(this.geometry, this.paint);

    constructor(hoist: Hoist, scale: number) {
        const { x, z, top, mount, anchorX, anchorZ } = hoist;
        const high = Math.max(mount, top) + .55;
        this.root.name = 'Crane arm';
        this.root.scale.setScalar(1 / scale);
        this.root.add(this.mast, this.boom, this.cable, this.clamp);
        this.mast.position.set(anchorX, (mount + high) / 2 - .1, anchorZ);
        this.mast.scale.set(.15, high - mount + .2, .15);
        this.boom.position.set((x + anchorX) / 2, high, (z + anchorZ) / 2);
        this.boom.rotation.y = Math.atan2(x - anchorX, z - anchorZ);
        this.boom.scale.set(.18, .16, Math.hypot(x - anchorX, z - anchorZ) + .25);
        this.cable.position.set(x, (top + high) / 2, z);
        this.cable.scale.set(.05, high - top, .05);
        this.clamp.position.set(x, top + .06, z);
        this.clamp.rotation.y = hoist.yaw;
        this.clamp.scale.set(.4, .14, .24);
        for (const side of [-1, 1]) {
            const jaw = new Mesh(this.geometry, this.metal);
            jaw.position.set(side * .46, -.55, 0);
            jaw.scale.set(.25, 1.35, .8);
            this.clamp.add(jaw);
        }
    }
    dispose() {
        this.root.removeFromParent();
        this.geometry.dispose();
        this.paint.dispose();
        this.metal.dispose();
    }
}
