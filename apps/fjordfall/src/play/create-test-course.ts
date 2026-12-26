import { controlsMotion, setAbility } from '../abilities/ability.ts';
import { GRID_SIZE } from '../drawing/extrusion.ts';
import { linkedObjects } from '../library/placement/external-references.ts';
import { SELF } from '../rules/object-rule.ts';
import { releaseSites } from '../swimming/prepare-island.ts';
import { createTerrain, type Terrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { swimStarter } from '../terrain/starter-terrain.ts';
import { transformCollection } from '../world/collection.ts';
import {
    createObject,
    createWorld,
    type FjordWorld,
    type GroundPoint,
    type WorldObject
} from '../world/fjord-world.ts';
import { computeFootprint, projectedRadius } from '../world/geometry/footprint.ts';
import { swimSiteIssue } from './swimming/swim-issue.ts';

function track(trailer: boolean) {
    const edits: Record<string, TerrainMaterial> = {};
    for (let z = 8; z >= -29; z--) {
        // Four metres per step keeps the ramp climbable by ordinary ground vehicles.
        const rise = Math.max(0, 3 - Math.floor(Math.abs(z + 11) / 4));
        for (let x = -5; x < 5; x++) {
            for (let y = -1; y < rise; y++) {
                edits[[x, y, z].join(',')] = x === -5 || x === 4 ? 'Snow' : 'Road';
            }
        }
    }
    if (trailer) {
        // A single raised sleeper under the right wheel, before the symmetric hills.
        for (let z = 0; z <= 2; z++) {
            edits[[0, 0, z].join(',')] = 'Wood';
        }
    }
    for (let z = -30; z >= -82; z--) {
        for (let x = -9; x < 9; x++) {
            edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    return { ...createTerrain('Blank world', 256, 1), edits };
}

function ring(item: WorldObject): WorldObject {
    const grid = item.sketch.grid.map((_, i) => {
        const x = i % GRID_SIZE - 31.5, y = Math.floor(i / GRID_SIZE) - 31.5;
        const radius = Math.hypot(x, y);
        if (radius < 27 || radius > 32) {
            return 0;
        }
        return Math.abs(x) < 4 || Math.abs(y) < 4 ? 16 : 2;
    });
    return {
        ...item,
        name: 'Flight ring',
        sketch: { ...item.sketch, depth: 2, grid },
        height: 5,
        solid: false,
        rules: [{
            id: 'cross',
            trigger: 'Touch begins',
            actions: [{ kind: 'Play sound', target: SELF, sound: 'Chime' }, { kind: 'Flash lights', target: SELF }]
        }]
    };
}

function platform(item: WorldObject) {
    const sketch = item.sketch;
    const grid = sketch.grid.map((_, i) => {
        const x = i % GRID_SIZE;
        if (i >= GRID_SIZE * 3 || x < 16 || x >= 48) {
            return 0;
        }
        return x % 8 < 2 ? 16 : 8;
    });
    return setAbility(
        {
            ...item,
            name: 'Bounce platform',
            sketch: { ...sketch, depth: 16, grid },
            solid: false
        },
        'Bounce',
        true
    );
}

export function swimmingCourse(world: FjordWorld, source: WorldObject, origin: 'Resident' | 'Library') {
    const objects = linkedObjects(world, source);
    // A draft can acquire Swim before its home moves to water.
    if (origin === 'Resident' && world.terrain && !swimSiteIssue(source, world)) {
        return { ...createWorld('workshop'), terrain: world.terrain, objects };
    }
    const targets = objects.slice(1);
    const local = targets.length && world.terrain ? fitSwimCourse(world.terrain, source, targets) : undefined;
    return local ?? fitSwimCourse(swimStarter('Sky Islands'), source, targets);
}

function fitSwimCourse(terrain: Terrain, source: WorldObject, targets: readonly WorldObject[]) {
    const course = createWorld('workshop');
    for (const site of releaseSites({ terrain, objects: targets }, source)) {
        const { pending } = transformCollection({ pending: source }, { ...source, ...site.water, height: 0 });
        const trial = { ...course, terrain, objects: [pending, ...targets] };
        if (!swimSiteIssue(pending, trial)) {
            return trial;
        }
    }
}

function onCourse(source: WorldObject, position: GroundPoint): WorldObject {
    const { group, height, abilities, behavior, ...copy } = source;
    function translate(point: GroundPoint) {
        return { x: point.x - source.x + position.x, z: point.z - source.z + position.z };
    }
    return {
        ...copy,
        ...position,
        ...(abilities ? { abilities: { ...abilities, route: abilities.route.map(translate) } } : {}),
        ...(behavior
            ? { behavior: { ...behavior, home: translate(behavior.home), route: behavior.route.map(translate) } }
            : {})
    };
}

export function createTestCourse(world: FjordWorld, item: WorldObject): FjordWorld {
    const course = createWorld('workshop');
    const enabled = item.abilities?.enabled;
    const boat = enabled?.includes('Float') && !enabled.includes('Drive');
    const turns = enabled?.some(controlsMotion) ? (4 - item.forward) % 4 : item.turns;
    const radius = projectedRadius(computeFootprint({ ...item, turns }), Math.PI / 2);
    const objects = linkedObjects(world, item).map((source, index) => {
        if (index === 0) {
            return onCourse({ ...source, turns }, { x: 0, z: boat ? -36 : 8 - radius });
        }
        return onCourse(source, { x: 17 + Math.floor((index - 1) / 8) * 9, z: 7 - (index - 1) % 8 * 9 });
    });
    let serial = 0;
    function fixture(x: number, z: number) {
        let id: string;
        do {
            id = 'course-' + ++serial;
        }
        while (objects.some((object) => object.id === id));
        return createObject(course, id, { x, z });
    }
    for (const z of [-25, -39, -53]) {
        objects.push(ring(fixture(0, z)));
    }
    for (const x of [-8, 8]) {
        objects.push(platform(fixture(x, 10)));
    }
    return { ...course, terrain: track(!!item.travelDesign?.wheels?.springs), objects };
}
