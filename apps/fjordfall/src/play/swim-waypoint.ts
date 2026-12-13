import type { PlayObject } from './play-space.ts';
import type { SwimContext, Swimming, SwimPoint } from './swim.ts';

function turn(body: PlayObject, settings: Swimming, context: SwimContext) {
    const { x, z, yaw } = body.box;
    const time = context.tick * context.step;
    const player = context.players[0]?.pedestrian;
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
            if (player && Math.hypot(player.x - x, player.z - z) < 12) {
                const bearing = Math.atan2(player.z - z, x - player.x);
                return towards(shy ? bearing + Math.PI : bearing);
            }
            return shy ? -.016 : .014;
        }
        case 'Social': {
            const neighbor = context.space.objects.find((other) =>
                other !== body && other.item.swim && !other.broken && Math.hypot(x - other.box.x, z - other.box.z) < 12
            );
            return neighbor ? towards(neighbor.box.yaw) : .012 * Math.cos(time);
        }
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
