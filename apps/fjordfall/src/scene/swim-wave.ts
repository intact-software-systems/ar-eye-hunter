import * as THREE from 'three';
import type { VoxelMesh } from './voxel-mesh.ts';

// Two relative shapes encode sin(phase - lag). Only their weights change per frame.
// Use whole-model coordinates before translating each part around its own pivot.
export function addSwimWave(surface: VoxelMesh, width: number) {
    const mesh = surface.mesh;
    const geometry = mesh.geometry;
    const vertices = geometry.getAttribute('position');
    const sine = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
    const cosine = new THREE.BufferAttribute(new Float32Array(vertices.count * 3), 3);
    for (let i = 0; i < vertices.count; i++) {
        const along = vertices.getX(i) / width + .5;
        const lag = along * Math.PI * 1.6;
        const amplitude = width * (.006 + .08 * along * along);
        sine.setZ(i, amplitude * Math.cos(lag));
        cosine.setZ(i, -amplitude * Math.sin(lag));
    }
    geometry.morphTargetsRelative = true;
    geometry.morphAttributes.position = [sine, cosine];
    mesh.updateMorphTargets();
}

export function swimWave(surface: VoxelMesh, phase: number, reduced: boolean) {
    const weights = surface.mesh.morphTargetInfluences;
    if (!weights) {
        return;
    }
    weights[0] = reduced ? 0 : Math.sin(phase);
    weights[1] = reduced ? 0 : Math.cos(phase);
}
