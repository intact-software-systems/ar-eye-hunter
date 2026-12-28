import * as THREE from 'three';
import { groundLevel, type Cell } from '../../../terrain/voxel-world.ts';

import type { ThreeRigidModels } from '../../../../../../packages/game-assets/three/three-rigid-models.ts';

import type { Terrain } from '../../../terrain/landscapes.ts';
import { SPAWN } from '../../../world/cove.ts';
import type { GroundPoint, WorldObject } from '../../../world/fjord-world.ts';
import {
    computeFootprint,
    projectedRadius,
    type Footprint
} from '../../../world/geometry/footprint.ts';
import type { Daylight } from '../daylight.ts';
import { alpinePack, subscribeAlpinePack } from './alpine-pack.ts';
import {
    computeMeadow,
    supportsMeadow,
    type Plant,
    type Planting
} from './compute-meadow.ts';
import { computeVisiblePlantings } from './compute-visible-plantings.ts';
import { createFallbackPlant } from './create-fallback-plant.ts';
import {
    createMeadowMaterial,
    resolveLeafSeason,
    type MeadowWind
} from './meadow-wind.ts';

const travelMargin = 5;
const plants: readonly Plant[] = ['Grass', 'Flowers', 'Reeds', 'Pine', 'Leaf'];
const groundCoverReach = [15, 23, 23, 23];
const plantReach: Record<Plant, readonly number[]> = {
    Grass: [15, 23, 23, 26],
    Flowers: groundCoverReach,
    Reeds: groundCoverReach,
    Pine: [32, 48, 48, 54],
    Leaf: groundCoverReach
};

export namespace Meadow {
    export interface View {
        readonly center: GroundPoint;
        readonly level: number;
        readonly chunks: ReadonlyMap<string, GroundPoint>;
    }
}

export class Meadow {
    readonly root = new THREE.Group();
    private blooms: Planting[] = [];
    get flowers(): readonly Planting[] {
        return this.blooms;
    }
    private readonly models: ThreeRigidModels;
    readonly pressure = new THREE.Uniform(new THREE.Vector4(0, 0, 0, 0));
    private contact = -Infinity;
    step(feet: Cell | undefined, tick: number | undefined) {
        const spot = this.pressure.value;
        if (tick === undefined) {
            this.contact = -Infinity;
            spot.z = 0;
            return;
        }
        if (this.world && feet && Math.abs(groundLevel(this.world, feet) - feet.y) < .015) {
            this.contact = tick;
            spot.set(feet.x, feet.z, 1, feet.y);
        }
        else {
            if (tick < this.contact) {
                this.contact = -Infinity;
            }
            spot.z = Math.max(0, 1 - (tick - this.contact) / 60);
        }
    }
    private readonly wind: MeadowWind;
    private readonly refresh: () => void;
    private readonly patches = new Map<string, ReturnType<typeof computeMeadow>>();
    private readonly batches = new Map<Plant, MeadowBatch>();
    private lifetime?: AbortController;
    private world?: Terrain;
    private spawn: GroundPoint = SPAWN;
    private objects: readonly WorldObject[] = [];
    private clearings: Footprint[] = [];
    private chunks?: ReadonlyMap<string, GroundPoint>;
    private level = -1;
    private batchCenter = { x: 0, z: 0 };

    constructor(daylight: Daylight, models: ThreeRigidModels, refresh: () => void) {
        this.wind = {
            pressure: this.pressure,
            drift: daylight.atmosphere.material.uniforms.drift,
            season: new THREE.Uniform(0),
            focus: new THREE.Uniform(new THREE.Vector2())
        };
        this.models = models;
        this.refresh = refresh;
    }

    open(world: Terrain | undefined, spawn: GroundPoint) {
        if (this.world === world && spawn === this.spawn) {
            return;
        }
        this.world = world;
        this.contact = -Infinity;
        this.pressure.value.z = 0;
        this.spawn = spawn;
        this.patches.clear();
        this.chunks = undefined;
        if (!world || !supportsMeadow(world)) {
            this.close();
            return;
        }
        this.wind.season.value = resolveLeafSeason(world.season);
        if (this.lifetime) {
            return;
        }
        this.lifetime = new AbortController();
        for (const kind of plants) {
            const shape = createFallbackPlant(kind);
            const batch = new MeadowBatch(kind, shape, this.wind);
            this.batches.set(kind, batch);
            this.root.add(batch);
        }
        const { signal } = this.lifetime;
        void this.load('fjord-meadow', signal);
        if (alpinePack) {
            this.watchScenery(signal);
        }
    }

    private async load(model: 'fjord-meadow' | 'fjord-alpine', signal: AbortSignal) {
        const { right } = await this.models.read(model, 0, signal);
        if (signal.aborted || !right) {
            return;
        }
        for (const [kind, batch] of this.batches) {
            const part = right.root.getObjectByName(kind);
            if (part instanceof THREE.Mesh && part.geometry.hasAttribute('color')) {
                batch.borrow(model, part.geometry);
            }
        }
        this.refresh();
    }

    private watchScenery(signal: AbortSignal) {
        let choice = new AbortController();
        const unsubscribe = subscribeAlpinePack(() => {
            for (const batch of this.batches.values()) {
                batch.restoreBase();
            }
            choice.abort();
            choice = new AbortController();
            this.refresh();
            void this.load('fjord-alpine', choice.signal);
        });
        signal.addEventListener('abort', () => {
            unsubscribe();
            choice.abort();
        }, { once: true });
        void this.load('fjord-alpine', choice.signal);
    }

    reserve(objects: readonly WorldObject[]) {
        if (!this.lifetime || this.objects === objects) {
            return;
        }
        this.objects = objects;
        this.clearings = objects.map((item) => {
            const box = computeFootprint(item);
            return { ...box, width: 2 * projectedRadius(box, 0), depth: 2 * projectedRadius(box, Math.PI / 2), yaw: 0 };
        });
        this.patches.clear();
        this.chunks = undefined;
    }

    draw({ center, chunks, level }: Meadow.View) {
        const { world } = this;
        if (!world || !this.lifetime) {
            return;
        }
        this.wind.focus.value.set(center.x, center.z);
        const moved = Math.hypot(this.batchCenter.x - center.x, this.batchCenter.z - center.z) > travelMargin;
        if (!moved && this.chunks === chunks && this.level === level) {
            return;
        }
        this.chunks = chunks;
        this.level = level;
        this.batchCenter = { x: center.x, z: center.z };
        this.updatePatches(world, chunks);

        for (const [kind, batch] of this.batches) {
            const reach = plantReach[kind][level];
            const roots = computeVisiblePlantings({
                kind,
                center,
                level,
                range: reach + travelMargin,
                patches: this.patches.values()
            });
            if (kind === 'Flowers') {
                this.blooms = roots;
            }
            batch.plant(roots, level, reach);
        }
    }

    private updatePatches(world: Terrain, chunks: Meadow.View['chunks']) {
        const { spawn, clearings } = this;
        for (const key of this.patches.keys()) {
            if (!chunks.has(key)) {
                this.patches.delete(key);
            }
        }
        for (const [key, origin] of chunks) {
            if (!this.patches.has(key)) {
                this.patches.set(key, computeMeadow({ world, spawn, clearings }, origin));
            }
        }
    }

    private close() {
        this.blooms = [];
        for (const batch of this.batches.values()) {
            batch.release();
        }
        this.batches.clear();
        this.lifetime?.abort();
        this.lifetime = undefined;
        this.objects = [];
        this.clearings = [];
    }

    dispose() {
        this.close();
        this.patches.clear();
        this.root.removeFromParent();
    }
}

export class MeadowBatch extends THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshLambertMaterial> {
    private readonly fallback: THREE.BufferGeometry;
    private base?: THREE.BufferGeometry;
    private alpine?: THREE.BufferGeometry;
    private readonly reach: THREE.Uniform<number>;

    constructor(kind: Plant, shape: THREE.BufferGeometry, wind: MeadowWind) {
        const reach = new THREE.Uniform(0);
        super(shape, createMeadowMaterial(kind, wind, reach), 256);
        if (kind === 'Pine') {
            this.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
            this.customDepthMaterial.onBeforeCompile = this.material.onBeforeCompile;
        }
        this.fallback = shape;
        this.reach = reach;
        this.name = kind;
        this.frustumCulled = false;
        this.raycast = () => {};
    }

    borrow(model: 'fjord-meadow' | 'fjord-alpine', geometry: THREE.BufferGeometry) {
        if (model === 'fjord-alpine') {
            this.alpine = geometry;
        }
        else {
            this.base = geometry;
            this.fallback.dispose();
        }
        this.geometry = this.alpine ?? this.base ?? this.fallback;
    }

    restoreBase() {
        this.alpine = undefined;
        this.geometry = this.base ?? this.fallback;
    }

    release() {
        this.removeFromParent();
        this.dispose();
        if (!this.base) {
            this.fallback.dispose();
        }
        this.material.dispose();
        this.customDepthMaterial?.dispose();
    }

    plant(roots: Planting[], level: number, reach: number) {
        if (roots.length > this.instanceMatrix.count) {
            // Release the old GPU buffer before replacing the attribute that Three tracks on dispose.
            this.dispose();
            const capacity = THREE.MathUtils.ceilPowerOfTwo(roots.length);
            this.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(16 * capacity), 16);
        }
        this.reach.value = reach;
        this.count = roots.length;
        this.visible = !!roots.length && (this.name !== 'Leaf' || level > 0);
        this.receiveShadow = level >= 2 && this.name !== 'Leaf';
        this.castShadow = level >= 2 && this.name === 'Pine';
        const matrix = new THREE.Matrix4();
        const scale = new THREE.Vector3();
        for (const [index, root] of roots.entries()) {
            matrix.makeRotationY(root.turn);
            matrix.scale(scale.setScalar(root.scale));
            matrix.setPosition(root.x, root.y, root.z);
            this.setMatrixAt(index, matrix);
        }
        this.instanceMatrix.needsUpdate = true;
    }
}
