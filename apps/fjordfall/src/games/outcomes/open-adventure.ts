import { setAbility } from '../../abilities/ability.ts';
import { starter, starterPatterns } from '../../drawing/guide/starters.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../../world/fjord-world.ts';
import type { outcomes } from '../game-definition.ts';

export type AdventureGoal = typeof outcomes[number];

export const roles = {
    'The Floating Village': ['Villager', 'Lift', 'Village'],
    'The Great Migration': ['Hare', 'Fawn', 'Meadow'],
    'The Sleeping Mountain': ['Song', 'Sunrise', 'Giant'],
    'The Last Firefly': ['Firefly', 'Lantern', 'Hollow'],
    'The Impossible Railway': ['Track', 'Crane', 'Freight'],
    'The Festival of Dragons': ['Song', 'Sunrise', 'Dragon']
} as const;
const hare = [' G  G ', ' G  G ', 'GGGGGG', 'G1GG1G', ' G77G ', 'GGGGGG', ' G  G '];
const dragon = ['   GG      G', ' GGGG     GG', 'G1GGG  GGGGG', 'GGGGGGGGGGG ', '  GGGGGGGGGGGG', '  GG   GG'];

function mountain(objects: WorldObject[]) {
    objects[0] = {
        ...objects[0],
        sketch: extrude(['    777', '    7  ', '    7  ', '77777  ', '77777  '], 3),
        rules: [{
            id: 'sing',
            trigger: 'Proximity',
            radius: 2,
            actions: [{ kind: 'Play sound', sound: 'Chime', target: objects[0].id }]
        }]
    };
    objects[1] = {
        ...objects[1],
        x: 3,
        z: 7,
        sketch: extrude(['   5   ', '  555  ', '5555555', '  555  ', '   5   '], 5)
    };
    objects[2] = { ...objects[2], sketch: extrude(hare, 6), scale: 2 };
}
function forest(objects: WorldObject[]) {
    objects[0] = { ...objects[0], sketch: extrude(['55   55', ' 57775 ', '  777  ', '   5   '], 3) };
    objects[1] = { ...objects[1], sketch: extrude(['  7  ', '77777', '75557', '75557', '77777'], 5) };
    objects[2] = { ...objects[2], sketch: starter(starterPatterns.House) };
}
function railway(objects: WorldObject[]) {
    objects[0] = { ...objects[0], sketch: extrude(['7     7', '5555555'], 14) };
    objects[1] = {
        ...objects[1],
        sketch: extrude([
            '77777777777777',
            ' 7  7       7 ',
            ' 7 7        7 ',
            ' 77        77 ',
            ' 7            ',
            ' 7            ',
            ' 7            ',
            ' 7            ',
            ' 7            ',
            ' 7            ',
            ' 7            ',
            ' 7            ',
            '77777         '
        ], 4),
        scale: 1.5
    };
    objects[2] = { ...objects[2], sketch: extrude(['7575757', '7757577', '7775777', '7757577', '7575757'], 5) };
}
export function openAdventure(source: FjordWorld, outcome: AdventureGoal) {
    const world = createWorld(source.id);
    const objects: WorldObject[] = roles[outcome].map((name, i) => ({
        ...createObject(world, 'actor-' + i, { x: 0, z: 7 - i * 5 }),
        name,
        solid: false,
        sketch: extrude(hare, 3)
    }));
    const village = outcome === 'The Floating Village';
    const edits: Record<string, TerrainMaterial> = {};
    if (village) {
        villageScene(world, objects, edits);
    }
    else if (outcome === 'The Sleeping Mountain') {
        mountain(objects);
    }
    else if (outcome === 'The Impossible Railway') {
        railway(objects);
    }
    else if (outcome === 'The Festival of Dragons') {
        mountain(objects);
        objects[2] = { ...objects[2], sketch: extrude(dragon, 6) };
    }
    else if (outcome === 'The Last Firefly') {
        forest(objects);
    }
    else {
        objects[1] = {
            ...objects[1],
            sketch: extrude(['7   7', '77777', '71717', '77777', '777777777', '7 7   7 7'], 4)
        };
        objects[2] = { ...objects[2], sketch: extrude([' G    G  ', 'GGG  GGG ', ' G    G  ', 'GGGGGGGGG'], 5) };
        for (let x = -3; x <= 2; x++) {
            edits[[x, -1, 0].join(',')] = 'Water';
        }
    }
    const terrain = { ...createTerrain('Grasslands', 256, 763), edits };
    return {
        ...world,
        sketch: source.sketch,
        terrain,
        objects,
        name: outcome,
        game: {
            outcome,
            seconds: 0,
            goal: 0,
            teams: true,
            spawn: { x: 0, z: 10 },
            instructions: outcome,
            objectives: objects.slice(0, 3).map((item) => ({
                object: item.id,
                kind: 'Checkpoint' as const,
                item: '',
                points: 0
            }))
        }
    };
}

function villageScene(world: FjordWorld, objects: WorldObject[], edits: Record<string, TerrainMaterial>) {
    objects[1] = { ...objects[1], sketch: extrude(['757575757575757'], 10) };
    objects[2] = { ...objects[2], sketch: starter(starterPatterns.House) };
    objects.push(
        setAbility(
            { ...createObject(world, 'wyvern', { x: -2, z: 6 }), name: 'Sky dragon', sketch: extrude(dragon, 5) },
            'Fly',
            true
        )
    );
    for (let x = -2; x <= 4; x++) {
        for (let z = -6; z <= -2; z++) {
            edits[[x, 2, z].join(',')] = 'Wood';
        }
    }
    for (let x = 2; x <= 4; x++) {
        edits[[x, 0, 0].join(',')] = 'Wood';
        edits[[x, 1, -1].join(',')] = 'Wood';
    }
}

export function adventureIssue(world: FjordWorld) {
    const { game, objects } = world;
    if (!game) {
        return 'Select a challenge.';
    }
    const cast = game.objectives.map((goal) => objects.find((item) => item.id === goal.object));
    if (cast.some((item) => !item)) {
        return 'Place three drawings in Build.';
    }
    if (new Set(cast).size !== 3) {
        return 'Choose three different drawings.';
    }
    if (game.outcome === 'The Sleeping Mountain' || game.outcome === 'The Festival of Dragons') {
        const [song, sun] = cast;
        if (
            song && sun && [song, sun].some((item) => Math.hypot(item.x - game.spawn.x, item.z - game.spawn.z) < 1.25)
        ) {
            return 'Move the choices away from spawn so both endings are possible.';
        }
        if (song && sun && Math.hypot(song.x - sun.x, song.z - sun.z) < 2.5) {
            return 'Move the two choices farther apart so the player can choose one.';
        }
    }
    return '';
}
