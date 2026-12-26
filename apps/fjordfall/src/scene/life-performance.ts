import * as THREE from 'three';

import { computeVolume, type Sketch } from '../drawing/extrusion.ts';
import type { CreationMesh } from './creations/creation-mesh.ts';

export type LifeReaction = 'Awaken' | 'Look' | 'Bounce' | 'Proud' | 'Peek';

interface LifePose {
    readonly zoom: number;
    readonly pitch: number;
    readonly roll: number;
    readonly yaw: number;
    readonly shift: number;
    readonly lift: number;
    readonly eyeTick: number;
}

const awake: LifePose = { zoom: 1, pitch: .12, roll: 0, yaw: .18, shift: 0, lift: 0, eyeTick: 185 };

export function computeLifePose(reaction: LifeReaction, progress: number, reduced: boolean): LifePose {
    if (reduced || progress >= 1) {
        return awake;
    }
    const arc = Math.sin(progress * Math.PI);
    const sway = Math.sin(progress * Math.PI * 2);
    switch (reaction) {
        case 'Awaken':
            return {
                ...awake,
                zoom: 1 - .24 * (1 - progress) ** 3,
                lift: .25 * arc - .13 * (1 - progress),
                roll: .23 * sway - .25 * (1 - progress),
                yaw: .18 - .9 * (1 - progress) ** 2,
                eyeTick: 152 + 33 * Math.max(0, (progress - .15) / .85)
            };
        case 'Look':
            return { ...awake, yaw: .18 + .76 * sway, roll: -.19 * arc, lift: .1 * arc };
        case 'Bounce':
            return { ...awake, lift: .33 * Math.abs(sway), roll: .38 * sway };
        case 'Proud':
            return { ...awake, pitch: .12 - .55 * arc, lift: .2 * arc, yaw: .18 + .25 * arc };
        case 'Peek':
            return { ...awake, shift: -.22 * arc, roll: .36 * arc, zoom: 1 - .22 * arc, lift: -.15 * arc };
    }
}

export function computeSparkColours(sketch: Sketch, level: number, reduced: boolean): string[] {
    if (reduced) {
        return [];
    }
    const colours = Array.from(new Set(computeVolume(sketch).cells)).filter((ink) => ink > 0)
        .map((ink) => sketch.palette[ink - 1].colour);
    if (!colours.length) {
        return [];
    }
    return Array.from({ length: 8 + 8 * level }, (_, i) => colours[i % colours.length]);
}

function createSparks(colours: readonly string[]) {
    const sparks = new THREE.InstancedMesh(
        new THREE.OctahedronGeometry(),
        new THREE.MeshBasicMaterial(),
        colours.length
    );
    sparks.frustumCulled = false;
    colours.forEach((colour, i) => sparks.setColorAt(i, new THREE.Color(colour)));
    return sparks;
}

function scatter(sparks: ReturnType<typeof createSparks>, transform: THREE.Object3D, progress: number) {
    sparks.visible = progress > 0 && progress < 1;
    if (!sparks.visible) {
        return;
    }
    for (let i = 0; i < sparks.count; i++) {
        const angle = i * 2.4;
        const radius = .3 + Math.sin(progress * Math.PI * .75) * (1 + i % 4 * .19);
        const size = .066 * Math.sin(progress * Math.PI) * (1 + .3 * Math.cos(angle + progress * 15));
        transform.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius * .66 + .12, Math.sin(i * 5) * .9);
        transform.rotation.set(0, angle + progress * 6, .3 * Math.sin(angle));
        transform.scale.set(size, size * 1.8, size);
        transform.updateMatrix();
        sparks.setMatrixAt(i, transform.matrix);
    }
    sparks.instanceMatrix.needsUpdate = true;
}

export interface LifeStageView {
    readonly model: Pick<CreationMesh, 'item' | 'face'>;
    readonly scene: THREE.Scene;
    readonly camera: THREE.OrthographicCamera;
    readonly renderer: Pick<THREE.WebGLRenderer, 'render'>;
    readonly pivot: THREE.Group;
}
export interface LifePerformance {
    readonly reaction: LifeReaction;
    readonly reduced: boolean;
    readonly level: number;
    readonly onFinish: () => void;
}

export function startLifePerformance(
    { scene, camera, renderer, pivot, model }: LifeStageView,
    { reaction, reduced, level, onFinish }: LifePerformance
) {
    const colours = computeSparkColours(model.item.sketch, level, reduced);
    const transform = new THREE.Object3D();
    const sparks = colours.length ? createSparks(colours) : undefined;
    if (sparks) {
        scene.add(sparks);
    }
    let request = 0;
    const start = performance.now();
    function tick(now: number) {
        const progress = reduced ? 1 : Math.min(1, Math.max(0, now - start) / 2000);
        const pose = computeLifePose(reaction, progress, reduced);
        camera.zoom = pose.zoom;
        camera.updateProjectionMatrix();
        pivot.position.set(pose.shift, pose.lift, 0);
        pivot.rotation.set(pose.pitch, pose.yaw, pose.roll, 'ZXY');
        model.face?.glance(camera.position, pose.eyeTick, reduced);
        if (sparks) {
            scatter(sparks, transform, progress);
        }
        renderer.render(scene, camera);
        if (progress < 1) {
            request = requestAnimationFrame(tick);
        }
        else {
            onFinish();
        }
    }
    request = requestAnimationFrame(tick);
    return () => {
        cancelAnimationFrame(request);
        if (sparks) {
            sparks.removeFromParent();
            sparks.geometry.dispose();
            sparks.material.dispose();
            sparks.dispose();
        }
    };
}
