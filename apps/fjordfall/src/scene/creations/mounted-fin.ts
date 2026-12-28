import * as THREE from 'three';

import type { RigidInstance, ThreeRigidModels } from '../../../../../packages/game-assets/three/three-rigid-models.ts';

import type { SwimDesign } from '../../world/fjord-world.ts';
import { SurfaceFrame } from '../surface-frame.ts';
import type { VoxelMesh } from '../voxel-mesh.ts';
import { isStripedFin, stripedFin } from './striped-fin.ts';

export namespace MountedFin {
    export interface Mount {
        readonly owner: VoxelMesh['mesh'];
        readonly corner: number;
        readonly fin: NonNullable<SwimDesign['fin']>;
        readonly length: number;
    }
}
export class MountedFin {
    private readonly mount: MountedFin.Mount;
    private readonly hinge = new THREE.Group();
    private readonly placeholder;
    private readonly lifetime = new AbortController();
    private model?: RigidInstance;
    private phase = 0;
    private readonly frame = new SurfaceFrame();
    private readonly basis = new THREE.Matrix4();

    constructor(mount: MountedFin.Mount) {
        this.mount = mount;
        this.placeholder = new THREE.Mesh(
            new THREE.OctahedronGeometry(.5).scale(.8, 1, .3).translate(0, .5, 0),
            new THREE.MeshBasicMaterial({ color: mount.fin.tint })
        );
        this.hinge.scale.setScalar(mount.length);
        this.hinge.add(this.placeholder);
        mount.owner.add(this.hinge);
        this.pose(0);
    }

    async load(models: ThreeRigidModels, redraw: () => void) {
        const { fin } = this.mount;
        if (!isStripedFin(fin)) {
            return;
        }
        // The painted fork has one eligible level across all quality settings.
        const { signal } = this.lifetime;
        const { right: model } = await models.read(stripedFin.asset, 0, signal);
        if (signal.aborted || !model) {
            return;
        }
        if (!model.pose('Flick', this.phase, fin.tint)) {
            model.dispose();
            return;
        }
        this.model = model;
        this.placeholder.visible = false;
        this.hinge.add(model.root);
        redraw();
    }

    pose(swimTicks: number, turn = 0, depth = 0) {
        const { owner, corner, fin } = this.mount;
        this.frame.sample(owner, corner);
        const { center, up, normal, right } = this.frame;
        this.hinge.position.copy(center);
        this.hinge.quaternion.setFromRotationMatrix(this.basis.makeBasis(up, normal, right));
        this.hinge.rotateX(THREE.MathUtils.degToRad(turn * .6));
        this.hinge.rotateZ(-Math.min(.22, depth * .15));
        if (fin.flip) {
            this.hinge.rotateY(Math.PI / 2);
        }
        this.phase = (swimTicks % 60) / 60;
        this.model?.pose('Flick', this.phase, fin.tint);
    }

    dispose() {
        if (this.lifetime.signal.aborted) {
            return;
        }
        this.lifetime.abort();
        this.hinge.removeFromParent();
        this.placeholder.geometry.dispose();
        this.placeholder.material.dispose();
    }
}
