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
import { SoundBank } from '../../../../apps/fjordfall/src/controls/sound-bank.ts';
import { usePlaySession, type SessionProps } from '../../../../apps/fjordfall/src/controls/use-play-session.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { FjordScene } from '../../../../apps/fjordfall/src/scene/fjord-scene.ts';
import { GraphicsQuality } from '../../../../apps/fjordfall/src/scene/graphics-quality.ts';
import { starterTerrain } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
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
const output = vi.hoisted(() => ({ foam: 0 }));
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
            const matrix = new THREE.Matrix4();
            scene.traverseVisible((node) => {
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

it.each(['Boat', 'Swim'])('makes a ring on the first %s launch only', async (kind) => {
    const item = kind === 'Boat' ? boat : drawing;
    const slot = { world: { ...bay, objects: [item] }, savedAt: 1 };
    const nextId = () => 'initial';
    const library = new WorldLibrary({
        nextId,
        now: () => 2,
        exclusive: (operation) => operation(),
        open: async () => ({
            get: async (id) => id === bay.id ? slot : undefined,
            getAll: async () => [slot],
            set: async () => {},
            close: async () => true
        })
    });
    const studio = new Studio({ library, nextId });
    await studio.files.start();
    if (kind === 'Swim') {
        await studio.companion.choose({ world: bay.id, object: item.id, travelling: true, movement: 'Swim' });
    }
    studio.mode('Play', item.id);
    expect(studio.snapshot().mode).toBe('Play');
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    const canvas = document.createElement('canvas');
    const scene = new FjordScene(canvas, studio.graphics);
    const audio = new SoundBank();
    try {
        for (const launch of [true, false]) {
            scene.environment(bay.terrain);
            scene.show([item], '', false);
            const root = createRoot(document.createElement('div'));
            try {
                await act(async () => root.render(createElement(Session, { studio, scene, audio, canvas })));
                await act(async () => {
                    vi.advanceTimersByTime(16);
                });
                if (launch) {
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
