// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import * as THREE from 'three';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { travelParts } from '../../../../apps/fjordfall/src/abilities/travel/travel-parts.ts';
import { PlaySession } from '../../../../apps/fjordfall/src/controls/play-session.tsx';
import { DevicePreferences } from '../../../../apps/fjordfall/src/controls/settings/device-settings.tsx';
import { SoundBank } from '../../../../apps/fjordfall/src/controls/sound-bank.ts';
import { usePlaySession, type SessionProps } from '../../../../apps/fjordfall/src/controls/use-play-session.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { createAdventure } from '../../../../apps/fjordfall/src/games/create-adventure.ts';
import { wholeCreation } from '../../../../apps/fjordfall/src/parts/animation/animation-track.ts';
import { createClip, restPose } from '../../../../apps/fjordfall/src/parts/animation/animation.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { FjordScene } from '../../../../apps/fjordfall/src/scene/fjord-scene.ts';
import { GraphicsQuality } from '../../../../apps/fjordfall/src/scene/graphics-quality.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { prepareLaunch } from '../../../../apps/fjordfall/src/world/release/launch.ts';
import { Studio } from '../../../../apps/fjordfall/src/world/studio.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

vi.mock('../../../../apps/fjordfall/src/terrain/resident-choice.tsx', () => ({ useResidentChoice: () => ({ visible: false }) }));
vi.mock('@shared-web/browser/rallar.ts', () => ({
    rallar: {
        data: {
            open: async () => {
                throw Error('Offline');
            }
        }
    }
}));
const output = vi.hoisted(() => ({ foam: 0, scales: new Set<number>() }));
vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        readonly domElement = { clientWidth: 390, clientHeight: 844 };
        readonly shadowMap = { enabled: false };
        getPixelRatio() {
            return 1;
        }
        setPixelRatio() {}
        setSize() {}
        render(scene: THREE.Scene) {
            output.foam = 0;
            output.scales.clear();
            const matrix = new THREE.Matrix4();
            const scale = new THREE.Vector3();
            scene.traverseVisible((node) => {
                if (node instanceof THREE.Mesh) {
                    output.scales.add(Number(node.getWorldScale(scale).x.toFixed(4)));
                }
                if (node instanceof THREE.InstancedMesh) {
                    for (let index = 0; index < node.count; index++) {
                        node.getMatrixAt(index, matrix);
                        const y = matrix.elements[13];
                        if (y > 0 && y < .06) {
                            output.foam++;
                        }
                    }
                }
            });
        }
        dispose() {}
    }
}));
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

const bay = { ...createWorld('bay'), sketch: createTrout(), terrain: starterTerrain('Archipelago') };
const drawing = createObject(bay, 'drawing', { x: 13.5, z: 27.5 });
const boat = setAbility(drawing, 'Float', true);

function Session(props: SessionProps) {
    usePlaySession(props);
    return null;
}

function bridgeLaunch() {
    const bridge = createAdventure({ world: createWorld('bridge'), source: drawing, adventure: 'The Broken Bridge', power: 'Fly' }).right!;
    const ride = { ...boat, id: 'ride', x: -6, z: 1 };
    const destination = { ...bridge, objects: [ride, ...bridge.objects.filter((item) => item.id !== ride.id)] };
    const replay = new SoloPlay(destination);
    replay.startAtCreation(ride.id);
    const frame = replay.advance(0, idleInput);
    expect(frame.occupied).toBe(ride.id);
    expect(frame.poses.find((pose) => pose.id === ride.id)?.y).toBe(0);

    const launch = prepareLaunch({
        source: { ...drawing, x: 7, z: 1, turns: 1 },
        destination,
        kind: 'Boat',
        nextId: () => 'new-boat'
    });
    if (typeof launch === 'string' || 'issue' in launch) {
        throw Error(typeof launch === 'string' ? launch : launch.issue);
    }
    return launch;
}

async function openStudio(world: FjordWorld) {
    const slot = { world, savedAt: 1 };
    const nextId = () => 'initial';
    const library = new WorldLibrary({
        nextId,
        now: () => 2,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (id) => id === world.id ? slot : undefined,
            getAll: async () => [slot],
            set: async () => {},
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    return studio;
}

it.each(['Fly', 'Swim'] as const)('hands the last Wake pose to the first %s frame exactly once', async (kind) => {
    const track = { ...wholeCreation(drawing), id: 'bob', ability: 'Automatic' as const, clip: createClip('Bob', 'y', 3) };
    const model = { ...drawing, parts: [track] };
    const item: WorldObject = kind === 'Fly' ? setAbility(model, 'Fly', true) : {
        ...model,
        solid: false,
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
    };
    const world = { ...bay, objects: [item] };
    const studio = await openStudio(world);
    const wake = { ...restPose, scale: 1.1234 };
    studio.mode('Play', { visit: item.id, action: kind === 'Swim' ? 'Become' : undefined, wake });
    expect(studio.snapshot().mode, studio.snapshot().notice).toBe('Play');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const canvas = document.createElement('canvas');
    const scene = new FjordScene(canvas, studio.graphics);
    const root = createRoot(document.createElement('div'));
    try {
        scene.environment(world.terrain);
        scene.show(world.objects, '', false);
        await act(async () => root.render(createElement(Session, { studio, scene, audio: new SoundBank(), canvas })));
        await act(async () => {
            vi.advanceTimersByTime(16);
        });
        expect(output.scales.has(wake.scale)).toBe(true);
        expect(studio.takeRelease()).toBeUndefined();
        await act(async () => {
            vi.advanceTimersByTime(400);
        });
        expect(output.scales.has(wake.scale)).toBe(false);
    }
    finally {
        await act(async () => root.unmount());
        scene.dispose();
        await studio.dispose();
    }
});

it.each(['Boat', 'Swim', 'Broken Bridge boat'])('makes a ring on the first %s launch only', async (kind) => {
    const creation = kind === 'Boat' ? boat : drawing;
    const { world, item } = kind === 'Broken Bridge boat' ? bridgeLaunch() : { world: { ...bay, objects: [creation] }, item: creation };
    const studio = await openStudio(world);
    if (kind === 'Swim') {
        await studio.companion.choose({ world: world.id, object: item.id, travelling: true, movement: 'Swim' });
    }
    studio.mode('Play', item.id);
    expect(studio.snapshot().mode).toBe('Play');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const canvas = document.createElement('canvas');
    const scene = new FjordScene(canvas, studio.graphics);
    const audio = new SoundBank();
    try {
        const starts = kind === 'Broken Bridge boat' ? ['launch', 'replay', 'ride'] : ['launch', 'replay'];
        for (const start of starts) {
            if (start === 'ride') {
                studio.mode('Play', 'ride');
            }
            scene.environment(world.terrain);
            scene.show(world.objects, '', false);
            const root = createRoot(document.createElement('div'));
            try {
                await act(async () => root.render(createElement(Session, { studio, scene, audio, canvas })));
                await act(async () => {
                    vi.advanceTimersByTime(16);
                });
                if (start === 'launch') {
                    expect(output.foam).toBeGreaterThan(10);
                }
                else {
                    expect(output.foam).toBe(0);
                }
            }
            finally {
                await act(async () => root.unmount());
            }
        }
    }
    finally {
        scene.dispose();
        await studio.dispose();
    }
});

it.each(['reduced motion', 'Low'])('clears a frozen wake immediately on %s', (setting) => {
    const motion = Object.assign(new EventTarget(), { matches: false });
    vi.stubGlobal('matchMedia', () => motion);
    vi.stubGlobal('requestAnimationFrame', () => 1);
    const graphics = new GraphicsQuality();
    graphics.choose('High');
    const scene = new FjordScene(document.createElement('canvas'), graphics);
    try {
        scene.environment(bay.terrain);
        scene.show([boat], '', false);
        const play = new SoloPlay({ ...bay, objects: [boat] });
        play.startAtCreation(boat.id);
        scene.play(play.advance(0, idleInput), 0);
        scene.play(play.advance(.1, { ...idleInput, move: 1 }), .1);
        expect(output.foam).toBeGreaterThan(0);
        const frozen = output.foam;
        scene.draw();
        expect(output.foam).toBe(frozen);
        if (setting === 'Low') {
            graphics.choose('Low');
            scene.draw();
        }
        else {
            motion.matches = true;
            motion.dispatchEvent(new Event('change'));
        }
        expect(output.foam).toBe(0);
    }
    finally {
        scene.dispose();
    }
});

it.each(['cove', 'islands'])('only offers Drive ashore on reachable terrain in %s', async (site) => {
    const item: WorldObject = {
        ...drawing,
        ...(site === 'cove' ? { x: 11, z: -14 } : {}),
        solid: false,
        speed: 3,
        travelDesign: { version: 1, wheels: travelParts.wheels },
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
    };
    const world = { ...(site === 'cove' ? createWorld('cove') : bay), objects: [item] };
    const studio = await openStudio(world);
    studio.mode('Play', { visit: item.id, action: 'Become' });
    expect(studio.snapshot().mode, studio.snapshot().notice).toBe('Play');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const canvas = document.createElement('canvas');
    const scene = new FjordScene(canvas, studio.graphics);
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        scene.environment(world.terrain);
        scene.show(world.objects, '', false);
        const audio = new SoundBank();
        const children = createElement(PlaySession, { studio, scene, audio, canvas });
        await act(async () => root.render(createElement(DevicePreferences, { audio, children })));
        expect(container.textContent).toContain('Return to shore');
        expect(container.textContent.includes('Drive ashore')).toBe(site === 'islands');
    }
    finally {
        await act(async () => root.unmount());
        scene.dispose();
        await studio.dispose();
    }
});
