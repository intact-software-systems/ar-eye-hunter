import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';
import { bindBuildGestures } from '../../../../apps/fjordfall/src/controls/bind-build-gestures.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { openStudioView, type StudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';

const world = { ...createWorld('fjord'), sketch: createTrout() };
const item = createObject(world, 'fish', { x: 3, z: 4 });
const parts = { object: item.id, part: '', shape: 'Brush', subtract: false, isolate: false, blocks: [] } as const;
function workshop(change: Partial<StudioView> = {}) {
    vi.useFakeTimers();
    const rectangle = {
        style: {},
        isConnected: false,
        getBoundingClientRect: () => ({}),
        remove() {
            this.isConnected = false;
        }
    };
    vi.stubGlobal('document', { createElement: () => rectangle, body: { append: () => rectangle.isConnected = true } });
    const canvas = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() });
    const scene = {
        finishMotion: vi.fn(),
        ground: vi.fn(),
        placement: vi.fn(),
        pick: ({ x }: { x: number; }) => x < 0 ? undefined : { id: item.id, block: 1567, face: 4 },
        inRectangle: () => [item.id],
        orbit: vi.fn(),
        pinch: vi.fn(),
        focus: vi.fn()
    };
    const view: StudioView = { ...openStudioView({ ...world, objects: [item] }), mode: 'Create', draft: item, selected: item.id, tool: 'Paint', ...change };
    const studio = {
        gridSnap: false,
        terrainTool: vi.fn(),
        preview: vi.fn(),
        pickTarget: vi.fn(),
        reshape: vi.fn(),
        selection: item,
        snapshot: () => view,
        sculpt: vi.fn(),
        paint: vi.fn(),
        message: vi.fn(),
        select: vi.fn(),
        multi: vi.fn(),
        partTool: vi.fn()
    };
    const actions = vi.fn();
    const stop = bindBuildGestures({ canvas, scene, studio, actions });
    function pointer(type: string, x = 5, id = 1) {
        canvas.dispatchEvent(Object.assign(new Event(type), { pointerId: id, clientX: x, clientY: 10, pointerType: 'touch', button: 0 }));
    }
    return { studio, scene, actions, stop, pointer, canvas };
}
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

for (const mode of ['Build', 'Create'] as const) {
    it('opens actions on a stationary ' + mode + ' press without painting, tapping or moving the view', () => {
        const { pointer, studio, actions, scene } = workshop({ mode });
        pointer('pointerdown');
        pointer('pointermove', 7);
        vi.advanceTimersByTime(550);
        expect(actions).toHaveBeenCalledWith(item.id);
        pointer('pointerup');
        expect(studio.sculpt).not.toHaveBeenCalled();
        expect(studio.paint).not.toHaveBeenCalled();
        expect(scene.orbit).not.toHaveBeenCalled();
    });
}

it('tolerates small finger jitter but cancels actions once a drag leaves the starting area', () => {
    const { pointer, actions } = workshop();
    pointer('pointerdown');
    for (const x of [6, 4, 7, 6, 4, 5]) {
        pointer('pointermove', x);
    }
    vi.advanceTimersByTime(600);
    expect(actions).toHaveBeenCalledOnce();
    pointer('pointerup');
    pointer('pointerdown');
    pointer('pointermove', 20);
    pointer('pointermove', 5);
    vi.advanceTimersByTime(600);
    expect(actions).toHaveBeenCalledOnce();
});

for (const gesture of ['Shift pan', 'background press', 'wheel zoom']) {
    it('never removes a block after ' + gesture + ' and accepts the next tap', () => {
        const { pointer, studio, canvas, scene } = workshop({ tool: 'Remove' });
        if (gesture === 'Shift pan') {
            canvas.dispatchEvent(Object.assign(new Event('pointerdown'), {
                pointerId: 1,
                clientX: 1,
                clientY: 10,
                pointerType: 'mouse',
                button: 0,
                shiftKey: true
            }));
        }
        else {
            pointer('pointerdown', gesture === 'background press' ? -1 : 1);
        }
        if (gesture === 'wheel zoom') {
            canvas.dispatchEvent(Object.assign(new Event('wheel'), { deltaY: -30 }));
            expect(scene.orbit).toHaveBeenCalledOnce();
        }
        pointer('pointerup', 1);
        expect(studio.sculpt).not.toHaveBeenCalled();
        expect(studio.paint).not.toHaveBeenCalled();
        pointer('pointerdown');
        pointer('pointerup');
        expect(studio.paint).toHaveBeenCalledOnce();
    });
}

it('requires a press on the creation to assign a camera by tapping', () => {
    const { pointer, studio } = workshop({ tool: 'Camera' });
    pointer('pointerdown', -1);
    pointer('pointerup', 1);
    expect(studio.sculpt).not.toHaveBeenCalled();
    pointer('pointerdown');
    pointer('pointerup');
    expect(studio.sculpt).toHaveBeenCalledOnce();
});

it('orbits from empty space with a part brush selected, even when crossing the model', () => {
    const { pointer, scene, studio } = workshop({ partTool: parts });
    pointer('pointerdown', -15);
    pointer('pointermove', 10);
    pointer('pointerup', 10);
    expect(scene.orbit).toHaveBeenCalledOnce();
    expect(studio.partTool).not.toHaveBeenCalled();
});

it('cancels a stroke on pointercancel even when no capture lost event arrives', () => {
    const { pointer, studio, actions } = workshop();
    pointer('pointerdown');
    pointer('pointercancel');
    pointer('pointerup');
    expect(studio.paint).not.toHaveBeenCalled();
    pointer('pointerdown', 5, 2);
    pointer('pointerup', 5, 2);
    vi.advanceTimersByTime(600);
    expect(studio.paint).toHaveBeenCalledOnce();
    expect(actions).not.toHaveBeenCalled();
});

it('turns a stroke into pinch and two finger pan and never resumes it on the remaining contact', () => {
    const { pointer, studio, scene, actions } = workshop();
    pointer('pointerdown');
    pointer('pointerdown', 25, 2);
    pointer('pointermove', 45, 2);
    expect(scene.pinch).toHaveBeenCalledWith(10, 0, 0.5);
    pointer('pointerup', 45, 2);
    pointer('pointermove', 25);
    vi.advanceTimersByTime(600);
    pointer('pointerup', 25);
    expect(studio.paint).not.toHaveBeenCalled();
    expect(studio.sculpt).not.toHaveBeenCalled();
    expect(actions).not.toHaveBeenCalled();
});

it('treats successive taps as individual choices in multi-select rather than a camera shortcut', () => {
    const { pointer, studio, scene } = workshop({ mode: 'Build', multi: [], tool: 'Orbit' });
    for (let n = 0; n < 2; n++) {
        pointer('pointerdown');
        pointer('pointerup');
    }
    expect(studio.multi).toHaveBeenCalledTimes(2);
    expect(scene.focus).not.toHaveBeenCalled();
});

it('keeps the rectangle active instead of opening actions on a slow multi-select', () => {
    const { pointer, studio, actions } = workshop({ mode: 'Build', multi: [], tool: 'Orbit' });
    pointer('pointerdown');
    vi.advanceTimersByTime(700);
    pointer('pointermove', 60);
    pointer('pointerup', 60);
    expect(actions).not.toHaveBeenCalled();
    expect(studio.multi).toHaveBeenCalledWith([item.id]);
});

it('clears delayed actions on capture loss or unmount', () => {
    const { pointer, actions, stop } = workshop();
    pointer('pointerdown');
    pointer('lostpointercapture');
    vi.advanceTimersByTime(600);
    pointer('pointerdown', 10, 2);
    stop();
    vi.advanceTimersByTime(600);
    expect(actions).not.toHaveBeenCalled();
});

it('opens actions from the keyboard on the selected creation', () => {
    const { canvas, actions } = workshop();
    canvas.dispatchEvent(Object.assign(new Event('keydown'), { key: 'F10', shiftKey: true }));
    expect(actions).toHaveBeenCalledWith(item.id);
});

it('paints a selected Build face when the drag brush is active', () => {
    const { pointer, studio, scene } = workshop({
        mode: 'Build',
        dragBrush: { shape: 'Brush', size: 1, mirror: 'Off', strength: 1 }
    });
    pointer('pointerdown');
    pointer('pointermove', 20);
    pointer('pointerup', 20);
    expect(studio.paint).toHaveBeenCalledWith(expect.objectContaining({ overrides: { 1567: 3 } }));
    expect(scene.orbit).not.toHaveBeenCalled();
});
