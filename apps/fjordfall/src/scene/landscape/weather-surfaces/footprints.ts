import * as THREE from 'three';

import type { PlayFrame } from '../../../play/solo-play.ts';
import { eyeHeight } from '../../../play/visibility.ts';
import type { Terrain } from '../../../terrain/landscapes.ts';
import {
    groundLevel,
    terrainCell,
    type Cell
} from '../../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../../world/fjord-world.ts';
import type { CreationMesh } from '../../creations/creation-mesh.ts';
import type { SurfaceView } from './weather-surfaces.ts';

export function resolveWalkerFeet(frame: PlayFrame | undefined, walker: GroundPoint | undefined): Cell | undefined {
    if (!frame || !walker || frame.occupied) {
        return;
    }
    const avatar = frame.players.find((player) => player.id === 'solo');
    if (avatar) {
        return avatar;
    }
    if (frame.camera.x === walker.x && frame.camera.z === walker.z) {
        return { x: walker.x, y: frame.camera.y - eyeHeight, z: walker.z };
    }
}

interface Print extends Cell {
    readonly tread: { readonly ticks: number; readonly tint: number; };
    readonly yaw: number;
    readonly size: number;
    readonly tick: number;
}

interface Step {
    readonly terrain: Terrain;
    readonly tick: number;
}
interface Stride {
    previous: Cell | undefined;
    distance: number;
    side: number;
    readonly length: number;
}

function createTread() {
    const pixels = new Uint8Array(24 * 32 * 4);
    for (let i = 0; i < 24 * 32; i++) {
        const x = (i % 24 - 11.5) / 11, z = (Math.floor(i / 24) - 15.5) / 15;
        const edge = Math.pow(x, 4) + Math.pow(z, 4);
        if (edge > 1 || Math.abs(z + .29) < .055) {
            continue;
        }
        const light = edge > .55 && z < 0;
        pixels.set(light ? [238, 252, 255, 205] : edge > .65 ? [34, 65, 102, 200] : [75, 110, 150, 179], i * 4);
    }
    const map = new THREE.DataTexture(pixels, 24, 32);
    map.colorSpace = THREE.SRGBColorSpace;
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    return map;
}

export class Footprints extends THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
    private readonly prints: Print[] = [];
    private readonly walker: Stride = { previous: undefined, distance: 0, side: 1, length: .61 };
    private readonly friend: Stride = { previous: undefined, distance: 0, side: -1, length: .4 };
    private readonly transform = new THREE.Matrix4();
    private readonly dimensions = new THREE.Vector3();
    private readonly tint = new THREE.Color();
    private companionRootId?: number;
    private tick = -1;

    constructor() {
        super(
            new THREE.PlaneGeometry().rotateX(-Math.PI / 2),
            new THREE.MeshBasicMaterial({
                map: createTread(),
                transparent: true,
                depthWrite: false
            }),
            64
        );
        this.frustumCulled = false;
    }

    reset() {
        this.prints.length = 0;
        this.walker.previous = undefined;
        this.friend.previous = undefined;
        this.walker.side = 1;
        this.friend.side = -1;
        this.companionRootId = undefined;
        this.tick = -1;
    }

    advance(terrain: Terrain, view: SurfaceView, companion: CreationMesh | undefined) {
        if (this.companionRootId !== companion?.root.id) {
            this.friend.previous = undefined;
            this.companionRootId = companion?.root.id;
        }
        if (this.tick === view.tick) {
            return;
        }
        this.tick = view.tick;
        const feet = companion && !companion.item.swim ? companion.computeContactPoint(new THREE.Vector3()) : undefined;
        this.walk(this.walker, view.walker, { terrain, tick: view.tick });
        this.walk(this.friend, feet, { terrain, tick: view.tick });
        while (this.prints.length > 64 || (this.prints.length && view.tick - this.prints[0].tick >= 720)) {
            this.prints.shift();
        }
    }

    private walk(stride: Stride, feet: Cell | undefined, { terrain, tick }: Step) {
        const previous = stride.previous;
        stride.previous = feet && treadAt(terrain, feet) ? feet : undefined;
        if (!previous || !feet || !stride.previous || previous.y !== feet.y) {
            stride.distance = 0;
            return;
        }
        const dx = feet.x - previous.x, dz = feet.z - previous.z;
        const distance = Math.hypot(dx, dz);
        if (distance === 0) {
            return;
        }
        if (distance > 1.6) {
            stride.distance = 0;
            return;
        }
        const yaw = Math.atan2(dx, dz);
        const size = stride.length * .54;
        for (let step = stride.length - stride.distance; step <= distance; step += stride.length) {
            const offset = stride.side * size * .36;
            const x = previous.x + (dx * step + dz * offset) / distance;
            const z = previous.z + (dz * step - dx * offset) / distance;
            const y = feet.y;
            const tread = treadAt(terrain, { x, y, z });
            if (tread) {
                this.prints.push({ x, y, z, yaw, size, tick, tread });
                stride.side *= -1;
            }
        }
        stride.distance = (distance + stride.distance) % stride.length;
    }

    draw(view: SurfaceView) {
        this.count = 0;
        const skip = Math.max(0, this.prints.length - (view.level ? 64 : 28));
        this.material.color.setScalar(Math.min(1, .24 + view.sky.b * 1.7));
        for (let i = skip; i < this.prints.length; i++) {
            const { x, y, z, yaw, size, tick, tread } = this.prints[i];
            if (view.tick - tick >= tread.ticks) {
                continue;
            }
            const fade = view.reduced
                ? 1
                : 1 - THREE.MathUtils.smoothstep(view.tick - tick, tread.ticks * .75, tread.ticks);
            this.dimensions.set(size * .67 * fade, 1, size * fade);
            this.transform.makeRotationY(yaw).scale(this.dimensions).setPosition(x, y + .012, z);
            this.setColorAt(this.count, this.tint.set(tread.tint));
            this.setMatrixAt(this.count++, this.transform);
        }
        this.visible = this.count > 0;
        this.instanceMatrix.needsUpdate = true;
        if (this.instanceColor) {
            this.instanceColor.needsUpdate = true;
        }
    }
}

const prints = {
    Snow: { ticks: 720, tint: 0xffffff },
    Sand: { ticks: 240, tint: 0xffc77d },
    Wood: { ticks: 34, tint: 0xd39558 },
    Grass: { ticks: 72, tint: 0x92c85d },
    Ice: { ticks: 90, tint: 0xbbe8ff }
};
function treadAt(terrain: Terrain, feet: Cell) {
    const y = groundLevel(terrain, feet);
    if (Math.abs(y - feet.y) >= .015) {
        return;
    }
    const surface = terrainCell(terrain, { x: Math.floor(feet.x), y: y - 1, z: Math.floor(feet.z) });
    if (surface === 'Water') {
        return terrain.iceWalking && terrain.season === 'Winter' ? prints.Ice : undefined;
    }
    if (surface === 'Snow' || surface === 'Sand' || surface === 'Wood' || surface === 'Grass') {
        return prints[surface];
    }
}
