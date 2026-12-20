import { onRainbowBridge } from '../../terrain/travel-surface.ts';
import { groundLevel, supportAt } from '../../terrain/voxel-world.ts';
import type { Footprint } from '../../world/geometry/footprint.ts';
import { coveFloor } from '../../world/geometry/placement-bounds.ts';
import type { Participant } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import { supportedDeck } from '../village/village-walk.ts';

export function updateFloor(player: Participant, space: PlaySpace, box: Footprint) {
    const deck = !player.driver && supportedDeck(box, space.walkingDeck);
    if (deck && !space.occupied.has(deck.body)) {
        player.floor = deck.top;
        return;
    }
    if (!player.driver && onRainbowBridge(box, space)) {
        return;
    }
    const driver = player.driver;
    if (!space.terrain && driver && (driver.material === 'Wood' || driver.item.abilities?.enabled.includes('Float'))) {
        const floor = coveFloor(driver.item, box);
        if (driver.flying) {
            driver.altitude += driver.floor - floor;
        }
        driver.floor = floor;
    }
    if (space.terrain) {
        const floor = supportAt({
            world: space.terrain,
            point: box,
            feet: driver?.floor ?? player.floor,
            diving: driver ? driver.submarine : space.diving
        });
        if (driver) {
            const level = floor ?? groundLevel(space.terrain, box, driver.submarine);
            if (driver.altitude > 0) {
                driver.altitude = Math.max(0, driver.floor + driver.altitude - level);
            }
            driver.floor = level;
        }
        else if (floor !== undefined) {
            player.floor = floor;
        }
    }
}
