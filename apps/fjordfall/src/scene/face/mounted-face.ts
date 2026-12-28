import * as THREE from 'three';

import {
    BLOCK_SIZE,
    computeSize,
    type Volume
} from '../../drawing/extrusion.ts';
import type { FaceDesign } from '../../world/fjord-world.ts';
import { SurfaceFrame } from '../surface-frame.ts';
import type { VoxelMesh } from '../voxel-mesh.ts';
import { FaceExpression } from './face-expression.ts';

export namespace MountedFace {
    export interface Mount {
        readonly owner: VoxelMesh['mesh'];
        readonly corner: number;
        readonly design: FaceDesign;
        readonly forward: number;
        readonly volume: Volume;
    }
}

export class MountedFace extends FaceExpression {
    private readonly frame = new SurfaceFrame();
    private readonly basis = new THREE.Matrix4();
    private readonly mount: MountedFace.Mount;
    constructor(mount: MountedFace.Mount) {
        super(mount.design, computeEyeSpan(mount.design, mount.volume));
        this.mount = mount;
        mount.owner.add(this.root);
        this.pose();
    }
    pose() {
        const { owner, corner, design, forward } = this.mount;
        this.frame.sample(owner, corner);
        const { center, right, up, normal } = this.frame;
        this.root.position.copy(center);
        this.root.quaternion.setFromRotationMatrix(this.basis.makeBasis(right, up, normal));
        const side = design.face % 6;
        if (side === 2 || side === 3) {
            this.root.rotateZ((side === 2 ? 1 : -1) * (forward + 2) * Math.PI / 2);
        }
    }
}
function computeEyeSpan(design: FaceDesign, volume: Volume) {
    const { width, height, depth } = computeSize(volume);
    const side = design.face % 6;
    const span = Math.max(side < 2 ? depth : width, side === 2 || side === 3 ? depth : height);
    return Math.max(.9 * BLOCK_SIZE, span * (design.style === 'Pair' ? .32 : .2));
}
