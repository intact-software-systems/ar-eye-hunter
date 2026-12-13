import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js';
import { Engine } from '@babylonjs/core/Engines/engine.js';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import '@babylonjs/core/Materials/PBR/pbrMaterial.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import { Scene } from '@babylonjs/core/scene.js';

import { AdaptiveModels, type AdaptiveModel } from '../../packages/game-assets/adaptive-models.ts';
import { applyEnvironment } from '../../packages/game-assets/apply-environment.ts';
import { ExplorerOutfit } from '../../packages/game-assets/explorer-outfit.ts';
import { modelQualityChoices } from '../../packages/game-assets/model-quality.ts';
import { placeExplorer } from '../../packages/game-assets/place-explorer.ts';

import { addEnvironments, catalog } from './studio-catalog.ts';
import type { StudioAsset } from './vite.config.ts';

const explorers = catalog.flatMap((asset) => {
    if (!('levels' in asset) || (asset.id !== 'rallar-explorer' && asset.id !== 'rallar-scout')) {
        return [];
    }
    const scout = asset.id === 'rallar-scout';
    return [
        {
            ...asset,
            id: asset.id,
            title: scout ? 'Ridgeline scout' : 'Wayfinder explorer',
            option: scout ? asset.label + ' · Scout' : asset.label
        } as const
    ];
});
const game = document.querySelector<HTMLSelectElement>('#game')!;
const quality = document.querySelector<HTMLSelectElement>('#quality')!;
const screenControl = document.querySelector<HTMLInputElement>('#screen')!;
const gait = document.querySelector<HTMLSelectElement>('#gait')!;
const play = document.querySelector<HTMLButtonElement>('#play')!;
const gesture = document.querySelector<HTMLButtonElement>('#gesture')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const body = document.querySelector('#body')!;
const count = document.querySelector('#count')!;
const reachError = document.querySelector('#error')!;
const reach = document.querySelector<HTMLInputElement>('#reach')!;
const gaze = document.querySelector<HTMLInputElement>('#gaze')!;
const lamp = document.querySelector<HTMLInputElement>('#lamp')!;
const guard = document.querySelector<HTMLInputElement>('#guard')!;

const canvas = document.querySelector('canvas')!;
const engine = new Engine(canvas, true);
const scene = new Scene(engine);
scene.clearColor = new Color4(0, 0, 0, 0);
const camera = new ArcRotateCamera('orbit', 1.2, 1.34, 3.18, new Vector3(0, 0.94, 0), scene);
camera.minZ = 0.05;
camera.lowerRadiusLimit = 0.6;
camera.upperRadiusLimit = 7;
camera.upperBetaLimit = Math.PI / 2;
camera.wheelDeltaPercentage = 0.08;
camera.panningSensibility = 0;
camera.attachControl(false);
camera.storeState();
document.querySelector<HTMLButtonElement>('#reset')!.onclick = () => camera.restoreState();
const resize = new ResizeObserver(() => engine.resize());
resize.observe(canvas);
const sky = new HemisphericLight('sky', new Vector3(0, 1, 0.4), scene);
sky.intensity = 1.2;
const key = new DirectionalLight('key', new Vector3(0.6, -0.8, -1), scene);
key.intensity = 1.6;
const lighting = document.querySelector<HTMLSelectElement>('#light')!;
const environments = addEnvironments(lighting);
const studio = { sky: '#ffffff', ground: '#000000', key: '#ffffff' };
const rim = new DirectionalLight('rim', new Vector3(-0.6, -0.3, 1), scene);
rim.diffuse = new Color3(0.2, 0.9, 1);
rim.intensity = 2;

function createGuideMaterial(name: string, accent: string): StandardMaterial {
    const material = new StandardMaterial(name, scene);
    material.diffuseColor = Color3.Black();
    material.specularColor = Color3.Black();
    material.emissiveColor = Color3.FromHexString(accent);
    return material;
}

function createStep(side: number, accent: string) {
    const surface = MeshBuilder.CreateBox('support', { width: 0.82, depth: 1.34, height: 0.25 }, scene);
    surface.position.x = side * 0.416;
    const material = new StandardMaterial('stone', scene);
    material.diffuseColor = Color3.FromHexString('#19212b');
    material.specularColor = Color3.Black();
    surface.material = material;
    const stripe = MeshBuilder.CreateBox('stripe', { width: 0.76, depth: 0.01, height: 0.016 }, scene);
    stripe.parent = surface;
    stripe.position.set(0, 0.08, 0.67);
    stripe.material = createGuideMaterial('trim', accent);
    return surface;
}

function slider(id: string, unit: string): HTMLInputElement {
    const input = document.querySelector<HTMLInputElement>('#' + id)!;
    const output = document.createElement('output');
    input.labels![0].append(output);
    const update = () => output.value = input.value + unit;
    input.oninput = update;
    update();
    return input;
}

const left = slider('left', ' cm');
const right = slider('right', ' cm');
const direction = slider('direction', '°');
const across = slider('across', ' cm');
const height = slider('height', ' cm');
const depth = slider('depth', ' cm');
const target = MeshBuilder.CreateTorus('target', { diameter: 0.25, thickness: 0.009, tessellation: 48 }, scene);
target.rotation.x = Math.PI / 2;
target.material = createGuideMaterial('target', '#ffc866');
target.isPickable = false;

function updateTarget(): void {
    target.setEnabled(reach.checked || gaze.checked);
    target.position.set(across.valueAsNumber / 100, height.valueAsNumber / 100, depth.valueAsNumber / 100);
}

for (const input of [across, height, depth, reach, gaze]) {
    input.addEventListener('input', updateTarget);
}
updateTarget();
const leftStep = createStep(-1, '#ffaf70');
const rightStep = createStep(1, '#75e4ce');
document.querySelector<HTMLButtonElement>('#level')!.onclick = () => {
    for (const input of [left, right]) {
        input.value = '0';
        input.dispatchEvent(new Event('input'));
    }
};

const origin = new TransformNode('feet', scene);
const foreground = new TransformNode('foreground', scene);
foreground.position.z = 0.84;
screenControl.onchange = () => foreground.setEnabled(screenControl.checked);
foreground.setEnabled(false);
let playing = true;
let interact = false;
play.onclick = () => {
    playing = !playing;
    play.textContent = playing ? 'Pause' : 'Play';
};
gesture.onclick = () => {
    if (!playing) {
        play.click();
    }
    interact = true;
};

let models: AdaptiveModels | undefined;
function updateLabel(element: Element, value: string): void {
    if (element.textContent !== value) {
        element.textContent = value;
    }
}

function updatePose(actor: AdaptiveModel, elapsedSeconds: number): void {
    const ground = { left: left.valueAsNumber / 100, right: right.valueAsNumber / 100 };
    leftStep.position.y = ground.left - 0.125;
    rightStep.position.y = ground.right - 0.125;
    const point = { x: target.position.x, y: target.position.y, z: target.position.z };
    actor.update({
        elapsedSeconds,
        speed: Number(gait.value),
        direction: direction.valueAsNumber * Math.PI / 180,
        action: interact ? 'Interact' : undefined,
        ground,
        reach: reach.checked ? point : undefined,
        gaze: gaze.checked ? point : undefined
    });
    interact = false;
}

function bindLighting(collection: AdaptiveModels): void {
    function lightPose() {
        const palette = environments.get(lighting.value);
        applyEnvironment(sky, key, palette ?? studio);
        collection.setEnvironment(palette);
    }
    lighting.onchange = lightPose;
    lightPose();
}

function selectGame(): void {
    engine.stopRenderLoop();
    models?.dispose();
    delete canvas.dataset.level;
    const asset = explorers[game.selectedIndex];
    if (!asset) {
        status.value = 'No game includes the explorer.';
        return;
    }
    const screen = catalog.find((entry): entry is StudioAsset =>
        entry.game === asset.game && 'levels' in entry && entry.id === 'fern-screen'
    );
    document.querySelector<HTMLElement>('#screen-control')!.hidden = !screen;
    const collection = new AdaptiveModels(scene, {
        files: { [asset.id]: asset.levels, ...screen ? { [screen.id]: screen.levels } : {} },
        baseUrl: './' + asset.game + '/',
        quality: modelQualityChoices[quality.selectedIndex],
        fetch,
        requestRedraw: () => {} // The orbit camera already draws continuously.
    });
    models = collection;
    bindLighting(collection);
    const panel = screen && collection.place(screen.id, foreground);
    document.querySelector('h1')!.textContent = asset.title;
    const actor = placeExplorer(collection, origin, asset.id);
    const outfit = new ExplorerOutfit(actor, scene);
    const dress = () => outfit.update({ headlamp: lamp.checked, shoulderGuard: guard.checked });
    lamp.onchange = guard.onchange = dress;
    dress();
    quality.onchange = () => collection.setQuality(modelQualityChoices[quality.selectedIndex]);
    engine.runRenderLoop(() => {
        const elapsedSeconds = playing ? Math.min(0.1, engine.getDeltaTime() / 1000) : 0;
        updatePose(actor, elapsedSeconds);
        collection.update(camera, elapsedSeconds);
        scene.render();
        if (actor.level !== undefined && canvas.dataset.level !== String(actor.level)) {
            canvas.dataset.level = String(actor.level);
        }
        status.value = actor.error?.message ?? (screenControl.checked ? panel?.error?.message : undefined) ??
            (actor.model ? asset.label + ' · LOD ' + actor.level : 'Loading explorer…');
        updateLabel(body, actor.baseClip ?? '—');
        updateLabel(count, String(actor.interactions));
        const grip = reach.checked ? actor.model?.joint('Grip.R') : undefined;
        updateLabel(
            reachError,
            grip ? (Vector3.Distance(grip.getAbsolutePosition(), target.position) * 100).toFixed(1) + ' cm' : '—'
        );
    });
}

game.replaceChildren(...explorers.map((asset) => new Option(asset.option, asset.game + '/' + asset.id)));
quality.replaceChildren(...modelQualityChoices.map((choice) => new Option(choice)));
game.onchange = selectGame;
selectGame();
document.querySelector('main')!.inert = false;
window.addEventListener('pagehide', (event) => {
    if (!event.persisted) {
        resize.disconnect();
        engine.dispose();
    }
});
