import * as THREE from 'three';

import { renderFocusedPhoto, type PhotoFocus } from '../camera/render-focused-photo.ts';
import { drawMachineLink } from '../editing/draw-machine-link.ts';
import { applyQuality } from './apply-quality.ts';
import type { SceneStage } from './scene-stage.ts';
function drawLink(stage: SceneStage) {
    if (!stage.link) {
        return;
    }
    const { from, to, overlay } = stage.link;
    if (overlay.dataset.part !== undefined) {
        drawMachineLink(stage, stage.link, overlay.dataset.part);
        return;
    }
    const { clientWidth, clientHeight } = stage.renderer.domElement;
    const points = [from, to].map((item) => new THREE.Vector3(item.x, 1, item.z).project(stage.lens));
    const line = overlay.querySelector('line')!;
    const labels = overlay.querySelectorAll('text');
    points.forEach((point, index) => {
        const x = (point.x + 1) * clientWidth / 2;
        const y = (1 - point.y) * clientHeight / 2;
        line.setAttribute('x' + (index + 1), String(x));
        line.setAttribute('y' + (index + 1), String(y));
        labels[index].setAttribute('x', String(Math.min(clientWidth - 50, Math.max(50, x))));
        labels[index].setAttribute('y', String(y + (index ? -16 : 24)));
    });
}
export interface Photo {
    readonly wide?: boolean;
    readonly destination?: CanvasRenderingContext2D;
    readonly weatherOffset?: number;
    readonly focus?: PhotoFocus;
}
export function drawPhoto(stage: SceneStage, { destination, weatherOffset = 0, focus, wide }: Photo) {
    const lens = stage.lens;
    const zoom = lens.zoom;
    const visible = stage.selection.visible;
    const markers = stage.markers.visible;
    stage.markers.visible = false;
    stage.selection.visible = false;
    try {
        if (wide) {
            lens.zoom = zoom * .65;
            lens.updateProjectionMatrix();
        }
        stage.draw(weatherOffset);
        if (destination && focus && stage.lens === stage.camera) {
            renderFocusedPhoto({
                camera: stage.camera,
                focus,
                destination,
                render: (sample) => {
                    stage.renderer.render(stage.scene, sample);
                    return stage.renderer.domElement;
                }
            });
        }
        else {
            destination?.drawImage(stage.renderer.domElement, 0, 0);
        }
    }
    finally {
        stage.selection.visible = visible;
        stage.markers.visible = markers;
        if (wide) {
            lens.zoom = zoom;
            lens.updateProjectionMatrix();
        }
        if (weatherOffset || focus || wide) {
            stage.draw();
        }
    }
}
export function drawFrame(stage: SceneStage, weatherOffset = 0) {
    if (!stage.disposed) {
        if (stage.workshop) {
            stage.workshop.visible = stage.scene.background === stage.workshop.sky;
            stage.workshop.floor.visible = stage.build.angles.elevation > .01;
        }
        const seconds = stage.playing ? stage.playTime : performance.now() / 1000;
        const reduced = stage.reducedMotion.matches;
        if (stage.animatedPaint || stage.avatars.animatedPaint) {
            stage.atlas.animate(seconds, reduced);
        }
        const moving = !stage.playing && stage.placementMotion.draw(seconds, reduced);
        if (!stage.playing && !reduced && (moving || stage.animatedPaint) && !stage.previewTimer) {
            stage.previewTimer = setTimeout(() => {
                stage.previewTimer = undefined;
                if (!stage.playing && (stage.placementMotion.arrow.visible || stage.animatedPaint)) {
                    stage.draw();
                }
            }, moving ? 50 : 125);
        }
        applyQuality(stage, weatherOffset);
        if (!stage.playing && stage.markers.children.length) {
            stage.markers.fit(stage.lens, stage.renderer.domElement.clientHeight);
        }
        stage.renderer.render(stage.scene, stage.lens);
        if (!stage.playing) {
            stage.onView?.();
        }
        drawLink(stage);
    }
}
