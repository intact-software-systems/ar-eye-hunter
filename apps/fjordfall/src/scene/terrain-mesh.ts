import * as THREE from 'three';

import type { Terrain } from '../terrain/landscapes.ts';
import { chunkKey } from '../terrain/voxel-world.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import { buildChunk } from './build-chunk.ts';
import type { Daylight } from './landscape/daylight.ts';
import { UnderwaterLight, type WaterView } from './landscape/underwater-light.ts';
import { createLakeIce, WaterSurface } from './landscape/water-surface.ts';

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
    private readonly ice = createLakeIce();
    private ripples?: WaterSurface;
    private readonly underwater = new UnderwaterLight(this.material);
    private surface: THREE.Material = this.water;
    lightWater(daylight: Daylight, view: WaterView) {
        this.underwater.apply(daylight, view);
        let surface: THREE.Material = this.water;
        if (view.depth > 0) {
            surface = this.underwater.underside;
        }
        else if (this.current?.season === 'Winter' && this.current.iceWalking) {
            surface = this.ice;
        }
        else if (view.level > 0) {
            this.ripples ??= new WaterSurface(daylight, this.water);
            this.ripples.illuminate(daylight, view.level, this.current?.landscape === 'Grasslands');
            surface = this.ripples;
        }
        if (this.surface === surface) {
            return;
        }
        this.surface = surface;
        for (const { mesh } of this.resident.values()) {
            for (const child of mesh.children) {
                if (child instanceof THREE.Mesh) {
                    child.material = surface;
                    // The terrain keeps the current shadow setting while the underside shader is active.
                    child.receiveShadow = mesh.receiveShadow;
                }
            }
        }
    }
    private readonly resident = new Map<string, { origin: GroundPoint; mesh: THREE.Mesh; }>();
    private loaded?: ReadonlyMap<string, GroundPoint>;
    get origins(): ReadonlyMap<string, GroundPoint> {
        this.loaded ??= new Map([...this.resident].map(([key, chunk]) => [key, chunk.origin]));
        return this.loaded;
    }
    private queue: GroundPoint[] = [];
    private center = '';
    update(world: Terrain, point: GroundPoint & { readonly yaw?: number; }, radius: number) {
        const here = chunkKey(point.x, point.z);
        const center = here + ',' + radius + (point.yaw === undefined ? ',build' : ',play');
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
        // Load the player's footing first, then favour what is ahead over terrain behind the camera.
        const focus = point.yaw === undefined ? point : {
            x: point.x - 14 * Math.sin(point.yaw),
            z: point.z - 14 * Math.cos(point.yaw)
        };
        const distance = (p: GroundPoint) =>
            chunkKey(p.x, p.z) === here ? -1 : Math.hypot(p.x + 8 - focus.x, p.z + 8 - focus.z);
        this.queue.sort((a, b) => distance(a) - distance(b));
        this.clearChunks(keep);
    }
    buildNext() {
        const point = this.queue.shift();
        if (!point || !this.current) {
            return false;
        }
        const { land, water } = buildChunk(this.current, point);
        const mesh = new THREE.Mesh(land, this.material);
        if (water) {
            mesh.add(new THREE.Mesh(water, this.surface));
        }
        this.loaded = undefined;
        this.resident.set(chunkKey(point.x, point.z), { origin: point, mesh });
        this.add(mesh);
        return true;
    }
    private clearChunks(keep = new Set<string>()) {
        for (const [id, { mesh }] of this.resident) {
            if (!keep.has(id)) {
                mesh.traverse((node) => {
                    if (node instanceof THREE.Mesh) {
                        node.geometry.dispose();
                    }
                });
                this.remove(mesh);
                this.loaded = undefined;
                this.resident.delete(id);
            }
        }
    }
    dispose() {
        this.clearChunks();
        this.queue = [];
        this.material.dispose();
        this.water.dispose();
        this.ice.dispose();
        this.ripples?.dispose();
        this.underwater.underside.dispose();
        this.removeFromParent();
    }
}
