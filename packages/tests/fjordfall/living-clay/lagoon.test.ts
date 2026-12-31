// @vitest-environment happy-dom
import * as T from 'three';
import {
    expect,
    it,
    vi
} from 'vitest';

import { ClayVolume } from '../../../../apps/fjordfall/living-clay/clay-volume.ts';
import { Lagoon, type Mode } from '../../../../apps/fjordfall/living-clay/lagoon.ts';
import { Voyage } from '../../../../apps/fjordfall/living-clay/voyage.ts';

vi.mock('three', async (original) => ({
    ...await original<typeof import('three')>(),
    WebGLRenderer: class {
        setPixelRatio() {}
        setSize() {}
        render(scene: T.Scene) {
            scene.updateMatrixWorld();
        }
    }
}));

function createLagoon(width: number, height: number) {
    const canvas = document.createElement('canvas');
    Object.defineProperties(canvas, {
        clientWidth: { value: width },
        clientHeight: { value: height }
    });
    const lagoon = new Lagoon(canvas, new Voyage());
    lagoon.pet.show(new ClayVolume(), [], false);
    return lagoon;
}

function project(view: Lagoon, model: T.Object3D) {
    return model.getWorldPosition(new T.Vector3()).project(view.camera);
}

function show(view: Lagoon, mode: Mode) {
    view.mode = mode;
    view.resize();
    view.render(0, 0);
}

it.each([[390, 844], [844, 390], [800, 800]])('tracks both companions into close-up and back at %i by %i', (width, height) => {
    const view = createLagoon(width, height);
    show(view, 'home');
    for (const mode of ['draw', 'shape', 'play', 'shape', 'draw', 'home'] as const) {
        const start = view.scale;
        const explorer = project(view, view.child.model);
        const clay = project(view, view.pet.body);
        show(view, mode);
        expect(view.scale).toBeCloseTo(start);
        expect(project(view, view.child.model).distanceTo(explorer)).toBeLessThan(.001);
        expect(project(view, view.pet.body).distanceTo(clay)).toBeLessThan(.001);
        view.render(0, .15);
        const middle = view.scale;
        view.render(0, .8);
        expect(middle).toBeGreaterThan(Math.min(start, view.scale));
        expect(middle).toBeLessThan(Math.max(start, view.scale));
        expect(view.transitioning).toBe(false);
        if (mode === 'shape' || mode === 'draw') {
            expect(view.sea.model.visible).toBe(true);
            expect(view.child.model.parent!.visible).toBe(true);
            const feet = project(view, view.child.model);
            expect(feet.x).toBeGreaterThan(-.95);
            expect(feet.x).toBeLessThan(-.7);
            expect(feet.y).toBeGreaterThan(-.55);
            expect(feet.y).toBeLessThan(-.2);
        }
        if (mode === 'draw') {
            const clayOnShore = view.sea.home.worldToLocal(view.pet.body.getWorldPosition(new T.Vector3()));
            expect(Math.hypot(clayOnShore.x, clayOnShore.z)).toBeLessThan(5);
        }
        if (mode === 'shape') {
            expect(view.scale).toBeCloseTo(Math.min(width / 4.4, height / 4.55));
            expect(view.hit({ x: width / 2, y: height / 2 })?.x).toBeCloseTo(0);
            expect(view.hit({ x: width / 2, y: height / 2 })?.y).toBeCloseTo(0);
        }
        if (mode === 'play') {
            expect(view.land({ x: width / 2, y: height / 2 }).length()).toBeLessThan(.4);
        }
    }
});

it('freezes mid-transition under a hand and reverses from the last visible frame', () => {
    const view = createLagoon(390, 844);
    show(view, 'shape');
    view.mode = 'play';
    view.render(0, .15);
    const partial = view.camera.matrixWorld.clone();
    const scale = view.scale;
    view.held = true;
    view.render(0, .8);
    expect(view.scale).toBe(scale);
    expect(view.camera.matrixWorld).toEqual(partial);
    view.held = false;
    show(view, 'shape');
    expect(view.scale).toBe(scale);
    view.render(0, .8);
    expect(view.scale).toBeGreaterThan(scale);
});

it('settles immediately for reduced motion', () => {
    const view = createLagoon(390, 844);
    show(view, 'home');
    Object.defineProperty(view.reduced, 'matches', { value: true });
    show(view, 'shape');
    expect(view.scale).toBeCloseTo(390 / 4.4);
    expect(view.transitioning).toBe(false);
});

it('finishes an early touch before picking the clay', () => {
    const view = createLagoon(390, 844);
    show(view, 'play');
    show(view, 'shape');
    view.render(0, .1);
    view.settle();
    expect(view.hit({ x: 195, y: 422 })?.x).toBeCloseTo(0);
    expect(view.transitioning).toBe(false);
});

it('preserves a turned body when a player reverses direction mid-flight', () => {
    const view = createLagoon(390, 844);
    show(view, 'shape');
    view.yaw = .8;
    view.render(0, 0);
    view.yaw = 0;
    show(view, 'play');
    view.render(0, .1);
    const pose = view.pet.body.matrixWorld.clone();
    show(view, 'shape');
    expect(view.pet.body.matrixWorld).toEqual(pose);
});

it('keeps the pulled point under the finger while approaching a small tilted friend', () => {
    const view = createLagoon(390, 844);
    show(view, 'play');
    show(view, 'shape');
    view.render(0, .12);
    const a = project(view, view.pet.body);
    const end = view.pet.body.localToWorld(view.localDrag(14, -8)).project(view.camera);
    expect((end.x - a.x) * 195).toBeCloseTo(14);
    expect((a.y - end.y) * 422).toBeCloseTo(-8);
});
