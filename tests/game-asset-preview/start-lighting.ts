import * as THREE from 'three';

import {
    createEnvironmentCube,
    environmentCubeSize,
    environmentIntensity
} from '../../packages/game-assets/environment-cube.ts';
import type { LayoutEnvironment } from '../../packages/game-assets/layout.ts';

import { addEnvironments } from './studio-catalog.ts';

export function startLighting(light: HTMLSelectElement, scene: THREE.Scene) {
    const key = new THREE.DirectionalLight(0xfff5d9, 3.4);
    const fill = new THREE.HemisphereLight(0xd9eeff, 0x8fa6bb, 2.25);
    const rim = new THREE.DirectionalLight(0x95dbff, 3.1);
    rim.position.set(-5, 3, -5);
    scene.add(key, fill, rim);
    const presets = [
        { label: 'Studio', position: [4, 7, 5], colour: 0xfff5d9, fill: 2.25, rim: 3.1 },
        { label: 'Dusk', position: [4, 1, 5], colour: 0xff9854, fill: .6, rim: 5 },
        { label: 'Side light', position: [-6, 2, 0], colour: 0xfff5d9, fill: 1, rim: 3.1 }
    ];
    for (const preset of presets) {
        light.add(new Option(preset.label));
    }
    const environments = addEnvironments(light);
    const reflections = document.querySelector<HTMLInputElement>('#reflections')!;
    const control = document.querySelector<HTMLElement>('#reflection-control')!;
    scene.environmentIntensity = environmentIntensity;
    function applyLighting() {
        const palette = environments.get(light.value);
        const preset = presets[light.selectedIndex] ?? presets[0];
        key.position.fromArray(preset.position);
        key.color.set(palette?.key ?? preset.colour);
        fill.color.set(palette?.sky ?? 0xd9eeff);
        fill.groundColor.set(palette?.ground ?? 0x8fa6bb);
        fill.intensity = preset.fill;
        rim.intensity = preset.rim;
        control.hidden = !palette;
        scene.environment?.dispose();
        scene.environment = palette && reflections.checked ? createReflectionMap(palette) : null;
    }
    light.onchange = applyLighting;
    reflections.onchange = applyLighting;
    applyLighting();
}

function createReflectionMap(palette: LayoutEnvironment): THREE.CubeTexture {
    const faces = createEnvironmentCube(palette).map((pixels) =>
        new THREE.DataTexture(pixels, environmentCubeSize, environmentCubeSize)
    );
    const texture = new THREE.CubeTexture(faces);
    texture.needsUpdate = true;
    return texture;
}
