import { defaults } from '../../abilities/ability.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { villageCrossing } from '../../play/village/village-walk.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';
import { computeFootprint, overlaps } from '../../world/geometry/footprint.ts';
import { isLittleFjordVillage } from './little-fjord-village.ts';

export function openForBusiness(world: FjordWorld): FjordWorld | undefined {
    if (
        !isLittleFjordVillage(world) || !world.terrain ||
        world.objects.some((item) => ['market-cart', 'cafe-table', 'port-lever'].includes(item.id))
    ) {
        return;
    }
    const deck = villageCrossing(world).route?.deck;
    if (!deck || !world.objects.some((item) => item.id === 'port-light')) {
        return;
    }
    const lever: WorldObject = {
        ...createObject(world, 'port-lever', { x: -.7, z: 7.45 }),
        name: 'Open harbour',
        sketch: extrude(['77777', '  7  ', '  7  ', '  7  ', '55555'], 4),
        rules: [{
            id: 'raise',
            trigger: 'Interact',
            actions: [{ kind: 'Light up', target: 'port-light' }, { kind: 'Toggle open', target: deck.id }]
        }]
    };
    const cart: WorldObject = {
        ...createObject(world, 'market-cart', { x: 3, z: 7.5 }),
        name: 'Market cart',
        speed: 2,
        sketch: extrude(['      22 ', ' 7744 21 ', ' 7744 22 ', '555555555', ' 11   11 '], 6),
        abilities: { ...defaults, enabled: ['Move'], route: [{ x: 8, z: 7.5 }] }
    };
    const table: WorldObject = {
        ...createObject(world, 'cafe-table', { x: -2.5, z: 7 }),
        name: 'Café table',
        sketch: extrude(['    77    ', '5555555555', ' 5      5 ', ' 5      5 ', ' 5      5 ', ' 5      5 '], 7),
        villageUse: 'Café'
    };
    if (
        world.objects.some((item) =>
            item.solid && overlaps(computeFootprint(item), { x: 5.5, z: 7.5, width: 6, depth: 1, yaw: 0 })
        )
    ) {
        return;
    }
    const edits = { ...world.terrain.edits };
    for (let x = 3; x <= 8; x++) {
        const cell = [x, -1, 7].join(',');
        if (edits[cell] && edits[cell] !== 'Road') {
            return;
        }
        edits[cell] = 'Road';
    }
    return { ...world, terrain: { ...world.terrain, edits }, objects: [...world.objects, lever, cart, table] };
}
