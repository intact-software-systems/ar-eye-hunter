import * as THREE from 'three';

import type { ClayBody, Point3 } from '../clay.ts';

interface LimbJoin {
    readonly root: Point3;
    readonly radius: number;
}

export function blendJoin(geometry: THREE.BufferGeometry, shell: ClayBody, { root, radius }: LimbJoin): void {
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const outward = computeRootNormal(shell, root);
    const offset = new THREE.Vector3();
    const normal = new THREE.Vector3();

    // softLimb emits rings from root to tip. Fade by progress too, so a curl back into the join keeps its own light.
    for (let i = 0; i < positions.count / 2; i++) {
        offset.fromBufferAttribute(positions, i).sub(root);
        const distance = offset.length();
        if (distance >= 2.5 * radius) {
            continue;
        }

        const local = 1 - THREE.MathUtils.smoothstep(distance, radius * 1.3, radius * 2.5);
        const base = 1 - THREE.MathUtils.smoothstep(i / positions.count, .2, .5);
        normal.fromBufferAttribute(normals, i).lerp(outward, .8 * local * base);
        if (normal.lengthSq() < 1e-10) {
            normal.copy(outward);
        }
        normal.normalize();
        normals.setXYZ(i, normal.x, normal.y, normal.z);
    }
    normals.needsUpdate = true;
}

function computeRootNormal(shell: ClayBody, root: Point3): THREE.Vector3 {
    const positions = shell.geometry.getAttribute('position');
    const vertex = new THREE.Vector3();
    let nearest = 0;
    let closest = Infinity;
    for (let i = 0; i < positions.count; i++) {
        const distance = vertex.fromBufferAttribute(positions, i).distanceToSquared(root);
        if (distance < closest) {
            closest = distance;
            nearest = i;
        }
    }
    return vertex.fromBufferAttribute(shell.geometry.getAttribute('normal'), nearest);
}
