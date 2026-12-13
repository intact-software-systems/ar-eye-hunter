import { InstancedMesh, Matrix4, Scene } from 'three';
import { expect, it } from 'vitest';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SwimEffects } from '../../../../apps/fjordfall/src/scene/swim-effects.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';

const terrain = createTerrain('Archipelago', 256, 715);
const { water } = lagoonSites(terrain, { height: 2, radius: 2.3 })[0];
const base = createWorld('lagoon');
const fish: WorldObject = {
    ...createObject(base, 'fish', water),
    sketch: createTrout(),
    speed: 2,
    solid: false,
    swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
};
const play = new SoloPlay({ ...base, terrain, objects: [fish] });
const frame = play.advance(0, idleInput);

function particles(scene: Scene) {
    const result: number[][] = [];
    const matrix = new Matrix4();
    scene.traverseVisible((node) => {
        if (node instanceof InstancedMesh) {
            for (let i = 0; i < node.count; i++) {
                node.getMatrixAt(i, matrix);
                result.push(matrix.elements.slice(12, 15));
            }
        }
    });
    return result;
}

it('splashes once at release and never replays the splash on a clock reset', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish]);
    effects.play(frame, 2);
    expect(particles(scene).some(([, y]) => y > .1)).toBe(false);
    effects.release(fish.id);
    effects.play(frame, 2);
    effects.play({ ...frame, tick: 12 }, 2);
    const spray = particles(scene).filter(([, y]) => y > .1);
    expect(spray.length).toBeGreaterThan(6);
    for (const [x, , z] of spray) {
        expect(Math.hypot(x - fish.x, z - fish.z)).toBeLessThan(3);
    }
    effects.play({ ...frame, tick: 90 }, 2);
    expect(particles(scene).some(([, y]) => y > .1)).toBe(false);
    effects.play({ ...frame, tick: 12 }, 2);
    expect(particles(scene).some(([, y]) => y > .1)).toBe(false);
});

it('leaves a surface wake behind moving swimmers, rises in bubbles and clears on edit', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish]);
    effects.play(frame, 2);
    const moved = { ...frame.poses[0], x: fish.x - .5 };
    effects.play({ ...frame, tick: 15, poses: [moved] }, 2);
    const trail = particles(scene);
    expect(trail.some(([x, y]) => x > moved.x && y > 0 && y < .06)).toBe(true);
    expect(trail.some(([, y]) => y < 0 && y > moved.y)).toBe(true);
    effects.play({ ...frame, tick: 75, poses: [moved] }, 2);
    expect(particles(scene).some(([, y]) => y > 0)).toBe(false);
    effects.show([]);
    expect(particles(scene)).toEqual([]);
});

it('suppresses effects at low quality or reduced motion without a delayed burst', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish]);
    effects.release('fish');
    effects.play(frame, 0);
    expect(particles(scene)).toEqual([]);
    effects.play({ ...frame, tick: 12 }, 2);
    expect(particles(scene).some(([, y]) => y > .1)).toBe(false);
});

it('keeps the wake stable on repeated renders of the same simulation tick', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish]);
    effects.play(frame, 2);
    const moved = { ...frame, tick: 1, poses: [{ ...frame.poses[0], x: fish.x - .02 }] };
    effects.play(moved, 2);
    const first = particles(scene);
    effects.play(moved, 2);
    expect(particles(scene)).toEqual(first);
});

it('hides wakes and cancels an active burst as soon as reduced motion is requested', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish]);
    effects.release('fish');
    effects.play(frame, 2, false);
    effects.play({ ...frame, tick: 10 }, 2, true);
    expect(particles(scene)).toEqual([]);
    effects.play({ ...frame, tick: 11 }, 2, false);
    expect(particles(scene).some(([, y]) => y > .1)).toBe(false);
});

it('keeps a dense school in one bounded pool across edits, restarts and quality changes', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    const school = Array.from({ length: 100 }, (_, i) => ({ ...fish, id: String(i) }));
    const poses = school.map(({ id }) => ({ ...frame.poses[0], id }));
    for (let run = 0; run < 3; run++) {
        effects.show(school);
        effects.release('0');
        effects.play({ ...frame, poses }, 1);
        effects.play({ ...frame, poses: poses.map((pose) => ({ ...pose, x: pose.x + 1 })), tick: 20 }, 3);
        expect(particles(scene).length).toBeLessThanOrEqual(256);
        expect(scene.children.length).toBe(1);
        effects.play({ ...frame, poses, tick: 25 }, 0);
        expect(particles(scene)).toEqual([]);
    }
});

it('shows one food pellet even on low settings and clears it after eating or leaving', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    const session = new SoloPlay({ ...base, terrain, objects: [fish] });
    effects.show([fish]);
    session.feed(fish.id);
    const feeding = session.advance(1 / 60, idleInput);
    effects.play(feeding, 0, true);
    const visible = () => scene.children.filter((child) => child.visible);
    expect(visible()).toHaveLength(1);
    const pellet = visible()[0];
    expect(pellet.position.x).toBeCloseTo(feeding.food!.x);
    expect(pellet.position.y).toBeCloseTo(feeding.food!.y);
    effects.play(frame, 0, true);
    expect(visible()).toHaveLength(0);
    effects.play(feeding, 0, true);
    expect(visible()[0]).toBe(pellet);
    effects.show([]);
    expect(visible()).toHaveLength(0);
});

it('stops the bubble trail in the air and splashes once at re-entry', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish]);
    effects.play(frame, 2);
    effects.play({ ...frame, tick: 5, poses: [{ ...frame.poses[0], y: .4 }] }, 2);
    expect(particles(scene)).toHaveLength(0);
    effects.play({ ...frame, tick: 10, poses: [{ ...frame.poses[0], y: -.03 }] }, 2);
    effects.play({ ...frame, tick: 20 }, 2);
    expect(particles(scene).filter(([, y]) => y > .1).length).toBeGreaterThan(10);
    effects.play({ ...frame, tick: 90 }, 2);
    expect(particles(scene).filter(([, y]) => y > .1)).toHaveLength(0);
});
