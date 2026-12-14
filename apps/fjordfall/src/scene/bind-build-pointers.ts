import type { Studio } from '../world/studio.ts';
import type { FjordScene } from './fjord-scene.ts';

export function bindBuildPointers(canvas: HTMLCanvasElement, scene: FjordScene, studio: Studio) {
    const room = studio.room;
    if (!room || room.offline) {
        return;
    }
    let frame = 0;
    const redraw = () => {
        frame = 0;
        const { selected } = studio.snapshot();
        const count = scene.showPointers(room.pointers.faces().filter((face) => face.id === selected));
        if (count) {
            canvas.setAttribute(
                'aria-description',
                count === 1
                    ? 'A ring marks the face your friend is working on.'
                    : 'Rings mark the faces your friends are working on.'
            );
        }
        else {
            canvas.removeAttribute('aria-description');
        }
    };
    const stop = room.pointers.subscribe(() => {
        frame ||= requestAnimationFrame(redraw);
    });
    if (room.pointers.faces().length) {
        redraw();
    }
    return () => {
        stop();
        cancelAnimationFrame(frame);
        if (canvas.hasAttribute('aria-description')) {
            canvas.removeAttribute('aria-description');
            scene.showPointers([]);
        }
    };
}

export function bindBuildAim(canvas: HTMLCanvasElement, scene: FjordScene, studio: Studio) {
    const room = studio.room;
    if (!room || room.offline) {
        return;
    }
    const { pointers } = room;
    const controller = new AbortController();
    const { signal } = controller;
    let active = false;
    let pending: PointerEvent | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function clear() {
        clearTimeout(timer);
        timer = undefined;
        if (active) {
            active = false;
            pointers.pointFace(false);
        }
    }
    const point = (event: PointerEvent) => {
        const hit = pickBuildFace(event, scene, studio);
        if (!hit) {
            clear();
            return;
        }
        pointers.pointFace(hit);
        active = true;
    };
    canvas.addEventListener('pointermove', (event) => {
        if (event.buttons || event.pointerType === 'touch') {
            return;
        }
        pending = event;
        timer ??= setTimeout(() => {
            timer = undefined;
            point(pending!);
        }, 50);
    }, { signal });
    canvas.addEventListener('pointerdown', (event) => {
        clearTimeout(timer);
        timer = undefined;
        if (event.button === 0 && event.isPrimary) {
            point(event);
        }
        else {
            clear();
        }
    }, { signal });
    canvas.addEventListener('pointerleave', (event) => {
        if (event.pointerType !== 'touch') {
            clear();
        }
    }, { signal });
    canvas.addEventListener('pointercancel', clear, { signal });
    canvas.addEventListener('wheel', clear, { signal });
    document.addEventListener('visibilitychange', clear, { signal });
    return () => {
        controller.abort();
        clear();
    };
}

function pickBuildFace(event: PointerEvent, scene: FjordScene, studio: Studio) {
    const view = studio.snapshot();
    const { tool, selected } = view;
    if (
        event.shiftKey || view.mode !== 'Build' || !selected || view.pending || view.testing ||
        view.target || view.multi || view.partTool || view.terrainTool || studio.room?.edits.saving ||
        (tool !== 'Paint' && tool !== 'Add' && tool !== 'Remove')
    ) {
        return;
    }
    const hit = scene.pick({ x: event.clientX, z: event.clientY });
    return hit?.id === selected ? hit : undefined;
}
