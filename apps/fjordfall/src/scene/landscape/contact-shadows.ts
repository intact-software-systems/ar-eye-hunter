import * as THREE from 'three';

import type { Terrain } from '../../terrain/landscapes.ts';
import { terrainCell, type Cell } from '../../terrain/voxel-world.ts';
import { COVE_GROUND } from '../../world/cove.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { computeFootprint, type Footprint } from '../../world/geometry/footprint.ts';
import type { CreationMesh } from '../creations/creation-mesh.ts';

interface Projection {
    readonly floor: number;
    readonly opacity: number;
    readonly yaw: number;
    readonly width: number;
    readonly depth: number;
}

const capacity = 256;
const corners = [[0, 0], [0, 1], [1, 1], [1, 0]];

export class ContactShadows extends THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
    private readonly feet = new THREE.Vector3();
    private readonly sizes = new WeakMap<WorldObject, Footprint>();
    private readonly positions = new THREE.BufferAttribute(new Float32Array(capacity * 12), 3);
    private readonly uv = new THREE.BufferAttribute(new Float32Array(capacity * 8), 2);
    private readonly colors = new THREE.BufferAttribute(new Float32Array(capacity * 16), 4);
    private tiles = 0;

    constructor() {
        super(new THREE.BufferGeometry(), createContactMaterial());
        this.material.vertexColors = true;
        this.frustumCulled = false;
        this.visible = false;
        this.renderOrder = -1;
        const indices = [];
        for (let i = 0; i < capacity * 4; i += 4) {
            indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
        }
        this.geometry.setIndex(indices);
        this.geometry.setAttribute('position', this.positions);
        this.geometry.setAttribute('uv', this.uv);
        this.geometry.setAttribute('color', this.colors);
    }

    draw(terrain: Terrain | undefined, drawings: Iterable<CreationMesh>, camera: THREE.Vector3) {
        this.tiles = 0;
        for (const drawing of drawings) {
            const { item, root, pieces } = drawing;
            if (!root.visible || !pieces.length) {
                continue;
            }
            drawing.computeContactPoint(this.feet);
            if (this.feet.distanceToSquared(camera) > 24 ** 2) {
                continue;
            }
            let size = this.sizes.get(item);
            if (!size) {
                size = computeFootprint(item);
                this.sizes.set(item, size);
            }
            const floor = Math.floor(this.feet.y + .04);
            const opacity = 1 - THREE.MathUtils.smoothstep(this.feet.y - floor, 0, .85);
            if (size.width <= 0 || size.depth <= 0 || !opacity || (!terrain && floor !== 0)) {
                continue;
            }
            const width = Math.min(1.6, .22 + size.width * .87);
            const depth = Math.min(1.6, .22 + size.depth * .87);
            if (
                !this.project(terrain, { floor, opacity, width, depth, yaw: root.rotation.y }) ||
                this.tiles === capacity
            ) {
                break;
            }
        }
        this.finish();
    }

    drawGlow(terrain: Terrain | undefined, source: THREE.Vector3Like, radius: number) {
        this.tiles = 0;
        this.feet.copy(source);
        this.material.color.setHex(0xff952b);
        this.material.blending = THREE.AdditiveBlending;
        this.renderOrder = 0;
        this.project(terrain, { floor: Math.floor(source.y), opacity: 1, width: radius, depth: radius, yaw: 0 });
        this.finish();
    }

    private finish() {
        this.visible = this.tiles > 0;
        this.geometry.setDrawRange(0, this.tiles * 6);
        this.geometry.boundingSphere = null;
        this.positions.needsUpdate = true;
        this.uv.needsUpdate = true;
        this.colors.needsUpdate = true;
    }

    private project(terrain: Terrain | undefined, { floor, opacity, yaw, width, depth }: Projection) {
        const feet = this.feet;
        const radius = Math.max(width, depth);
        const cos = Math.cos(yaw), sin = Math.sin(yaw);
        let tiles = this.tiles;
        for (let x = Math.floor(feet.x - radius); x < feet.x + radius; x++) {
            for (let z = Math.floor(feet.z - radius); z < feet.z + radius; z++) {
                if (!receivesContact(terrain, { x, y: floor, z })) {
                    continue;
                }
                if (tiles === capacity) {
                    return false;
                }
                let i = tiles * 4;
                for (const [u, v] of corners) {
                    const dx = x + u - feet.x, dz = z + v - feet.z;
                    this.positions.setXYZ(i, x + u, floor + .014, z + v);
                    this.uv.setXY(
                        i,
                        .5 + (dx * cos - dz * sin) / (2 * width),
                        .5 + (dx * sin + dz * cos) / (2 * depth)
                    );
                    this.colors.setXYZW(i, 1, 1, 1, opacity);
                    i++;
                }
                tiles++;
            }
        }
        this.tiles = tiles;
        return true;
    }
}

export function createContactMaterial() {
    const pixels = new Uint8Array(32 * 32 * 4);
    for (let i = 0; i < 32 * 32; i++) {
        const x = i % 32 - 15.5;
        const y = Math.floor(i / 32) - 15.5;
        const falloff = Math.max(0, 1 - Math.hypot(x, y) / 16);
        pixels.set([255, 255, 255, Math.round(155 * falloff ** 2 + 44 * falloff ** 6)], 4 * i);
    }
    const map = new THREE.DataTexture(pixels, 32, 32);
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    return new THREE.MeshBasicMaterial({ color: 0x1c2430, transparent: true, depthWrite: false, map });
}

export function receivesContact(terrain: Terrain | undefined, cell: Cell) {
    const { x, y, z } = cell;
    if (!terrain) {
        return y === 0 &&
            COVE_GROUND.some((bank) => x >= bank.minX && x < bank.maxX && z >= bank.minZ && z < bank.maxZ);
    }
    const material = terrainCell(terrain, { x, y: y - 1, z });
    return material !== 'Air' && material !== 'Water' && terrainCell(terrain, cell) === 'Air';
}
