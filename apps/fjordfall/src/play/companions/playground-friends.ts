import { isLittleFjordVillage } from '../../games/village/little-fjord-village.ts';
import { groundLevel, terrainCell } from '../../terrain/voxel-world.ts';
import type { CompanionGame } from '../../world/companion-choice.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { computeFootprint, projectedRadius } from '../../world/geometry/footprint.ts';
import { villageCrossing } from '../village/village-walk.ts';

export function meetingPlace(game: CompanionGame | undefined, world: FjordWorld) {
    if (game?.world !== world.id) {
        return;
    }
    if (!game.byToy) {
        return game.spot;
    }
    const toy = world.objects.find((item) => item.id === game.toy);
    if (toy) {
        const x = toy.x, z = toy.z + projectedRadius(computeFootprint(toy), Math.PI / 2) + 1;
        if (world.terrain) {
            const y = groundLevel(world.terrain, { x, z });
            if (y <= -256 || terrainCell(world.terrain, { x: Math.floor(x), y: y - 1, z: Math.floor(z) }) === 'Water') {
                return;
            }
        }
        return { x, z };
    }
}
export function blockedLanding(world: FjordWorld) {
    if (
        isLittleFjordVillage(world) && world.objects.some((item) => item.id === 'doorstep') &&
        !villageCrossing(world).route
    ) {
        return 'doorstep';
    }
}
