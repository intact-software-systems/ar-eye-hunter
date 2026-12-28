import * as THREE from 'three';

function* visibleSurfaces(ray: THREE.Raycaster, scene: THREE.Scene) {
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
        if (!material.visible || (material.transparent && !material.depthWrite)) {
            continue;
        }
        yield mesh;
    }
}

export function hitsVisibleActor(ray: THREE.Raycaster, scene: THREE.Scene, actor: THREE.Object3D) {
    const first = visibleSurfaces(ray, scene).next().value;
    return !!first && !!actor.getObjectById(first.id);
}

export function visibleCreations(ray: THREE.Raycaster, scene: THREE.Scene, roots: ReadonlyMap<THREE.Object3D, string>) {
    const ids = new Set<string>();
    for (const mesh of visibleSurfaces(ray, scene)) {
        let owner: THREE.Object3D | null = mesh;
        while (owner && !roots.has(owner)) {
            owner = owner.parent;
        }
        if (!owner) {
            break;
        }
        ids.add(roots.get(owner)!);
    }
    return [...ids];
}
