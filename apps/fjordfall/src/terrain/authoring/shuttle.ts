import { defaults } from '../../abilities/ability.ts';
import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { createObject, type FjordWorld, type GroundPoint, type WorldObject } from '../../world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../world/geometry/footprint.ts';
import { validateWorld } from '../../world/world-file.ts';
import { groundLevel } from '../voxel-world.ts';
import { plotIssue } from './room-plan.ts';

interface Line {
    readonly world: FjordWorld;
    readonly issue: string;
}

export function shuttle(world: FjordWorld, center: GroundPoint, kind: 'Rail' | 'Cable'): Line {
    const { terrain } = world;
    if (!terrain || !world.sketch.grid.some(Boolean)) {
        return { world, issue: 'Draw your carriage first.' };
    }
    const { x, z } = center;
    const plot = { x, z: z - 5, width: 6, depth: 12, yaw: 0 };
    if (
        world.objects.some((o) => overlaps(plot, computeFootprint(o))) ||
        (world.game && overlaps({ ...world.game.spawn, width: 2, depth: 2, yaw: 0 }, plot))
    ) {
        return { world, issue: 'Choose a clear strip for the line.' };
    }
    const y = groundLevel(terrain, center);
    const edits = { ...terrain.edits };
    for (let i = -3; i < 3; i++) {
        for (let j = -11; j <= 0; j++) {
            const issue = plotIssue(terrain, { x: x + i, y, z: z + j });
            if (issue) {
                return { issue, world };
            }
            if (kind === 'Rail' && (i === -1 || i === 0)) {
                edits[[x + i, y - 1, z + j].join(',')] = j % 2 ? 'Road' : 'Wood';
            }
        }
    }
    let id = 'shuttle-1';
    for (let i = 2; world.objects.some((o) => o.id.startsWith(id)); i++) {
        id = 'shuttle-' + i;
    }
    const car: WorldObject = {
        ...createObject(world, id, { x, z }),
        scale: .5,
        speed: 2,
        name: kind + ' car',
        height: kind === 'Cable' ? 1.8 : 0,
        abilities: { ...defaults, enabled: ['Move'], rideable: true, route: [{ x, z: z - 10 }] }
    };
    const objects = [...world.objects, car];
    for (const [i, name] of ['Near stop', 'Far stop'].entries()) {
        const end = z - i * 10;
        objects.push({
            ...createObject(world, id + '-stop-' + i, { x: x + 2.25, z: end }),
            name,
            rules: i === 1
                ? [{ id: 'delivery', trigger: 'Creation arrives', actions: [{ kind: 'Flash lights', target: 'self' }] }]
                : [],
            sketch: extrude(['5555555555', '7777777777', '5555555555', ...Array(14).fill('    BB    ')], 4)
        });
        if (kind === 'Cable') {
            objects.push({
                ...createObject(world, id + '-wire-' + i, { x, z: z - 2.5 - 5 * i }),
                name: 'Cable',
                sketch: extrude(['D'.repeat(50)], 1),
                turns: 1,
                height: 1.8 + computeSize(computeVolume(car.sketch), car.scale).height,
                solid: false
            });
        }
    }
    const next = { ...world, objects, terrain: { ...terrain, edits } };
    const issue = validateWorld(next)[0];
    return issue ? { world, issue } : { world: next, issue: '' };
}
