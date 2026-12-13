import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js';
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js';
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js';
import { Texture } from '@babylonjs/core/Materials/Textures/texture.js';
import { Color3 } from '@babylonjs/core/Maths/math.color.js';
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js';
import '@babylonjs/core/Meshes/instancedMesh.js';
import { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js';
import type { Scene } from '@babylonjs/core/scene.js';

import type {
    ArenaLayoutProp,
    ArenaLayoutSpec,
    Vec3Tuple
} from '@ar-eye-hunter/arena-contracts.ts';
import type { AdaptiveModel, AdaptiveModels } from '../../../../../packages/game-assets/adaptive-models.ts';
import { applyEnvironment } from '../../../../../packages/game-assets/apply-environment.ts';
import type { GameLayout, LayoutEnvironment } from '../../../../../packages/game-assets/layout.ts';

import { ARENA_SCENE_THEME } from './arena-scene-theme.ts';
import { createMatrixGridTexture, createStadiumTexture } from './stadium-textures.ts';

interface ArenaWorldInput {
    readonly scene: Scene;
    readonly layout: ArenaLayoutSpec;
    readonly lanes: GameLayout | undefined;
    readonly nowMs: () => number;
    readonly models: AdaptiveModels;
}

const PROP_ACCENTS = {
    hazard: ARENA_SCENE_THEME.danger,
    portal: ARENA_SCENE_THEME.magenta,
    'bounce-pad': ARENA_SCENE_THEME.amber,
    ramp: ARENA_SCENE_THEME.cyan,
    cover: ARENA_SCENE_THEME.cyan
};

export function createArenaWorld({ scene, layout, lanes, models, nowMs }: ArenaWorldInput): ArenaShadows {
    const shadows = new ArenaShadows(scene);
    const size = layout.halfSize * 2;
    createArenaLights(scene, lanes?.environment);
    models.setEnvironment(lanes?.environment);
    createArenaFloor(scene, size, models);
    createArenaWalls(scene, layout.halfSize);
    const root = new TransformNode('arena-lanes', scene);
    const laneRings = new Map<string, Mesh>();
    for (const { placement, anchor, model } of models.placeLayout(root, lanes, size)) {
        if (placement.model === 'atlas-beacon') {
            shadows.attach(model, anchor, 2.4);
        }
        if (placement.model === 'signal-pillar') {
            const accent = placement.id.startsWith('magenta-') ? ARENA_SCENE_THEME.magenta : ARENA_SCENE_THEME.acid;
            const name = 'ring-' + placement.id;
            const source = laneRings.get(accent);
            const ring = source ? source.createInstance(name) : createLaneRing(scene, name, accent);
            ring.parent = anchor;
            ring.position.y = 4.25;
            ring.rotation.x = Math.PI / 2;
            // Lane rings face down the arena regardless of the decorative pillar's yaw.
            ring.rotation.y = -anchor.rotation.y;
            ring.isPickable = false;
            if (ring instanceof Mesh) {
                laneRings.set(accent, ring);
            }
        }
    }
    createArenaSigns(scene, layout.halfSize, nowMs);
    createLayoutProps(scene, layout, nowMs);
    return shadows;
}

function createLaneRing(scene: Scene, name: string, accent: string): Mesh {
    const ring = MeshBuilder.CreateTorus(name, { diameter: 2, thickness: 0.055, tessellation: 24 }, scene);
    const warning = accent === ARENA_SCENE_THEME.magenta;
    ring.material = createMatrixMaterial({
        scene,
        name: name + '-mat',
        diffuseHex: accent,
        emissiveHex: accent,
        emissiveScale: warning ? 0.86 : 1,
        alpha: warning ? 0.86 : 0.88
    });
    return ring;
}

export class ArenaShadows {
    private readonly shade: StandardMaterial;
    constructor(scene: Scene) {
        const opacity = new DynamicTexture('footprint', 64, scene);
        const paint = opacity.getContext();
        opacity.hasAlpha = true;
        for (let y = 0; y < 64; y++) {
            for (let x = 0; x < 64; x++) {
                const radius = Math.hypot(x - 32, y - 32) / 32;
                paint.fillStyle = 'rgba(0,0,0,' + Math.max(0, 1 - radius * radius) ** 2 + ')';
                paint.fillRect(x, y, 1, 1);
            }
        }
        opacity.update();
        this.shade = new StandardMaterial('contact', scene);
        this.shade.disableLighting = true;
        this.shade.opacityTexture = opacity;
    }

    attach(placement: AdaptiveModel, parent: TransformNode, size: number): void {
        const shadow = MeshBuilder.CreateGround(
            'contact-' + parent.name,
            { width: size, height: size },
            parent.getScene()
        );
        shadow.material = this.shade;
        shadow.position.y = 0.016;
        shadow.parent = parent;
        shadow.isPickable = false;
        const redraw = parent.getScene().onBeforeRenderObservable;
        const observer = redraw.add(() => {
            shadow.isVisible = !!placement.model?.isEnabled();
        });
        shadow.onDisposeObservable.addOnce(() => redraw.remove(observer));
    }
}

function createArenaFloor(scene: Scene, arenaSize: number, models: AdaptiveModels): void {
    const floorMaterial = createMatrixMaterial({
        scene,
        name: 'matrix-floor-mat',
        diffuseHex: '#8093b8',
        emissiveHex: '#e6efff',
        emissiveScale: 0.7,
        alpha: 1
    });
    const gridTexture = createMatrixGridTexture(scene);
    gridTexture.wrapU = Texture.WRAP_ADDRESSMODE;
    gridTexture.wrapV = Texture.WRAP_ADDRESSMODE;
    gridTexture.uScale = 8;
    gridTexture.vScale = 8;
    floorMaterial.diffuseTexture = gridTexture;

    floorMaterial.specularColor = new Color3(0.042, 0.10, 0.16);
    floorMaterial.specularPower = 48;

    const floor = MeshBuilder.CreateGround('floor', {
        width: arenaSize,
        height: arenaSize,
        subdivisions: 24
    }, scene);
    floor.material = floorMaterial;
    // Leave headroom for the key. The full-strength emissive grid saturates even in shade.
    models.addShadowFloor(floor, { material: floorMaterial, emissive: 0.14, diffuse: 0.67 });
}

function createArenaWalls(scene: Scene, halfSize: number): void {
    const wallMaterial = new StandardMaterial('stadium', scene);
    wallMaterial.disableLighting = true;

    wallMaterial.emissiveTexture = createStadiumTexture(scene);
    for (let side = 0; side < 4; side++) {
        const yaw = side * Math.PI / 2;
        const wall = MeshBuilder.CreatePlane('stands-' + side, { width: halfSize * 2, height: halfSize }, scene);
        wall.position.set(Math.sin(yaw) * halfSize, halfSize / 2, Math.cos(yaw) * halfSize);
        wall.rotation.y = yaw;
        wall.material = wallMaterial;
    }
}

function createArenaSigns(scene: Scene, halfSize: number, nowMs: () => number): void {
    createArenaRainPanels(scene, halfSize, nowMs);
    const front = halfSize - 1.05;
    const side = halfSize - 1.1;
    const signs = [
        {
            title: 'MORALE PATCH 404',
            detail: 'fun deprecated, proceed anyway',
            x: -halfSize * 0.4,
            z: front,
            yaw: Math.PI
        },
        { title: 'TERMS ACCEPTED', detail: 'you clicked by existing', x: 0, z: -front, yaw: 0 },
        { title: 'PRIVACY POLICY WITNESS', detail: 'it has seen enough', x: halfSize * 0.4, z: front, yaw: Math.PI },
        {
            title: 'COMPLIANCE ORB STORAGE',
            detail: 'please enjoy against policy',
            x: -side,
            z: halfSize * 0.05,
            yaw: Math.PI / 2
        },
        {
            title: 'EXIT INTERVIEW PORTAL',
            detail: 'survival is not a benefit',
            x: side,
            z: halfSize * 0.15,
            yaw: -Math.PI / 2
        }
    ];
    for (const [index, sign] of signs.entries()) {
        createHologramSign({
            scene,
            name: `matrix-sign-${index}`,
            title: sign.title,
            detail: sign.detail,
            position: [sign.x, 3.35, sign.z],
            rotationY: sign.yaw,
            accent: index % 2 === 0 ? ARENA_SCENE_THEME.acid : ARENA_SCENE_THEME.cyan
        });
    }
}

function createArenaLights(scene: Scene, environment: LayoutEnvironment | undefined): void {
    const hemi = new HemisphericLight('arena-hemi', new Vector3(0, 1, 0), scene);
    hemi.intensity = 1.12;
    const key = new DirectionalLight('concourse-amber', new Vector3(0.55, -0.65, 0.76), scene);
    key.intensity = 2.4;
    applyEnvironment(hemi, key, environment);
    const rim = new DirectionalLight('concourse-cyan', new Vector3(-0.7, -0.3, -1), scene);
    rim.intensity = 2.2;
    rim.diffuse = Color3.FromHexString('#42dbff');
}

function createLayoutProps(scene: Scene, layout: ArenaLayoutSpec, nowMs: () => number): void {
    const root = new TransformNode('arena-layout-props', scene);
    for (const prop of layout.props) {
        createLayoutProp(scene, root, { prop, nowMs });
    }

    for (const sign of layout.signs) {
        createHologramSign({
            scene,
            name: `layout-sign-${sign.id}`,
            title: sign.title,
            detail: sign.detail,
            position: sign.position,
            rotationY: sign.rotationY,
            accent: ARENA_SCENE_THEME.acid
        });
    }
}

function createLayoutProp(
    scene: Scene,
    root: TransformNode,
    { prop, nowMs }: ArenaWorldPropInput
): void {
    const color = PROP_ACCENTS[prop.kind];
    const material = createMatrixMaterial({
        scene,
        name: `layout-prop-${prop.id}-mat`,
        diffuseHex: prop.blocksShots ? ARENA_SCENE_THEME.glass : ARENA_SCENE_THEME.graphite,
        emissiveHex: color,
        emissiveScale: prop.kind === 'cover' ? 0.22 : 0.74,
        alpha: prop.kind === 'portal' ? 0.14 : prop.kind === 'cover' ? 0.92 : 0.76
    });

    const mesh = MeshBuilder.CreateBox(`layout-prop-${prop.id}`, {
        width: prop.size[0],
        height: prop.size[1],
        depth: prop.size[2]
    }, scene);
    mesh.parent = root;
    mesh.position = new Vector3(...prop.position);
    mesh.rotation.y = prop.rotationY ?? 0;
    mesh.material = material;

    if (prop.kind === 'portal') {
        createPortalRings({
            scene,
            name: `layout-portal-${prop.id}`,
            position: prop.position,
            accent: color,
            nowMs
        });
    }

    if (prop.label) {
        createHologramSign({
            scene,
            name: `layout-prop-sign-${prop.id}`,
            title: prop.label,
            detail: 'facilities says this is intentional',
            position: [prop.position[0], prop.position[1] + prop.size[1] * 0.72 + 0.9, prop.position[2]],
            rotationY: prop.rotationY ?? 0,
            accent: color
        });
    }
}

interface CreateMatrixMaterialInput {
    readonly scene: Scene;
    readonly name: string;
    readonly diffuseHex: string;
    readonly emissiveHex: string;
    readonly emissiveScale: number;
    readonly alpha: number;
}

export function createMatrixMaterial(
    { scene, name, diffuseHex, emissiveHex, emissiveScale, alpha }: CreateMatrixMaterialInput
): StandardMaterial {
    const material = new StandardMaterial(name, scene);
    material.diffuseColor = Color3.FromHexString(diffuseHex);
    material.emissiveColor = Color3.FromHexString(emissiveHex).scale(emissiveScale);
    material.specularColor = Color3.FromHexString(ARENA_SCENE_THEME.white).scale(0.14);
    material.alpha = alpha;
    material.backFaceCulling = alpha >= 1;
    return material;
}

interface CreateCodeRainPanelInput {
    readonly scene: Scene;
    readonly name: string;
    readonly position: Vec3Tuple;
    readonly rotationY: number;
    readonly width: number;
    readonly height: number;
    readonly seed: number;
    readonly nowMs: () => number;
}

function createCodeRainPanel(
    { scene, name, position, rotationY, width, height, seed, nowMs }: CreateCodeRainPanelInput
): void {
    const texture = new DynamicTexture(`${name}-texture`, { width: 512, height: 512 }, scene);
    texture.hasAlpha = true;
    const paint = texture.getContext();
    paint.clearRect(0, 0, 512, 512);
    paint.fillStyle = 'rgba(0, 18, 13, 0.72)';
    paint.fillRect(0, 0, 512, 512);
    paint.font = '22px ui-monospace, SFMono-Regular, Menlo, monospace';
    for (let x = 12; x < 512; x += 28) {
        for (let y = -20; y < 532; y += 32) {
            const value = (x * 11 + y * 5 + seed * 31) % 16;
            paint.globalAlpha = 0.18 + ((x + y + seed) % 7) * 0.075;
            paint.fillStyle = value % 5 === 0 ? ARENA_SCENE_THEME.cyan : ARENA_SCENE_THEME.acid;
            paint.fillText(value.toString(16).toUpperCase(), x, y + ((seed * 9 + x) % 32));
        }
    }
    paint.globalAlpha = 0.58;
    paint.strokeStyle = ARENA_SCENE_THEME.cyan;
    paint.lineWidth = 3;
    paint.strokeRect(6, 6, 500, 500);
    paint.globalAlpha = 1;
    texture.update();

    const material = new StandardMaterial(`${name}-mat`, scene);
    material.diffuseTexture = texture;
    material.emissiveTexture = texture;
    material.opacityTexture = texture;
    material.backFaceCulling = false;
    material.alpha = 0.78;

    const panel = MeshBuilder.CreatePlane(name, { width, height }, scene);
    panel.position = new Vector3(...position);
    panel.rotation.y = rotationY;
    panel.material = material;

    scene.onBeforeRenderObservable.add(() => {
        panel.position.y = position[1] + Math.sin(nowMs() / 780 + seed) * 0.08;
    });
}

interface CreateHologramSignInput {
    readonly scene: Scene;
    readonly name: string;
    readonly title: string;
    readonly detail: string;
    readonly position: Vec3Tuple;
    readonly rotationY: number;
    readonly accent: string;
}

function createHologramSign(
    { scene, name, title, detail, position, rotationY, accent }: CreateHologramSignInput
): void {
    const texture = new DynamicTexture(`${name}-texture`, { width: 768, height: 256 }, scene);
    texture.hasAlpha = true;
    drawMatrixPanel({ texture, title, detail, accent });

    const material = new StandardMaterial(`${name}-mat`, scene);
    material.diffuseTexture = texture;
    material.emissiveTexture = texture;
    material.opacityTexture = texture;
    material.backFaceCulling = false;
    material.alpha = 0.9;

    const sign = MeshBuilder.CreatePlane(name, { width: 5.8, height: 1.45 }, scene);
    sign.position = new Vector3(...position);
    sign.rotation.y = rotationY;
    sign.material = material;
}

interface CreatePortalRingsInput {
    readonly scene: Scene;
    readonly name: string;
    readonly position: Vec3Tuple;
    readonly accent: string;
    readonly nowMs: () => number;
}

function createPortalRings({ scene, name, position, accent, nowMs }: CreatePortalRingsInput): void {
    const root = new TransformNode(name, scene);
    root.position = new Vector3(...position);

    const primary = createMatrixMaterial({
        scene,
        name: `${name}-primary`,
        diffuseHex: accent,
        emissiveHex: accent,
        emissiveScale: 1,
        alpha: 0.84
    });
    const secondary = createMatrixMaterial({
        scene,
        name: `${name}-secondary`,
        diffuseHex: ARENA_SCENE_THEME.acid,
        emissiveHex: ARENA_SCENE_THEME.acid,
        emissiveScale: 0.84,
        alpha: 0.64
    });

    for (let i = 0; i < 3; i += 1) {
        const ring = MeshBuilder.CreateTorus(`${name}-ring-${i}`, {
            diameter: 2.6 + i * 0.66,
            thickness: 0.035 + i * 0.012,
            tessellation: 48
        }, scene);
        ring.parent = root;
        ring.rotation.x = Math.PI / 2 + i * 0.4;
        ring.rotation.y = i * 0.7;
        ring.material = i === 1 ? secondary : primary;
    }

    scene.onBeforeRenderObservable.add(() => {
        root.rotation.y += 0.005;
        root.rotation.z = Math.sin(nowMs() / 900) * 0.08;
    });
}

interface DrawMatrixPanelInput {
    readonly texture: DynamicTexture;
    readonly title: string;
    readonly detail: string;
    readonly accent: string;
}

export function drawMatrixPanel({ texture, title, detail, accent }: DrawMatrixPanelInput): void {
    const paint = texture.getContext();
    paint.clearRect(0, 0, 768, 256);
    paint.fillStyle = 'rgba(1, 8, 8, 0.86)';
    paint.fillRect(0, 0, 768, 256);
    paint.strokeStyle = accent;
    paint.lineWidth = 7;
    paint.strokeRect(12, 12, 744, 232);
    paint.fillStyle = accent;
    paint.font = '700 42px ui-monospace, SFMono-Regular, Menlo, monospace';
    paint.fillText(title.slice(0, 24), 38, 94);
    paint.fillStyle = ARENA_SCENE_THEME.white;
    paint.font = '500 30px system-ui, sans-serif';
    paint.fillText(detail.slice(0, 42), 40, 152);
    paint.fillStyle = 'rgba(73, 255, 134, 0.42)';
    paint.font = '18px ui-monospace, SFMono-Regular, Menlo, monospace';
    paint.fillText('AUDIT TRAIL: definitely fine', 42, 210);
    texture.update();
}

interface ArenaBillboardInput {
    readonly scene: Scene;
    readonly name: string;
    readonly textureSize: { readonly width: number; readonly height: number; };
    readonly size: { readonly width: number; readonly height: number; };
    readonly position: Vec3Tuple;
    readonly parent?: TransformNode;
}

export interface ArenaBillboard {
    readonly label: Mesh;
    readonly labelTexture: DynamicTexture;
    readonly labelMaterial: StandardMaterial;
}

export function createArenaBillboard(input: ArenaBillboardInput): ArenaBillboard {
    const labelTexture = new DynamicTexture(`${input.name}-texture`, input.textureSize, input.scene);
    labelTexture.hasAlpha = true;
    const labelMaterial = new StandardMaterial(`${input.name}-mat`, input.scene);
    labelMaterial.diffuseTexture = labelTexture;
    labelMaterial.emissiveTexture = labelTexture;
    labelMaterial.opacityTexture = labelTexture;
    labelMaterial.backFaceCulling = false;
    const label = MeshBuilder.CreatePlane(input.name, input.size, input.scene);
    label.position = new Vector3(...input.position);
    label.parent = input.parent ?? null;
    label.billboardMode = Mesh.BILLBOARDMODE_ALL;
    label.material = labelMaterial;
    return { label, labelTexture, labelMaterial };
}

const MATRIX_RAIN_PANELS = [{
    name: 'matrix-rain-north-a',
    positionScale: [-0.32, 1],
    positionOffset: [0, -0.42],
    rotationY: Math.PI,
    width: 11.8,
    height: 4.2,
    seed: 1
}, {
    name: 'matrix-rain-north-b',
    positionScale: [0.32, 1],
    positionOffset: [0, -0.42],
    rotationY: Math.PI,
    width: 11.8,
    height: 4.2,
    seed: 2
}, {
    name: 'matrix-rain-south-a',
    positionScale: [-0.32, -1],
    positionOffset: [0, 0.42],
    rotationY: 0,
    width: 11.8,
    height: 4.2,
    seed: 3
}, {
    name: 'matrix-rain-south-b',
    positionScale: [0.32, -1],
    positionOffset: [0, 0.42],
    rotationY: 0,
    width: 11.8,
    height: 4.2,
    seed: 4
}, {
    name: 'matrix-rain-east',
    positionScale: [1, 0],
    positionOffset: [-0.42, 0],
    rotationY: -Math.PI / 2,
    width: 15.5,
    height: 4.4,
    seed: 5
}, {
    name: 'matrix-rain-west',
    positionScale: [-1, 0],
    positionOffset: [0.42, 0],
    rotationY: Math.PI / 2,
    width: 15.5,
    height: 4.4,
    seed: 6
}] as const;

function createArenaRainPanels(scene: Scene, halfSize: number, nowMs: () => number): void {
    for (const panel of MATRIX_RAIN_PANELS) {
        createCodeRainPanel({
            scene,
            name: panel.name,
            position: [
                halfSize * panel.positionScale[0] + panel.positionOffset[0],
                2.85,
                halfSize * panel.positionScale[1] + panel.positionOffset[1]
            ],
            rotationY: panel.rotationY,
            width: panel.width,
            height: panel.height,
            seed: panel.seed,
            nowMs
        });
    }
}

interface ArenaWorldPropInput {
    readonly prop: ArenaLayoutProp;
    readonly nowMs: () => number;
}
