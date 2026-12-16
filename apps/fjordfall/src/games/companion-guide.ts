import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import { overlaps, projectedRadius } from '../world/footprint.ts';

interface GuidePoint extends GroundPoint {
    readonly y: number;
    readonly yaw: number;
}

interface GuideInput {
    readonly splitRock?: ReturnType<typeof splitRockClearance>;
    readonly origin: GuidePoint;
    readonly yaw: number;
    readonly target: string;
    readonly poses: readonly (GuidePoint & { readonly id: string; })[];
    readonly hazard?: string;
}

export function splitRockClearance(world: FjordWorld) {
    const rock = world.objects.find((item) => item.id === 'split-rock' && item.solid);
    const ride = world.objects.find((item) => item.id === 'ride');
    if (!rock || !ride) {
        return;
    }
    const obstacle = computeSize(computeVolume(rock.sketch), rock.scale);
    const vehicle = computeSize(computeVolume(ride.sketch), ride.scale);
    return { obstacle, vehicle };
}

const labels = new Map([
    ['marker-0', 'Trout'],
    ['marker-1', 'Blue gate'],
    ['marker-3', 'Shelter'],
    ['sunstone', 'Sunstone'],
    ['sea-gate', 'Sea gate'],
    ['lighthouse', 'Lighthouse'],
    ['pearl', 'Pearl'],
    ['bell', 'Sunken bell']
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

export function companionGuide({ origin, yaw, target, poses, hazard, splitRock }: GuideInput) {
    const goal = poses.find((pose) => pose.id === target);
    const label = labels.get(target);
    if (!goal || !label) {
        return;
    }
    const course = bearing(origin, yaw, goal);
    const metres = Math.ceil(course.distance) + ' m';
    const split = target === 'sea-gate' && poses.find((pose) => pose.id === 'split-rock');
    if (split && splitRock) {
        const route = Math.atan2(origin.x - goal.x, origin.z - goal.z);
        const obstacle = bearing(origin, route, split);
        const rock = { ...splitRock.obstacle, ...split };
        const ride = { ...splitRock.vehicle, ...origin };
        const width = projectedRadius(rock, route) + projectedRadius(ride, route);
        if (
            overlaps(rock, ride) ||
            (obstacle.ahead > 0 && obstacle.ahead < course.distance && Math.abs(obstacle.right) < width)
        ) {
            if (origin.y >= split.y + rock.height + .1) {
                return label + ' · Stay above Split Rock';
            }
            return label + (origin.y > split.y ? ' · Climb or go around Split Rock' : ' · Split Rock! Steer around');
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
