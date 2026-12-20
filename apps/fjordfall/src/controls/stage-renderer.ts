import * as THREE from 'three';

import type { PartTool } from '../parts/part-selection.ts';
import { cabinFurniture, createCompanionHouse } from '../scene/companions/homes/companion-house.ts';
import { CreationMesh } from '../scene/creations/creation-mesh.ts';
import { disposeTree } from '../scene/dispose-tree.ts';
import { setFixedSun, setSunlight } from '../scene/landscape/sunlight.ts';
import type { LifeStageView } from '../scene/life-performance.ts';
import { SurfaceAtlas } from '../scene/voxel-mesh.ts';
import type { CompanionHouse } from '../world/companion-choice.ts';
import type { WorldObject } from '../world/fjord-world.ts';

export interface TrickPose {
    readonly lift: number;
    readonly pitch?: number;
    readonly yaw: number;
    readonly roll: number;
}

export type PreviewDrawing = WorldObject | readonly [WorldObject, WorldObject, WorldObject];

export interface TrickStageView {
    readonly life: LifeStageView & { readonly model: CreationMesh; };
    readonly atlas: SurfaceAtlas;
    readonly animated: boolean;
    draw(pose: TrickPose, light?: 'Day' | 'Dusk' | 'Night'): void;
    showHome(design: CompanionHouse): void;
    dispose(): void;
}
export function createTrickStage(
    canvas: HTMLCanvasElement,
    drawing: PreviewDrawing,
    { level = 3, tool }: { level?: number; tool?: PartTool; } = {}
): TrickStageView {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: level > 0, alpha: true });
    let atlas: SurfaceAtlas | undefined;
    const models: CreationMesh[] = [];
    function dispose(failed = false) {
        for (const model of models) {
            model.dispose();
        }
        atlas?.material.dispose();
        atlas?.map.dispose();
        renderer.dispose();
        if (failed || !canvas.isConnected) {
            renderer.forceContextLoss();
        }
    }
    try {
        renderer.setPixelRatio(Math.min(devicePixelRatio, level === 0 ? 1 : 2));
        atlas = new SurfaceAtlas();
        for (const item of 'sketch' in drawing ? [drawing] : drawing) {
            models.push(new CreationMesh(item, atlas.material, tool));
        }
        const view = startStage(canvas, renderer, { pivots: models.map(createPivot), level });
        return {
            life: { ...view.life, model: models[0] },
            atlas,
            animated: models.some((model) => model.pieces.some((piece) => piece.surface.animated)),
            draw: view.draw,
            showHome: view.showHome,
            dispose() {
                view.stop();
                dispose();
            }
        };
    }
    catch (error) {
        dispose(true);
        throw error;
    }
}

function watchStage(canvas: HTMLCanvasElement, resize: () => void) {
    const observer = new ResizeObserver(resize);
    function stop() {
        canvas.removeEventListener('webglcontextrestored', resize);
        observer.disconnect();
    }
    try {
        observer.observe(canvas);
        canvas.addEventListener('webglcontextrestored', resize);
        resize();
    }
    catch (error) {
        stop();
        throw error;
    }
    return stop;
}

function removeHouse(house: THREE.Group) {
    house.removeFromParent();
    disposeTree(house);
}

interface StageModels {
    readonly pivots: THREE.Group[];
    readonly level: number;
}

function startStage(canvas: HTMLCanvasElement, renderer: THREE.WebGLRenderer, { pivots, level }: StageModels) {
    const pivot = pivots[0];
    const { scene, sun, ambient } = createStageScene(pivots);
    let paint: ReturnType<typeof paintFrame> | undefined;

    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 10);
    camera.position.z = 4;
    let house: THREE.Group | undefined;
    function resize() {
        const { clientWidth, clientHeight } = canvas;
        if (!clientWidth || !clientHeight) {
            return;
        }
        renderer.setSize(clientWidth, clientHeight, false);
        frameStage(camera, pivots, { aspect: clientWidth / clientHeight, house: !!house, paint });
        renderer.render(scene, camera);
    }

    const unwatch = watchStage(canvas, resize);
    return {
        life: { scene, camera, renderer, pivot },
        showHome(design: CompanionHouse) {
            if (house) {
                removeHouse(house);
            }
            house = createCompanionHouse(design);
            house.position.y = -1.34;
            scene.rotation.set(.18, -.17, 0);
            pivot.removeFromParent();
            seatDrawing(pivot, house.position.y, design);
            scene.add(house, pivot);
            resize();
        },
        draw({ lift, yaw, pitch, roll }: TrickPose, light?: 'Day' | 'Dusk' | 'Night') {
            if (light) {
                setFixedSun(sun);
                setSunlight({ sun, ambient }, light === 'Day' ? 1 : light === 'Dusk' ? .35 : 0, level);
                if (!paint && pivots.length === 1) {
                    paint = paintFrame(pivot);
                    if (pitch !== undefined) {
                        const span = Math.hypot(paint.width, paint.height);
                        paint = { width: span, height: span };
                    }
                    frameStage(camera, pivots, { aspect: camera.right / camera.top, house: false, paint });
                }
            }
            for (const drawing of pivots) {
                drawing.position.y = lift - .32;
                drawing.rotation.set(pitch ?? .15, yaw + .24, roll, 'ZXY');
            }
            renderer.render(scene, camera);
        },
        stop() {
            if (house) {
                removeHouse(house);
            }
            unwatch();
        }
    };
}

function createPivot(model: CreationMesh) {
    model.build(model.tool);
    if (model.face) {
        model.root.quaternion.copy(model.face.root.getWorldQuaternion(new THREE.Quaternion()).invert());
    }
    // Fit the whole rotation, including mounted parts, with room above for a hop.
    const bounds = new THREE.Box3().setFromObject(model.root, true);
    const pivot = new THREE.Group();
    model.root.position.copy(bounds.getCenter(new THREE.Vector3())).negate();
    pivot.add(model.root);
    pivot.scale.setScalar(2 / Math.max(.001, bounds.getSize(new THREE.Vector3()).length()));
    return pivot;
}

export function seatDrawing(pivot: THREE.Group, floor: number, design: CompanionHouse) {
    const { owner } = cabinFurniture(design);
    pivot.scale.setScalar(1);
    pivot.position.set(0, 0, 0);
    const bounds = new THREE.Box3().setFromObject(pivot, true);
    if (bounds.isEmpty()) {
        return;
    }
    const size = bounds.getSize(new THREE.Vector3());
    const scale = owner
        ? owner.span / Math.max(.001, size.x, size.y, size.z)
        : 1.58 / Math.max(.001, size.length());
    pivot.scale.setScalar(scale);
    pivot.position.set(owner?.x ?? 0, floor + (owner?.y ?? 0) - bounds.min.y * scale, owner?.z ?? 0);
}

// Frame the swept silhouette once so turns and finish comparisons keep the same scale.
function paintFrame(pivot: THREE.Group) {
    const size = new THREE.Box3().setFromObject(pivot, true).getSize(new THREE.Vector3());
    const width = Math.hypot(size.x, size.z);
    return { width, height: size.y * Math.cos(.15) + width * Math.sin(.15) };
}

function frameStage(
    camera: THREE.OrthographicCamera,
    pivots: THREE.Group[],
    { aspect, house, paint }: { aspect: number; house: boolean; paint?: ReturnType<typeof paintFrame>; }
) {
    camera.left = house ? -Math.max(2.45, aspect * 1.88) : -1.05 * Math.max(1, aspect * 1.35);
    if (paint) {
        camera.left = -.55 * Math.max(.001, paint.width, paint.height * aspect);
    }
    camera.right = -camera.left;
    if (pivots.length > 1) {
        camera.right = Math.max(pivots.length, aspect);
        camera.left = -camera.right;
        pivots.forEach((drawing, i) => {
            drawing.position.x = (2 * i + 1 - pivots.length) * camera.right / pivots.length;
        });
    }
    camera.top = camera.right / aspect;
    camera.bottom = -camera.top;
    camera.updateProjectionMatrix();
}

interface StageScene {
    readonly scene: THREE.Scene;
    readonly sun: THREE.DirectionalLight;
    readonly ambient: THREE.HemisphereLight;
}

function createStageScene(pivots: THREE.Group[]): StageScene {
    const scene = new THREE.Scene();
    const sun = new THREE.DirectionalLight(0xfff6da, 2.3);
    sun.position.set(-3, 6, 4);
    const ambient = new THREE.HemisphereLight(0xeefaff, 0xcbc0bc, 1.95);
    scene.add(...pivots, sun, ambient);
    return { scene, sun, ambient };
}
