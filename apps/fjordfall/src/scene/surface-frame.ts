import * as THREE from 'three';

import type { VoxelMesh } from './voxel-mesh.ts';

export class SurfaceFrame {
    readonly center = new THREE.Vector3();
    readonly right = new THREE.Vector3();
    readonly up = new THREE.Vector3();
    readonly normal = new THREE.Vector3();
    private readonly opposite = new THREE.Vector3();

    sample(owner: VoxelMesh['mesh'], corner: number) {
        // Both triangles bend on the GPU. Their shared diagonal stays on the visible surface.
        owner.getVertexPosition(corner, this.center);
        owner.getVertexPosition(corner + 1, this.right);
        owner.getVertexPosition(corner + 2, this.opposite);
        this.right.sub(this.center).normalize();
        this.up.subVectors(this.opposite, this.center);
        this.normal.crossVectors(this.right, this.up).normalize();
        this.up.crossVectors(this.normal, this.right);
        this.center.lerp(this.opposite, .5);
    }
}
