import * as THREE from 'three';

import type { RigidInstance, ThreeRigidModels } from '../../../../packages/game-assets/three/three-rigid-models.ts';

import type { SwimDesign } from '../world/fjord-world.ts';
import { stripedFin } from './striped-fin.ts';
import type { VoxelMesh } from './voxel-mesh.ts';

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
    private readonly origin = new THREE.Vector3();
    private readonly across = new THREE.Vector3();
    private readonly opposite = new THREE.Vector3();
    private readonly normal = new THREE.Vector3();
    private readonly width = new THREE.Vector3();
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
        if (fin.asset !== stripedFin.asset || fin.revision !== stripedFin.revision) {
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

    pose(swimTicks: number) {
        const { owner, corner, fin } = this.mount;
        // The GPU bends both triangles. Use their shared diagonal for the hinge and the deformed edges for its axes.
        owner.getVertexPosition(corner, this.origin);
        owner.getVertexPosition(corner + 1, this.across);
        owner.getVertexPosition(corner + 2, this.opposite);
        this.hinge.position.lerpVectors(this.origin, this.opposite, .5);
        this.across.sub(this.origin);
        this.width.subVectors(this.opposite, this.origin);
        this.normal.crossVectors(this.across, this.width).normalize();
        this.width.crossVectors(this.normal, this.across).normalize();
        this.across.crossVectors(this.width, this.normal);
        this.hinge.quaternion.setFromRotationMatrix(this.basis.makeBasis(this.width, this.normal, this.across));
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
