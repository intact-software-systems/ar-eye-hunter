import type { PlayObject } from '../play-object.ts';
import type { SwimContext, Swimming, SwimPoint } from './swim.ts';

function schoolHeading(body: PlayObject, others: readonly PlayObject['box'][]) {
    const { x, z, yaw, width, depth } = body.box;
    let headingX = -Math.cos(yaw);
    let headingZ = Math.sin(yaw);
    let joined = false;
    for (const other of others) {
        if (other === body.box) {
            continue;
        }
        const dx = other.x - x;
        const dz = other.z - z;
        const distance = Math.hypot(dx, dz);
        if (distance >= 12 || distance === 0) {
            continue;
        }
        joined = true;
        // Leave space to turn, then pull toward the school beyond that gap.
        const gap = (Math.hypot(width, depth) + Math.hypot(other.width, other.depth)) / 2;
        const pull = Math.max(-2, Math.min(1, (distance - gap) / 2));
        headingX += pull * dx / distance - Math.cos(other.yaw);
        headingZ += pull * dz / distance + Math.sin(other.yaw);
    }
    if (!joined) {
        return;
    }
    return Math.hypot(headingX, headingZ) < .001 ? yaw : Math.atan2(headingZ, -headingX);
}

function turn(body: PlayObject, settings: Swimming, context: SwimContext) {
    const { x, z, yaw } = body.box;
    const time = context.tick * context.step;
    function towards(angle: number) {
        const delta = angle - yaw;
        return Math.max(-.04, Math.min(.04, Math.atan2(Math.sin(delta), Math.cos(delta))));
    }
    switch (settings.personality) {
        case 'Lazy':
            return .006 * Math.sin(time * .5);
        case 'Playful':
            return .055 * Math.sin(time * 3);
        case 'Territorial':
            return .032;
        case 'Friendly':
        case 'Shy': {
            const shy = settings.personality === 'Shy';
            let nearest = 12;
            let player: PlayObject['box'] | undefined;
            let id = '';
            for (const candidate of context.players) {
                const position = candidate.driver?.box ?? candidate.pedestrian;
                const distance = Math.hypot(position.x - x, position.z - z);
                if (distance < nearest || (distance === nearest && candidate.id < id)) {
                    player = position;
                    nearest = distance;
                    id = candidate.id;
                }
            }
            if (player) {
                const bearing = Math.atan2(player.z - z, x - player.x);
                return towards(shy ? bearing + Math.PI : bearing);
            }
            return shy ? -.016 : .014;
        }
        case 'Social': {
            const heading = schoolHeading(body, context.school ?? []);
            return heading === undefined ? .012 * Math.cos(time) : towards(heading);
        }
        case 'Rippling':
            return .028 * Math.sin(time * 1.6) + .008 * Math.sin(time * 3.2);
        case 'Pulsing':
        case 'Curious':
            return Math.sin(time * .85) * .018;
    }
}

export function swimWaypoint(body: PlayObject, settings: Swimming, context: SwimContext): SwimPoint {
    if (settings.mode === 'Follow path') {
        return settings.route[body.waypoint] ?? { ...body.item, depth: .12 };
    }
    const time = context.tick * context.step;
    const angle = body.box.yaw + turn(body, settings, context);
    const radius = settings.mode === 'Stay nearby' ? settings.radius : Math.min(4 + time, 32);
    const x = body.box.x - Math.cos(angle), z = body.box.z + Math.sin(angle);
    const depth = .16 + .12 * Math.sin(time * 1.7);
    if (Math.hypot(x - body.item.x, z - body.item.z) > radius + .96) {
        return { x: body.item.x, z: body.item.z, depth };
    }
    return { x, z, depth };
}
