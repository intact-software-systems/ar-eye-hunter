import { onRainbowBridge } from '../terrain/travel-surface.ts';
import { terrainCell } from '../terrain/voxel-world.ts';
import { projectedRadius } from '../world/geometry/footprint.ts';
import type { Participant } from './participant.ts';
import type { SimulationState } from './session/simulation-state.ts';
import { frustum } from './visibility.ts';
import { visibleDistance } from './visible-distance.ts';

export interface ExplorerActivity {
    readonly carrying: boolean;
    readonly airborne: boolean;
    readonly swimming: boolean;
    readonly diving: boolean;
    readonly riding: boolean;
    readonly look: number;
}

export function explorerActivity(session: SimulationState): ExplorerActivity | undefined {
    const player = session.players.get('solo');
    if (!player || session.access || player.spectating || (player.driver && !player.driver.item.abilities?.rideable)) {
        return;
    }
    const riding = !!player.driver;
    const airborne = !riding && player.altitude > 0;
    const swimming = isSwimming(session, player);
    return {
        carrying: !!player.held,
        airborne,
        swimming,
        diving: swimming && !!session.game?.diving,
        riding,
        look: riding ? 0 : companionYaw(session, player)
    };
}

export function isSwimming(session: SimulationState, player: Participant) {
    const { terrain, game, crossing } = session;
    if (
        player.driver || player.altitude > 0 || !terrain ||
        (!game?.diving && terrain.season === 'Winter' && terrain.iceWalking)
    ) {
        return false;
    }
    if (
        crossing.bridge &&
        onRainbowBridge(player.pedestrian, { ...session.space(player), rainbowBridge: crossing.bridge })
    ) {
        return false;
    }
    // Divers stand on the lakebed. Surface travel treats water itself as support.
    const { x, z } = player.pedestrian;
    const y = game?.diving ? player.floor : player.floor - 1;
    return terrainCell(terrain, { x: Math.floor(x), z: Math.floor(z), y }) === 'Water';
}

function companionYaw(session: SimulationState, player: Participant) {
    const { companion } = session;
    if (!companion || companion.waiting || companion.body.broken) {
        return 0;
    }
    const eyes = player.eyes;
    const target = companion.body.box;
    const { x, z } = target;
    // Only objects between the eyes and the far edge of the companion can cast a shadow on it.
    const halfWidth = projectedRadius(target, 0);
    const halfDepth = projectedRadius(target, Math.PI / 2);
    const left = Math.min(eyes.x, x - halfWidth), right = Math.max(eyes.x, x + halfWidth);
    const near = Math.min(eyes.z, z - halfDepth), far = Math.max(eyes.z, z + halfDepth);
    const objects = session.objects.filter(({ box }) => {
        const radius = Math.hypot(box.width, box.depth) / 2;
        return box.x + radius >= left && box.x - radius <= right && box.z + radius >= near && box.z - radius <= far;
    });
    // A flying companion normally follows seven metres ahead.
    const sight = { player: eyes, planes: frustum(player), objects, range: 8 };
    if (visibleDistance(companion.body, sight) > sight.range) {
        return 0;
    }
    const yaw = Math.atan2(eyes.x - x, eyes.z - z) - player.yaw;
    return Math.max(-.65, Math.min(.65, Math.atan2(Math.sin(yaw), Math.cos(yaw))));
}
