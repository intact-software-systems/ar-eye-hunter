import { setAbility } from '../../abilities/ability.ts';
import { extrude } from '../../library/village/village-drawing.ts';
import { defaultBehavior } from '../../play/autonomy.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../../world/fjord-world.ts';
import { repairedVillage } from '../kept-crossing.ts';

export function storyHarbour(id: string, light?: WorldObject): FjordWorld {
    const village = repairedVillage(id);
    for (let x = -2; x < 2; x++) {
        for (let z = 0; z < 2; z++) {
            village.terrain.edits[[x, -1, z].join(',')] = 'Water';
        }
    }
    const span: WorldObject = {
        ...createObject(village, 'lift-span', { x: 0, z: 1 }),
        name: 'Lift bridge',
        sketch: extrude(['7557777557'.repeat(2)], 10),
        scale: 2,
        solid: false
    };
    const tower: WorldObject = {
        ...createObject(village, 'port-light', { x: -1.5, z: 5 }),
        name: light?.name ?? 'Harbour light',
        sketch: light?.sketch ?? extrude([
            '   77   ',
            '  7777  ',
            '  5555  ',
            '  5555  ',
            '11111111',
            ...Array(6).fill('  1111  '),
            '  2222  ',
            '  2222  ',
            ...Array(6).fill(' 111111 ')
        ], 6)
    };
    const lever: WorldObject = {
        ...createObject(village, 'port-lever', { x: 1.5, z: 5 }),
        name: 'Raise bridge',
        sketch: extrude(['77777', '  7  ', '  7  ', '  7  ', '55555'], 4),
        rules: [{ id: 'lift', trigger: 'Interact', actions: [{ kind: 'Toggle open', target: span.id }] }]
    };
    return {
        ...village,
        name: 'Story Harbour',
        objects: [...village.objects, span, setAbility(tower, 'Light up', true), lever, ...mailRoute(village)]
    };
}

function mailRoute(village: FjordWorld): WorldObject[] {
    const boat: WorldObject = {
        ...createObject(village, 'mail-boat', { x: -6, z: 1 }),
        name: 'Mail boat',
        material: 'Wood',
        sketch: extrude(['  777  ', '  171  ', '4444444', ' 44444 '], 4)
    };
    const crate = {
        ...createObject(village, 'mail-crate', { x: -5, z: 1 }),
        name: 'Parcel',
        sketch: extrude(['575', '777', '575'], 3)
    };
    const dock = {
        ...createObject(village, 'mail-dock', { x: 6, z: 1 }),
        name: 'Workshop',
        sketch: extrude([
            '   22   ',
            '  2222  ',
            ' 222222 ',
            '22222222',
            '77777777',
            '75577557',
            '75577557',
            '77777777'
        ], 8)
    };
    const carrier: WorldObject = {
        ...boat,
        speed: 2,
        behavior: { ...defaultBehavior(boat), kind: 'Carry', target: crate.id, destination: dock.id }
    };
    return [carrier, crate, dock];
}
