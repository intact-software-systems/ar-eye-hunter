import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { bindBuildGestures } from '../../../../apps/fjordfall/src/controls/build/bind-build-gestures.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { computeVolume, type SceneHit, type Sketch } from '../../../../apps/fjordfall/src/drawing/extrusion.ts';
import { sculptFootprint } from '../../../../apps/fjordfall/src/drawing/sculpt/block-stroke.ts';
import { composeDrawing, drawingLayer } from '../../../../apps/fjordfall/src/layers/drawing-layers.ts';
import type { FjordScene } from '../../../../apps/fjordfall/src/scene/fjord-scene.ts';
import { createObject, createWorld, type GroundPoint } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { openStudioView, type StudioView } from '../../../../apps/fjordfall/src/world/studio-view.ts';

const world = { ...createWorld('fjord'), sketch: createTrout() };
const item = createObject(world, 'fish', { x: 3, z: 4 });
const parts = { object: item.id, part: '', shape: 'Brush', subtract: false, isolate: false, blocks: [] } as const;
function workshopScene() {
    return {
        footprint: Array<number>(),
        showSculptFootprint(preview: FjordScene.SculptPreview | undefined) {
            if (preview?.stroke.shape === 'Wrap') {
                this.footprint = sculptFootprint(preview.stroke, computeVolume(preview.item.sketch), preview.item.parts)
                    .map((hit) => hit.block);
                return;
            }
            this.footprint = preview?.stroke.hits.map((hit) => hit.block) ?? [];
        },
        finishMotion: vi.fn(),
        ground: vi.fn(),
        placement: vi.fn(),
        pick: ({ x }: { x: number; }) => x < 0 ? undefined : { id: item.id, block: x > 10 ? 1568 : 1567, face: 4 },
        pickCreations: () => [item.id],
        inRectangle: () => [item.id],
        yaw: 0,
        zoom: 1,
        orbit(dx: number, _dy: number, zoom: number) {
            this.yaw += dx;
            this.zoom *= zoom;
        },
        pinch: vi.fn(),
        focused: '',
        focus(target: typeof item) {
            this.focused = target.id;
        }
    };
}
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
    vi.stubGlobal(
        'document',
        Object.assign(new EventTarget(), {
            createElement: () => rectangle,
            body: { append: () => rectangle.isConnected = true }
        })
    );
    const canvas = Object.assign(new EventTarget(), {
        setPointerCapture: vi.fn(),
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 })
    });
    const scene = workshopScene();
    const studio = workshopStudio(change);
    const menu = { target: '', choices: Array<string>() };
    const actions = (id: string, choices: string[] = []) => {
        menu.choices = choices;
        menu.target = id;
    };
    const stop = bindBuildGestures({ canvas, scene, studio, actions }, false);
    function pointer(type: string, x = 5, id = 1) {
        canvas.dispatchEvent(Object.assign(new Event(type), {
            pointerId: id,
            isPrimary: id === 1,
            clientX: x,
            clientY: 10,
            pointerType: id === 0 ? 'mouse' : 'touch',
            button: 0
        }));
    }
    return { studio, scene, menu, stop, pointer, canvas };
}

function workshopStudio(change: Partial<StudioView>) {
    let view: StudioView = {
        ...openStudioView({ ...world, objects: [item] }),
        mode: 'Create',
        draft: item,
        selected: item.id,
        tool: 'Paint',
        ...change
    };
    return {
        room: undefined,
        gridSnap: false,
        terrainTool: vi.fn(),
        placeAt(point: GroundPoint) {
            if (view.pending) {
                view = { ...view, pending: { ...view.pending, ...point } };
            }
        },
        pickTarget: vi.fn(),
        reshape(next: typeof item) {
            this.sketch = next.sketch;
            return true;
        },
        get selection() {
            return view.world.objects.find((object) => object.id === view.selected);
        },
        snapshot: () => view,
        hit: undefined as SceneHit | undefined,
        sculpt(hit: SceneHit) {
            this.hit = hit;
        },
        sketch: item.sketch,
        paint(sketch: Sketch) {
            this.sketch = sketch;
            return true;
        },
        message: vi.fn(),
        select(selected: string) {
            view = { ...view, selected };
        },
        multi(multi?: readonly string[]) {
            view = { ...view, multi };
        },
        partTool(partTool?: StudioView['partTool']) {
            view = { ...view, partTool };
        }
    };
}
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

for (const mode of ['Build', 'Create'] as const) {
    it('opens actions on a stationary ' + mode + ' press without painting, tapping or moving the view', () => {
        const { pointer, studio, menu, scene } = workshop({ mode });
        pointer('pointerdown');
        pointer('pointermove', 7);
        vi.advanceTimersByTime(550);
        expect(menu.target).toBe(item.id);
        pointer('pointerup');
        expect(studio.hit).toBeUndefined();
        expect(studio.sketch).toEqual(item.sketch);
        expect(scene.yaw).toBe(0);
    });
}

it('tolerates small finger jitter but cancels actions once a drag leaves the starting area', () => {
    const { pointer, menu } = workshop();
    pointer('pointerdown');
    for (const x of [6, 4, 7, 6, 4, 5]) {
        pointer('pointermove', x);
    }
    vi.advanceTimersByTime(600);
    expect(menu.target).toBe(item.id);
    menu.target = '';
    pointer('pointerup');
    pointer('pointerdown');
    pointer('pointermove', 20);
    pointer('pointermove', 5);
    vi.advanceTimersByTime(600);
    expect(menu.target).toBe('');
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
            expect(scene.zoom).toBeLessThan(1);
        }
        pointer('pointerup', 1);
        expect(studio.hit).toBeUndefined();
        expect(studio.sketch).toEqual(item.sketch);
        pointer('pointerdown');
        pointer('pointerup');
        expect(studio.sketch.overrides[1567]).toBe(0);
    });
}

it('requires a press on the creation to assign a camera by tapping', () => {
    const { pointer, studio } = workshop({ tool: 'Camera' });
    pointer('pointerdown', -1);
    pointer('pointerup', 1);
    expect(studio.hit).toBeUndefined();
    pointer('pointerdown');
    pointer('pointerup');
    expect(studio.hit).toEqual({ id: item.id, block: 1567, face: 4 });
});

it('orbits from empty space with a part brush selected, even when crossing the model', () => {
    const { pointer, scene, studio } = workshop({ partTool: parts });
    pointer('pointerdown', -15);
    pointer('pointermove', 10);
    pointer('pointerup', 10);
    expect(scene.yaw).toBeLessThan(0);
    expect(studio.snapshot().partTool?.blocks).toEqual([]);
});

it('cancels a stroke on pointercancel even when no capture lost event arrives', () => {
    const { pointer, studio, menu } = workshop();
    pointer('pointerdown');
    pointer('pointercancel');
    pointer('pointerup');
    expect(studio.sketch).toEqual(item.sketch);
    pointer('pointerdown');
    pointer('pointerup');
    vi.advanceTimersByTime(600);
    expect(studio.sketch.overrides[1567]).toBe(3);
    expect(menu.target).toBe('');
});

it('turns a stroke into pinch and two finger pan and never resumes it on the remaining contact', () => {
    const { pointer, studio, scene, menu } = workshop();
    pointer('pointerdown');
    pointer('pointerdown', 25, 2);
    pointer('pointermove', 45, 2);
    expect(scene.pinch).toHaveBeenCalledWith(10, 0, 0.5);
    pointer('pointerup', 45, 2);
    pointer('pointermove', 25);
    vi.advanceTimersByTime(600);
    pointer('pointerup', 25);
    expect(studio.sketch).toEqual(item.sketch);
    expect(studio.hit).toBeUndefined();
    expect(menu.target).toBe('');
});

it('treats successive taps as individual choices in multi-select rather than a camera shortcut', () => {
    const { pointer, studio, scene } = workshop({ mode: 'Build', multi: [], tool: 'Orbit' });
    for (let n = 0; n < 2; n++) {
        pointer('pointerdown');
        pointer('pointerup');
        expect(studio.snapshot().multi).toEqual(n === 0 ? [item.id] : []);
    }
    expect(scene.focused).toBe('');
});

it('keeps the rectangle active instead of opening actions on a slow multi-select', () => {
    const { pointer, studio, menu } = workshop({ mode: 'Build', multi: [], tool: 'Orbit' });
    pointer('pointerdown');
    vi.advanceTimersByTime(700);
    pointer('pointermove', 60);
    pointer('pointerup', 60);
    expect(menu.target).toBe('');
    expect(studio.snapshot().multi).toEqual([item.id]);
});

it('clears delayed actions on capture loss or unmount', () => {
    const { pointer, menu, stop } = workshop();
    pointer('pointerdown');
    pointer('lostpointercapture');
    vi.advanceTimersByTime(600);
    pointer('pointerdown', 10);
    stop();
    vi.advanceTimersByTime(600);
    expect(menu.target).toBe('');
});

it('opens actions from the keyboard on the selected creation', () => {
    const { canvas, menu } = workshop();
    canvas.dispatchEvent(Object.assign(new Event('keydown'), { key: 'F10', shiftKey: true }));
    expect(menu.target).toBe(item.id);
});

it('paints a selected Build face when the drag brush is active', () => {
    const { pointer, studio, scene } = workshop({
        mode: 'Build',
        dragBrush: { shape: 'Brush', size: 1, mirror: 'Off', strength: 1 }
    });
    pointer('pointerdown');
    pointer('pointermove', 20);
    pointer('pointerup', 20);
    expect(studio.sketch.overrides[1567]).toBe(3);
    expect(scene.yaw).toBe(0);
});

const localPull = { shape: 'Raise', size: 3, strength: 1, mirror: 'Width' } as const;

it('keeps a local sculpt touch active past the actions hold and commits only at release', () => {
    const { pointer, menu, studio, scene } = workshop({ tool: 'Add', brush: localPull });
    pointer('pointerdown');
    vi.advanceTimersByTime(900);
    expect(menu.target).toBe('');
    expect(studio.sketch).toBe(item.sketch);
    expect(scene.footprint).toEqual([1567]);
    pointer('pointerup');
    expect(scene.footprint).toEqual([]);
    expect(studio.sketch.depth).toBeGreaterThan(item.sketch.depth);
});

it('tracks the hovered face without editing, then clears on leave or a miss', () => {
    const { scene, pointer, studio } = workshop({ tool: 'Add', brush: localPull });
    pointer('pointermove', 4, 0);
    expect(scene.footprint).toEqual([1567]);
    pointer('pointermove', 20, 0);
    expect(scene.footprint).toEqual([1568]);
    pointer('pointerleave', 20, 0);
    expect(scene.footprint).toEqual([]);
    pointer('pointermove', 20, 0);
    pointer('pointermove', -1, 0);
    expect(scene.footprint).toEqual([]);
    expect(studio.sketch).toBe(item.sketch);
});

it.each(['pointercancel', 'lostpointercapture', 'pinch', 'unmount'])('clears local sculpt preview on %s', (reason) => {
    const { scene, pointer, studio, stop } = workshop({ tool: 'Add', brush: localPull });
    pointer('pointerdown');
    pointer('pointermove', 20);
    expect(scene.footprint).toEqual([1567, 1568]);
    if (reason === 'unmount') {
        stop();
    }
    else if (reason === 'pinch') {
        pointer('pointerdown', 30, 2);
    }
    else {
        pointer(reason);
    }
    pointer('pointerup');
    expect(scene.footprint).toEqual([]);
    expect(studio.sketch).toBe(item.sketch);
});

const wrap = { shape: 'Wrap', size: 5, strength: 1, mirror: 'Width' } as const;

it('clips captured Wrap movement, re-entry and release to visible faces', () => {
    const { pointer, scene, studio } = workshop({ brush: wrap });
    const sampled: number[] = [];
    scene.pick = ({ x }) => {
        sampled.push(x);
        return { id: item.id, block: x >= 100 || x < 0 ? 1569 : x < 90 ? 1568 : 1567, face: 4 };
    };
    pointer('pointerdown', 95);
    pointer('pointermove', 125);
    expect(scene.footprint).toEqual([1567]);
    pointer('pointermove', 10000);
    pointer('pointermove', 85);
    expect(scene.footprint).toEqual([1567, 1568]);
    pointer('pointerup', -20000);
    expect(sampled.every((x) => x >= 0 && x < 100)).toBe(true);
    expect(sampled.length).toBeLessThan(115);
    expect(studio.sketch.faceInks).toEqual({ [1567 * 6 + 4]: 3, [1568 * 6 + 4]: 3 });
});

it('samples every one-pixel face on a fast Wrap release', () => {
    const { pointer, scene } = workshop({ brush: wrap });
    const sampled = new Set<number>();
    scene.pick = ({ x }) => {
        sampled.add(Math.floor(x));
        return { id: item.id, block: 1567, face: 4 };
    };
    pointer('pointerdown', .5);
    pointer('pointerup', 63.5);
    expect(sampled.size).toBe(64);
});

it('samples visible faces between sparse touch events, including the turn on release', () => {
    const { scene, pointer, studio } = workshop({ brush: wrap });
    scene.pick = ({ x }) => {
        if (x > 8 && x < 14) {
            return;
        }
        const block = x <= 8 ? 1567 : 1569;
        return { id: item.id, block, face: x <= 4 || x >= 14 ? 4 : 2 };
    };
    pointer('pointerdown', 2);
    expect(scene.footprint).toEqual([1567]);
    pointer('pointermove', 8);
    expect(scene.footprint).toEqual([1567, 1567]);
    expect(studio.sketch).toBe(item.sketch);
    pointer('pointerup', 18);
    expect(scene.footprint).toEqual([]);
    expect(studio.sketch.faceInks).toEqual({ [1567 * 6 + 4]: 3, [1567 * 6 + 2]: 3, [1569 * 6 + 4]: 3 });
    expect(studio.sketch.overrides).toBe(item.sketch.overrides);
});
it('keeps the far side untouched when a Wrap drag is interrupted', () => {
    const { scene, pointer, studio } = workshop({ brush: wrap });
    pointer('pointerdown', 2);
    pointer('pointermove', 20);
    expect(scene.footprint).toEqual([1567, 1568]);
    pointer('pointercancel', 20);
    pointer('pointerup', 20);
    expect(scene.footprint).toEqual([]);
    expect(studio.sketch).toBe(item.sketch);
});
it('skips locked drawing layers on hover, touch preview and release', () => {
    const grid = item.sketch.grid;
    const draftSource = composeDrawing([
        { ...drawingLayer('a', 1), grid },
        { ...drawingLayer('b', 2), grid: grid.map((ink, i) => i === 1567 ? ink : 0), locked: true }
    ]);
    const { scene, pointer, studio } = workshop({ brush: wrap, draftSource });
    pointer('pointermove', 2, 0);
    expect(scene.footprint).toEqual([]);
    pointer('pointerdown', 2);
    expect(scene.footprint).toEqual([]);
    pointer('pointermove', 20);
    expect(scene.footprint).toEqual([1568]);
    pointer('pointerup', 20);
    expect(studio.sketch.faceInks).toEqual({ [1568 * 6 + 4]: 3 });
});
it('leaves an unmappable locked layer untouched', () => {
    const draftSource = composeDrawing([{ ...drawingLayer('a', 1), grid: item.sketch.grid, depth: 1, locked: true }]);
    const { scene, pointer, studio } = workshop({ brush: wrap, draftSource });
    pointer('pointerdown', 2);
    expect(scene.footprint).toEqual([]);
    pointer('pointerup', 20);
    expect(studio.sketch).toBe(item.sketch);
});

it('casts the selected drawing by its actual identity when tapping a story card target', () => {
    const action = { kind: 'Story', slot: 0, target: '' } as const;
    const { pointer, studio, stop } = workshop({ mode: 'Build', selected: item.id, target: { action, candidate: '' } });
    pointer('pointerdown');
    pointer('pointerup');
    expect(studio.pickTarget).toHaveBeenCalledWith(action, item.id);
    stop();
});

it('pans across empty ground during placement while a tap parks the preview', () => {
    const { pointer, scene, studio } = workshop({ mode: 'Build', tool: 'Move', pending: item });
    const parked = { ...item, x: -12 };
    scene.placement.mockReturnValue(parked);
    pointer('pointerdown', -10);
    pointer('pointermove', -25);
    pointer('pointerup', -25);
    expect(studio.snapshot().pending).toEqual(item);
    expect(scene.pinch).toHaveBeenCalledWith(-15, 0, 1);
    pointer('pointerdown', -25);
    pointer('pointerup', -25);
    expect(studio.snapshot().pending).toEqual(parked);
});

it('holds still on a preview tap and pans at the edge only when dragging the preview', () => {
    const { pointer, scene, studio } = workshop({ mode: 'Build', tool: 'Move', pending: item });
    const parked = { ...item, x: 12 };
    scene.placement.mockReturnValue(parked);
    pointer('pointerdown', 50);
    pointer('pointerup', 50);
    expect(studio.snapshot().pending).toEqual(item);
    pointer('pointerdown', 50);
    pointer('pointermove', 98);
    pointer('pointerup', 98);
    expect(studio.snapshot().pending).toEqual(parked);
    expect(scene.pinch.mock.calls[0][0]).toBeLessThan(0);
});

function buildWorkshop() {
    const whale = createObject(world, 'whale', { x: 3, z: 5 });
    const seal = createObject(world, 'seal', { x: 10, z: 5 });
    return workshop({
        world: { ...world, objects: [item, whale, seal] },
        mode: 'Build',
        tool: 'Orbit',
        selected: seal.id,
        draft: undefined
    });
}

it('asks which overlapping creation before changing a build selection', () => {
    const { scene, menu, pointer, studio, stop } = buildWorkshop();
    scene.pickCreations = () => ['fish', 'whale'];
    pointer('pointerdown');
    pointer('pointerup');
    expect(menu.choices).toEqual(['fish', 'whale']);
    expect(studio.snapshot().selected).toBe('seal');
    stop();
});

it.each([
    { reason: 'opaque terrain hides the raw hit', x: 5, visible: [], selected: '' },
    { reason: 'only a different creation is visible', x: 5, visible: ['whale'], selected: 'whale' },
    { reason: 'only an attachment is hit', x: -1, visible: [item.id], selected: item.id }
])('uses the visible Build selection when $reason', ({ x, visible, selected }) => {
    const { scene, menu, pointer, studio, stop } = buildWorkshop();
    scene.pickCreations = () => visible;
    pointer('pointerdown', x);
    pointer('pointerup', x);
    expect(studio.snapshot().selected).toBe(selected);
    expect(menu.choices).toEqual([]);
    stop();
});

it.each([
    { reason: 'opaque terrain', x: 5, visible: [], target: '', choices: [] },
    { reason: 'overlapping creations', x: 5, visible: [item.id, 'whale'], target: '', choices: [item.id, 'whale'] },
    { reason: 'an attachment alone', x: -1, visible: [item.id], target: item.id, choices: [] }
])('uses visible hits for a long Build press on $reason', ({ x, visible, target, choices }) => {
    const { scene, menu, pointer, studio } = buildWorkshop();
    scene.pickCreations = () => visible;
    pointer('pointerdown', x);
    vi.advanceTimersByTime(550);
    expect(menu).toEqual({ target, choices });
    pointer('pointerup', x);
    expect(studio.snapshot().selected).toBe(target || 'seal');
});

it('opens keyboard actions for the selected Build creation without picking through the view', () => {
    const { canvas, menu, scene, studio } = buildWorkshop();
    scene.pickCreations = () => ['fish', 'whale'];
    canvas.dispatchEvent(Object.assign(new Event('keydown'), { key: 'ContextMenu' }));
    expect(menu).toEqual({ target: 'seal', choices: [] });
    expect(studio.snapshot().selected).toBe('seal');
});
