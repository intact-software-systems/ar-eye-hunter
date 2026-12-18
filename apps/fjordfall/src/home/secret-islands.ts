import { defaults } from '../abilities/ability.ts';
import { computeSize, computeVolume, type Sketch } from '../drawing/extrusion.ts';
import { extrude } from '../library/village/village-drawing.ts';
import { pine } from '../terrain/archipelago-shore.ts';
import { baseLevel, createTerrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type GroundPoint,
    type WorldObject
} from '../world/fjord-world.ts';

const hull = extrude([
    '     33           44',
    '    4DD4         4D4',
    '   333333333    4D4',
    '  3DDD4D4DDD3333D44',
    ' 3DGFDD4DDDDDDDD4',
    ' 3DDDD4D4DDDDDD4',
    ' GGGGGGGGGG4444',
    '   GGGGGGGG'
], 8);
const wheel = extrude(['  4  ', ' 444 ', '44G44', ' 444 ', '  4  ', '  C  ', ' CCC '], 3);

export function secretIslands(id: string, heart?: Sketch, route?: SecretRoute) {
    const world = createWorld(id);
    const edits: Record<string, TerrainMaterial> = {};
    for (let x = -3; x < 3; x++) {
        for (let z = -2; z < 8; z++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    const terrain = createTerrain('Archipelago', 256, 3);
    bridgeIslands(terrain, edits);
    const objects = [
        ...whaleCabin(world, edits, heart),
        ...floatingGarden(world, edits),
        ...workshopTrail(world, edits, route)
    ];
    return { ...world, name: 'Secret islands', terrain: { ...terrain, season: 'Spring' as const, edits }, objects };
}

function whaleCabin(world: FjordWorld, edits: Record<string, TerrainMaterial>, heart?: Sketch): WorldObject[] {
    // Align the right-hand exit with the helm, even for full-width drawings.
    const engine = heart ?? wheel;
    const engineX = -8.4 - computeSize(computeVolume(engine), .5).width / 2;
    for (let x = -13; x <= -5; x++) {
        for (let z = -2; z <= 8; z++) {
            edits[[x, -1, z].join(',')] = 'Wood';
            if (!((x === -9 || x === Math.floor(engineX)) && z === 6 || x === -8 && z === -1 || x === -6 && z === -1)) {
                edits[[x, 4, z].join(',')] = 'Wood';
            }
            if (x === -13 || x === -5 || z === -2 || z === 8) {
                for (let y = 0; y < 4; y++) {
                    if (y !== 1 || z !== 4) {
                        edits[[x, y, z].join(',')] = 'Wood';
                    }
                }
            }
        }
    }
    return [
        {
            ...createObject(world, 'whale', { x: 0, z: 7 }),
            name: 'Whale · touch for cabin',
            sketch: hull,
            scale: 1.6,
            abilities: { ...defaults, enabled: ['Drive', 'Float', 'Teleport'], destination: 'heart' }
        },
        {
            ...createObject(world, 'heart', { x: engineX, z: 6 }),
            name: 'Engine heart',
            sketch: engine,
            scale: .5,
            solid: false
        },
        {
            ...createObject(world, 'helm', { x: -8, z: -.5 }),
            name: 'Back to whale',
            sketch: wheel,
            scale: 2,
            abilities: { ...defaults, enabled: ['Teleport'], destination: 'whale' }
        },
        {
            ...createObject(world, 'exit', { x: -6, z: -.5 }),
            name: 'Return to shore',
            sketch: wheel,
            scale: 2,
            abilities: { ...defaults, enabled: ['Teleport'], destination: 'dock' }
        },
        { ...createObject(world, 'dock', { x: -3.5, z: 9.5 }), name: 'Dock', sketch: wheel }
    ];
}

function floatingGarden(world: FjordWorld, edits: Record<string, TerrainMaterial>): WorldObject[] {
    for (let x = 3; x <= 10; x++) {
        for (let z = -5; z <= 3; z++) {
            if (x >= 5 || z >= -2) {
                edits[[x, 4, z].join(',')] = x === 5 || x === 7 ? 'Wood' : 'Grass';
            }
            if (x >= 5 && x <= 7) {
                edits[[x, -1, z].join(',')] = 'Road';
            }
            if (x === 3 && z === 0 || x === 9 && (z === 0 || z === -3)) {
                for (let y = 1; y <= 3; y++) {
                    edits[[x, y, z].join(',')] = y === 3 ? 'Wood' : 'Leaves';
                }
                for (const side of [-1, 1]) {
                    edits[[x + side, 2, z].join(',')] = 'Leaves';
                }
                pine(edits, { x, z, base: 5 });
            }
        }
    }
    return [
        {
            ...createObject(world, 'sky-glider', { x: 4, z: 7.5 }),
            name: 'Garden glider',
            sketch: extrude([
                '       44',
                '    46888864',
                '  468888888864',
                ' 48888GGGG88884',
                '  468888888864',
                '    46CCCC64',
                '     GGGGGG'
            ], 6),
            scale: 1.5,
            abilities: { ...defaults, enabled: ['Fly'] }
        },
        {
            ...createObject(world, 'garden-lamp', { x: 7.2, z: 4.7 }),
            solid: false,
            name: 'Flip path',
            sketch: wheel,
            scale: 2,
            abilities: { ...defaults, enabled: ['Light up'] }
        }
    ];
}

function bridgeIslands(terrain: ReturnType<typeof createTerrain>, edits: Record<string, TerrainMaterial>) {
    for (let x = -3; x <= 16; x++) {
        for (let z = -45; z < -7; z++) {
            const key = [x, -1, z].join(',');
            const island = Math.min(Math.hypot(x - 5, z + 16), Math.hypot(x - 7, z + 35));
            const bridge = x >= 5 && x <= 7;
            for (let y = 0; y < baseLevel(terrain, x, z); y++) {
                edits[[x, y, z].join(',')] = 'Air';
            }
            edits[key] = bridge ? (island < 6 ? 'Road' : 'Wood') : island < 5 ? 'Grass' : island < 6 ? 'Sand' : 'Water';
        }
    }
    for (const [x, z] of [[2, -15], [4, -19], [9, -17], [3, -34], [10, -32], [11, -37]]) {
        pine(edits, { x, z, base: 0 });
    }
    for (let x = 2; x <= 10; x++) {
        for (let z = -45; z <= -34; z++) {
            edits[[x, -1, z].join(',')] = 'Wood';
            edits[[x, 4, z].join(',')] = 'Rock';
            if (x === 2 || x === 10 || z === -45 || z === -34 && x !== 6) {
                for (let y = 0; y < 4; y++) {
                    if (z !== -36 || y !== 1) {
                        edits[[x, y, z].join(',')] = 'Wood';
                    }
                }
            }
        }
    }
}

export interface SecretRoute {
    readonly sketch: Sketch;
    readonly via: 'Garden' | 'Pines';
}
function workshopTrail(world: FjordWorld, edits: Record<string, TerrainMaterial>, route?: SecretRoute): WorldObject[] {
    const bench = {
        ...createObject(world, 'workbench', { x: 3.7, z: -38 }),
        name: 'Workshop',
        sketch: extrude(['  4    4', '  444444', 'CCCCCCCCCC', ' C      C', ' C      C', ' C      C'], 4),
        scale: 1.5
    };
    delete edits['3,4,-38'];
    if (!route) {
        return [bench];
    }
    const { sketch } = route;
    const garden = route.via === 'Garden';
    const arrival = garden ? -6.5 : -15.5;
    const signs: WorldObject[] = [bench, {
        ...createObject(world, 'trail', { x: 5.75, z: arrival }),
        name: 'Trail',
        solid: false,
        sketch: wheel
    }, { ...createObject(world, 'entry', { x: 5.75, z: -35.5 }), name: 'Workshop door', solid: false, sketch: wheel }];
    delete edits['5,4,-36'];
    delete edits['6,4,-36'];
    delete edits['6,4,-42'];
    function clue({ x, z }: GroundPoint, destination: string, name: string) {
        signs.push({
            ...createObject(world, 'sign-' + destination, { x, z }),
            name,
            solid: false,
            sketch,
            scale: .5,
            abilities: { ...defaults, enabled: ['Teleport'], destination }
        });
    }
    clue({ x: 3, z: 11 }, 'trail', 'Walk through · ' + route.via);
    clue({ x: 6.5, z: arrival - 8 }, 'entry', 'Secret workshop');
    clue({ x: 6.5, z: -42 }, 'dock', 'Home');
    return signs;
}
