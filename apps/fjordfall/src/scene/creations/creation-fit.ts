import * as THREE from 'three';

interface CreationFit {
    readonly bounds: THREE.Box3;
    readonly span: number;
    readonly base: THREE.Vector3;
}

const fits = new WeakMap<THREE.Group, CreationFit>();

export function creationFit(root: THREE.Group) {
    const cached = fits.get(root);
    if (cached) {
        return cached;
    }
    // Include mounted parts without baking the current world yaw or play scale into the fit.
    root.updateWorldMatrix(true, true);
    const inverse = root.matrixWorld.clone().invert();
    const local = new THREE.Matrix4();
    const bounds = new THREE.Box3();
    const part = new THREE.Box3();
    root.traverseVisible((node) => {
        if (node instanceof THREE.Mesh) {
            const source = node instanceof THREE.InstancedMesh ? node : node.geometry;
            if (!source.boundingBox) {
                source.computeBoundingBox();
            }
            local.multiplyMatrices(inverse, node.matrixWorld);
            bounds.union(part.copy(source.boundingBox).applyMatrix4(local));
        }
    });
    const size = bounds.getSize(new THREE.Vector3());
    const fit = {
        bounds,
        span: Math.max(.001, size.x, size.y, size.z),
        base: bounds.getCenter(new THREE.Vector3()).setY(bounds.isEmpty() ? 0 : bounds.min.y)
    };
    fits.set(root, fit);
    return fit;
}
