import { wholeCreation } from '../../parts/animation/animation-track.ts';
import { transportClip } from '../../parts/transport/transport-clip.ts';
import { SELF } from '../../rules/object-rule.ts';
import {
    createObject,
    type FjordWorld,
    type GroundPoint,
    type WorldObject
} from '../../world/fjord-world.ts';
import { findBuildingSite } from '../../world/release/find-spot.ts';
import { cottageWindow } from './cottage.ts';
import { extrude } from './village-drawing.ts';

const gable = [
    '          EEEE          ',
    '         E1111E         ',
    '        E119911E        ',
    '      EE11911911EE      ',
    '     E119912219911E     ',
    '   EE11999122199911EE   ',
    '  E119999991199999911E  ',
    ' E11999999999999999911E ',
    'E1111111111111111111111E',
    'EEEEEEEEEEEEEEEEEEEEEEEE'
];
const gift = [
    ' 44  44 ',
    ' 144441 ',
    '11144111',
    '12244221',
    '22244222',
    '44444444',
    '22244222',
    '32244223'
];
const trestle = [
    'E'.repeat(36),
    'BB11BBBBBBBBBBBB11BB11BBBBBBBBBBBB11',
    ' B1B B        B B1BB1B B        B B1',
    ' B1B  B      B  B1BB1B  B      B  B1',
    ' B1B            B1BB1B            B1',
    ' CDD            CDDCDD            CD'
];

export function parcelSketch() {
    return extrude(gift, 8);
}

export function createMillDelivery(world: FjordWorld, nextId: () => string): FjordWorld | string {
    // Leave the workshop entrance and the resident's approach clear.
    const besideWorkshop = world.objects.some((item) => item.villagePart === 'Waterwheel');
    const site = findBuildingSite(world, {
        x: !world.terrain || besideWorkshop ? 8 : 0,
        z: -4,
        width: 8,
        depth: 2,
        yaw: 0
    });
    if (!site) {
        return 'Clear a flat 8 × 2 m plot on land near spawn.';
    }

    const { x, z } = site;
    const counter = createObject({ ...world, sketch: extrude(trestle, 8) }, nextId(), { x, z });
    const parcel: WorldObject = {
        ...createObject({ ...world, sketch: parcelSketch() }, nextId(), { x: x - 1.4, z }),
        name: 'Parcel',
        height: .8,
        cargo: 'Lift'
    };
    const objects = [
        ...world.objects,
        ...createTradingHouses(world, site, nextId),
        { ...counter, name: 'Trestle' },
        createConveyor(world, site, nextId),
        parcel
    ];
    return { ...world, objects };
}

function createTradingHouses(world: FjordWorld, { x, z }: GroundPoint, nextId: () => string): WorldObject[] {
    const mill: WorldObject = {
        ...createObject({ ...world, sketch: extrude(cottageWindow, 12) }, nextId(), { x: x - 2.8, z }),
        villagePart: 'Window',
        name: 'Mill'
    };
    const shop: WorldObject = {
        ...mill,
        id: nextId(),
        name: 'Shop',
        x: x + 2.8,
        rules: [{
            id: nextId(),
            trigger: 'Cargo arrives',
            actions: [{ kind: 'Play sound', target: SELF, sound: 'Bell' }]
        }]
    };
    const roof: WorldObject = {
        ...createObject({ ...world, sketch: extrude(gable, 16) }, nextId(), { x: mill.x, z }),
        name: 'Mill roof',
        villagePart: 'Roof',
        height: 2.6
    };
    const shopRoof = extrude(gable.map((row) => row.replaceAll('9', '6')), 16);
    return [mill, roof, shop, { ...roof, id: nextId(), name: 'Shop roof', x: shop.x, sketch: shopRoof }];
}

function createConveyor(world: FjordWorld, site: GroundPoint, nextId: () => string): WorldObject {
    const sketch = extrude(['DC'.repeat(18), 'ED'.repeat(18)], 10);
    const deck = createObject({ ...world, sketch }, nextId(), { x: site.x, z: site.z });
    return withFeeder({ ...deck, name: 'Delivery line', height: .6 }, { id: nextId(), rule: nextId(), distance: 5 });
}

interface Feeder {
    readonly id: string;
    readonly rule: string;
    readonly distance: number;
}

export function withFeeder(deck: WorldObject, { id, rule, distance }: Feeder): WorldObject {
    const clip = transportClip({ kind: 'Conveyor', axis: 'x', distance });
    const part = { ...wholeCreation(deck), id, clip };
    return {
        ...deck,
        parts: [part],
        rules: [{
            id: rule,
            trigger: 'Cargo arrives',
            actions: [{ kind: 'Switch on', target: SELF, name: part.id }]
        }]
    };
}
