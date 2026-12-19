import {
    InstancedMesh,
    Matrix4,
    Scene,
    Vector3
} from 'three';
import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { SwimEffects } from '../../../../apps/fjordfall/src/scene/swim-effects.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import { lagoonSites } from '../../../../apps/fjordfall/src/terrain/swimming-water.ts';
import { supportAt } from '../../../../apps/fjordfall/src/terrain/voxel-world.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';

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
    effects.show([fish], terrain);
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
    effects.show([fish], terrain);
    effects.play(frame, 2);
    const moved = { ...frame.poses[0], x: fish.x - .5 };
    effects.play({ ...frame, tick: 15, poses: [moved] }, 2);
    const trail = particles(scene);
    expect(trail.some(([x, y]) => x > moved.x && y > 0 && y < .06)).toBe(true);
    expect(trail.some(([, y]) => y < 0 && y > moved.y)).toBe(true);
    effects.play({ ...frame, tick: 75, poses: [moved] }, 2);
    expect(particles(scene).some(([, y]) => y > 0)).toBe(false);
    effects.show([], terrain);
    expect(particles(scene)).toEqual([]);
});

it('suppresses effects at low quality without a delayed burst', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish], terrain);
    effects.release('fish');
    effects.play(frame, 0);
    expect(particles(scene)).toEqual([]);
    effects.play({ ...frame, tick: 12 }, 2);
    expect(particles(scene).some(([, y]) => y > .1)).toBe(false);
});

it('hides wakes and cancels an active burst as soon as reduced motion is requested', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish], terrain);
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
        effects.show(school, terrain);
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
    effects.show([fish], terrain);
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
    effects.show([], terrain);
    expect(visible()).toHaveLength(0);
});

it('stops the bubble trail in the air and splashes once at re-entry', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish], terrain);
    effects.play(frame, 2);
    effects.play({ ...frame, tick: 5, poses: [{ ...frame.poses[0], y: .4 }] }, 2);
    expect(particles(scene)).toHaveLength(0);
    effects.play({ ...frame, tick: 10, poses: [{ ...frame.poses[0], y: -.03 }] }, 2);
    effects.play({ ...frame, tick: 20 }, 2);
    expect(particles(scene).filter(([, y]) => y > .1).length).toBeGreaterThan(10);
    effects.play({ ...frame, tick: 90 }, 2);
    expect(particles(scene).filter(([, y]) => y > .1)).toHaveLength(0);
});

const boat = createObject(base, 'boat', water);
const pool = { ...terrain, edits: { ...terrain.edits } };
for (let x = 0; x < 4; x++) {
    for (let z = 0; z < 4; z++) {
        pool.edits[x + ',2,' + z] = 'Water';
        pool.edits[x + ',3,' + z] = 'Air';
    }
}

function crossing(tick: number, x: number, z: number) {
    return { ...frame, camera: { ...frame.camera, x, z }, tick, poses: [{ ...frame.poses[0], id: boat.id, x, y: 3, z }] };
}

function airborne(tick: number, x: number, z: number) {
    const flight = crossing(tick, x, z);
    return { ...flight, poses: [{ ...flight.poses[0], y: 3.5 }] };
}

it('keeps a fading turn on accepted surface positions, clears on teleport and never wakes in flight', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([boat], pool);
    effects.play(crossing(0, 1, 1), 2);
    effects.play(crossing(4, 1, 1), 2);
    expect(particles(scene)).toEqual([]);
    effects.play(crossing(10, 2, 1), 2);
    effects.play(crossing(16, 2, 2), 2);
    const turn = particles(scene);
    expect(turn.some(([x, y, z]) => x < 1.6 && z < 1.5 && y > 3)).toBe(true);
    expect(turn.some(([x, , z]) => x > 1.6 && z < 2)).toBe(true);
    effects.play(crossing(16, 2, 2), 2);
    expect(particles(scene)).toEqual(turn);
    effects.play(crossing(70, 2, 2), 2);
    expect(particles(scene)).toEqual([]);
    effects.play(crossing(75, 2, 3), 2);
    expect(particles(scene).length).toBeGreaterThan(0);
    effects.play(crossing(76, .1, .1), 2);
    expect(particles(scene)).toEqual([]);
    effects.play(airborne(80, .1, .1), 2);
    effects.play(airborne(85, .5, .1), 2);
    expect(particles(scene)).toEqual([]);
});

it('expands a ring at touchdown clipped to exposed pool cells and drops it on quality change', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    const bank = { ...pool, edits: { ...pool.edits, '0,3,1': 'Rock' as const } };
    effects.show([boat], bank);
    effects.play(airborne(0, 1.1, 1.5), 2);
    effects.play(crossing(5, 1.1, 1.5), 2);
    const radius = () => Math.max(...particles(scene).filter(([, y]) => y < 3.1).map(([x, , z]) => Math.hypot(x - 1.1, z - 1.5)));
    const first = radius();
    expect(first).toBeGreaterThan(0);
    effects.play(crossing(18, 1.1, 1.5), 2);
    expect(radius()).toBeGreaterThan(first);
    expect(particles(scene).some(([x, , z]) => x < 1 && z >= 1 && z < 2)).toBe(false);
    effects.play(crossing(18, 1.1, 1.5), 3);
    expect(particles(scene)).toEqual([]);
});

it('keeps submerged bubbles without drawing a surface wake above a diving fish', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([fish], terrain);
    const submerged = { ...frame.poses[0], y: -2.9 };
    effects.play({ ...frame, poses: [submerged] }, 2);
    effects.play({ ...frame, tick: 8, poses: [{ ...submerged, x: fish.x + .4 }] }, 2);
    expect(particles(scene).some(([, y]) => y < 0)).toBe(true);
    expect(particles(scene).some(([, y]) => y > 0)).toBe(false);
});

it('forgets a removed object even if its id is reused while paused', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([boat], pool);
    effects.play(crossing(0, 1, 1), 2);
    effects.play(crossing(4, 1.4, 1), 2);
    effects.play({ ...crossing(4, 1.4, 1), poses: [] }, 2);
    effects.play(crossing(5, 1.4, 1), 2);
    expect(particles(scene)).toEqual([]);
});

it('draws longer streaks along the crossing than across it', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([boat], pool);
    effects.play(crossing(0, 1, 1), 2);
    effects.play(crossing(4, 1, 1.4), 2);
    const foam = scene.children.find((child) => child instanceof InstancedMesh);
    if (!foam) {
        throw new Error('Missing wake');
    }
    const matrix = new Matrix4();
    foam.getMatrixAt(0, matrix);
    foam.geometry.computeBoundingBox();
    const size = foam.geometry.boundingBox!.clone().applyMatrix4(matrix).getSize(new Vector3());
    expect(size.z).toBeGreaterThan(2 * size.x);
});

it.each([1, 2, 3])('rings on a supported bank step into water across %i ticks', (elapsed) => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    const bank = { ...pool, edits: { ...pool.edits, '0,3,1': 'Rock' as const } };
    effects.show([boat], bank);
    const start = crossing(0, .98, 1.5);
    const end = crossing(elapsed, 1.08, 1.5);
    const top = supportAt({ world: bank, point: start.poses[0], feet: 4 });
    expect(top).toBe(4);
    expect(supportAt({ world: bank, point: end.poses[0], feet: top! })).toBe(3);
    effects.play({ ...start, poses: [{ ...start.poses[0], y: top! }] }, 2);
    effects.play(end, 2);
    expect(particles(scene).length).toBeGreaterThan(8);
});

it('rejects a one-voxel jump from the air without bank support', () => {
    const scene = new Scene();
    const effects = new SwimEffects(scene);
    effects.show([boat], pool);
    const start = crossing(0, .98, 1.5);
    effects.play({ ...start, poses: [{ ...start.poses[0], y: 4 }] }, 2);
    effects.play(crossing(1, 1.08, 1.5), 2);
    expect(particles(scene)).toEqual([]);
});

it('leaves a lighter crest behind a swimming companion than a boat covering the same distance', () => {
    const companion = { ...boat, sketch: createTrout() };
    const session = new SoloPlay({ ...base, terrain, objects: [companion] });
    const meeting = { travelling: true, movement: 'Swim' } as const;
    session.startAtCreation(companion.id, .46, meeting);
    const visitor = session.setCompanion({ home: companion, here: true, ...meeting })!;
    const first = session.advance(0, idleInput);
    const next = session.advance(.1, { ...idleInput, move: 1 });
    expect(next.poses[0].y).toBeLessThan(0);
    function width(item: WorldObject) {
        const scene = new Scene();
        const effects = new SwimEffects(scene);
        effects.show([item], terrain);
        for (const sample of [first, next]) {
            const pose = sample.poses[0];
            effects.play({ ...sample, poses: [{ ...pose, y: item.swim ? pose.y : 0 }] }, 2);
        }
        const mesh = scene.children.find((child) => child instanceof InstancedMesh);
        const matrix = new Matrix4();
        if (mesh) {
            for (let i = 0; i < mesh.count; i++) {
                mesh.getMatrixAt(i, matrix);
                if (matrix.elements[13] > 0) {
                    return new Vector3().setFromMatrixScale(matrix).x;
                }
            }
        }
        throw Error('Expected a surface crest');
    }
    expect(width(visitor)).toBeLessThan(width(boat));
});
