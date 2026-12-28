import * as THREE from 'three';
import {
    afterEach,
    expect,
    it,
    vi
} from 'vitest';

import { instantiate } from '../../../../../apps/fjordfall/src/games/templates.ts';
import { idleInput, SoloPlay } from '../../../../../apps/fjordfall/src/play/solo-play.ts';
import { FjordScene } from '../../../../../apps/fjordfall/src/scene/fjord-scene.ts';
import { GraphicsQuality } from '../../../../../apps/fjordfall/src/scene/graphics-quality.ts';
import { starterTerrain } from '../../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createWorld } from '../../../../../apps/fjordfall/src/world/fjord-world.ts';

const output = vi.hoisted(() => ({ meshes: 0, paws: false }));

vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        readonly domElement = { clientWidth: 390, clientHeight: 844 };
        readonly shadowMap = { enabled: false };
        getPixelRatio() {
            return .7;
        }
        setSize() {}
        render(scene: THREE.Scene) {
            output.meshes = 0;
            output.paws = false;
            scene.traverseVisible((node) => {
                if (node instanceof THREE.Mesh) {
                    output.meshes++;
                    output.paws ||= node.name === 'Paw prints';
                }
            });
        }
        dispose() {}
    }
}));
afterEach(() => {
    vi.unstubAllGlobals();
});

function createLowScene() {
    vi.stubGlobal('window', { matchMedia: () => new EventTarget() });
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    vi.stubGlobal('devicePixelRatio', 2);
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const graphics = new GraphicsQuality();
    graphics.choose('Low');
    return new FjordScene({} as HTMLCanvasElement, graphics);
}

it('hides and restores Pip immediately while the walker is frozen, including on Low', () => {
    const scene = createLowScene();
    const world = { ...createWorld('frozen'), terrain: starterTerrain('Fjordfall') };
    const frame = new SoloPlay(world).advance(0, idleInput);
    const walker = { x: 0, z: 6 };
    try {
        scene.environment(world.terrain);
        scene.play(frame, 0, { walker });
        const empty = output.meshes;
        expect(scene.residentPosition).toBeUndefined();
        scene.meetResident(world);
        scene.play(frame, 0, { walker });
        expect(output.meshes).toBeGreaterThan(empty);
        expect(scene.nearResident).toBe(true);
        expect(scene.residentPosition).toEqual({ x: 1, z: 1 });
        scene.meetResident(undefined);
        expect(scene.residentPosition).toBeUndefined();
        expect(output.meshes).toBe(empty);
        expect(scene.nearResident).toBe(false);
        scene.meetResident(world);
        expect(output.meshes).toBeGreaterThan(empty);
        expect(scene.nearResident).toBe(true);
    }
    finally {
        scene.dispose();
    }
});

it('restores a frozen wildlife visit independently of residents and clears it in the editor', () => {
    const scene = createLowScene();
    const world = { ...createWorld('frozen'), terrain: starterTerrain('Snowlands') };
    const frame = new SoloPlay(world).advance(0, idleInput);
    try {
        scene.environment(world.terrain);
        scene.showWildlife(true);
        scene.play(frame, 0);
        scene.play({ ...frame, tick: 180 }, 0);
        const visit = output.meshes;
        scene.showWildlife(false);
        const empty = output.meshes;
        expect(visit).toBeGreaterThan(empty);
        scene.showWildlife(true);
        expect(output.meshes).toBe(visit);
        scene.drawPhoto();
        expect(output.meshes).toBe(visit);
        scene.environment(world.terrain);
        scene.draw();
        expect(output.meshes).toBe(empty);
    }
    finally {
        scene.dispose();
    }
});

it('keeps the trail at the rain control and hides it instantly with ambient wildlife off', () => {
    const scene = createLowScene();
    const world = instantiate(createWorld('island'), 'Sandbox');
    const play = new SoloPlay(world);
    play.restoreWalk({ x: -5, z: -15, yaw: Math.PI / 2, pitch: 0, thirdPerson: false });
    const frame = play.advance(1 / 60, idleInput);
    try {
        scene.environment(world.terrain);
        scene.show(world.objects, '', false);
        scene.showWildlife(true);
        expect(play.focus()).toBe('rain-cloud');
        scene.play(frame, 0, { focus: play.focus() });
        expect(output.paws).toBe(true);
        scene.showWildlife(false);
        expect(output.paws).toBe(false);
        scene.showWildlife(true);
        expect(output.paws).toBe(true);
    }
    finally {
        scene.dispose();
    }
});
