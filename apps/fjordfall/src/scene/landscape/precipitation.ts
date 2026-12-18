import * as THREE from 'three';

import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';
import { WeatherShelter } from './weather-shelter.ts';
import { WeatherSurfaces, type SurfaceView } from './weather-surfaces/weather-surfaces.ts';

const radii = [8, 9, 10, 11];
const diameter = 2 * Math.max(...radii) + 1;
const layers = 5;
interface View extends SurfaceView {
    readonly seconds: number;
    readonly explorer?: THREE.Vector3;
}

// Each world column keeps its own phase as the player crosses cell boundaries.
function fraction(n: number) {
    const value = Math.sin(n) * 43758.5453;
    return value - Math.floor(value);
}

export class Precipitation {
    readonly shelter = new WeatherShelter();
    private readonly surfaces = new WeatherSurfaces(this.shelter);
    private readonly base = new THREE.Vector3();
    private readonly transform = new THREE.Matrix4();
    private mesh?: THREE.InstancedMesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>;
    private terrain?: Terrain;
    private readonly columns = new Array<{ x: number; z: number; floor: number; phase: number; }>(diameter * diameter);

    private readonly scene: THREE.Scene;
    constructor(scene: THREE.Scene) {
        this.scene = scene;
        scene.add(this.surfaces);
    }

    private column(terrain: Terrain, x: number, z: number) {
        const index = ((x % diameter + diameter) % diameter) * diameter + (z % diameter + diameter) % diameter;
        const cached = this.columns[index];
        if (cached?.x === x && cached.z === z) {
            return cached;
        }
        const phase = fraction(x * 12.9898 + z * 78.233 + terrain.seed);
        const column = { x, z, phase, floor: groundLevel(terrain, { x, z }) };
        this.columns[index] = column;
        return column;
    }

    draw(terrain: Terrain | undefined, view: View, objects: Iterable<CreationMesh>) {
        if (this.terrain !== terrain) {
            this.columns.length = 0;
            this.terrain = terrain;
        }
        const needsShelter = terrain && (view.weather !== 'Clear' || this.surfaces.puddles.visible);
        if (needsShelter) {
            this.shelter.update(objects, view.center, Math.max(view.level ? 12 : 8, radii[view.level] + 1));
        }
        else {
            // A single column suffices for the visible explorer's scarf on a clear day.
            this.shelter.update(terrain && view.explorer ? objects : [], view.explorer ?? view.center, 0);
        }
        this.surfaces.draw(terrain, view);
        if (!terrain || view.weather === 'Clear') {
            if (this.mesh) {
                this.mesh.visible = false;
            }
            return;
        }
        this.drawParticles(terrain, view);
    }
    private drawParticles(terrain: Terrain, { center, seconds, level, weather }: View) {
        if (!this.mesh) {
            this.mesh = new THREE.InstancedMesh(
                new THREE.BoxGeometry(),
                new THREE.MeshBasicMaterial({
                    transparent: true,
                    depthWrite: false
                }),
                diameter * diameter * layers
            );
            this.mesh.name = 'Precipitation';
            this.mesh.frustumCulled = false;
            this.scene.add(this.mesh);
        }
        const mesh = this.mesh;
        const snow = weather === 'Snow';
        mesh.material.color.setHex(snow ? 0xf4fbff : 0xbce9ff);
        mesh.material.opacity = snow ? .88 : .58;
        mesh.count = 0;
        const radius = radii[level];

        const width = snow ? .052 : .018;
        const height = snow ? width : .34;
        const fall = seconds * (snow ? 1.3 : 11);
        const cx = Math.floor(center.x), cz = Math.floor(center.z);
        for (let x = cx - radius; x <= cx + radius; x++) {
            for (let z = cz - radius; z <= cz + radius; z++) {
                const { phase, floor } = this.column(terrain, x, z);
                for (let layer = 0; layer < layers; layer++) {
                    const seed = phase * 91 + layer * 2.4;
                    const px = x + .5 + .28 * Math.sin(seed) + (snow ? .18 * Math.sin(seconds + seed) : 0);
                    const pz = z + .5 + .38 * Math.cos(seed * 3);
                    const offset = phase * 15 + layer * (15 / layers) - fall - center.y;
                    const py = center.y - 7.5 + offset - 15 * Math.floor(offset / 15);
                    if (
                        py < floor + height / 2 || this.shelter.covers(this.base.set(px, py - height / 2, pz)) ||
                        (px - center.x) ** 2 + (py - center.y) ** 2 + (pz - center.z) ** 2 < 1
                    ) {
                        continue;
                    }
                    this.transform.makeScale(width, height, width).setPosition(px, py, pz);
                    mesh.setMatrixAt(mesh.count++, this.transform);
                }
            }
        }
        mesh.visible = mesh.count > 0;
        mesh.instanceMatrix.needsUpdate = true;
    }
}
