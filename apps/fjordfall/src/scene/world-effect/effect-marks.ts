import * as THREE from 'three';

// Shared scenery capacity fits the longest rainbow with 14 samples × 2 sides × 6 colours.
export class EffectMarks extends THREE.InstancedMesh<THREE.SphereGeometry, THREE.MeshBasicMaterial> {
    private readonly stamp = new THREE.Object3D();
    private readonly color = new THREE.Color();
    readonly tilt = this.stamp.rotation;

    constructor(capacity = 168) {
        super(new THREE.SphereGeometry(1, 8, 5), new THREE.MeshBasicMaterial(), capacity);
        this.frustumCulled = false;
        this.raycast = () => {};
    }

    dot(color: number, point: readonly [number, number, number], size: readonly [number, number, number]) {
        this.stamp.position.set(...point);
        this.stamp.scale.set(...size);
        this.stamp.updateMatrix();
        this.setColorAt(this.count, this.color.setHex(color));
        this.setMatrixAt(this.count++, this.stamp.matrix);
        this.tilt.set(0, 0, 0);
    }

    finish() {
        this.instanceMatrix.needsUpdate = true;
        if (this.instanceColor) {
            this.instanceColor.needsUpdate = true;
        }
    }
}
