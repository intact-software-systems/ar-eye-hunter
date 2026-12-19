import * as THREE from 'three';

import type { SoloFrame } from '../../play/solo-play.ts';

class CraneArm {
    readonly root = new THREE.Group();
    private readonly geometry = new THREE.BoxGeometry();
    private readonly metal = new THREE.MeshLambertMaterial({ color: 0x233851 });
    private readonly paint = new THREE.MeshLambertMaterial({ color: 0xffb522 });
    private readonly mast = new THREE.Mesh(this.geometry, this.metal);
    private readonly boom = new THREE.Mesh(this.geometry, this.paint);
    private readonly cable = new THREE.Mesh(this.geometry, this.metal);
    private readonly clamp = new THREE.Mesh(this.geometry, this.paint);

    constructor(hoist: NonNullable<SoloFrame['poses'][number]['hoist']>, scale: number) {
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
        const cableTop = top < 0 && Math.hypot(x - anchorX, z - anchorZ) <= .1 ? mount : high;
        this.boom.visible = this.mast.visible = top >= 0 || Math.hypot(x - anchorX, z - anchorZ) > .1;
        this.cable.position.set(x, (top + cableTop) / 2, z);
        this.cable.scale.set(.05, cableTop - top, .05);
        this.clamp.position.set(x, top + .06, z);
        this.clamp.rotation.y = hoist.yaw;
        this.clamp.scale.set(.4, .14, .24);
        for (const side of [-1, 1]) {
            const jaw = new THREE.Mesh(this.geometry, this.metal);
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

export class CraneMount {
    private crane?: CraneArm;
    private hoist?: SoloFrame['poses'][number]['hoist'];
    update(root: THREE.Group, hoist?: SoloFrame['poses'][number]['hoist']) {
        if (this.hoist === hoist) {
            return;
        }
        this.hoist = hoist;
        this.crane?.dispose();
        this.crane = hoist ? new CraneArm(hoist, root.scale.x) : undefined;
        if (this.crane) {
            root.add(this.crane.root);
        }
    }
}
