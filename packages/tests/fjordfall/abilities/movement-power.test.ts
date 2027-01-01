import { expect, it } from 'vitest';

import { defaults, setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import {
    currentMovements,
    movementPowers,
    proposePower,
    type MovementPower
} from '../../../../apps/fjordfall/src/abilities/movement-power.ts';
import { hasChallengeAbility } from '../../../../apps/fjordfall/src/drawing/guide/challenge-progress.ts';
import { swimmingCourse } from '../../../../apps/fjordfall/src/play/create-test-course.ts';
import { createTerrain } from '../../../../apps/fjordfall/src/terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type WorldObject
} from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { inspectWorld, readWorldFile } from '../../../../apps/fjordfall/src/world/world-file.ts';

const empty = createWorld('bay');
const grid = empty.sketch.grid.map((_, index) => index >= 2080 && index <= 2085 ? 6 : 0);
const world = { ...empty, sketch: { ...empty.sketch, grid } };
const drawing = createObject(world, 'drawing', { x: 2, z: 4 });

function change(item: WorldObject, power: MovementPower) {
    const result = proposePower(world, item, power);
    if (typeof result === 'string') {
        throw Error(result);
    }
    return result;
}

it('switches every pair of movement choices without changing the source or location', () => {
    expect(movementPowers).toEqual(['Stay', 'Walk', 'Crawl', 'Swim', 'Fly', 'Drive', 'Float', 'Follow']);
    for (const previous of movementPowers) {
        const source = change(drawing, previous);
        const original = structuredClone(source);
        for (const power of movementPowers) {
            const candidate = change(source, power);
            expect(currentMovements(candidate)).toEqual([power]);
            expect(candidate).toMatchObject({ id: drawing.id, x: 2, z: 4, sketch: drawing.sketch });
            if (power === previous) {
                expect(candidate).toEqual(original);
            }
        }
        expect(source).toEqual(original);
    }
});

it('turns the drawing into a following companion without replacing art, linked rules or effects', () => {
    const walker = change(setAbility(drawing, 'Light up', true), 'Walk');
    const source: WorldObject = {
        ...walker,
        rules: [{ id: 'ring', trigger: 'Interact', actions: [{ kind: 'Play sound', sound: 'Bell', target: 'friend' }] }]
    };
    const companion = change(source, 'Follow');
    expect(companion).toMatchObject({
        speed: 3,
        behavior: { kind: 'Follow', spacing: 2, home: { x: 2, z: 4 } },
        sketch: source.sketch,
        travelDesign: source.travelDesign,
        rules: source.rules,
        abilities: { enabled: ['Light up'] }
    });
    const ability = setAbility(drawing, 'Follow', true);
    expect(change(ability, 'Follow')).toEqual(ability);
});

it('credits the Companion challenge for following the player and preserves an explicit target', () => {
    const follower = change(drawing, 'Follow');
    expect(hasChallengeAbility(follower, 'Follow')).toBe(true);
    const targeted = { ...follower, behavior: { ...follower.behavior!, target: 'friend' } };
    expect(change(targeted, 'Follow')).toEqual(targeted);
    expect(hasChallengeAbility(targeted, 'Follow')).toBe(false);
});

it('gives a wide companion room to follow without shrinking it or changing an authored spacing', () => {
    const grid = drawing.sketch.grid.map((_, index) => index >= 2048 && index < 2096 ? 6 : 0);
    const wide = { ...drawing, sketch: { ...drawing.sketch, grid } };
    const follower = change(wide, 'Follow');
    expect(follower.behavior?.spacing).toBeGreaterThanOrEqual(8);
    expect(follower.sketch).toEqual(wide.sketch);
    expect(follower.scale).toBe(wide.scale);
    const enlarged = change({ ...wide, scale: 2 }, 'Follow');
    expect(enlarged.behavior!.spacing).toBeGreaterThan(follower.behavior!.spacing);
    expect(inspectWorld({ ...world, objects: [follower] }).world).toBeDefined();
    const custom = { ...follower, behavior: { ...follower.behavior!, spacing: 1 } };
    expect(change(custom, 'Follow')).toEqual(custom);
});

it('replaces both driving and floating while keeping compatible effects, art and private links', () => {
    const driver = change(setAbility(drawing, 'Light up', true), 'Drive');
    const car = { ...setAbility(driver, 'Float', true), libraryVersion: 'original' };
    expect(currentMovements(car)).toEqual(['Drive', 'Float']);
    const swimmer = change(car, 'Swim');
    expect(swimmer.abilities?.enabled).toEqual(['Light up']);
    expect(swimmer.travelDesign).toEqual(car.travelDesign);
    expect(swimmer.swim?.mode).toBe('Free swim');
    expect(swimmer.libraryVersion).toBe('original');
    const walker = change(swimmer, 'Walk');
    expect(walker.swim).toBeUndefined();
    expect(walker.travelDesign?.gait?.kind).toBe('Walk');
    expect(walker.abilities?.enabled).toEqual(['Light up', 'Drive']);
});

it('names a conflicting path and removes its settings without disabling sound', () => {
    const moving: WorldObject = {
        ...drawing,
        abilities: {
            ...defaults,
            enabled: ['Play sound', 'Move'],
            rideable: true,
            moveNearby: true,
            route: [{ x: 3, z: 4 }]
        }
    };
    expect(currentMovements(moving)).toEqual(['Move']);
    expect(change(moving, 'Stay').abilities).toEqual({ ...defaults, enabled: ['Play sound'] });
});

it('keeps the custom horn and lights when changing between travel controls', () => {
    const quietCar = { ...drawing, abilities: { ...defaults, enabled: ['Drive'] as const, horn: false, lights: false } };
    const bird = change(quietCar, 'Fly');
    expect(bird.abilities).toMatchObject({ enabled: ['Fly'], horn: false, lights: false });
});

it('keeps a private swimmer preview on dry land while refusing a saved or imported world there', async () => {
    const fish = change(drawing, 'Swim');
    const dry = { ...world, objects: [fish] };
    const preview = inspectWorld(dry);
    expect(preview.issues).toContain('Choose deeper open water.');
    expect(preview.world).toEqual(dry);
    const file = new File([JSON.stringify(dry)], 'dry.json');
    expect((await readWorldFile(file)).left).toContain('Choose deeper open water.');
    const conflict = setAbility(fish, 'Drive', true);
    expect(inspectWorld({ ...world, objects: [conflict] }).world).toBeUndefined();
});

it('tries a newly chosen swim power on temporary water when the draft is on dry terrain', () => {
    const swimmer = change(drawing, 'Swim');
    const dry = { ...world, terrain: createTerrain('Blank world', 256, 4), objects: [swimmer] };
    const original = structuredClone(dry);
    const trial = swimmingCourse(dry, swimmer, 'Resident');
    expect(trial).toBeDefined();
    expect(inspectWorld(trial!).issues).toEqual([]);
    expect(trial!.objects[0]).toMatchObject({ id: drawing.id, sketch: drawing.sketch, swim: swimmer.swim });
    expect(dry).toEqual(original);
});

it('keeps the conditional Drive rule visible on land and while swimming', () => {
    const driver: WorldObject = {
        ...drawing,
        rules: [{
            id: 'ride',
            trigger: 'Interact',
            condition: { kind: 'Has item', name: 'Key' },
            actions: [{ kind: 'Drive', target: 'self' }]
        }]
    };
    expect(currentMovements(driver)).toEqual(['Drive rule']);
    const swimmer = change(driver, 'Swim');
    expect(currentMovements(swimmer)).toEqual(['Swim', 'Drive rule']);
    expect(swimmer.rules).toEqual(driver.rules);
    expect(proposePower(world, driver, 'Stay')).toMatch(/Drive.*rule/i);
});

it('keeps a paused path while switching unrelated movement', () => {
    const moving: WorldObject = {
        ...drawing,
        abilities: { ...defaults, enabled: ['Play sound', 'Move'], route: [{ x: 3, z: 4 }] }
    };
    const paused = setAbility(moving, 'Move', false);
    const route = moving.abilities!.route;
    expect(paused.abilities?.route).toEqual(route);
    const bird = change(paused, 'Fly');
    const swimmer = change(bird, 'Swim');
    expect(swimmer.abilities).toMatchObject({ enabled: ['Play sound'], route });
});
