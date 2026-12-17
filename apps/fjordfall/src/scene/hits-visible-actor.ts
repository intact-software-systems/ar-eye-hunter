import * as THREE from 'three';

export function hitsVisibleActor(ray: THREE.Raycaster, scene: THREE.Scene, actor: THREE.Object3D) {
    if (!actor.visible) {
        return false;
    }
    const surfaces: THREE.Mesh[] = [];
    scene.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) {
            surfaces.push(node);
        }
    });
    for (const hit of ray.intersectObjects(surfaces, false)) {
        const mesh = hit.object;
        if (!(mesh instanceof THREE.Mesh)) {
            continue;
        }
        const material: THREE.Material = Array.isArray(mesh.material)
            ? mesh.material[hit.face?.materialIndex ?? 0]
            : mesh.material;
        // Translucent water and non-depth-writing effects leave the actor visible.
        if (!material.visible || (material.transparent && !material.depthWrite && material.opacity < 1)) {
            continue;
        }
        return !!actor.getObjectById(mesh.id);
    }
    return false;
}
