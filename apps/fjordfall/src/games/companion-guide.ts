import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import {
    overlaps,
    projectedRadius,
    type Footprint
} from '../world/geometry/footprint.ts';
import type { Adventure } from './create-adventure.ts';

interface Crossing {
    readonly id: string;
    readonly target: string;
}

const crossings: Partial<Record<Adventure, Crossing>> = {
    'The Lost Lighthouse': { id: 'split-rock', target: 'sea-gate' },
    'The Deep Blue': { id: 'crag', target: 'bell' },
    'The Enchanted Forest': { id: 'pine-0', target: 'dawn-lamp' },
    'The Forgotten Valley': { id: 'Cairn', target: 'forge' },
    'Cloud Kingdom': { id: 'arch', target: 'crown' },
    'Dragon Island': { id: 'basalt', target: 'dragon' }
};

interface GuidePoint extends GroundPoint {
    readonly y: number;
    readonly yaw: number;
}

interface RockClearance extends Crossing {
    readonly obstacle: ReturnType<typeof computeSize>;
    readonly vehicle: ReturnType<typeof computeSize>;
}
interface GuideInput {
    readonly clearance?: RockClearance;
    readonly origin: GuidePoint;
    readonly yaw: number;
    readonly target: string;
    readonly poses: readonly (GuidePoint & { readonly id: string; })[];
    readonly hazard?: string;
}

export function computeRockClearance(world: FjordWorld, adventure: Adventure | undefined): RockClearance | undefined {
    const crossing = adventure && crossings[adventure];
    if (!crossing) {
        return;
    }
    const { id, target } = crossing;
    const rock = world.objects.find((item) => item.id === id && item.solid);
    const ride = world.objects.find((item) => item.id === 'ride');
    if (!rock || !ride) {
        return;
    }
    const obstacle = computeSize(computeVolume(rock.sketch), rock.scale);
    const vehicle = computeSize(computeVolume(ride.sketch), ride.scale);
    return { id, target, obstacle, vehicle };
}

const labels = new Map([
    ['marker-0', 'Trout'],
    ['marker-1', 'Blue gate'],
    ['marker-3', 'Shelter'],
    ['sunstone', 'Sunstone'],
    ['sea-gate', 'Sea gate'],
    ['lighthouse', 'Lighthouse'],
    ['pearl', 'Pearl'],
    ['bell', 'Sunken bell'],
    ['star', 'Star'],
    ['crown', 'Sky Crown'],
    ['ember', 'Ember'],
    ['dragon', 'Dragon'],
    ['dusk-lamp', 'Dusk lamp'],
    ['dawn-lamp', 'Dawn lamp'],
    ['heart-tree', 'Heart Tree'],
    ['gear', 'Gear'],
    ['coil', 'Coil'],
    ['forge', 'Forge'],
    ['workshop', 'Workshop']
]);

function bearing(origin: GroundPoint, yaw: number, point: GroundPoint) {
    const x = point.x - origin.x;
    const z = point.z - origin.z;
    return {
        distance: Math.hypot(x, z),
        right: x * Math.cos(yaw) - z * Math.sin(yaw),
        ahead: -x * Math.sin(yaw) - z * Math.cos(yaw)
    };
}

function directions({ distance, right, ahead }: ReturnType<typeof bearing>) {
    if (ahead < -distance * .7) {
        return 'Turn around';
    }
    if (Math.abs(right) < Math.max(.35, distance * .13)) {
        return 'Ahead';
    }
    return right < 0 ? 'Left' : 'Right';
}

export function companionGuide({ origin, yaw, target, poses, hazard, clearance }: GuideInput) {
    const goal = poses.find((pose) => pose.id === target);
    const label = labels.get(target);
    if (!goal || !label) {
        return;
    }
    const course = bearing(origin, yaw, goal);
    const metres = Math.ceil(course.distance) + ' m';
    if (clearance?.target === target) {
        const obstacle = poses.find((pose) => pose.id === clearance.id);
        if (
            obstacle && blocksRoute({ ...origin, ...clearance.vehicle }, goal, { ...obstacle, ...clearance.obstacle })
        ) {
            if (course.ahead <= 0 && target !== 'sea-gate') {
                return label + ' · ' + directions(course);
            }
            const above = origin.y >= obstacle.y + clearance.obstacle.height + .1;
            switch (target) {
                case 'bell':
                    return 'Kelp left or coral right';
                case 'dawn-lamp':
                    return 'Mushrooms left or fireflies right';
                case 'forge':
                    return 'Pines left or mill wheels right';
                case 'dragon':
                    return 'Fire left or ice right';
                case 'crown':
                    return above ? 'Sky Crown · Stay above the arch' : 'Sky Crown · Fly through or over the arch';
            }
            if (above) {
                return label + ' · Stay above Split Rock';
            }
            return label + (origin.y > obstacle.y ? ' · Climb or go around Split Rock' : ' · Split Rock! Steer around');
        }
    }
    if (origin.y > goal.y + 1) {
        return label + ' · Descend · ' + metres;
    }
    const rocks = hazard && poses.find((pose) => pose.id === hazard);
    if (rocks) {
        const danger = bearing(origin, yaw, rocks);
        if (danger.ahead > 0 && danger.distance < Math.min(6, course.distance)) {
            if (Math.abs(danger.right) < 1.5) {
                return label + ' · Rocks ahead! Steer around';
            }
            return label + (danger.right < 0 ? ' · Rocks on left' : ' · Rocks on right');
        }
    }
    return label + ' · ' + directions(course) + ' · ' + metres;
}

function blocksRoute(origin: Footprint, goal: GroundPoint, rock: Footprint) {
    const route = Math.atan2(origin.x - goal.x, origin.z - goal.z);
    const obstacle = bearing(origin, route, rock);
    const width = projectedRadius(rock, route) + projectedRadius(origin, route);
    const distance = Math.hypot(origin.x - goal.x, origin.z - goal.z);
    return overlaps(rock, origin) ||
        (obstacle.ahead > 0 && obstacle.ahead < distance && Math.abs(obstacle.right) < width);
}
