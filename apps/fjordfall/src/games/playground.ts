import { setAbility } from '../abilities/ability.ts';
import { starter } from '../drawing/guide/starters.ts';
import { starterVariation } from '../layers/editable-starters.ts';
import { SELF, type ObjectRule } from '../rules/object-rule.ts';
import { song } from '../rules/tunes.ts';
import { baseLevel, createTerrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { SPAWN } from '../world/cove.ts';
import { createObject, type FjordWorld, type WorldObject } from '../world/fjord-world.ts';
import { beneathTide } from './beneath-tide.ts';
import { puffinSpires } from './puffin-spires.ts';
import { rainGarden } from './rain-garden.ts';
import { withTideGate } from './tide-gate.ts';

function singingCove() {
    const island = createTerrain('Archipelago', 256, 715);
    const edits: Record<string, TerrainMaterial> = {};
    // A short pier points back towards the striped springboard from the shallows.
    for (let x = -9; x < -2; x++) {
        for (const z of [-10, -9]) {
            edits[[x, -1, z].join(',')] = 'Wood';
        }
    }
    for (const x of [-9, -6]) {
        for (const z of [-11, -8]) {
            edits[[x, 0, z].join(',')] = 'Wood';
        }
    }
    // Cut into the existing ridge. A stepped stone arch keeps the meadow above intact.
    for (let z = -10; z >= -26; z--) {
        for (let x = -3; x < 3; x++) {
            const floor = baseLevel(island, x, z);
            const ceiling = Math.abs(x + .5) > 2 ? 3 : 4;
            edits[[x, -1, z].join(',')] = 'Sand';
            for (let y = 0; y < Math.min(floor, ceiling); y++) {
                edits[[x, y, z].join(',')] = 'Air';
            }
            if (z <= -18) {
                edits[[x, ceiling, z].join(',')] = 'Rock';
            }
        }
    }
    return { ...island, edits };
}

const stops = [
    { z: 6, name: 'Shell Harbour', sound: song(['C', 'E', 'G']) },
    { z: 0, name: 'Coral shell', sound: song(['D', 'G', 'A']) },
    { z: -5, name: 'Dawn shell', sound: song(['E', 'G', 'A']) },
    { z: -10, name: 'Echo shell', sound: song(['G', 'E', 'C']) },
    { z: -15, name: 'Singing Cove', sound: song(['A', 'E', 'G']) }
].map((stop, index) => ({ ...stop, id: 'shell-' + index }));

export function makeShellRace(world: FjordWorld): FjordWorld | undefined {
    if (world.game || !stops.every((stop) => world.objects.some((item) => item.id === stop.id))) {
        return;
    }
    return {
        ...world,
        game: {
            quest: true,
            goal: 0,
            seconds: 60,
            teams: false,
            spawn: SPAWN,
            instructions: 'Reach all five singing shells in order before time runs out.',
            objectives: stops.map(({ id }, index) => ({
                object: id,
                kind: index === stops.length - 1 ? 'Finish' : 'Checkpoint',
                points: 1,
                item: ''
            }))
        }
    };
}

function shellTrail(world: FjordWorld) {
    return stops.map(({ id, z, name, sound }, index): WorldObject => {
        const actions = [
            { kind: 'Play sound', target: SELF, sound },
            { kind: 'Flash lights', target: SELF }
        ] as const;
        const rules: ObjectRule[] = [{ id: 'echo', trigger: 'Proximity', radius: 2, actions }];
        const endpoint = index === 0 || index === stops.length - 1;
        if (endpoint) {
            rules.push({ id: 'replay', trigger: 'Interact', actions });
        }
        const rows = ['  W WWW W', ' WYWYWYWYW', 'WYYWYWYWYYW', ' WYWWYWWYW', '  WYYWYYW', '   WYWWY', '    WWW'];
        const shell = starter(endpoint ? rows : rows.map((row) => row.replaceAll('Y', 'R')));
        return {
            ...createObject(world, id, { x: index % 2 ? -.65 : .65, z }),
            name,
            solid: false,
            sketch: { ...shell, depth: 3 },
            scale: .5,
            rules
        };
    });
}

export function playground(world: FjordWorld): FjordWorld {
    const car = {
        ...createObject(world, 'car', { x: 2.65, z: -8 }),
        name: 'Island car',
        sketch: { ...starterVariation('Car', 0), depth: 16 },
        forward: 3,
        scale: .5
    };
    const plane = {
        ...createObject(world, 'plane', { x: -2.65, z: -8 }),
        name: 'Sunbird',
        sketch: { ...starterVariation('Plane', 0), depth: 12 },
        scale: .55
    };
    const pad = {
        ...createObject(world, 'pad', { x: 0, z: 3 }),
        name: 'Springboard',
        solid: false,
        sketch: { ...starter(['NBBWWBBN', 'NNNNNNNN']), depth: 14 }
    };
    const cottage = {
        ...createObject(world, 'cottage', { x: 5, z: -12 }),
        name: 'Hill house',
        sketch: { ...starterVariation('House', 0), depth: 16 }
    };
    const trees = [-7, -11, 5, 8].map((x, index) => ({
        ...createObject(world, 'tree-' + index, { x, z: index % 2 ? -7 : -1 }),
        name: 'Pine ' + (index + 1),
        sketch: starterVariation('Tree', 18 + index),
        scale: index % 2 ? .6 : 1
    }));
    const cove = beneathTide({
        ...world,
        terrain: singingCove(),
        objects: [
            setAbility(pad, 'Bounce', true),
            setAbility(car, 'Drive', true),
            setAbility(plane, 'Fly', true),
            cottage,
            ...trees,
            ...shellTrail(world)
        ]
    });
    return puffinSpires(withTideGate(rainGarden(cove)));
}
