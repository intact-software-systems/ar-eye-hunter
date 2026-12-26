import { setAbility } from '../../abilities/ability.ts';
import {
    AREA,
    BLOCK_SIZE,
    computeVolume,
    GRID_SIZE
} from '../../drawing/extrusion.ts';
import type { villageUses } from '../../library/village/village-part.ts';
import type { WorldObject } from '../../world/fjord-world.ts';

// The centre of the seat must have one flat, unbroken patch under the whole visitor.
export function seatFits(item: WorldObject, width: number) {
    if (!item.solid || item.height || item.behavior || item.parts?.some((part) => part.hidden || part.clip)) {
        return false;
    }
    const volume = computeVolume(item.sketch);
    const unit = BLOCK_SIZE * (item.scale ?? 1);
    const startX = Math.floor((volume.minX + volume.maxX + 1 - width / unit) / 2 + 1e-6);
    const startZ = Math.floor((volume.minZ + volume.maxZ + 1 - width / unit) / 2 + 1e-6);
    if (startX < volume.minX || startZ < volume.minZ) {
        return false;
    }
    let seat: number | undefined;
    for (let z = startZ; z <= volume.maxZ + volume.minZ - startZ; z++) {
        for (let x = startX; x <= volume.maxX + volume.minX - startX; x++) {
            let row = volume.minRow;
            while (row <= volume.maxRow && !volume.cells[z * AREA + row * GRID_SIZE + x]) {
                row++;
            }
            if (row > volume.maxRow || (seat !== undefined && row !== seat)) {
                return false;
            }
            seat = row;
        }
    }
    return seat !== undefined;
}

export function assignUse(item: WorldObject, use: typeof villageUses[number]): WorldObject {
    if (use === item.villageUse) {
        return item;
    }
    let base = item.villageUse === 'Light' ? setAbility(item, 'Light up', false) : item;
    if (item.villageUse === 'Shelter' && item.height === 2.2) {
        const { height, ...lowered } = base;
        base = lowered;
    }
    if (use === 'Light' && base.abilities?.enabled.includes('Light up')) {
        return { ...base, villageUse: 'None' };
    }
    if (use === 'Light') {
        return { ...setAbility(base, 'Light up', true), villageUse: use };
    }
    if (use === 'Shelter') {
        return { ...base, villageUse: use, height: Math.max(2.2, base.height ?? 0) };
    }
    return { ...base, villageUse: use };
}
