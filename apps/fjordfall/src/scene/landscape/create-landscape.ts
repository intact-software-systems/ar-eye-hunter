import * as THREE from 'three';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { addWorkshop } from './add-workshop.ts';
import { addCrossing } from './cove/add-crossing.ts';
import { addFjord } from './cove/add-fjord.ts';
import { addShore, CoveShore } from './cove/add-shore.ts';
import { Daylight } from './daylight.ts';
import { LandscapeBlocks } from './landscape-blocks.ts';
import { createWaterSurface } from './water/create-fjord-water.ts';

interface Landscape {
    readonly daylight: Daylight;
    readonly shore: CoveShore;
}

export function createLandscape(scene: THREE.Scene): Landscape {
    const daylight = new Daylight(scene);
    scene.add(createSky());

    const random = createSeededRandom(715);
    const grain = createGrain(createSeededRandom(275));
    const crossing = new LandscapeBlocks();
    addCrossing(crossing, random);
    const ledges = addShore(crossing, random);
    addWorkshop(crossing);
    const mesh = crossing.createMesh(grain);
    scene.add(mesh);

    const fjord = new LandscapeBlocks();
    const mountains = addFjord(fjord, random);
    scene.add(mountains, fjord.createMesh(grain), createWaterSurface());
    return { daylight, shore: new CoveShore(ledges, mesh) };
}

function createSky(): THREE.Mesh {
    const sky = new THREE.SphereGeometry(141, 48, 40);
    const vertices = sky.getAttribute('position');
    const colors = [];
    const horizon = new THREE.Color(0xffdfc4);
    const blue = new THREE.Color(0x649fe2);
    for (let i = 0; i < vertices.count; i++) {
        const altitude = vertices.getY(i) / 141;
        const color = horizon.clone().lerp(blue, THREE.MathUtils.smoothstep(altitude, 0, 0.52));
        colors.push(color.r, color.g, color.b);
    }
    sky.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return new THREE.Mesh(sky, new THREE.MeshBasicMaterial({ side: THREE.BackSide, vertexColors: true, fog: false }));
}

function createGrain(random: () => number): THREE.DataTexture {
    const pixels = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
        const brightness = Math.round(202 + random() * 53);
        pixels.set([brightness, brightness, brightness, 255], i);
    }
    const grain = new THREE.DataTexture(pixels, 16, 16);
    grain.generateMipmaps = true;
    grain.minFilter = THREE.LinearMipmapLinearFilter;
    grain.needsUpdate = true;
    return grain;
}
