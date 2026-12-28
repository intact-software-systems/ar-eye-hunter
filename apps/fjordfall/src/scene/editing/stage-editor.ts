import * as THREE from 'three';

import { groundLevel } from '../../terrain/voxel-world.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import type { BuildCamera } from '../camera/build-camera.ts';
import type { CameraView } from '../camera/camera-framing.ts';
import type { SceneStage } from '../rendering/scene-stage.ts';
import { stream } from '../rendering/stage-terrain.ts';
import { pickSurface } from './scene-picking.ts';
import { Workshop } from './workshop.ts';

interface MotionStage extends Pick<SceneStage, 'animation' | 'settle' | 'draw'> {
    readonly reducedMotion: Pick<MediaQueryList, 'matches'>;
}

type RevealStage = MotionStage & Pick<SceneStage, 'workshop' | 'objects' | 'scene' | 'disposed' | 'build'>;

export function edit(
    stage: SceneStage,
    options: Omit<BuildCamera.Workspace, 'companions'> & { companions?: readonly WorldObject[]; }
) {
    stage.contacts.visible = false;
    stage.playing = false;
    stage.smoke.reset();
    stage.worldEffect.reset();
    stage.lamps.reset();
    stage.village?.dispose();
    stage.village = undefined;
    stage.wind?.dispose();
    stage.wind = undefined;
    stage.shoreLife?.dispose();
    stage.shoreLife = undefined;
    stage.lastPlay = undefined;
    const { item, mode } = options;
    const floor = item && mode !== 'Create' ? stage.base(item) : 0;
    const opened = stage.build.open({
        ...options,
        cove: mode === 'Build' && !stage.terrain,
        terrain: stage.terrain,
        floor,
        companions: options.companions?.map((member) => ({ item: member, floor: stage.base(member) }))
    });
    if (mode === 'Build') {
        if (opened !== 'unchanged') {
            clearSelectionView(stage);
        }
        stage.scene.fog = stage.build.terrainPlacement ? null : stage.daylight.fog;
    }
    if (mode === 'Create' && item) {
        if (!stage.workshop) {
            stage.workshop = new Workshop();
            stage.scene.add(stage.workshop);
        }
        for (const node of stage.scene.children) {
            if (node instanceof THREE.Mesh) {
                node.visible = false;
            }
        }
        stage.selection.visible = false;
        stage.scene.background = stage.workshop.sky;
        stage.scene.fog = null;
        stage.workshop.frame(item);
        if (opened === 'fresh') {
            revealDrawing(stage, item.id, 'fresh');
        }
    }
    stream(stage, stage.build.center);
    if (opened !== 'fresh' || mode !== 'Create') {
        stage.draw();
    }
    return opened;
}

export function revealDrawing(stage: RevealStage, id: string, source: 'fresh' | 'replay') {
    const { workshop } = stage;
    const mesh = stage.objects.get(id)?.root;
    if (!workshop || !mesh || stage.scene.background !== workshop.sky || stage.disposed) {
        return;
    }
    finishMotion(stage);
    if (source === 'replay') {
        stage.build.snap('3D');
    }
    animate(stage, 800, (progress) => {
        workshop.reveal(mesh, progress);
        stage.build.reveal(progress);
    });
}

export function finishMotion(stage: MotionStage) {
    cancelAnimationFrame(stage.animation);
    stage.settle?.();
}

function animate(stage: MotionStage, duration: number, apply: (progress: number) => void) {
    const start = performance.now();
    const settle = () => {
        stage.settle = undefined;
        apply(1);
        stage.draw();
    };
    const frame = (time: number) => {
        const t = Math.max(0, time - start) / duration;
        if (stage.reducedMotion.matches || t >= 1) {
            settle();
            return;
        }
        apply(t * t * (3 - 2 * t));
        stage.draw();
        stage.animation = requestAnimationFrame(frame);
    };
    stage.settle = settle;
    frame(start);
}
export function snap(stage: SceneStage, view: CameraView) {
    finishMotion(stage);
    animate(stage, 300, (progress) => stage.build.snap(view, progress));
}
export function focus(stage: SceneStage, item: WorldObject | undefined) {
    finishMotion(stage);
    stage.build.focus(item, item && stage.scene.background !== stage.workshop?.sky ? stage.base(item) : 0);
    clearSelectionView(stage);
    stream(stage, stage.build.center);
    stage.scene.fog = item && !stage.build.terrainPlacement && stage.scene.background !== stage.workshop?.sky
        ? stage.daylight.fog
        : null;
    stage.draw();
}

function clearSelectionView({ build, objects, preview }: SceneStage) {
    const view = build.selectionView;
    if (!view || preview || objects.size < 2) {
        return;
    }
    // Use the same surface a tap would pick, stopping at the focused drawing.
    function centerHit() {
        const origin = build.camera.position;
        const direction = build.center.clone().sub(origin);
        const distance = direction.length();
        return pickSurface(new THREE.Raycaster(origin, direction.normalize(), 0, distance), objects)?.id;
    }
    const { item, yaw: original, alternatives } = view;
    const hit = centerHit();
    if (!hit || hit === item.id) {
        return;
    }
    // Look from the other side first, keeping terrain out of the sight line.
    for (const yaw of alternatives) {
        build.previewYaw(yaw);
        if (centerHit() === item.id) {
            build.flush();
            return;
        }
    }
    build.previewYaw(original);
}

export function survey(stage: SceneStage, point: GroundPoint) {
    const height = stage.terrain ? groundLevel(stage.terrain, point) : 0;
    stage.build.center.set(point.x, Math.max(0, height) * .6, point.z);
    orbit(stage, { horizontal: 0, vertical: 0, zoom: 1 });
}
interface Orbit {
    readonly horizontal: number;
    readonly vertical: number;
    readonly zoom: number;
}
export function orbit(stage: SceneStage, { horizontal, vertical, zoom }: Orbit) {
    finishMotion(stage);
    stage.build.orbit(horizontal, vertical, zoom);
    stream(stage, stage.build.center);
    stage.draw();
}
interface Pinch {
    readonly dx: number;
    readonly dy: number;
    readonly zoom: number;
}
export function pinch(stage: SceneStage, { dx, dy, zoom }: Pinch) {
    finishMotion(stage);
    stage.build.pan(dx, dy, stage.renderer.domElement.clientHeight);
    orbit(stage, { horizontal: 0, vertical: 0, zoom });
}
