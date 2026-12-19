import * as THREE from 'three';

import type { SceneStage } from '../rendering/scene-stage.ts';

interface MarkerPosition {
    readonly x: number;
    readonly y: number;
}

// Two 80px labels, 40px of clear line for the arrow and 4px focus rings at both edges.
const horizontalSpan = 208;

export function drawMachineLink(
    stage: SceneStage,
    { from, to, overlay }: NonNullable<SceneStage['link']>,
    part: string
) {
    const { clientWidth: width, clientHeight: height } = stage.renderer.domElement;
    const source = projectEndpoint(stage, from.id);
    const receiver = projectEndpoint(stage, to.id, part);
    const stacked = width < horizontalSpan;
    const [start, end] = computeMarkerPositions(source, receiver, stage.renderer.domElement);
    const style = overlay.parentElement!.style;
    style.setProperty('--switch-x', start.x + 'px');
    style.setProperty('--switch-y', start.y + 'px');
    style.setProperty('--part-x', end.x + 'px');
    style.setProperty('--part-y', end.y + 'px');
    const loop = from === to || Math.abs(receiver.y - source.y) < 18;
    // A focused endpoint projects to the stage centre. Leave its dot clear when space permits.
    const fraction = stacked || Math.abs(end.x - start.x) >= 152 ? .375 : .5;
    const bend = start.y > height / 2 ? -24 : 24;
    const middle = {
        x: THREE.MathUtils.lerp(start.x, end.x, fraction) + (loop && stacked ? 24 : 0),
        y: THREE.MathUtils.clamp(
            THREE.MathUtils.lerp(start.y, end.y, fraction) + (loop && !stacked ? bend : 0),
            12,
            height - 12
        )
    };
    const dx = stacked ? 0 : 16 * Math.sign(end.x - start.x);
    const dy = stacked ? 16 * Math.sign(end.y - start.y) : 0;
    const line = [
        source,
        start,
        { x: middle.x - dx, y: middle.y - dy },
        { x: middle.x + dx, y: middle.y + dy },
        end,
        receiver
    ];
    const route = (loop ? line : [source, start, end, receiver]).map((point) => point.x + ',' + point.y).join(' L ');
    overlay.querySelectorAll('path').forEach((path) => path.setAttribute('d', 'M ' + route));
    const angle = Math.atan2(loop ? dy : end.y - start.y, loop ? dx : end.x - start.x) * 180 / Math.PI;
    const center = middle.x + ',' + middle.y;
    overlay.querySelector('polygon')!.setAttribute('transform', 'translate(' + center + ') rotate(' + angle + ')');
    const dots = overlay.querySelectorAll('circle');
    [source, receiver].forEach((point, index) => {
        dots[index].setAttribute('cx', String(point.x));
        dots[index].setAttribute('cy', String(point.y));
    });
}

function computeMarkerPositions(source: MarkerPosition, receiver: MarkerPosition, canvas: HTMLCanvasElement) {
    const { clientWidth: width, clientHeight: height } = canvas;
    if (width < horizontalSpan) {
        const top = { x: width / 2, y: 26 };
        const bottom = { x: width / 2, y: height - 26 };
        return receiver.y < source.y ? [bottom, top] : [top, bottom];
    }
    const left = THREE.MathUtils.clamp(Math.min(source.x, receiver.x) - 76, 44, width - 164);
    const right = THREE.MathUtils.clamp(Math.max(source.x, receiver.x) + 76, left + 120, width - 44);
    return [
        { x: receiver.x < source.x ? right : left, y: THREE.MathUtils.clamp(source.y, 26, height - 26) },
        { x: receiver.x < source.x ? left : right, y: THREE.MathUtils.clamp(receiver.y, 26, height - 26) }
    ];
}

function projectEndpoint(stage: SceneStage, id: string, part?: string): MarkerPosition {
    const { clientWidth: width, clientHeight: height } = stage.renderer.domElement;
    const entry = stage.objects.get(id);
    const piece = part && entry?.pieces.find((piece) => piece.part?.id === part);
    const bounds = piece ? new THREE.Box3().setFromObject(piece.surface.mesh) : entry?.drawingBounds();
    const point = bounds?.getCenter(new THREE.Vector3()).project(stage.lens);
    // A camera focused on the receiving end can leave the switch behind the viewer.
    if (!point || point.z > 1 || point.z < -1) {
        return { x: width / 2, y: height };
    }
    return {
        x: THREE.MathUtils.clamp((1 + point.x) * width / 2, 0, width),
        y: THREE.MathUtils.clamp((1 - point.y) * height / 2, 0, height)
    };
}
