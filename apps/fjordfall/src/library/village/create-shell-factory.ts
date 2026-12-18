import { SELF } from '../../rules/object-rule.ts';
import { createObject, type FjordWorld, type WorldObject } from '../../world/fjord-world.ts';
import { findBuildingSite } from '../../world/release/find-spot.ts';
import { withFeeder } from './create-mill-delivery.ts';
import { extrude } from './village-drawing.ts';

const small = ['  1  ', ' 171 ', '17771', '17771', ' 111 '];
const large = ['  1111  ', ' 122221 ', '12211221', '12122121', '12222221', '  1111  '];

export function shellSketch() {
    return extrude(large, 6);
}

export function createShellFactory(world: FjordWorld): FjordWorld | string {
    const site = findBuildingSite(world, { x: 0, z: 5, width: 6, depth: 4, yaw: 0 }, world.terrain ? 'Land' : 'Road');
    if (!site) {
        return 'Clear a flat 6 × 4 m plot of land near spawn.';
    }
    const stamp = ({ id, name, x, z, sketch }: Pick<WorldObject, 'id' | 'name' | 'x' | 'z' | 'sketch'>) => {
        const point = { x: site.x + x, z: site.z + z };
        return { ...createObject({ ...world, sketch }, id, point), name };
    };
    const deck = stamp({
        id: 'shell-feeder',
        name: 'Shell feeder',
        x: -1.6,
        z: 0,
        sketch: extrude(['DC'.repeat(12), 'ED'.repeat(12)], 10)
    });
    const feeder = withFeeder({ ...deck, height: .4 }, { id: 'belt', rule: 'feed', distance: 10 });
    const sorter: WorldObject = {
        ...stamp({
            id: 'shell-sorter',
            name: 'Size sensor',
            x: .3,
            z: 0,
            sketch: extrude(['7777722', 'EEEEEEE', 'DEEEEED'], 10)
        }),
        scale: 2,
        rules: [{
            id: 'pause',
            trigger: 'Cargo arrives',
            actions: [
                { kind: 'Stop animation', target: feeder.id, name: 'belt' },
                { kind: 'Flash lights', target: SELF },
                { kind: 'Play sound', target: SELF, sound: 'Bell' }
            ]
        }]
    };
    const cart = stamp({
        id: 'shell-cart',
        name: 'Delivery cart',
        x: 1.6,
        z: 0,
        sketch: extrude([
            '222222222222',
            'DDDDDDDDDDDD',
            'EEEEEEEEEEEE',
            ' GGG    GGG ',
            ' G1G    G1G ',
            ' GGG    GGG '
        ], 10)
    });
    const track = stamp({
        id: 'shell-track',
        name: 'Return track',
        x: -.9,
        z: 1.5,
        sketch: extrude(['DCC'.repeat(12) + 'DC'], 10)
    });
    const bend = stamp({ id: 'shell-bend', name: 'Return bend', x: -2.3, z: .75, sketch: extrude(['DCDCDCDCDC'], 5) });
    const blue = stamp({ id: 'shell-load-Small', name: 'Small shell', x: -1.65, z: 0, sketch: extrude(small, 4) });
    const gold = stamp({ id: 'shell-load-Large', name: 'Large shell', x: -2.45, z: 0, sketch: shellSketch() });
    const objects: WorldObject[] = [
        feeder,
        sorter,
        cart,
        { ...track, height: .5 },
        { ...bend, height: .5 },
        { ...blue, cargo: 'Lift', height: .6 },
        { ...gold, cargo: 'Lift', height: .6 }
    ];
    if (world.objects.some((item) => objects.some((part) => item.id === part.id))) {
        return 'Your shell factory is already in this world.';
    }
    return { ...world, objects: [...world.objects, ...objects] };
}
