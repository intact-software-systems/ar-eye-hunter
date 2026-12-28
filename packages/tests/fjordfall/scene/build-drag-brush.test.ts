import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { bindBuildGestures } from '../../../../apps/fjordfall/src/controls/build/bind-build-gestures.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

const blank = createWorld('bay');
const sketch = { ...blank.sketch, grid: blank.sketch.grid.map((_, index) => Number(index < 6)) };
const fish = createObject({ ...blank, sketch }, 'fish', { x: 0, z: 1 });
const other = { ...fish, id: 'other', x: 4 };
const world = { ...blank, objects: [fish, other] };
const brush = { shape: 'Brush', size: 1, mirror: 'Off', strength: 1 } as const;

async function openBuild() {
    const nextId = () => 'fresh';
    const slot = { world, savedAt: 1 };
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async () => slot,
            getAll: async () => [slot],
            set: async () => {},
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    studio.select('fish');
    studio.tool('Paint');
    studio.ink(8);
    return studio;
}

function surface(studio: Studio) {
    vi.stubGlobal('document', Object.assign(new EventTarget(), { createElement: () => ({ style: {}, remove() {} }) }));
    const canvas = Object.assign(new EventTarget(), {
        setPointerCapture() {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 })
    });
    const scene = {
        finishMotion() {},
        showSculptFootprint() {},
        ground: vi.fn(),
        placement: vi.fn(),
        pickCreations: ({ x }: { x: number; }) => x < 0 ? [] : [fish.id],
        pick: ({ x }: { x: number; }) => x < 0 ? undefined : { id: 'fish', block: (studio.snapshot().tool === 'Add' ? 4096 : 0) + x / 10, face: 4 },
        inRectangle: () => [],
        yaw: 0,
        orbit(dx: number) {
            this.yaw += dx;
        },
        scale: 1,
        pinch(_dx: number, _dy: number, zoom: number) {
            this.scale *= zoom;
        },
        focus: vi.fn()
    };
    const stop = bindBuildGestures({ canvas, scene, studio, actions: vi.fn() }, false);
    function pointer(type: string, x: number, pointerId = 1) {
        canvas.dispatchEvent(
            Object.assign(new Event(type), { pointerId, isPrimary: pointerId === 1, clientX: x, clientY: 10, pointerType: 'touch', button: 0 })
        );
    }
    return { scene, stop, pointer };
}

afterEach(() => vi.unstubAllGlobals());

it.each(['Paint', 'Remove'] as const)('turns from empty space and edits only from the model in Create %s', async (tool) => {
    const studio = await openBuild();
    await studio.editCreation();
    studio.tool(tool);
    studio.ink(8);
    const { pointer, scene, stop } = surface(studio);
    pointer('pointerdown', -20);
    pointer('pointermove', 10);
    pointer('pointerup', 10);
    expect(scene.yaw).toBeLessThan(0);
    expect(studio.canUndo).toBe(false);

    const yaw = scene.yaw;
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointerdown', 30, 2);
    pointer('pointermove', 50, 2);
    pointer('pointerup', 20);
    pointer('pointerup', 50, 2);
    expect(scene.scale).toBeLessThan(1);
    expect(studio.canUndo).toBe(false);

    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointerup', 20);
    expect(scene.yaw).toEqual(yaw);
    const ink = tool === 'Paint' ? 8 : 0;
    expect(studio.sketch.overrides).toEqual({ 0: ink, 1: ink, 2: ink });
    studio.history(false);
    expect(studio.sketch).toEqual(sketch);
    stop();
    await studio.dispose();
});

it('orbits by default and off the model, then paints one undoable stroke only on release', async () => {
    const studio = await openBuild();
    const { pointer, scene, stop } = surface(studio);
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointerup', 20);
    expect(scene.yaw).toBeLessThan(0);
    expect(studio.canUndo).toBe(false);
    studio.dragBrush(brush);
    const yaw = scene.yaw;
    pointer('pointerdown', -20);
    pointer('pointermove', 10);
    pointer('pointerup', 10);
    expect(scene.yaw).toBeLessThan(yaw);
    expect(studio.canUndo).toBe(false);
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    expect(studio.canUndo).toBe(false);
    pointer('pointerup', 30);
    expect(studio.sketch.overrides).toEqual({ 0: 8, 1: 8, 2: 8, 3: 8 });
    studio.history(false);
    expect(studio.snapshot().world).toEqual(world);
    expect(studio.canUndo).toBe(false);
    studio.history(true);
    expect(studio.sketch.overrides).toEqual({ 0: 8, 1: 8, 2: 8, 3: 8 });
    stop();
    await studio.dispose();
});

it.each(['pointercancel', 'lostpointercapture', 'pinch'])('cancels a Build brush on %s', async (event) => {
    const studio = await openBuild();
    studio.dragBrush(brush);
    const { pointer, scene, stop } = surface(studio);
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    if (event === 'pinch') {
        pointer('pointerdown', 30, 2);
        pointer('pointermove', 50, 2);
        expect(scene.scale).toBeLessThan(1);
        pointer('pointerup', 50, 2);
    }
    else {
        pointer(event, 20);
    }
    pointer('pointerup', 30);
    expect(studio.snapshot().world).toEqual(world);
    expect(studio.canUndo).toBe(false);
    stop();
    await studio.dispose();
});

it('refuses to retarget the held brush and keeps it out of Create', async () => {
    const studio = await openBuild();
    studio.dragBrush({ ...brush, size: 3 });
    const { pointer, stop } = surface(studio);
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    studio.select('other');
    pointer('pointerup', 30);
    expect(studio.snapshot().world).toEqual(world);
    expect(studio.snapshot().notice).toMatch(/changed/i);
    expect(studio.snapshot().dragBrush).toBeUndefined();
    await studio.editCreation();
    expect(studio.snapshot().brush).toEqual(brush);
    stop();
    await studio.dispose();
});

it.each([4, 1])('handles an accepted edit at block %i while a drag is in flight', async (block) => {
    const studio = await openBuild();
    studio.dragBrush(brush);
    const { pointer, stop } = surface(studio);
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    const accepted = { ...sketch, overrides: { [block]: 5 } };
    studio.paint(accepted);
    pointer('pointerup', 20);
    if (block === 1) {
        expect(studio.snapshot().notice).toMatch(/edited|changed/i);
    }
    else {
        expect(studio.sketch.overrides).toEqual({ 0: 8, 1: 8, 2: 8, 4: 5 });
        studio.history(false);
    }
    expect(studio.sketch).toEqual(accepted);
    stop();
    await studio.dispose();
});

it('does not use a stale Pull brush in the private workshop', async () => {
    const studio = await openBuild();
    await studio.editCreation();
    studio.tool('Add');
    studio.brush({ ...brush, shape: 'Pull' });
    const { pointer, stop } = surface(studio);
    pointer('pointerdown', 0);
    studio.brush(brush);
    pointer('pointerup', 20);
    expect(studio.snapshot().notice).toMatch(/changed/i);
    expect(studio.sketch).toEqual(sketch);
    expect(studio.canUndo).toBe(false);
    stop();
    await studio.dispose();
});

it('can remove and then add along the exposed side without changing placement', async () => {
    const studio = await openBuild();
    studio.tool('Remove');
    studio.dragBrush(brush);
    const { pointer, stop } = surface(studio);
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointerup', 20);
    expect(studio.sketch.overrides).toEqual({ 0: 0, 1: 0, 2: 0 });
    studio.tool('Add');
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointerup', 20);
    expect(studio.selection).toEqual({ ...fish, sketch: { ...sketch, overrides: { 0: 8, 1: 8, 2: 8 } } });
    studio.history(false);
    expect(studio.sketch.overrides).toEqual({ 0: 0, 1: 0, 2: 0 });
    stop();
    await studio.dispose();
});

it.each(['hidden', 'locked'])('preserves a %s part across a brush stroke', async (flag) => {
    const studio = await openBuild();
    const part = {
        id: 'fin',
        name: 'Fin',
        blocks: [1],
        pivot: 1,
        axis: 'z',
        travel: 3,
        light: '#ffffff',
        ability: 'Manual',
        hidden: flag === 'hidden',
        locked: flag === 'locked'
    } as const;
    expect(studio.update({ ...fish, parts: [part] })).toBe(true);
    studio.dragBrush(brush);
    const { pointer, stop } = surface(studio);
    pointer('pointerdown', 0);
    pointer('pointermove', 20);
    pointer('pointerup', 20);
    if (flag === 'locked') {
        expect(studio.snapshot().notice).toMatch(/unlock/i);
        expect(studio.sketch.overrides).toEqual({});
    }
    else {
        expect(studio.sketch.overrides).toEqual({ 0: 8, 2: 8 });
    }
    expect(studio.selection?.parts).toEqual([part]);
    stop();
    await studio.dispose();
});
