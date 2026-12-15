import type { GroundPoint } from '../world/fjord-world.ts';

interface GuidePoint extends GroundPoint {
    readonly y: number;
}

interface GuideInput {
    readonly origin: GuidePoint;
    readonly yaw: number;
    readonly target: string;
    readonly poses: readonly (GuidePoint & { readonly id: string; })[];
    readonly hazard?: string;
}

const labels = new Map([
    ['marker-0', 'Trout'],
    ['marker-1', 'Blue gate'],
    ['marker-3', 'Shelter']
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

export function companionGuide({ origin, yaw, target, poses, hazard }: GuideInput) {
    const goal = poses.find((pose) => pose.id === target);
    const label = labels.get(target);
    if (!goal || !label) {
        return;
    }
    const course = bearing(origin, yaw, goal);
    const metres = Math.ceil(course.distance) + ' m';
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
