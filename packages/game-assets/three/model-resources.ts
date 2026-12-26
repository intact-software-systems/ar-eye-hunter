import * as THREE from 'three';

export function separateLinearMaps(root: THREE.Group) {
    // A deduplicated image can be used both as an sRGB colour and as linear packed channels.
    const linearMaps = new Map<THREE.Texture, THREE.Texture>();
    root.traverse((node) => {
        if (!(node instanceof THREE.Mesh)) {
            return;
        }
        for (const material of [node.material].flat()) {
            if (!(material instanceof THREE.MeshStandardMaterial)) {
                continue;
            }
            for (const slot of ['aoMap', 'normalMap', 'metalnessMap', 'roughnessMap'] as const) {
                const map = material[slot];
                if (map?.colorSpace === THREE.SRGBColorSpace) {
                    const linear = linearMaps.get(map) ?? map.clone();
                    linear.colorSpace = THREE.NoColorSpace;
                    linearMaps.set(map, linear);
                    material[slot] = linear;
                }
            }
        }
    });
}

export function disposeSource(root: THREE.Group) {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const images = new Set<ImageBitmap>();
    root.traverse((node) => {
        if (node instanceof THREE.SkinnedMesh) {
            node.skeleton.dispose();
        }
        if (node instanceof THREE.Mesh) {
            geometries.add(node.geometry);
            for (const material of [node.material].flat()) {
                materials.add(material);
            }
        }
    });
    for (const geometry of geometries) {
        geometry.dispose();
    }
    for (const material of materials) {
        for (const value of Object.values(material)) {
            if (value instanceof THREE.Texture) {
                textures.add(value);
            }
        }
        material.dispose();
    }
    for (const texture of textures) {
        if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) {
            images.add(texture.image);
        }
        texture.dispose();
    }
    for (const image of images) {
        image.close();
    }
}
