// @vitest-environment happy-dom
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import {
    expect,
    it,
    vi
} from 'vitest';

import { DevicePreferences } from '../../../../apps/fjordfall/src/controls/settings/device-settings.tsx';
import { SoundBank } from '../../../../apps/fjordfall/src/controls/sound-bank.ts';
import { WorkshopPanel } from '../../../../apps/fjordfall/src/controls/workshop-panel.tsx';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import * as projection from '../../../../apps/fjordfall/src/layers/projection/projection-canvas.tsx';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import * as previewCanvas from '../../../../apps/fjordfall/src/scene/preview-canvas.tsx';
import { SwimPath } from '../../../../apps/fjordfall/src/swimming/swim-path.tsx';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { inspectWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
import { WorldLibrary, type WorldSlot } from '../../../../apps/fjordfall/src/world/world-library.ts';

const bay = { ...createWorld('bay'), terrain: starterTerrain('Archipelago') };
const item: WorldObject = {
    ...createObject(bay, 'fish', { x: 13.5, z: 27.5 }),
    sketch: createTrout(),
    libraryVersion: 'pin',
    solid: false,
    rules: [{ id: 'shine', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: 'rock' }] }],
    swim: { mode: 'Free swim', radius: 5, personality: 'Lazy', route: [] }
};
const rock = { ...createObject(bay, 'rock', { x: 19, z: 27.5 }), sketch: createTrout() };
const world = { ...bay, objects: [item, rock] };

async function openEditor(fish = item, scale?: number) {
    let slot: WorldSlot = { world: { ...bay, objects: [fish, rock] }, savedAt: 1 };
    const nextId = () => 'initial';
    const library = new WorldLibrary({
        nextId,
        now: () => 2,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (id) => slot.world.id === id ? slot : undefined,
            getAll: async () => [slot],
            set: async (_, value) => {
                slot = value;
            },
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    studio.select(fish.id);
    await studio.editCreation();
    expect(studio.snapshot().editing).toEqual(fish);
    if (scale !== undefined) {
        expect(studio.update({ ...fish, scale })).toBe(true);
    }

    const panel = document.body.appendChild(document.createElement('div'));
    const root = createRoot(panel);
    const audio = new SoundBank();
    const workshop = createElement(WorkshopPanel, { studio, item: studio.selection!, audio, children: null });
    flushSync(() => root.render(createElement(DevicePreferences, { audio, children: workshop })));
    function click(label: string) {
        const button = [...panel.querySelectorAll('button')].find((node) => node.textContent === label);
        expect(button, label).toBeDefined();
        flushSync(() => button!.click());
    }
    async function close() {
        root.unmount();
        panel.remove();
        await studio.dispose();
    }
    click('Powers');
    return { studio, panel, click, close };
}

it('keeps the obstacle in the loop trial and records only the repaired draft as one undo step', async () => {
    const { studio, panel, click, close } = await openEditor();
    try {
        click('Edit swimming');
        click('Follow path');
        click('Add right');
        click('Add right');
        expect(panel.textContent).toContain('Keep the swim path clear of solid creations.');
        click('Done');
        expect(studio.selection).toEqual(item);
        click('Undo point');
        click('Done');
        expect(studio.selection).toEqual({
            ...item,
            swim: { ...item.swim, mode: 'Follow path', route: [{ x: 14.5, z: 27.5, depth: .12 }] }
        });
        expect(studio.snapshot().world).toEqual(world);
        studio.history(false);
        expect(studio.selection).toEqual(item);
    }
    finally {
        await close();
    }
});

it('repairs a path that clips a rock after growing without leaving a valid home', async () => {
    const first = { x: 14.5, z: 27.5, depth: .12 };
    const fish: WorldObject = {
        ...item,
        scale: .5,
        swim: { ...item.swim!, mode: 'Follow path', route: [first, { ...first, x: 15.5 }] }
    };
    expect(inspectWorld({ ...bay, objects: [fish, rock] }).issues).toEqual([]);
    const { studio, panel, click, close } = await openEditor(fish, 1);
    try {
        click('Edit swimming');
        expect(panel.textContent).toContain('Keep the swim path clear of solid creations.');
        click('Remove last point');
        click('Done');
        expect(studio.selection).toEqual({ ...fish, scale: 1, swim: { ...fish.swim, route: [first] } });
        expect(studio.snapshot().world.objects).toEqual([fish, rock]);
    }
    finally {
        await close();
    }
});

it('rejects a stale swimming edit after another change to the same draft', async () => {
    const { studio, click, close } = await openEditor();
    try {
        click('Edit swimming');
        click('Stay nearby');
        const updated = { ...item, speed: 4 };
        expect(studio.update(updated)).toBe(true);
        click('Done');
        expect(studio.selection).toEqual(updated);
    }
    finally {
        await close();
    }
});

it('lets a player leave the optional release path editor before placing any points', () => {
    const panel = document.createElement('div');
    const root = createRoot(panel);
    let editing = true;
    try {
        const path = createElement(SwimPath, {
            fish: item,
            route: [],
            editing,
            setEditing: (open) => {
                editing = open;
            },
            change: () => {},
            undo: () => {}
        });
        flushSync(() => root.render(path));
        const clear = [...panel.querySelectorAll('button')].find((node) => node.textContent === 'Clear path');
        clear!.click();
        expect(editing).toBe(false);
    }
    finally {
        root.unmount();
    }
});

it.each(
    [
        { mode: 'Free swim', preview: false },
        { mode: 'Free swim', preview: true },
        { mode: 'Stay nearby', preview: true }
    ] as const
)('preserves an unused $mode route with path preview $preview', async ({ mode, preview }) => {
    const route = [{ x: 12.5, z: 27.5, depth: .12 }];
    const fish = { ...item, swim: { ...item.swim!, mode, route } };
    expect(inspectWorld({ ...bay, objects: [fish, rock] }).issues).toEqual([]);
    const { studio, click, close } = await openEditor(fish);
    try {
        click('Edit swimming');
        if (preview) {
            click('Follow path');
            click('Dive');
            click(mode);
        }
        click('Done');
        expect(studio.selection).toEqual(fish);
        expect(studio.canUndo).toBe(false);
    }
    finally {
        await close();
    }
});

it('replaces just the last point of a full saved path after undoing removal', async () => {
    const route = Array.from({ length: 32 }, (_, index) => ({ x: 12.5, z: 27.5 - index % 2, depth: .12 }));
    const fish: WorldObject = { ...item, swim: { ...item.swim!, mode: 'Follow path', route } };
    const { studio, panel, click, close } = await openEditor(fish);
    try {
        click('Edit swimming');
        click('Remove last point');
        expect(panel.textContent).toContain('31/32 points');
        click('Undo point');
        expect(panel.textContent).toContain('32/32 points');
        click('Remove last point');
        click('Dive');
        click('Done');
        expect(studio.selection?.swim?.route).toEqual([...route.slice(0, -1), { x: 12.5, z: 27.5, depth: .32 }]);
    }
    finally {
        await close();
    }
});

it.each(['Free swim', 'Stay nearby'] as const)('clears the saved loop on switching from Follow path to %s', async (mode) => {
    const fish: WorldObject = {
        ...item,
        swim: { ...item.swim!, mode: 'Follow path', route: [{ x: 12.5, z: 27.5, depth: .12 }] }
    };
    const { studio, click, close } = await openEditor(fish);
    try {
        click('Edit swimming');
        click(mode);
        click('Done');
        expect(studio.selection?.swim).toEqual({ ...fish.swim, mode, route: [] });
    }
    finally {
        await close();
    }
});

it('previews a fin on the saved loop with the same rest interval, speed and neighbours', async () => {
    const fish: WorldObject = {
        ...item,
        speed: 5,
        swim: { ...item.swim!, mode: 'Follow path', route: [{ x: 12.5, z: 27.5, depth: .12 }], schedule: { activeSeconds: 1, restSeconds: 2 } }
    };
    const { studio, click, close } = await openEditor(fish);
    let shown: FjordWorld | undefined;
    const drawing = vi.spyOn(projection, 'ProjectionCanvas').mockImplementation(() => createElement('canvas'));
    const canvas = vi.spyOn(previewCanvas, 'PreviewCanvas').mockImplementation(({ world }) => {
        shown = world;
        return createElement('canvas');
    });
    try {
        click('Add fin');
        click('Right');
        expect(shown).toBeDefined();
        const play = new SoloPlay(shown!);
        for (let i = 0; i < 100; i++) {
            play.advance(1 / 60, idleInput);
        }
        expect(play.advance(0, idleInput).poses.find((pose) => pose.swimTicks !== undefined)?.swimTicks).toBe(60);
        expect(shown?.objects).toEqual([rock, { ...fish, swimDesign: { version: 1, heading: 'Right' } }]);
        expect(studio.snapshot().world.objects).toEqual([fish, rock]);
    }
    finally {
        canvas.mockRestore();
        drawing.mockRestore();
        await close();
    }
});
