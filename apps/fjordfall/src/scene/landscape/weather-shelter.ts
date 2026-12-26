import * as THREE from 'three';

import { computeVolume } from '../../drawing/extrusion.ts';
import { occupiedBounds, type OccupiedBounds } from '../../play/physics/occupied-bounds.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';

function box(target: THREE.Box3, b: OccupiedBounds) {
    target.min.set(b.x - b.width / 2, b.y - b.height / 2, b.z - b.depth / 2);
    target.max.set(b.x + b.width / 2, b.y + b.height / 2, b.z + b.depth / 2);
    return target;
}

function hits(ray: THREE.Ray, bounds: OccupiedBounds, scratch: THREE.Box3): boolean {
    if (!ray.intersectsBox(box(scratch, bounds))) {
        return false;
    }
    for (const child of bounds.children) {
        if (hits(ray, child, scratch)) {
            return true;
        }
    }
    return !bounds.children.length;
}

interface Roof {
    readonly owner: CreationMesh;
    readonly bounds: OccupiedBounds;
    readonly pivot: THREE.Vector3;
    readonly inverse: THREE.Matrix4;
    readonly world: THREE.Box3;
}

// Partition each rendered part once. Only exposed blocks can be the first hit from above.
function roofsFor(entry: CreationMesh) {
    const volume = computeVolume(entry.item.sketch);
    return entry.pieces.map(({ surface, pivot }) => {
        const cells = new Uint8Array(volume.cells.length);
        let count = 0;
        for (const face of surface.faces) {
            const block = Math.floor(face / 6);
            if (!cells[block]) {
                cells[block] = 1;
                count++;
            }
        }
        return {
            owner: entry,
            pivot,
            bounds: occupiedBounds({ ...volume, cells, count }),
            inverse: new THREE.Matrix4(),
            world: new THREE.Box3()
        };
    });
}

function outside(world: THREE.Box3, center: THREE.Vector3, radius: number) {
    return world.min.x > center.x + radius || world.max.x < center.x - radius || world.min.z > center.z + radius ||
        world.max.z < center.z - radius;
}
export class WeatherShelter {
    readonly homes = new Set<THREE.Box3>();
    private readonly cache = new WeakMap<CreationMesh, Roof[]>();
    private readonly nearby: Roof[] = [];
    private readonly ray = new THREE.Ray();
    private readonly scratch = new THREE.Box3();

    update(objects: Iterable<CreationMesh>, center: THREE.Vector3, radius: number) {
        this.nearby.length = 0;
        for (const entry of objects) {
            if (!entry.item.solid || !entry.root.visible) {
                continue;
            }
            let roofs = this.cache.get(entry);
            if (!roofs) {
                if (outside(this.scratch.setFromObject(entry.root), center, radius)) {
                    continue;
                }
                roofs = roofsFor(entry);
                this.cache.set(entry, roofs);
            }
            entry.root.updateMatrixWorld(true);
            for (const [i, roof] of roofs.entries()) {
                const { surface, pivot } = entry.pieces[i];
                const matrix = surface.mesh.matrixWorld;
                // Piece geometry is centred on its animated pivot. The bounds use sketch coordinates.
                const world = box(roof.world, roof.bounds);
                world.min.sub(pivot);
                world.max.sub(pivot);
                world.applyMatrix4(matrix);
                if (outside(world, center, radius)) {
                    continue;
                }
                roof.inverse.copy(matrix).invert();
                this.nearby.push(roof);
            }
        }
    }

    covers({ x, y, z }: THREE.Vector3Like, exclude?: CreationMesh) {
        for (const home of this.homes) {
            if (y <= home.max.y && x >= home.min.x && x <= home.max.x && z >= home.min.z && z <= home.max.z) {
                return true;
            }
        }
        for (const { world, inverse, bounds, pivot, owner } of this.nearby) {
            if (owner === exclude) {
                continue;
            }
            if (y > world.max.y || x < world.min.x || x > world.max.x || z < world.min.z || z > world.max.z) {
                continue;
            }
            this.ray.origin.set(x, y, z);
            this.ray.direction.set(0, 1, 0);
            this.ray.applyMatrix4(inverse);
            this.ray.origin.add(pivot);
            if (hits(this.ray, bounds, this.scratch)) {
                return true;
            }
        }
        return false;
    }
}
