import { isLittleFjordVillage } from '../../games/village/little-fjord-village.ts';
import type { GroundPoint, WorldObject } from '../../world/fjord-world.ts';
import { findSpot } from '../../world/release/find-spot.ts';
import type { Studio } from '../../world/studio.ts';

export function placeDraft(studio: Studio, item: WorldObject, buildSpot?: GroundPoint) {
    studio.beginPlacement('new');
    if (
        buildSpot && !item.swim && !item.abilities?.enabled.includes('Float') &&
        studio.snapshot().pending?.id === item.id
    ) {
        studio.placeAt(buildSpot);
        // The first spot ahead of the workshop can overlap the doorstep.
        // Once the maker starts adjusting, leave the position entirely to them.
        const { world, pending, companions, invalid } = studio.snapshot();
        if (invalid && pending && !studio.room && isLittleFjordVillage(world)) {
            const land = findSpot(world, { pending, companions, gridSnap: studio.gridSnap }, 'Land');
            if (typeof land !== 'string') {
                studio.preview(land);
            }
        }
    }
}
