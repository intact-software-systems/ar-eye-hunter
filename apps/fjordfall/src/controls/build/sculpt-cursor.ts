import { computeVolume, GRID_SIZE } from '../../drawing/extrusion.ts';
import { sculptFootprint } from '../../drawing/sculpt/block-stroke.ts';
import { faceProjection } from '../../drawing/sculpt/stroke-targets.ts';
import { localSculptName } from '../../world/build/brush-tools.tsx';
import { finishSculpting, startSculpting, type SculptGesture } from '../sculpt-gesture.ts';
import { localSculpt, type GestureOptions } from './build-selection.ts';

interface Aim {
    readonly clientX: number;
    readonly clientY: number;
}

export class SculptCursor {
    private point: Aim | undefined;
    private patch: HTMLCanvasElement | undefined;
    private mark: HTMLDivElement | undefined;

    clear() {
        this.point = undefined;
        this.mark?.remove();
        this.patch?.remove();
    }

    key(event: KeyboardEvent, gestures: GestureOptions) {
        const { studio, scene, canvas } = gestures;
        const view = studio.snapshot();
        if (
            !localSculpt(view) || !localSculptName(view.brush.shape) || event.altKey || event.metaKey || event.ctrlKey
        ) {
            return false;
        }
        const horizontal = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
        const vertical = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
        const apply = event.key === 'Enter';
        if (apply && event.repeat) {
            return true;
        }
        if (!horizontal && !vertical && !apply) {
            return false;
        }
        event.preventDefault();
        event.stopPropagation();
        const { left, top, width, height } = canvas.getBoundingClientRect();
        const step = event.shiftKey ? 1 : 6;
        const x = Math.max(
            left,
            Math.min(left + width - 1, (this.point?.clientX ?? left + width / 2) + step * horizontal)
        );
        const z = Math.max(
            top,
            Math.min(top + height - 1, (this.point?.clientY ?? top + height / 2) + step * vertical)
        );
        this.point = { clientX: x, clientY: z };
        const mark = this.mark ??= document.createElement('div');
        mark.style.cssText =
            'position:fixed;width:12px;height:12px;border:2px solid white;border-radius:50%;box-shadow:0 0 0 2px #102334;pointer-events:none;z-index:11;transform:translate(-50%,-50%)';
        mark.style.left = x + 'px';
        mark.style.top = z + 'px';
        document.body.append(mark);
        const hit = scene.pick({ x, z });
        const edit = hit && startSculpting(studio, hit);
        scene.showSculptFootprint(apply ? undefined : edit);
        this.patch?.remove();
        if (apply && edit) {
            this.clear();
            finishSculpting(studio, edit);
        }
        else if (edit) {
            this.show(edit, this.point);
        }
        return true;
    }

    show(edit: SculptGesture, point: Aim) {
        const { item, stroke, hits } = edit;
        const name = localSculptName(stroke.shape);
        if (!name || !document.defaultView) {
            return;
        }
        const patch = this.patch ??= document.createElement('canvas');
        patch.setAttribute('aria-label', name + ' footprint');
        patch.setAttribute('role', 'img');
        patch.width = 90;
        patch.height = 106;
        const pen = patch.getContext('2d');
        if (!pen) {
            return;
        }
        const y = point.clientY >= 154 ? point.clientY - 150 : point.clientY + 44;
        patch.style.cssText =
            'position:fixed;z-index:11;pointer-events:none;width:90px;height:106px;border-radius:14px;background:#102334f5;border:2px solid #fff8;';
        patch.style.left = Math.min(Math.max(4, point.clientX - 45), innerWidth - 94) + 'px';
        patch.style.top = Math.max(4, Math.min(y, innerHeight - 110)) + 'px';
        const face = hits[0].face;
        const project = faceProjection(face);
        const centre = project(hits[hits.length - 1].block);
        const faces = sculptFootprint(stroke, computeVolume(item.sketch), item.parts);
        pen.fillStyle = stroke.shape === 'Lower' ? '#ff728c' : '#ffd878';
        for (const hit of faces) {
            const offset = project(hit.block);
            const x = offset % GRID_SIZE - centre % GRID_SIZE;
            const row = Math.floor(offset / GRID_SIZE) - Math.floor(centre / GRID_SIZE);
            if (hit.face === face && Math.abs(x) <= 4 && Math.abs(row) <= 4) {
                pen.fillRect(41 + x * 9, 38 + row * 9, 8, 8);
            }
        }
        pen.fillStyle = '#fff';
        pen.font = 'bold 13px system-ui';
        pen.textAlign = 'center';
        pen.fillText(name + ' · ' + faces.length, 45, 98);
        if (!patch.isConnected) {
            document.body.append(patch);
        }
    }
}
