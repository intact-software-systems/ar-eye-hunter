import * as THREE from 'three';

export function disposeTree(root: THREE.Object3D, atlas?: THREE.Texture | null) {
    const textures = new Set<THREE.Texture>();
    if (atlas) {
        textures.add(atlas);
    }
    root.traverse((node) => disposePart(node, textures));
    for (const texture of textures) {
        texture.dispose();
    }
}

function disposePart(node: THREE.Object3D, textures: Set<THREE.Texture>) {
    if (node instanceof THREE.InstancedMesh) {
        node.dispose();
    }
    if (node instanceof THREE.Mesh || node instanceof THREE.Line) {
        node.geometry.dispose();
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
            if (material.map) {
                textures.add(material.map);
            }
            material.dispose();
        }
    }
}
