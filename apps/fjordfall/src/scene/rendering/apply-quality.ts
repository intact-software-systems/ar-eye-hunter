import * as THREE from 'three';

import { cameraDepth } from '../../terrain/swimming-water.ts';
import { MeadowBatch } from '../landscape/meadow/meadow.ts';

import { drawWeather, drawWildlife } from './animate-weather.ts';
import type { SceneStage } from './scene-stage.ts';
export function applyQuality(stage: SceneStage, weatherOffset: number) {
    const level = stage.graphics.level;
    const reduced = stage.reducedMotion.matches;
    stage.water.trails.configure(level, reduced);
    const cove = !stage.facePreview && !stage.terrain && stage.scene.background !== stage.workshop?.sky;
    stage.effects?.configure(level, cove, reduced);
    stage.effects?.animate(performance.now() / 1000);
    const center = stage.playing ? stage.camera.position : stage.build.center;
    const depth = stage.playing ? cameraDepth(stage.terrain, center) : 0;
    stage.daylight.illuminate(stage.terrain, center, {
        seconds: stage.playing ? stage.playTime + weatherOffset : stage.surveySeconds,
        skyVisible: !depth && stage.lens === stage.camera && stage.scene.background === stage.daylight.sky,
        reduced,
        level
    });
    if (cove && depth) {
        stage.daylight.fog.color.setHex(0x167383);
        stage.daylight.fog.density = .067;
    }
    const seconds = reduced ? 0 : stage.playTime;
    stage.lamps.illuminate(
        stage.playing && !depth && stage.terrain ? stage.daylight.fog.density : 0,
        stage.lens.position
    );
    stage.skyline.draw(
        stage.playing && !depth && stage.chunks
            ? { camera: stage.camera.position, chunks: stage.chunks.origins, seconds, level, reduced }
            : undefined
    );
    drawWeather(stage, { center, seconds: seconds + weatherOffset, level, reduced, depth });
    if (stage.chunks && stage.terrain) {
        stage.meadow.draw({ center, level, chunks: stage.chunks.origins });
        stage.chunks.lightWater(stage.daylight, {
            deepBlue: stage.destination === 'The Deep Blue',
            depth,
            seconds,
            level,
            clear: stage.daylight.precipitation === 'Clear'
        });
    }
    drawWildlife(stage, { center, seconds, level, reduced, depth });
    if (stage.level === level) {
        return;
    }
    stage.level = level;
    const ratio = Math.min(devicePixelRatio, [.7, 1, 1.5, 2][level]);
    if (stage.renderer.getPixelRatio() !== ratio) {
        stage.renderer.setPixelRatio(ratio);
    }
    stage.renderer.shadowMap.enabled = level >= 2;
    stage.scene.traverse((node) => configureShadows(node, level));
}
function configureShadows(node: THREE.Object3D, level: number) {
    if (node instanceof THREE.DirectionalLight) {
        node.castShadow = level >= 2;
        const shadow = node.shadow;
        const size = level === 3 ? 2048 : 1024;
        if (shadow.map && (level < 2 || shadow.mapSize.width !== size)) {
            shadow.map.dispose();
            shadow.map = null;
        }
        shadow.mapSize.set(size, size);
        shadow.normalBias = .03;
        Object.assign(shadow.camera, { left: -24, right: 24, bottom: -24, top: 24, near: .1, far: 110 });
        shadow.camera.updateProjectionMatrix();
    }
    if (node instanceof MeadowBatch) {
        return;
    }
    if (node instanceof THREE.Mesh && node.material instanceof THREE.MeshLambertMaterial) {
        // Water receives shadows without blocking light to the seabed.
        node.castShadow = level >= 2 && node.material.depthWrite;
        node.receiveShadow = level >= 2;
    }
}
