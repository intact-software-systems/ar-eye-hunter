import * as THREE from 'three';

import { createSeededRandom } from '@shared/random/create-seeded-random.ts';

import { addCrossing } from './add-crossing.ts';
import { addFjord } from './add-fjord.ts';
import { addShore } from './add-shore.ts';
import { addWorkshop } from './add-workshop.ts';
import { LandscapeBlocks } from './landscape-blocks.ts';

export function createLandscape(scene: THREE.Scene): THREE.DirectionalLight {
    const sunlight = new THREE.DirectionalLight(0xffe1b2, 2.86);
    sunlight.position.set(8, 7, 5);
    scene.fog = new THREE.FogExp2(0xb2cee5, 0.012);
    scene.background = new THREE.Color(0xffdec1);
    scene.add(sunlight, sunlight.target, new THREE.HemisphereLight(0xddeaff, 0xbca2a0, 1.93), createSky());

    const random = createSeededRandom(715);
    const grain = createGrain(createSeededRandom(275));
    const crossing = new LandscapeBlocks();
    addCrossing(crossing, random);
    addShore(crossing, random);
    addWorkshop(crossing);
    scene.add(crossing.createMesh(grain));

    const fjord = new LandscapeBlocks();
    addFjord(fjord, random);
    scene.add(fjord.createMesh(grain));
    return sunlight;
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
