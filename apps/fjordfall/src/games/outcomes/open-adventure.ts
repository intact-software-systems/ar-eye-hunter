import { setAbility } from '../../abilities/ability.ts';
import { starter, starterPatterns } from '../../drawing/guide/starters.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { createTerrain, type TerrainMaterial } from '../../terrain/landscapes.ts';
import { createObject, createWorld, type FjordWorld, type WorldObject } from '../../world/fjord-world.ts';
import type { outcomes } from '../game-definition.ts';

export type AdventureGoal = typeof outcomes[number];

export const roles = {
    'The Floating Village': ['Villager', 'Lift', 'Village'],
    'The Great Migration': ['Hare', 'Fawn', 'Meadow']
} as const;
const hare = [' G  G ', ' G  G ', 'GGGGGG', 'G1GG1G', ' G77G ', 'GGGGGG', ' G  G '];
const dragon = ['   GG      G', ' GGGG     GG', 'G1GGG  GGGGG', 'GGGGGGGGGGG ', '  GGGGGGGGGGGG', '  GG   GG'];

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
