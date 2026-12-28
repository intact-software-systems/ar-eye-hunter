import * as THREE from 'three';

import type { PlayFrame } from '../../play/solo-play.ts';
import { baseLevel, type Terrain } from '../../terrain/landscapes.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../world/geometry/footprint.ts';
import { disposeTree } from '../dispose-tree.ts';
import { LandscapeBlocks } from './landscape-blocks.ts';

const ridge = { x: -.5, z: -7.5 };
const tufts = 12;

interface WindFrame extends Pick<PlayFrame, 'tick' | 'occupied'> {
    readonly poses: readonly Pick<PlayFrame['poses'][number], 'id' | 'x' | 'y' | 'z'>[];
    readonly camera?: Pick<PlayFrame['camera'], 'x' | 'y' | 'z'>;
}

export function hasWindRidge(terrain?: Terrain, objects: Iterable<{ readonly item: WorldObject; }> = []) {
    if (terrain?.landscape !== 'Highlands' || terrain.seed !== 715 || terrain.size !== 256 || terrain.generation) {
        return false;
    }
    for (let x = -5; x <= 5; x++) {
        for (let z = -8; z <= 11; z++) {
            const floor = baseLevel(terrain, x, z);
            if (groundLevel(terrain, { x, z }) !== floor || terrainCell(terrain, { x, y: floor - 1, z }) === 'Water') {
                return false;
            }
        }
    }
    const mast = { ...ridge, width: 2.5, depth: 2.5, yaw: 0 };
    for (const { item } of objects) {
        if (overlaps(mast, computeFootprint(item))) {
            return false;
        }
    }
    return true;
}

function sailFrame() {
    const blocks = new LandscapeBlocks();
    blocks.add([-1.42, 2.11, ridge.z], [.13, 2.26, .13], 0x764232);
    blocks.add([ridge.x, 3, ridge.z], [2.27, .11, .11], 0xbb8249);
    blocks.add([-1.42, 3.29, ridge.z], [.2, .2, .2], 0xffc24a);
    blocks.add([-1.42, 1.16, ridge.z], [.6, .32, .54], 0x525d70);
    return blocks.createMesh(null);
}

function ridgeSail() {
    const panels = new LandscapeBlocks();
    for (let stripe = -4; stripe <= 4; stripe++) {
        const x = stripe * .2;
        const length = 1.48 - .14 * Math.abs(stripe);
        const z = .025 * Math.cos(2.2 * stripe);
        const cream = Math.abs(stripe) === 3;
        panels.add([x, -length / 2, z], [.2, length, .048], cream ? 0xffecce : 0xf14589);
        panels.add([x, -length, z], [.2, .09, .068], 0xffcc44);
    }
    panels.add([0, -.78, 0], [.1, .31, .13], 0xffce42);
    for (const side of [-1, 1]) {
        panels.add([side * .08, -.59, 0], [.16, .1, .13], 0xfffbe9);
        panels.add([side * .21, -.49, 0], [.12, .1, .13], 0xfffbe9);
    }
    const cloth = panels.createMesh(null);
    cloth.name = 'Ridge sail';
    cloth.position.set(ridge.x, 3, ridge.z);
    return cloth;
}

function seedHeads() {
    const heads = new LandscapeBlocks();
    for (let i = 0; i < tufts; i++) {
        heads.add([0, 0, 0], [1, 1, 1], 0xffc225);
        heads.add([0, 0, 0], [1, 1, 1], 0xfffbe9);
        heads.add([0, 0, 0], [1, 1, 1], 0xfffbe9);
    }
    const mesh = heads.createMesh(null);
    mesh.name = 'Ridge seeds';
    mesh.frustumCulled = false;
    mesh.count = 0;
    return mesh;
}

export class HighlandWind extends THREE.Group {
    private readonly sail = ridgeSail();
    private readonly seeds = seedHeads();
    private readonly tuft = new THREE.Object3D();
    private last?: GroundPoint & { readonly tick: number; readonly ride?: string; };
    private gust?: GroundPoint & { readonly tick: number; readonly duration: number; };

    constructor() {
        super();
        this.add(sailFrame(), this.sail, this.seeds);
    }

    draw(frame: WindFrame, walker: GroundPoint | undefined, reduced: boolean) {
        const { tick, occupied } = frame;
        const ride = occupied ? frame.poses.find((pose) => pose.id === occupied) : undefined;
        const source = ride && ride.y < 3 ? ride : walker;
        if (reduced || !source || this.last && (this.last.ride !== occupied || tick < this.last.tick)) {
            this.gust = undefined;
            this.last = undefined;
        }
        if (!reduced && source) {
            this.observe(source, tick, occupied);
        }
        this.seeds.count = 0;
        this.sail.rotation.x = 0;
        if (!this.gust) {
            return;
        }
        const age = tick - this.gust.tick;
        const caught = age - this.gust.duration;
        if (caught >= 90) {
            this.gust = undefined;
            return;
        }
        if (caught > 0) {
            const phase = caught / 90;
            this.sail.rotation.x = Math.sin(Math.PI * phase) * (.69 + .14 * Math.sin(phase * 16));
        }
        this.carrySeeds(this.gust, age, frame.camera);
    }

    private observe({ x, z }: GroundPoint, tick: number, ride?: string) {
        const previous = this.last;
        this.last = { x, z, tick, ride };
        if (this.gust || !previous || Math.abs(x) > 4 || z < -4 || z > 11) {
            return;
        }
        const elapsed = tick - previous.tick;
        const moved = Math.hypot(x - previous.x, z - previous.z);
        if (elapsed <= 0 || elapsed > 30 || moved < .005 || moved > .4 * elapsed) {
            return;
        }
        this.gust = { x, z, tick, duration: Math.hypot(x - ridge.x, z - ridge.z) * 7.5 };
    }

    private carrySeeds(source: GroundPoint & { duration: number; }, age: number, camera: WindFrame['camera']) {
        const tuft = this.tuft;
        for (let i = 0; i < tufts; i++) {
            const phase = (age - 3 * i) / source.duration;
            if (phase <= 0 || phase >= 1) {
                continue;
            }
            const wave = Math.sin(Math.PI * phase);
            const angle = i * 2.4 + phase * 7;
            const x = source.x + (ridge.x - source.x) * phase;
            const z = source.z + (ridge.z - source.z) * phase;
            const y = .45 + 1.8 * phase + wave * (.55 + .32 * Math.cos(angle));
            tuft.position.set(x + wave * 1.15 * Math.sin(angle), y, z);
            // A runner can catch up with the seeds. Keep the nearest heads clear of the view.
            const distance = camera ? Math.hypot(tuft.position.x - camera.x, y - camera.y, z - camera.z) : Infinity;
            const size = Math.min(.044, wave * .15, distance * .016);
            const lean = .45 * Math.sin(angle);
            tuft.rotation.z = lean;
            tuft.scale.set(size, size * 1.7, size);
            tuft.updateMatrix();
            this.seeds.setMatrixAt(this.seeds.count++, tuft.matrix);
            tuft.translateY(.86 * size);
            tuft.scale.set(.6 * size, 1.75 * size, .7 * size);
            for (const spread of [-.9, .9]) {
                tuft.rotation.z = lean + spread;
                tuft.translateY(.8 * size);
                tuft.updateMatrix();
                this.seeds.setMatrixAt(this.seeds.count++, tuft.matrix);
                tuft.translateY(-.8 * size);
            }
        }
        this.seeds.instanceMatrix.needsUpdate = true;
    }

    dispose() {
        this.removeFromParent();
        disposeTree(this);
    }
}
