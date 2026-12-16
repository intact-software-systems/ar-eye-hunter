import * as THREE from 'three';

import { groundLevel } from '../../terrain/voxel-world.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import { BuildCamera } from '../camera/build-camera.ts';
import { type CameraView } from '../camera/camera-framing.ts';
import { Workshop } from './workshop.ts';

import type { SceneStage } from '../rendering/scene-stage.ts';
import { stream } from '../rendering/stage-terrain.ts';
export function edit(
    stage: SceneStage,
    options: Omit<BuildCamera.Workspace, 'companions'> & { companions?: readonly WorldObject[]; }
) {
    stage.contacts.visible = false;
    stage.playing = false;
    stage.smoke.reset();
    stage.worldEffect.reset();
    stage.lamps.reset();
    stage.lastPlay = undefined;
    const { item, mode } = options;
    const floor = item && mode !== 'Create' ? stage.base(item) : 0;
    const opened = stage.build.open({
        ...options,
        floor,
        companions: options.companions?.map((member) => ({ item: member, floor: stage.base(member) }))
    });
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
        const mesh = stage.objects.get(item.id)?.root;
        if (opened === 'fresh' && mesh) {
            animate(stage, 800, (progress) => {
                mesh.scale.z = (item.scale ?? 1) * Math.max(0.015, progress);
                stage.build.reveal(progress);
            });
        }
    }
    stream(stage, stage.build.center);
    if (opened !== 'fresh' || mode !== 'Create') {
        stage.draw();
    }
    return opened;
}

export function finishMotion(stage: SceneStage) {
    cancelAnimationFrame(stage.animation);
    stage.settle?.();
    stage.settle = undefined;
}

function animate(stage: SceneStage, duration: number, apply: (progress: number) => void) {
    finishMotion(stage);
    const start = performance.now();
    const frame = (time: number) => {
        const t = stage.reducedMotion.matches ? 1 : Math.min(1, Math.max(0, time - start) / duration);
        apply(t * t * (3 - 2 * t));
        stage.draw();
        if (t < 1) {
            stage.animation = requestAnimationFrame(frame);
        }
        else {
            stage.settle = undefined;
        }
    };
    stage.settle = () => frame(start + duration);
    frame(start);
}
export function snap(stage: SceneStage, view: CameraView) {
    animate(stage, 300, (progress) => stage.build.snap(view, progress));
}
export function focus(stage: SceneStage, item: WorldObject | undefined) {
    finishMotion(stage);
    stage.build.focus(item, item && stage.scene.background !== stage.workshop?.sky ? stage.base(item) : 0);
    stream(stage, stage.build.center);
    stage.scene.fog = item && stage.scene.background !== stage.workshop?.sky ? stage.daylight.fog : null;
    stage.draw();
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
