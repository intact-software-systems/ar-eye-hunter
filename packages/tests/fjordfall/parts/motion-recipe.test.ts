import { expect, it } from 'vitest';
import { AbilityDemo } from '../../../../apps/fjordfall/src/abilities/ability-demo.ts';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { applyRecipe, createRecipe, recipeNames } from '../../../../apps/fjordfall/src/abilities/recipes/motion-recipe.ts';
import { isRecipeFile, readRecipeFile } from '../../../../apps/fjordfall/src/abilities/recipes/recipe-file.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { HostPermissions } from '../../../../apps/fjordfall/src/multiplayer/host-permissions.ts';
import { defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
import { frustum } from '../../../../apps/fjordfall/src/play/visibility.ts';
import { visiblePlayers } from '../../../../apps/fjordfall/src/scene/player-avatars.ts';
import { createObject, createWorld, type WorldObject } from '../../../../apps/fjordfall/src/world/fjord-world.ts';
import { validateWorld } from '../../../../apps/fjordfall/src/world/world-file.ts';
const world = { ...createWorld('bay'), sketch: createTrout() };
const fish = createObject(world, 'fish', { x: 0, z: 7.6 });
const target = { ...fish, id: 'target', x: 9 };
const scene = { ...world, objects: [target] };
function build(name: typeof recipeNames[number], source: WorldObject = fish, destination = target.id) {
    return applyRecipe({ world: scene, item: source, recipe: createRecipe(name), trackId: 'track', destination });
}
it('prepares ten editable recipes on an arbitrary model without changing the original', () => {
    const before = structuredClone(fish);
    expect(recipeNames).toHaveLength(10);
    for (const name of recipeNames) {
        const value = build(name);
        if (typeof value === 'string') {
            throw Error(value);
        }
        expect(value.sketch).toBe(fish.sketch);
        if (name === 'Swim') {
            expect(value.swim).toMatchObject({ mode: 'Free swim', personality: 'Curious' });
        }
        else {
            expect(validateWorld({ ...scene, objects: [target, value] })).toEqual([]);
        }
    }
    expect(fish).toEqual(before);
});
it('uses normal abilities, animation tracks and autonomous movement so existing editors can change them', () => {
    expect(build('Fly')).toMatchObject({ abilities: { enabled: ['Fly'] } });
    expect(build('Vehicle')).toMatchObject({ abilities: { enabled: ['Drive'], horn: true, lights: true } });
    expect(build('Companion')).toMatchObject({ behavior: { kind: 'Follow', spacing: 2 } });
    expect(build('Wander')).toMatchObject({ behavior: { kind: 'Wander', home: { x: 0, z: 7.6 } } });
    expect(build('Living plant')).toMatchObject({ parts: [{ id: 'track', whole: true, ability: 'Automatic', clip: { name: 'Living plant' } }] });
    expect(build('Door')).toMatchObject({ abilities: { enabled: ['Open and close'] } });
    expect(build('Portal')).toMatchObject({ abilities: { enabled: ['Teleport'], destination: 'target' } });
    for (const name of ['Walk', 'Moving platform'] as const) {
        const value = build(name, setAbility(fish, 'Light up', true));
        if (typeof value === 'string') {
            throw Error(value);
        }
        expect(value.abilities?.enabled).toEqual(['Light up', 'Move']);
        expect(value.parts?.[0]?.clip?.name).toBe(name === 'Walk' ? 'Walk' : undefined);
        const play = new SoloPlay({ ...world, objects: [value] });
        expect(play.advance(.08, idleInput).poses[0].x).toBeGreaterThan(0);
    }
});
it('blocks missing links, incompatible movement, unsafe paths and silent replacements', () => {
    expect(build('Portal', fish, '')).toMatch(/destination/i);
    expect(build('Portal', fish, 'gone')).toMatch(/destination/i);
    expect(build('Walk', setAbility(fish, 'Drive', true))).toMatch(/Drive/);
    expect(build('Vehicle', { ...fish, behavior: defaultBehavior(fish) })).toMatch(/behavior/i);
    expect(build('Swim', setAbility(fish, 'Drive', true))).toMatch(/Drive/);
    expect(build('Moving platform', { ...fish, x: 15 })).toMatch(/land/);
    const existing = build('Walk');
    if (typeof existing === 'string') {
        throw Error(existing);
    }
    expect(build('Living plant', existing)).toMatch(/whole/i);
    expect(build('Moving platform', existing)).toMatch(/path/i);
});

it('demonstrates the actual edited movement and retains the chosen whole track', () => {
    for (const kind of ['Walk', 'Wander', 'Moving platform', 'Companion', 'Vehicle', 'Fly', 'Portal', 'Door', 'Living plant'] as const) {
        const item = build(kind);
        if (typeof item === 'string') {
            throw Error(item);
        }
        const demo = new AbilityDemo(scene, item, createRecipe(kind));
        const copy = demo.world.objects[0];
        expect(copy.parts).toEqual(item.parts);
        expect(copy.abilities?.enabled).toEqual(item.abilities?.enabled);
        expect(copy.behavior?.kind).toEqual(item.behavior?.kind);
        const start = demo.advance(0);
        let moved = false;
        for (let i = 0; i < 105; i++) {
            const frame = demo.advance(1 / 30);
            const pose = frame.poses.find((p) => p.id === fish.id)!;
            const initial = start.poses.find((p) => p.id === fish.id)!;
            if (pose.x !== initial.x || pose.z !== initial.z || pose.y !== initial.y) {
                moved = true;
            }
        }
        if (kind === 'Portal') {
            expect(demo.result).toBe('Teleport');
        }
        else if (kind !== 'Living plant') {
            expect(moved, kind).toBe(true);
        }
    }
});

it('round trips every recipe without artwork, world links or partial settings', async () => {
    const pack = (recipe: object) => ({ format: 'fjordfall-recipe-v1', name: 'My motion', recipe });
    for (const name of recipeNames) {
        const file = pack(createRecipe(name));
        const text = JSON.stringify(file);
        expect(await readRecipeFile({ size: text.length, text: async () => text })).toEqual(file);
        expect(isRecipeFile({ ...file, world: 'other' })).toBe(false);
        expect(isRecipeFile({ ...file, name: '  ' })).toBe(false);
        expect(isRecipeFile(pack({ ...file.recipe, destination: 'link' }))).toBe(false);
    }
    for (
        const bad of [
            { kind: 'Walk' },
            { ...createRecipe('Swim'), radius: 0 },
            { ...createRecipe('Walk'), direction: 'Elsewhere' },
            { ...createRecipe('Wander'), distance: 1.5 },
            { ...createRecipe('Living plant'), duration: 0 },
            { ...createRecipe('Vehicle'), speed: 17 },
            { ...createRecipe('Swim'), personality: 'Unknown' },
            { kind: 'Portal', solid: 1 }
        ]
    ) {
        expect(isRecipeFile(pack(bad))).toBe(false);
    }
    expect(typeof await readRecipeFile({ size: 4097, text: async () => JSON.stringify(pack(createRecipe('Swim'))) })).toBe('string');
});

it('keeps a complete rest schedule when transferring and applying a Swim recipe', () => {
    const swim = createRecipe('Swim');
    if (swim.kind !== 'Swim') {
        throw Error();
    }
    const schedule = { activeSeconds: 4, restSeconds: 2 };
    const recipe = { ...swim, schedule };
    const file = { format: 'fjordfall-recipe-v1', name: 'Reef', recipe };
    expect(isRecipeFile(file)).toBe(true);
    expect(isRecipeFile({ ...file, recipe: { ...recipe, schedule: { restSeconds: 1 } } })).toBe(false);
    expect(applyRecipe({ world: scene, item: fish, recipe, trackId: 'track', destination: '' })).toMatchObject({ swim: { schedule } });
});

function platform() {
    const value = build('Moving platform', { ...fish, name: 'Ferry' });
    if (typeof value === 'string') {
        throw Error(value);
    }
    return value;
}
it('rides a moving platform without steering it and steps off safely', () => {
    const item = platform();
    const play = new SoloPlay({ ...world, objects: [item] });
    expect(play.advance(0, idleInput).prompt).toBe('Ride Ferry');
    const start = play.advance(1 / 60, { ...idleInput, interact: true });
    expect(start.occupied).toBe(item.id);
    expect(start.prompt).toBe('Step off Ferry');
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, { ...idleInput, move: 1, turn: 1 });
    }
    const next = play.advance(0, idleInput);
    expect(next.poses[0].x - start.poses[0].x).toBeCloseTo(2);
    expect(next.camera.x - start.camera.x).toBeCloseTo(2);
    expect(next.poses[0].z).toBe(item.z);
    expect(next.poses[0].yaw).toBe(start.poses[0].yaw);
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBeUndefined();
    expect(play.walkingView()).toBeDefined();
});
it('keeps a single platform seat under host control and shows its passenger to others', () => {
    const item = platform();
    const play = new SoloPlay({ ...world, objects: [item] });
    const access = new HostPermissions('host', 3, (id) => id);
    play.access = access;
    access.admit('guest', false);
    const interact = { ...idleInput, interact: true };
    access.lock(item.id, { owner: 'host', team: '', drive: true, carry: true });
    const denied = play.advanceRoom(1 / 60, new Map([['guest', interact]]));
    expect(denied.get('guest')?.message).toContain('reserved');
    access.lock(item.id, { owner: 'guest', team: '', drive: true, carry: true });
    const seats = play.advanceRoom(1 / 60, new Map([['guest', interact], ['host', interact]]));
    expect(seats.get('guest')?.occupied).toBe(item.id);
    expect(seats.get('host')?.occupied).toBeUndefined();
    const host = seats.get('host')!;
    expect(host.players[0]).toMatchObject({ id: 'guest', x: host.poses[0].x, z: item.z });
    expect(host.players[0].y).toBeGreaterThan(1);
    access.lock(item.id, { owner: 'host', team: '', drive: true, carry: true });
    expect(play.advanceRoom(1 / 60, new Map([['guest', idleInput]])).get('guest')?.occupied).toBeUndefined();
});
it('keeps boarding specific to an active platform path across save and removal', () => {
    const ferry = platform();
    expect(ferry.abilities?.rideable).toBe(true);
    const loaded = JSON.parse(JSON.stringify({ ...world, objects: [ferry] }));
    expect(validateWorld(loaded)).toEqual([]);
    expect(new SoloPlay(loaded).advance(0, idleInput).prompt).toBe('Ride Ferry');
    const stopped = setAbility(setAbility(ferry, 'Light up', true), 'Move', false);
    expect(stopped.abilities?.rideable).toBeUndefined();
    expect(validateWorld({ ...world, objects: [{ ...stopped, abilities: { ...stopped.abilities!, rideable: true } }] })).not.toEqual([]);
    const walk = build('Walk');
    if (typeof walk === 'string') {
        throw Error(walk);
    }
    expect(new SoloPlay({ ...world, objects: [walk] }).advance(0, idleInput).prompt).toBe('');
});

it('requires headroom to board and protects a rider under low ceilings', () => {
    const item = platform();
    const roof = { ...fish, id: 'roof', height: 2, solid: true };
    const under = new SoloPlay({ ...world, objects: [item, roof] });
    const denied = under.advance(1 / 60, { ...idleInput, interact: true });
    expect(denied.occupied).toBeUndefined();
    expect(denied.message).toContain('room');
    const course = { ...world, objects: [item, { ...roof, x: 5 }] };
    const ride = new SoloPlay(course);
    expect(ride.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe(item.id);
    for (let i = 0; i < 120; i++) {
        ride.advance(1 / 60, idleInput);
    }
    const stopped = ride.advance(0, idleInput).poses[0].x;
    expect(stopped).toBeGreaterThan(0);
    expect(stopped).toBeLessThan(2.55);
    const empty = new SoloPlay(course);
    for (let i = 0; i < 120; i++) {
        empty.advance(1 / 60, idleInput);
    }
    expect(empty.advance(0, idleInput).poses[0].x).toBeCloseTo(4);
});

it('shows the rider on deck in chase view and clears the view at eye level', () => {
    const item = platform();
    const play = new SoloPlay({ ...world, objects: [item] });
    const chase = play.advance(1 / 60, { ...idleInput, interact: true });
    const passengers = visiblePlayers(chase, 1.6);
    expect(passengers).toHaveLength(1);
    expect(passengers[0]).toMatchObject({ x: chase.poses[0].x, y: 1.6, z: item.z });
    const eyes = play.advance(1 / 60, { ...idleInput, camera: true });
    expect(visiblePlayers(eyes, 1.6)).toHaveLength(0);
    expect(visiblePlayers(chase, undefined)).toHaveLength(0);
});

it('frames the full platform and passenger on a portrait phone', () => {
    const item = platform();
    const play = new SoloPlay({ ...world, objects: [item] });
    const aspect = 390 / 844;
    const { camera, poses } = play.advance(1 / 60, { ...idleInput, aspect, interact: true });
    for (const dx of [-2.2, 2.2]) {
        for (const y of [0, 3.4]) {
            const relative = { x: poses[0].x + dx - camera.x, y: y - camera.y, z: item.z + .3 - camera.z };
            expect(frustum({ ...camera, aspect: aspect * .95 }).every((test) => test(relative) > 0)).toBe(true);
        }
    }
});
it('previews the ride while keeping unrelated ability demonstrations on foot', () => {
    const item = setAbility(platform(), 'Light up', true);
    const demo = new AbilityDemo(world, item, createRecipe('Moving platform'));
    const lights = new AbilityDemo(world, item, 'Light up');
    for (let i = 0; i < 30; i++) {
        demo.advance(1 / 30);
        lights.advance(1 / 30);
    }
    expect(lights.advance(0).occupied).toBeUndefined();
    expect(lights.result).toBe('Light up');
    expect(demo.advance(0).occupied).toBe(item.id);
});

it('stops an approaching elevated obstacle before it reaches the passenger', () => {
    const item = platform();
    const roof = {
        ...item,
        id: 'roof',
        height: 2,
        x: 6,
        speed: 4,
        solid: true,
        abilities: { ...item.abilities!, rideable: false, route: [{ x: 0, z: item.z }] }
    };
    const play = new SoloPlay({ ...world, objects: [item, roof] });
    expect(play.advance(1 / 60, { ...idleInput, interact: true }).occupied).toBe(item.id);
    for (let i = 0; i < 60; i++) {
        play.advance(1 / 60, idleInput);
    }
    const [deck, overhang] = play.advance(0, idleInput).poses;
    expect(overhang.x - deck.x).toBeGreaterThanOrEqual(2.52 - 1e-8);
});

it.each([['Drive', 'Fly'], ['Fly', 'Vehicle']] as const)('keeps %s when adding the %s recipe', (existing, recipe) => {
    const original = setAbility(fish, existing, true);
    const value = build(recipe, original);
    if (typeof value === 'string') {
        throw Error(value);
    }
    expect(value.abilities?.enabled.toSorted()).toEqual(['Drive', 'Fly']);
    expect(original.abilities?.enabled).toEqual([existing]);
    expect(value.sketch).toBe(original.sketch);
});
