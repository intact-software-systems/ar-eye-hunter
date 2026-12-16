import * as THREE from 'three';

import type { Terrain } from '../../../terrain/landscapes.ts';
import { groundLevel, terrainCell } from '../../../terrain/voxel-world.ts';
import type { WeatherShelter } from '../weather-shelter.ts';
import type { SurfaceView } from './weather-surfaces.ts';

const rainSamples = [[.5, .5], [.2, .2], [.8, .2], [.2, .8], [.8, .8]];

interface Rainfall {
    readonly terrain: Terrain;
    readonly view: SurfaceView;
    readonly shelter: WeatherShelter;
    readonly fill: number;
}

function createReflection() {
    const pixels = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < 4096; i++) {
        const x = (i % 64 - 31.5) / 32, z = (Math.floor(i / 64) - 31.5) / 32;
        const edge = Math.hypot(x, z + .1 * Math.sin(x * 6)) + .07 * Math.sin(9 * z + 5 * x) + .06 * Math.cos(10 * x);
        if (edge > .89) {
            continue;
        }
        const gleam = (Math.abs(z - .26) < .04 && Math.abs(x + .24) < .27) ||
            (Math.abs(z - .4) < .03 && Math.abs(x - .19) < .15);
        const reflection = edge > .79 ? 53 : 155 + z * 51;
        pixels.set(gleam ? [255, 255, 255, 255] : [reflection * .51, reflection * .8, reflection, 234], i * 4);
    }
    const map = new THREE.DataTexture(pixels, 64, 64);
    map.magFilter = THREE.LinearFilter;
    map.needsUpdate = true;
    return map;
}

export class Puddles extends THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
    private readonly transform = new THREE.Matrix4();
    private readonly scaleVector = new THREE.Vector3();

    constructor() {
        super(
            new THREE.PlaneGeometry().rotateX(-Math.PI / 2),
            new THREE.MeshBasicMaterial({
                transparent: true,
                depthWrite: false,
                map: createReflection()
            }),
            121
        );
        this.frustumCulled = false;
        this.renderOrder = -2;
    }

    draw({ terrain, view, shelter, fill }: Rainfall) {
        this.count = 0;
        this.visible = fill > 0 && terrain.landscape !== 'Blank world';
        if (!this.visible) {
            return;
        }
        this.material.color.copy(view.sky).multiplyScalar(2.07);
        this.material.opacity = Math.min(1, fill * 5);
        const radius = view.level ? 5 : 3;
        const cx = Math.floor(view.center.x / 2), cz = Math.floor(view.center.z / 2);
        for (let i = cx - radius; i <= cx + radius; i++) {
            for (let j = cz - radius; j <= cz + radius; j++) {
                const seed = Math.sin(i * 12.99 + j * 78.23 + terrain.seed) * 43758.54;
                const phase = seed - Math.floor(seed);
                if (phase < .43) {
                    continue;
                }
                const x = i * 2 + Number(phase > .71), z = j * 2 + Number(seed > 0);
                const y = groundLevel(terrain, { x, z });
                if (!collectsRain(terrain, { x, y, z }) || covered(shelter, { x, y, z })) {
                    continue;
                }
                const size = (.56 + .45 * phase) * (.38 + .62 * fill);
                this.scaleVector.set(size, size, size * (.59 + .26 * Math.abs(Math.cos(seed))));
                this.transform.makeRotationY(Math.sin(seed) * .7).scale(this.scaleVector).setPosition(
                    x + .5,
                    y + .009,
                    z + .5
                );
                this.setMatrixAt(this.count++, this.transform);
            }
        }
        this.instanceMatrix.needsUpdate = true;
    }
}

function collectsRain(terrain: Terrain, { x, y, z }: THREE.Vector3Like) {
    const ground = terrainCell(terrain, { x, y: y - 1, z });
    if (ground !== 'Grass' && ground !== 'Rock' && ground !== 'Road' && ground !== 'Sand') {
        return false;
    }
    return groundLevel(terrain, { x: x - 1, z }) >= y && groundLevel(terrain, { x: x + 1, z }) >= y &&
        groundLevel(terrain, { x, z: z - 1 }) >= y && groundLevel(terrain, { x, z: z + 1 }) >= y;
}

function covered(shelter: WeatherShelter, { x, y, z }: THREE.Vector3Like) {
    for (const [u, v] of rainSamples) {
        if (shelter.covers({ x: x + u, y, z: z + v })) {
            return true;
        }
    }
    return false;
}
