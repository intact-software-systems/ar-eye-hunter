import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import type { SceneHit } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { bindBuildAim } from '../../../../apps/fjordfall/src/scene/editing/bind-build-pointers.ts';
import { createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { openStudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

it('moves the room marker with an active touch brush and drops pending movement after pinch or cancellation', () => {
    vi.useFakeTimers();
    vi.stubGlobal('document', new EventTarget());
    const canvas = new EventTarget();
    const scene = { pick: ({ x }: { x: number; }) => x < 0 ? undefined : { id: 'fish', block: x, face: 4 } };
    const markers: (SceneHit | false)[] = [];
    const pointers = {
        pointFace(hit: SceneHit | false) {
            markers.push(hit);
        }
    };
    const view = {
        ...openStudioView(createWorld('bay')),
        mode: 'Build',
        selected: 'fish',
        tool: 'Paint',
        dragBrush: { shape: 'Brush', size: 1, strength: 1, mirror: 'Off' }
    } as const;
    const room = { offline: false, pointers, edits: { saving: false } };
    const stop = bindBuildAim(canvas, scene, { snapshot: () => view, room });
    function touch(type: string, clientX: number, pointerId = 1) {
        canvas.dispatchEvent(Object.assign(new Event(type), {
            pointerId,
            isPrimary: pointerId === 1,
            pointerType: 'touch',
            clientX,
            clientY: 1,
            button: 0,
            buttons: 1
        }));
    }
    touch('pointerdown', 0);
    touch('pointermove', 1);
    touch('pointermove', 2);
    vi.advanceTimersByTime(100);
    expect(markers.at(-1)).toEqual({ id: 'fish', block: 2, face: 4 });
    touch('pointermove', 3);
    touch('pointerdown', 4, 2);
    touch('pointermove', 5);
    vi.advanceTimersByTime(100);
    expect(markers.at(-1)).toBe(false);
    touch('pointercancel', 5);
    touch('pointercancel', 4, 2);
    touch('pointerdown', 0);
    touch('pointermove', 3);
    touch('pointercancel', 3);
    vi.advanceTimersByTime(100);
    expect(markers.at(-1)).toBe(false);
    stop?.();
});
