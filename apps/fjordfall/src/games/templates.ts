import { createTrout } from '../drawing/create-trout.ts';
import {
    createObject,
    createWorld,
    type FjordWorld
} from '../world/fjord-world.ts';
import type { Objective } from './game-definition.ts';
import { playground } from './playground.ts';
import { cooperativeBuilding } from './session/cooperative-building.ts';
import { underwaterAdventure } from './underwater-adventure.ts';

const coursesOnLand = ['Race', 'Treasure', 'Escape', 'Obstacle course', 'Delivery', 'Together', 'Rescue'] as const;
export const templates = [...coursesOnLand, 'Underwater adventure', 'Cooperative building', 'Sandbox'] as const;
interface Course {
    readonly instruction: string;
    readonly steps: readonly [Exclude<Objective['kind'], 'Craft'>, string, string, string?][];
}
const courses: Record<typeof coursesOnLand[number], Course> = {
    Rescue: {
        instruction: 'Rescue the trout. Walk through it, pass the blue gate and reach the bridge. Avoid red rocks.',
        steps: [
            ['Collect', 'Stranded trout', 'Trout', 'Rescue the trout! Walk over to me and take me home.'],
            ['Checkpoint', 'Safe bank', '', 'Walk through the blue gate. Watch out for red rocks!'],
            ['Hazard', 'Red rocks', ''],
            ['Deliver', 'Bridge shelter', 'Trout', 'Bring the trout to me by the bridge.']
        ]
    },
    Race: {
        instruction: 'Pass the blue gates in order, then cross the finish.',
        steps: [['Checkpoint', 'First gate', ''], ['Checkpoint', 'Second gate', ''], ['Finish', 'Finish arch', '']]
    },
    Treasure: {
        instruction: 'Collect the three amber gems.',
        steps: [['Collect', 'Amber', 'Amber'], ['Collect', 'Topaz', 'Topaz'], ['Collect', 'Sunstone', 'Sunstone']]
    },
    Escape: {
        instruction: 'Pick up the key and unlock the exit.',
        steps: [['Collect', 'Blue key', 'Key'], ['Deliver', 'Exit', 'Key']]
    },
    'Obstacle course': {
        instruction: 'Stay clear of red rocks and reach the flag.',
        steps: [['Checkpoint', 'Safe spot', ''], ['Hazard', 'Red rock', ''], ['Finish', 'Flag', '']]
    },
    Delivery: {
        instruction: 'Bring a parcel from the depot to the harbour.',
        steps: [['Collect', 'Parcel', 'Parcel'], ['Checkpoint', 'Bridge', ''], ['Deliver', 'Harbour', 'Parcel']]
    },
    Together: {
        instruction: 'Stand on the two pads together with another player.',
        steps: [['Switch', 'Left pad', ''], ['Switch', 'Right pad', '']]
    }
};
function shape(kind: Objective['kind'], index: number) {
    const grid = Array<number>(4096).fill(0);
    for (let row = 0; row < 32; row++) {
        for (let x = 0; x < 40; x++) {
            const dx = Math.abs(x - 20);
            let ink = 0;
            if (kind === 'Collect') {
                ink = dx + Math.abs(row - 19) < 9 ? 2 + index : 0;
            }
            else if (kind === 'Switch') {
                ink = row > 29 && dx < 4 ? 8 : 0;
            }
            else if (kind === 'Hazard') {
                ink = dx + Math.abs(row - 26) < 6 ? 4 : 0;
            }
            else if (row < 3 || dx > 16) {
                ink = kind === 'Checkpoint' ? 6 : 8;
            }
            grid[(row + 32) * 64 + x + 12] = ink;
        }
    }
    return grid;
}
export function instantiate(source: FjordWorld, template: typeof templates[number]): FjordWorld {
    const world = createWorld(source.id);
    const name = source.name === world.name ? template : source.name;
    return { ...buildTemplate(world, template), name, sketch: source.sketch };
}

function buildTemplate(world: FjordWorld, template: typeof templates[number]): FjordWorld {
    if (template === 'Sandbox') {
        return playground(world);
    }
    if (template === 'Cooperative building') {
        return cooperativeBuilding(world);
    }
    if (template === 'Underwater adventure') {
        return underwaterAdventure(world);
    }
    const course = courses[template];
    const objects = course.steps.map(([kind, name], index) => {
        const pad = kind === 'Switch';
        const x = pad ? index * 0.8 : kind === 'Hazard' ? 1.5 : 0;
        const z = pad ? 6 : 7 - index * 5;
        const base = createObject(world, 'marker-' + index, { x, z });
        if (template === 'Rescue' && kind === 'Collect') {
            return { ...base, solid: false, name, z: 3.5, scale: .5, sketch: createTrout() };
        }
        return {
            ...base,
            solid: false,
            name,
            sketch: { ...base.sketch, depth: pad ? 10 : 4, grid: shape(kind, index) }
        };
    });
    const objectives = course.steps.map(([kind, , item, dialogue], i) => ({
        ...(dialogue ? { dialogue } : {}),
        kind,
        object: objects[i].id,
        item,
        points: kind === 'Hazard' ? 0 : 10
    }));
    return {
        ...world,
        objects,
        game: {
            instructions: course.instruction,
            ...(template === 'Rescue' ? { quest: true } : {}),
            seconds: 90,
            goal: template === 'Treasure' ? 30 : 0,
            teams: template === 'Together',
            spawn: { x: 0, z: 10 },
            objectives
        }
    };
}
