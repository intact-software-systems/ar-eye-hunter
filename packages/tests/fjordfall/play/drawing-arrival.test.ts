import { expect, it } from 'vitest';

import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { createTestCourse, swimmingCourse } from '../../../../apps/fjordfall/src/play/create-test-course.ts';
import { idleInput, SoloPlay, type PlayFrame } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { releaseSites } from '../../../../apps/fjordfall/src/swimming/prepare-island.ts';
import { swimStarter } from '../../../../apps/fjordfall/src/terrain/starter-terrain.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { playLibraryCopy } from '../../../../apps/fjordfall/src/world/studio/open-draft-copy.ts';
import { finishTest, tryObject } from '../../../../apps/fjordfall/src/world/studio/selection-tools.ts';
import { StudioSession } from '../../../../apps/fjordfall/src/world/studio/studio-session.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
import { WorldLibrary } from '../../../../apps/fjordfall/src/world/world-library.ts';

const world = { ...createWorld('bay'), terrain: swimStarter('Archipelago') };
const trout = { ...createObject(world, 'trout', { x: 0, z: 0 }), sketch: createTrout() };

it('tries a perched draft at the surface and refuses a course that cannot fit its swim loop', () => {
    const draft: WorldObject = {
        ...trout,
        height: 5,
        solid: false,
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
    };
    const course = swimmingCourse(world, draft, 'Resident');
    expect(validateWorld(course!)).toEqual([]);
    expect(course!.objects[0].height ?? 0).toBe(0);
    expect(draft.height).toBe(5);

    const loop: WorldObject = {
        ...draft,
        swim: { ...draft.swim!, mode: 'Follow path', route: [{ x: 180, z: 0, depth: .12 }] }
    };
    expect(swimmingCourse(world, loop, 'Resident')).toBeUndefined();
});

it('keeps linked targets in a private swimming trial and restores the original edit', () => {
    let serial = 0;
    const nextId = () => 'temporary' + ++serial;
    const library = new WorldLibrary({
        nextId,
        now: () => 1,
        exclusive: (operation) => operation(),
        open: async () => {
            throw Error('A trial should not open storage');
        }
    });
    const session = new StudioSession({ library, nextId });
    const bell = { ...trout, id: 'bell', x: 10 };
    const fish: WorldObject = {
        ...trout,
        ...releaseSites(world, trout)[0].water,
        solid: false,
        speed: 2,
        swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] },
        rules: [{ id: 'ring', trigger: 'Interact', actions: [{ kind: 'Light up', target: bell.id }] }]
    };
    const original = { ...world, objects: [bell, fish, { ...trout, id: 'elsewhere', x: -10 }] };
    expect(validateWorld(original)).toEqual([]);
    session.view = { ...session.view, mode: 'Create', busy: false, status: 'Saved', world: original, draft: fish, editing: fish };
    tryObject(session, fish, 'creation');
    const trial = session.view.testing!.world;
    expect(trial.terrain).toEqual(world.terrain);
    expect(trial.objects[0]).toEqual(fish);
    expect(trial.objects.map((item) => item.id)).toEqual([fish.id, bell.id]);
    expect(validateWorld(trial)).toEqual([]);
    finishTest(session, false);
    expect(session.view.world).toBe(original);
    expect(session.view.draft).toBe(fish);

    const entry = { kind: 'Autosave' as const, origin: 'other', world: { ...createWorld('saved'), objects: [fish] } };
    const links = new Map([[bell.id, 'elsewhere']]);
    expect(playLibraryCopy(session, entry, links)).toBe('');
    const copy = session.view.testing!.world;
    expect(copy.objects[0].rules[0].actions[0].target).toEqual('elsewhere');
    expect(copy.objects.slice(1).map((item) => item.id)).toEqual(['elsewhere']);
    expect(validateWorld(copy)).toEqual([]);
});

function expectWholeFish({ poses, camera }: PlayFrame, aspect: number, halfWidth = 2.25) {
    const planes = frustum({ ...camera, aspect });
    const fish = poses.find((pose) => pose.id === trout.id)!;
    for (const edge of [-halfWidth, halfWidth]) {
        const x = fish.x + edge * Math.cos(fish.yaw) - camera.x;
        const z = fish.z - edge * Math.sin(fish.yaw) - camera.z;
        const y = fish.y + .8 - camera.y;
        expect(planes.every((check) => check({ x, y, z }) >= 0)).toBe(true);
    }
}

it('keeps the whole stationary trial in view when the phone turns upright and respects a camera switch', () => {
    const play = new SoloPlay(createTestCourse(world, trout), trout.id, { mode: 'workshop', test: 'creation' });
    const landscape = { ...idleInput, aspect: 844 / 390 };
    const portrait = { ...idleInput, aspect: 390 / 844 };
    const start = play.advance(.05, landscape);
    expectWholeFish(start, landscape.aspect);
    const upright = play.advance(.05, portrait);
    expectWholeFish(upright, portrait.aspect);
    expect(upright.poses.find((pose) => pose.id === trout.id)).toEqual(start.poses.find((pose) => pose.id === trout.id));
    play.advance(.05, { ...portrait, camera: true });
    expect(play.advance(.05, portrait).camera.z).toBe(play.walkingView()!.z);
});

for (const aspect of [390 / 844, 820 / 1180]) {
    const input = { ...idleInput, aspect };
    it('frames a plain workshop trial at aspect ' + aspect, () => {
        const play = new SoloPlay(createTestCourse(world, trout), trout.id, { mode: 'workshop' });
        expectWholeFish(play.advance(.05, input), aspect);
    });

    it('shows the edited fish without walking, following or steering at aspect ' + aspect, () => {
        const swimmer: WorldObject = {
            ...trout,
            ...releaseSites(world, trout)[0].water,
            solid: false,
            speed: 2,
            swim: { mode: 'Free swim', personality: 'Curious', radius: 6, route: [] }
        };
        const play = new SoloPlay({ ...world, objects: [swimmer, { ...swimmer, id: 'second', x: swimmer.x + 6 }] });
        play.visitCreation(swimmer.id, aspect, 'nearby');
        const start = play.walkingView();
        for (let i = 0; i < 120; i++) {
            expectWholeFish(play.advance(.05, input), aspect);
        }
        expect(play.walkingView()).toEqual(start);
        expect(play.advance(.05, { ...input, lookX: 1 }).camera).toMatchObject({ x: start!.x, z: start!.z });
    });
}

it.each([390 / 844, 844 / 600])('keeps a visited follower in frame beside another resident at aspect %s', (aspect) => {
    const friend = { ...trout, scale: 2, behavior: { ...defaultBehavior(trout), spacing: 4 } };
    const neighbour: WorldObject = {
        ...trout,
        id: 'neighbour',
        name: 'Bell',
        x: 1.2,
        z: 1.4,
        scale: .5,
        height: 1,
        rules: [{ id: 'ring', trigger: 'Interact', actions: [{ kind: 'Light up', target: 'neighbour' }] }]
    };
    const play = new SoloPlay({ ...createWorld('village'), objects: [neighbour, friend] });
    play.visitCreation(friend.id, aspect, 'nearby');

    const frame = play.advance(.05, { ...idleInput, aspect });
    expectWholeFish(frame, aspect, 4.5);
    expect(frame.prompt).toContain('Bell');
    expect(frame.occupied).toBeUndefined();
    expect(play.walkingView()!.z).toBeLessThan(4);
});
