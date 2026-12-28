import * as THREE from 'three';

import type { PlayFrame } from '../../../play/solo-play.ts';
import type { Terrain } from '../../../terrain/landscapes.ts';
import { terrainCell } from '../../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../../world/fjord-world.ts';

export interface Mark extends GroundPoint {
    readonly y: number;
    readonly tick: number;
}

export interface Wake extends Mark {
    readonly dx: number;
    readonly dz: number;
}

export const lifetime = 48;
const capacity = 256;

export class WaterParticles {
    private readonly scene: THREE.Scene;
    private readonly scale = new THREE.Vector3();
    private readonly transform = new THREE.Matrix4();
    private mesh?: THREE.InstancedMesh;
    private tick = 0;

    constructor(scene: THREE.Scene) {
        this.scene = scene;
    }
    get full() {
        return this.mesh?.count === capacity;
    }
    startFrame(tick: number) {
        this.tick = tick;
        if (this.mesh) {
            this.mesh.visible = false;
            this.mesh.count = 0;
        }
    }
    finishFrame() {
        if (this.mesh && this.mesh.count) {
            this.mesh.visible = true;
            this.mesh.instanceMatrix.needsUpdate = true;
        }
    }
    ring(terrain: Terrain, origin: Mark) {
        const age = (this.tick - origin.tick) / lifetime;
        const radius = .28 + age * 1.45;
        for (let i = 0; i < 24; i++) {
            const angle = i * Math.PI / 12;
            const x = origin.x + Math.cos(angle) * radius;
            const z = origin.z + Math.sin(angle) * radius;
            if (!exposed(terrain, { x, z }, origin.y)) {
                continue;
            }
            const size = .09 * (1 - age);
            this.transform.makeRotationY(-angle).scale(this.scale.set(size, .016, size * 3)).setPosition(
                x,
                origin.y + .022,
                z
            );
            this.emit();
            const lift = age * (3.2 + i % 5 * .5 - 6 * age);
            if (lift > 0) {
                this.transform.makeScale(size, size, size).setPosition(x, origin.y + lift, z);
                this.emit();
            }
        }
    }

    crest(terrain: Terrain, mark: Wake, strength: number) {
        const age = (this.tick - mark.tick) / lifetime;
        const width = .21 * (1 - age) * strength;
        const length = (.7 - .39 * age) * strength;
        const heading = Math.atan2(mark.dx, mark.dz);
        for (let side = -1; side <= 1; side += 2) {
            const offset = side * (.2 + age * 1.2) * strength;
            const x = mark.x + offset * mark.dz;
            const z = mark.z - offset * mark.dx;
            if (!exposed(terrain, { x, z }, mark.y)) {
                continue;
            }
            const angle = heading - side * .19;
            const dx = Math.sin(angle) * length / 2;
            const dz = Math.cos(angle) * length / 2;
            const clear = exposed(terrain, { x: x + dx, z: z + dz }, mark.y) &&
                exposed(terrain, { x: x - dx, z: z - dz }, mark.y);
            this.transform.makeRotationY(angle).scale(this.scale.set(width, .018, clear ? length : width)).setPosition(
                x,
                mark.y + .022,
                z
            );
            this.emit();
        }
    }

    bubbles(terrain: Terrain, pose: PlayFrame['poses'][number], depth: number) {
        for (let i = 0; i < 4; i++) {
            const rise = ((this.tick + i * 17) % 68) / 68;
            const size = .034 + rise * .038;
            const x = pose.x - .65 * Math.cos(pose.yaw) + .16 * Math.sin(i + rise * 5);
            const z = pose.z + .65 * Math.sin(pose.yaw) + .2 * Math.cos(i);
            const y = pose.y + depth * (.3 + .7 * rise);
            if (terrainCell(terrain, { x: Math.floor(x), y: Math.floor(y), z: Math.floor(z) }) === 'Water') {
                this.transform.makeScale(size, size, size).setPosition(x, y, z);
                this.emit();
            }
        }
    }

    private emit() {
        if (!this.mesh) {
            this.mesh = new THREE.InstancedMesh(
                new THREE.BoxGeometry(),
                new THREE.MeshBasicMaterial({ color: 0xcbfcff, transparent: true, opacity: .82, depthWrite: false }),
                capacity
            );
            this.mesh.count = 0;
            this.mesh.frustumCulled = false;
            this.scene.add(this.mesh);
        }
        if (this.mesh.count < capacity) {
            this.mesh.setMatrixAt(this.mesh.count++, this.transform);
        }
    }
}

export function exposed(terrain: Terrain, point: GroundPoint, y: number) {
    const x = Math.floor(point.x);
    const z = Math.floor(point.z);
    return terrainCell(terrain, { x, y: y - 1, z }) === 'Water' && terrainCell(terrain, { x, y, z }) === 'Air';
}
