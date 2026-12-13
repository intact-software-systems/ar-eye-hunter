import * as THREE from 'three';
import type { Terrain } from '../terrain/landscapes.ts';
import { chunkKey } from '../terrain/voxel-world.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import { buildChunk } from './build-chunk.ts';

export class TerrainMesh extends THREE.Group {
    private current?: Terrain;
    private readonly material = new THREE.MeshLambertMaterial({ vertexColors: true });
    private readonly water = new THREE.MeshLambertMaterial({
        vertexColors: true,
        transparent: true,
        // Most of the tint now belongs to the submerged terrain. Keep painted swimmers readable.
        opacity: .15,
        depthWrite: false
    });
    private readonly resident = new Map<string, THREE.Mesh>();
    private queue: GroundPoint[] = [];
    private center = '';
    update(world: Terrain, point: GroundPoint, radius: number) {
        const center = chunkKey(point.x, point.z) + ',' + radius;
        if (world === this.current && center === this.center) {
            return;
        }
        if (world !== this.current) {
            this.clearChunks();
        }
        this.current = world;
        this.center = center;
        const keep = new Set<string>();
        this.queue = [];
        for (let i = -radius; i <= radius; i++) {
            for (let j = -radius; j <= radius; j++) {
                const x = (Math.floor(point.x / 16) + i) * 16, z = (Math.floor(point.z / 16) + j) * 16;
                if (
                    x >= world.size / 2 || z >= world.size / 2 || x + 16 <= -world.size / 2 || z + 16 <= -world.size / 2
                ) {
                    continue;
                }
                const key = chunkKey(x, z);
                keep.add(key);
                if (!this.resident.has(key)) {
                    this.queue.push({ x, z });
                }
            }
        }
        const distance = (p: GroundPoint) => Math.hypot(p.x + 8 - point.x, p.z + 8 - point.z);
        this.queue.sort((a, b) => distance(a) - distance(b));
        this.clearChunks(keep);
    }
    buildNext() {
        const point = this.queue.shift();
        if (!point || !this.current) {
            return false;
        }
        const mesh = new THREE.Mesh(buildChunk(this.current, point), [this.material, this.water]);
        this.resident.set(chunkKey(point.x, point.z), mesh);
        this.add(mesh);
        return true;
    }
    private clearChunks(keep = new Set<string>()) {
        for (const [id, mesh] of this.resident) {
            if (!keep.has(id)) {
                mesh.geometry.dispose();
                this.remove(mesh);
                this.resident.delete(id);
            }
        }
    }
    dispose() {
        this.clearChunks();
        this.queue = [];
        this.material.dispose();
        this.water.dispose();
        this.removeFromParent();
    }
}
