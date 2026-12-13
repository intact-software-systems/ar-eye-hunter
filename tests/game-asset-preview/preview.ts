import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import type { LayoutPlacement } from '../../packages/game-assets/layout.ts';
import {
    modelProfiles,
    modelQualityChoices,
    resolveModelLevel,
    resolveModelQuality
} from '../../packages/game-assets/model-quality.ts';
import type { LayoutPose } from '../../scripts/prepare-game-assets/read-game-layouts.ts';

import { InspectedLayout } from './inspected-layout.ts';
import { readStudioModel, type InspectedModel } from './inspected-model.ts';
import { PlacementEditor } from './placement-editor.ts';
import { startCollectionSearch } from './start-collection-search.ts';
import { startLighting } from './start-lighting.ts';
import { catalog, toTitle } from './studio-catalog.ts';
import { ViewportComparison } from './viewport-comparison.ts';
import type { StudioAsset, StudioLayout } from './vite.config.ts';

interface LayerItem {
    readonly pose: LayoutPose | LayoutPlacement;
    readonly title: string;
    readonly details: Readonly<Record<string, string>>;
}

interface LayoutLayer {
    readonly id: string;
    readonly label: string;
    readonly countName: string;
    readonly group: THREE.Group;
    readonly items: readonly LayerItem[];
}

const stage = document.querySelector<HTMLElement>('#stage')!;
const status = document.querySelector<HTMLOutputElement>('#status')!;
const game = document.querySelector<HTMLSelectElement>('#game')!;
const placement = document.querySelector<HTMLSelectElement>('#placement')!;
const layers = document.querySelector<HTMLElement>('#layers')!;
const pose = document.querySelector<HTMLElement>('#pose')!;
const gridLabel = document.querySelector<HTMLElement>('#grid')!;
const quality = document.querySelector<HTMLSelectElement>('#quality')!;
const level = document.querySelector<HTMLSelectElement>('#level')!;
const reset = document.querySelector<HTMLButtonElement>('#reset')!;
const light = document.querySelector<HTMLSelectElement>('#light')!;
const surface = document.querySelector<HTMLSelectElement>('#surface')!;
const wire = document.querySelector<HTMLInputElement>('#wire')!;
const bones = document.querySelector<HTMLInputElement>('#bones')!;
const sockets = document.querySelector<HTMLInputElement>('#sockets')!;
const clip = document.querySelector<HTMLSelectElement>('#clip')!;
const play = document.querySelector<HTMLButtonElement>('#play')!;
const scrub = document.querySelector<HTMLInputElement>('#scrub')!;
const time = document.querySelector<HTMLOutputElement>('#time')!;
const metrics = document.querySelector('#metrics')!;
const maps = document.querySelector('#maps div')!;
const collection = document.querySelector('nav')!;
const comparison = new ViewportComparison();
const editor = new PlacementEditor();

const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const canvas = renderer.domElement;
canvas.setAttribute('aria-label', 'Three.js model');
stage.append(canvas);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, .01, 120);
const controls = new OrbitControls(camera, canvas);
controls.maxPolarAngle = Math.PI * .91;
const gridDivisions = 24;
const grid = new THREE.GridHelper(gridDivisions, gridDivisions, 0x729cac, 0x486579);
scene.add(grid);

let current: InspectedModel | undefined;
let layout: InspectedLayout | undefined;
let selection: StudioAsset | undefined;
let request = 0;
let playing = false;
let last = 0;
let needsFraming = true;

function startStudio() {
    clearModel();
    showCollection();

    level.onchange = () => {
        quality.value = 'custom';
        document.querySelector('#profile')!.textContent = 'Manual detail';
        void loadLevel();
    };
    startLighting(light, scene);
    for (const control of [wire, surface, bones, sockets]) {
        control.onchange = inspect;
    }
    clip.onchange = () => {
        current?.pose(clip.value, 0);
        updateTimeline();
    };
    play.onclick = () => togglePlayback(!playing);
    scrub.oninput = () => {
        togglePlayback(false);
        current?.pose(clip.value, scrub.valueAsNumber);
        updateTimeline();
    };
    reset.onclick = resetView;

    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    renderer.setAnimationLoop(render);
    window.addEventListener('pagehide', (event) => {
        if (event.persisted) {
            return;
        }
        request++;
        observer.disconnect();
        renderer.setAnimationLoop(null);
        clearModel();
        controls.dispose();
        grid.dispose();
        scene.environment?.dispose();
        renderer.dispose();
    });
}

function entryKey(asset: StudioAsset | StudioLayout) {
    return 'placements' in asset ? 'layout:' + asset.id : asset.id;
}

function showCollection() {
    for (const choice of modelQualityChoices) {
        quality.add(new Option(toTitle(choice), choice));
    }
    quality.add(new Option('Custom', 'custom'));
    quality.options[quality.length - 1].disabled = true;
    quality.value = 'ultra';
    const entries = new Map(catalog.map((asset) => [entryKey(asset), asset]));
    for (const [id, asset] of entries) {
        const button = document.createElement('button');
        button.textContent = toTitle(asset.id);
        button.value = id;
        button.onclick = () => selectAsset(id);
        collection.append(button);
    }
    startCollectionSearch(collection, ({ asset, action }) => selectAsset(entryKey(asset), asset.game, action));
    const initial = catalog.find((asset) => 'attachments' in asset && asset.attachments.length) ??
        catalog[0];
    if (initial) {
        selectAsset(entryKey(initial));
    }
    else {
        game.disabled = quality.disabled = level.disabled = true;
        status.textContent = 'No assets selected by any game.';
    }
}

function selectAsset(id: string, preferredGame = game.value, action?: string) {
    const consumers = catalog.filter((asset) => entryKey(asset) === id);
    game.replaceChildren(...consumers.map((asset) => new Option(asset.label, asset.game)));
    if (consumers.some((asset) => asset.game === preferredGame)) {
        game.value = preferredGame;
    }
    for (const button of collection.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.value === id));
    }
    document.querySelector('h1')!.textContent = toTitle(consumers[0].id);
    document.querySelector('#consumers')!.textContent = 'Used in ' +
        consumers.map((asset) => asset.label).join(' and ');
    const changed = selection?.id !== id;
    if (changed || action !== undefined) {
        togglePlayback(false);
        clip.replaceChildren();
        if (action !== undefined) {
            clip.add(new Option(action, action));
        }
        scrub.value = '0';
    }
    if (changed) {
        needsFraming = true;
        surface.replaceChildren();
        bones.checked = sockets.checked = false;
    }
    game.onchange = () => selectBuild(id);
    selectBuild(id);
}

function selectBuild(id: string) {
    const asset = catalog.find((asset) => entryKey(asset) === id && asset.game === game.value);
    if (!asset) {
        return;
    }
    document.body.toggleAttribute('data-layout', 'placements' in asset);
    if ('placements' in asset) {
        selection = undefined;
        void loadLayout(asset);
        return;
    }
    selection = asset;
    quality.onchange = () => selectProfile(asset);
    const previous = level.selectedIndex;
    level.replaceChildren(...asset.levels.map((_, i) => new Option('LOD ' + i)));
    if (quality.value === 'custom' && previous < level.length) {
        level.selectedIndex = previous;
        void loadLevel();
    }
    else {
        selectProfile(asset);
    }
}

function selectProfile(asset: StudioAsset) {
    const choice = modelQualityChoices.find((choice) => choice === quality.value) ?? 'ultra';
    quality.value = choice;
    const maxTextureSize = renderer.capabilities.maxTextureSize;
    const memoryGB = 'deviceMemory' in navigator && typeof navigator.deviceMemory === 'number'
        ? navigator.deviceMemory
        : undefined;
    const profile = resolveModelQuality(choice, { maxTextureSize, cores: navigator.hardwareConcurrency, memoryGB });
    document.querySelector('#profile')!.textContent = `${toTitle(profile)} close-up · ${
        modelProfiles[profile].textureSize
    }px limit`;
    const index = resolveModelLevel({
        levels: asset.levels,
        quality: profile,
        pixels: Infinity,
        previous: undefined,
        maxTextureSize
    });
    level.selectedIndex = index ?? -1;
    void loadLevel();
}

async function loadLevel() {
    const token = ++request;
    clearModel();
    const index = level.selectedIndex;
    const asset = selection;
    const cost = asset?.levels[index];
    if (!asset || !cost) {
        status.textContent = 'No compatible level. Choose a different profile.';
        return;
    }
    status.textContent = 'Loading…';
    try {
        const loaded = await readStudioModel(asset.game, cost.file, asset.attachments);
        if (token !== request) {
            loaded.dispose();
            return;
        }
        current = loaded;
        scene.add(loaded.model.scene, loaded.skeleton);
        if (needsFraming) {
            resetView();
            needsFraming = false;
        }
        showModel(loaded, cost);
        comparison.enable();
        status.textContent = `LOD ${index} · ${
            cost.triangles.toLocaleString('en-US')
        } triangles · ${loaded.skeleton.bones.length} joints`;
    }
    catch (error) {
        if (token !== request) {
            return;
        }
        clearModel();
        status.textContent = `Cannot load ${toTitle(asset.id)}. Choose the model to retry.`;
        console.error(error);
    }
}

async function loadLayout(asset: StudioLayout) {
    const token = ++request;
    clearModel();
    document.querySelector('#profile')!.textContent = 'Layout · Full detail';
    status.textContent = 'Loading…';
    const loaded = new InspectedLayout(asset);
    try {
        await loaded.load();
        if (request !== token) {
            loaded.dispose();
            return;
        }
        layout = loaded;
        scene.add(loaded.root);
        const spacing = asset.referenceSpanMetres === undefined ? 1 : asset.referenceSpanMetres / gridDivisions;
        grid.scale.setScalar(spacing);
        gridLabel.textContent = Number(spacing.toPrecision(5)) + ' m grid · X red · Y green · Z blue';
        resetView();
        reset.disabled = light.disabled = false;
        showLayerControls(loaded);
        comparison.enable();
    }
    catch (error) {
        loaded.dispose();
        if (token === request) {
            status.textContent = `Cannot load ${toTitle(asset.id)}. Choose the layout to retry.`;
            console.error(error);
        }
    }
}

function toLayoutLayers(loaded: InspectedLayout): LayoutLayer[] {
    const { asset } = loaded;
    return [
        {
            id: 'models',
            label: 'Models',
            countName: 'placement',
            group: loaded.models,
            items: asset.placements.map((pose) => ({
                pose,
                title: 'Placement data',
                details: { Model: toTitle(pose.model) }
            }))
        },
        {
            id: 'spawns',
            label: 'Proposed spawns',
            countName: 'proposed spawn',
            group: loaded.spawns,
            items: asset.spawns.map((pose) => ({ pose, title: 'Proposed spawn', details: { Facing: 'Local +Z' } }))
        },
        {
            id: 'interactions',
            label: 'Interactions',
            countName: 'interaction',
            group: loaded.interactions,
            items: asset.interactions.map((pose) => ({
                pose,
                title: 'Interaction anchor',
                details: { Action: pose.action, Facing: 'Local +Z' }
            }))
        },
        {
            id: 'collision-boxes',
            label: 'Collision boxes',
            countName: 'collision box',
            group: loaded.collisionBoxes,
            items: asset.collisionBoxes.map((pose) => ({ pose, title: 'Collision box', details: {} }))
        },
        {
            id: 'navigation-surfaces',
            label: 'Navigation surfaces',
            countName: 'navigation surface',
            group: loaded.navigationSurfaces,
            items: asset.navigationSurfaces.map((pose) => ({ pose, title: 'Navigation surface', details: {} }))
        },
        {
            id: 'lighting-markers',
            label: 'Lighting markers',
            countName: 'lighting marker',
            group: loaded.lightingMarkers,
            items: asset.lightingMarkers.map((pose) => ({
                pose,
                title: 'Lighting marker',
                details: { Colour: pose.color }
            }))
        }
    ];
}

function showLayerControls(loaded: InspectedLayout) {
    const available = toLayoutLayers(loaded).filter((layer) => layer.items.length);
    layers.hidden = available.length === 1;
    document.querySelector('#choice')!.textContent = layers.hidden ? 'Placement' : 'Inspect';
    for (const layer of available) {
        if (layers.hidden) {
            break;
        }
        const label = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.id = layer.id;
        input.checked = true;
        input.onchange = () => {
            layer.group.visible = input.checked;
            showLayers(loaded, available);
        };
        label.append(input, ' ' + layer.label);
        layers.append(label);
    }
    showLayers(loaded, available);
}

function showLayers(loaded: InspectedLayout, available: readonly LayoutLayer[]) {
    const visible = available.filter((layer) => layer.group.visible);
    const items = visible.flatMap((layer) => layer.items);
    const previous = placement.value;
    placement.replaceChildren(...items.map(({ pose }) => new Option(pose.anchor, pose.id)));
    if (items.some(({ pose }) => pose.id === previous)) {
        placement.value = previous;
    }
    placement.disabled = !items.length;
    const counts = visible.map(({ items, countName }) =>
        items.length + ' ' + countName + (items.length === 1 ? '' : countName.endsWith('x') ? 'es' : 's')
    );
    status.textContent = items.length ? [...counts, loaded.asset.label].join(' · ') : 'Select a layer to inspect.';
    const refresh = () => showPose(loaded, items[placement.selectedIndex]);
    placement.onchange = refresh;
    refresh();
}

function showPose(loaded: InspectedLayout, item: LayerItem | undefined) {
    editor.clear();
    loaded.select(placement.value);
    pose.textContent = item?.title ?? 'No selection';
    if (!item) {
        showMetrics(loaded.bounds, {});
        return;
    }
    if ('model' in item.pose) {
        editor.show(loaded, item.pose, (anchor) => showPoseMetrics(loaded, item, anchor));
    }
    else {
        showPoseMetrics(loaded, item, item.pose);
    }
}

function showPoseMetrics(loaded: InspectedLayout, item: LayerItem, anchor: LayoutPose) {
    showMetrics(loaded.bounds, {
        ID: anchor.id,
        ...item.details,
        XYZ: formatMetres(anchor.translation),
        Yaw: THREE.MathUtils.radToDeg(anchor.yaw).toFixed(1) + '°',
        ...toPoseSize(anchor)
    });
}

function toPoseSize(anchor: LayoutPose): Readonly<Record<string, string>> {
    if ('dimensions' in anchor) {
        const label = anchor.dimensions.length === 2 ? 'Size XZ' : 'Size XYZ';
        return { [label]: formatMetres(anchor.dimensions) };
    }
    if ('color' in anchor) {
        return { Radius: formatMetres([anchor.scale]) };
    }
    return { Scale: anchor.scale.toFixed(3) };
}

function formatMetres(values: readonly number[]) {
    return values.map((value) => value.toFixed(3)).join(', ') + ' m';
}

function clearModel() {
    comparison.clear();
    editor.clear();
    layout?.dispose();
    layout = undefined;
    grid.scale.setScalar(1);
    gridLabel.textContent = '';
    layers.hidden = true;
    pose.textContent = 'Placement data';
    layers.replaceChildren();
    placement.onchange = null;
    placement.replaceChildren();
    placement.disabled = true;
    current?.dispose();
    current = undefined;
    delete canvas.dataset.bounds;
    metrics.replaceChildren();
    time.textContent = '';
    maps.replaceChildren();
    for (const control of [play, clip, scrub, bones, sockets, surface, wire, reset, light]) {
        control.disabled = true;
    }
}

function showModel(loaded: InspectedModel, cost: StudioAsset['levels'][number]) {
    showMeasurements(loaded, cost);
    restoreAnimation(loaded);
    bones.disabled = !loaded.skeleton.bones.length;
    sockets.disabled = !loaded.markers.length;
    wire.disabled = reset.disabled = light.disabled = false;
    showMaps(loaded);
    inspect();
}

function showMeasurements(loaded: InspectedModel, cost: StudioAsset['levels'][number]) {
    const { bounds } = loaded;
    showMetrics(bounds, {
        Triangles: cost.triangles.toLocaleString('en-US'),
        Joints: loaded.skeleton.bones.length,
        GLB: toSize(cost.bytes),
        'Textures + mips': toSize(cost.textureBytes),
        'Max edge': cost.textureSize + ' px',
        Height: (bounds.max.y - bounds.min.y).toFixed(3) + ' m'
    });
}

function showMetrics(bounds: THREE.Box3, measures: Readonly<Record<string, string | number>>) {
    metrics.replaceChildren();
    canvas.dataset.bounds = [...bounds.min.toArray(), ...bounds.max.toArray()].map((value) =>
        Math.round(value * 1000) / 1000
    ).join(',');
    for (const [label, value] of Object.entries(measures)) {
        const row = document.createElement('div');
        const term = document.createElement('dt');
        const detail = document.createElement('dd');
        term.textContent = label;
        detail.textContent = String(value);
        row.append(term, detail);
        metrics.append(row);
    }
}

function restoreAnimation(loaded: InspectedModel) {
    const previous = clip.value;
    clip.replaceChildren(...loaded.model.animations.map((action) => new Option(action.name, action.name)));
    if (loaded.model.animations.some((action) => action.name === previous)) {
        clip.value = previous;
    }
    else {
        scrub.value = '0';
    }
    loaded.pose(clip.value, scrub.valueAsNumber);
    play.disabled = clip.disabled = scrub.disabled = !loaded.action;
    updateTimeline();
}

function showMaps(loaded: InspectedModel) {
    const previous = surface.value;
    surface.replaceChildren(new Option('Material'));
    surface.disabled = !loaded.maps.size;
    for (const [label, map] of loaded.maps) {
        const thumb = document.createElement('canvas');
        thumb.width = 144;
        thumb.height = 84;
        if (map.image instanceof ImageBitmap || map.image instanceof HTMLImageElement) {
            thumb.getContext('2d')?.drawImage(map.image, 0, 0, 144, 84);
        }
        const button = document.createElement('button');
        button.append(thumb, label);
        button.onclick = () => {
            surface.value = label;
            inspect();
        };
        maps.append(button);
        surface.add(new Option(label));
    }
    if (!loaded.maps.size) {
        maps.textContent = 'No maps';
    }
    if (loaded.maps.has(previous)) {
        surface.value = previous;
    }
}

function inspect() {
    if (!current) {
        return;
    }
    current.inspectSurface(surface.value, wire.checked);
    current.skeleton.visible = bones.checked;
    for (const marker of current.markers) {
        marker.visible = sockets.checked;
    }
    for (const button of maps.querySelectorAll('button')) {
        button.setAttribute('aria-pressed', String(button.textContent === surface.value));
    }
}

function togglePlayback(active: boolean) {
    playing = active;
    play.textContent = playing ? 'Pause' : 'Play';
}

function updateTimeline() {
    const action = current?.action;
    if (!action) {
        time.textContent = 'Static';
        return;
    }
    const duration = action.getClip().duration;
    scrub.value = String(action.time / duration);
    time.textContent = action.time.toFixed(2) + ' / ' + duration.toFixed(2) + ' s';
}

function resetView() {
    const bounds = layout?.bounds ?? current?.bounds;
    if (!bounds) {
        return;
    }
    bounds.getCenter(controls.target);
    const offset = layout?.asset.referenceSpanMetres !== undefined
        ? new THREE.Vector3(.12, .63, .42)
        : new THREE.Vector3(.4, .21, .92);
    const size = bounds.getSize(new THREE.Vector3());
    const distance = computeViewDistance(size, offset, camera);
    camera.position.copy(controls.target).addScaledVector(offset.normalize(), distance);
    camera.far = Math.max(120, distance * 3);
    camera.updateProjectionMatrix();
    controls.update();
}

function computeViewDistance(size: THREE.Vector3, offset: THREE.Vector3, camera: THREE.PerspectiveCamera) {
    const back = offset.clone().normalize();
    const right = new THREE.Vector3().crossVectors(camera.up, back).normalize();
    const up = new THREE.Vector3().crossVectors(back, right);
    const vertical = Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2);
    const horizontal = vertical * camera.aspect;
    // Keep the usual studio composition unless a near corner needs more room.
    let distance = offset.length() * Math.max(size.y * 2.38, Math.hypot(size.x, size.z) * 2.3 / camera.aspect);
    for (const x of [-size.x, size.x]) {
        for (const y of [-size.y, size.y]) {
            for (const z of [-size.z, size.z]) {
                const corner = new THREE.Vector3(x, y, z).multiplyScalar(.5);
                const fit = Math.max(Math.abs(corner.dot(right)) / horizontal, Math.abs(corner.dot(up)) / vertical);
                distance = Math.max(distance, corner.dot(back) + Math.max(camera.near * 2, fit * 1.08));
            }
        }
    }
    return distance;
}

function resize() {
    const { clientWidth, clientHeight } = stage;
    if (!clientWidth || !clientHeight) {
        return;
    }
    renderer.setSize(clientWidth, clientHeight, false);
    camera.aspect = clientWidth / clientHeight;
    camera.updateProjectionMatrix();
    resetView();
}

function render(now: number) {
    if (playing && current) {
        current.mixer.update((now - last) * .001);
        updateTimeline();
    }
    last = now;
    renderer.render(scene, camera);
    comparison.captureRequestedFrame(canvas);
}

function toSize(bytes: number) {
    return bytes < 1000000 ? (bytes / 1000).toFixed(1) + ' kB' : (bytes / 1000000).toFixed(2) + ' MB';
}

startStudio();
