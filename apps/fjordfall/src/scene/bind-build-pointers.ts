import type { Studio } from '../world/studio.ts';
import type { FjordScene } from './fjord-scene.ts';

export function bindBuildPointers(canvas: HTMLCanvasElement, scene: FjordScene, studio: Studio) {
    const room = studio.room;
    if (!room || room.offline) {
        return;
    }
    const controller = new AbortController();
    const { signal } = controller;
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
    const clear = bindAim({ canvas, scene, studio, signal });
    if (room.pointers.faces().length) {
        redraw();
    }
    return () => {
        controller.abort();
        stop();
        cancelAnimationFrame(frame);
        clear();
        if (canvas.hasAttribute('aria-description')) {
            canvas.removeAttribute('aria-description');
            scene.showPointers([]);
        }
    };
}

interface Aim {
    readonly canvas: HTMLCanvasElement;
    readonly scene: FjordScene;
    readonly studio: Studio;
    readonly signal: AbortSignal;
}

function bindAim({ canvas, scene, studio, signal }: Aim) {
    const room = studio.room!;
    let active = false;
    let pending: PointerEvent | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function clear() {
        clearTimeout(timer);
        timer = undefined;
        if (active) {
            active = false;
            room.pointers.pointFace(false);
        }
    }
    function point(event: PointerEvent) {
        const view = studio.snapshot();
        const { tool, selected } = view;
        if (
            event.shiftKey || view.mode !== 'Build' || !selected || view.pending || view.testing ||
            view.target || view.multi || view.partTool || view.terrainTool || room.edits.saving ||
            (tool !== 'Paint' && tool !== 'Add' && tool !== 'Remove')
        ) {
            clear();
            return;
        }
        const hit = scene.pick({ x: event.clientX, z: event.clientY });
        if (hit?.id !== selected) {
            clear();
            return;
        }
        room.pointers.pointFace(hit);
        active = true;
    }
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
    return clear;
}
