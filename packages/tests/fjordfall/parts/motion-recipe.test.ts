import { expect, it } from 'vitest';
import { AbilityDemo } from '../../../../apps/fjordfall/src/abilities/ability-demo.ts';
import { setAbility } from '../../../../apps/fjordfall/src/abilities/ability.ts';
import { applyRecipe, createRecipe, recipeNames } from '../../../../apps/fjordfall/src/abilities/motion-recipe.ts';
import { isRecipeFile, readRecipeFile } from '../../../../apps/fjordfall/src/abilities/recipe-file.ts';
import { createTrout } from '../../../../apps/fjordfall/src/drawing/create-trout.ts';
import { defaultBehavior } from '../../../../apps/fjordfall/src/play/autonomy.ts';
import { idleInput, SoloPlay } from '../../../../apps/fjordfall/src/play/solo-play.ts';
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
