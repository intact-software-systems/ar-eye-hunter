import { GRID_SIZE } from '../../drawing/extrusion.ts';
import type { WorldObject } from '../../world/fjord-world.ts';
import { setAbility } from '../ability.ts';
import { travelParts } from './travel-parts.ts';

export type TravelForm = 'Wings' | 'Wheels';

// A saved drawing retains the wheel labels, pivots and clips, not the workshop's joint selections.
export function paintedWheelPair(item: WorldObject) {
    const wheels = item.parts?.filter((part) =>
        (part.name === 'Left wheel' || part.name === 'Right wheel') &&
        part.ability === 'Automatic' && part.axis === 'z' && part.clip?.name === 'Spin'
    );
    if (wheels?.length !== 2) {
        return;
    }
    const [left, right] = wheels.toSorted((a, b) => a.pivot % GRID_SIZE - b.pivot % GRID_SIZE);
    if (
        left.name === 'Left wheel' && right.name === 'Right wheel' && left.pivot % GRID_SIZE < right.pivot % GRID_SIZE
    ) {
        return wheels;
    }
}

export function faceVehicle(item: WorldObject, forward: number): WorldObject {
    const wheels = paintedWheelPair(item);
    if (!wheels || !item.parts) {
        return { ...item, forward };
    }
    const parts = item.parts.map((part) =>
        wheels.includes(part) && part.clip ? { ...part, clip: { ...part.clip, reverse: forward === 3 } } : part
    );
    return { ...item, forward, parts };
}

export function canTransform(item: WorldObject) {
    const enabled = item.abilities?.enabled;
    if (!item.travelDesign?.wings || !enabled?.includes('Drive') || !enabled.includes('Fly')) {
        return false;
    }
    return !!item.travelDesign.wheels || !!paintedWheelPair(item);
}

export function wingsAndWheels(item: WorldObject): WorldObject {
    const hybrid = setAbility(setAbility(item, 'Drive', true), 'Fly', true);
    const wheels = item.travelDesign?.wheels ?? (paintedWheelPair(item) ? undefined : travelParts.wheels);
    return {
        ...hybrid,
        travelDesign: {
            version: 1,
            wings: item.travelDesign?.wings ?? travelParts.wings,
            ...(wheels ? { wheels } : {})
        }
    };
}
